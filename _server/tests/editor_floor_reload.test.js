const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const acorn = require('../thirdparty/acorn8.js');
const source = name => fs.readFileSync(require.resolve('../' + name + '.js'), 'utf8');
const scripts = ['../libs/maps', '../libs/utils', 'editor_game', 'editor_floor_live', 'editor_merge',
    'editor_play_map', 'editor_floor_reload', 'editor_write_guard'].map(source).join('\n');
const pathOf = id => 'project/floors/' + id + '.js';
const serialize = floor => 'main.floors.' + floor.floorId + ' = ' + JSON.stringify(floor);
const json = text => JSON.parse(text.slice(text.indexOf('=') + 1));

// 使用样板的楼层装载、编辑器图块转换及保存保护，仅读写测试中的虚拟文件。
function setup() {
    const files = new Map(), notices = [], writes = [], play = [], refresh = [];
    const api = vm.createContext({window:{workshopAcorn:acorn}, TextEncoder, TextDecoder, btoa, atob});
    vm.runInContext(scripts, api);
    vm.runInContext(`
        var main = {mode:'editor', floors:{}}, core = {
            floors:{}, floorIds:['A','B'], maps:Object.create(maps.prototype),
            initStatus:{maps:{}}, status:{floorId:'A', maps:{}, bgmaps:{}, fgmaps:{}, mapBlockObjs:{}},
            generateGroundPattern() {}, resizeMap(id) { this.resized = id; }
        };
        for (const obj of [core.maps,utils.prototype]) for (const key in obj)
            if (typeof obj[key] === 'function') core[key] ??= obj[key].bind(obj);
        core.maps.getBlockByNumber = id => ({event:{id}});
        var editor = new (class Editor {})();
        Object.assign(editor, {
            dom:{maps:['map','bgmap','fgmap'], canvas:['bg','fg']},
            ids:[0, {idnum:1}, {idnum:2}, {idnum:3}], indexs:[[0],[1],[2],[3]],
            file:{comment:{_data:{floors:{_data:{loc:{_data:{events:{},autoEvent:{},changeFloor:{}}}}}}}},
            uivalues:{preMapData:[],postMapData:[]},
            addUsedFlags() {}, updateMap() { this.drawn = (this.drawn || 0) + 1; }
        });
        editor_game_wrapper(editor,main,core);
        for (const floorId of core.floorIds) {
            const f = {floorId, width:3, height:1, map:[[0,0,0]], bgmap:[[1,0,0]], fgmap:[],
                title:floorId, events:{}, autoEvent:{}, changeFloor:{}};
            publishWorkshopFloor(prepareWorkshopFloor(f));
        }
        core.status.thisMap = core.status.maps.A;
        editor.game.fetchMapFromCore();
    `, api);
    const {editor,core,main} = api;
    for (const id of core.floorIds) files.set(pathOf(id), serialize(core.floors[id]));
    const baselines = new Map(files);
    editor.fs = {
        readFile(path, enc, done) { done(null, Buffer.from(files.get(path)).toString(enc)); },
        writeFile(path, data, enc, done) {
            writes.push(path);
            files.set(path, Buffer.from(data, enc).toString());
            done(null, '0');
        }
    };
    let hooks, saved, editing = false;
    const guard = api.installWorkshopWriteGuard({fs:editor.fs, baselines, parser:acorn, onSaved:() => saved('A')});
    api.createWorkshopFloorWatcher = options => {
        hooks = options;
        return {start() {}, invalidate() {}};
    };
    api.installWorkshopFloorReload({
        saves:{baselines, get busy() {return guard.busy;}, inform:(...args) => notices.push(args),
            onFloorSaved:fn => {saved = fn;}},
        busy:current => current && editing, recordStroke() {}, refresh:(...args) => refresh.push(args),
        play:{getFloorId:() => 'B', floorChanged:id => play.push(id)}
    });
    const scan = (id = 'A') => hooks.onChange(id, files.get(pathOf(id)));
    const read = (id = 'A') => json(files.get(pathOf(id)));
    const change = (edit, id = 'A') => {
        const floor = read(id);
        edit(floor);
        files.set(pathOf(id), serialize(floor));
        return scan(id);
    };
    const save = () => new Promise(resolve => editor.fs.writeFile(pathOf('A'),
        serialize(api.workshopFloorSnapshot(editor, core, 'A')), 'utf8', resolve));
    return {api, editor, core, main, files, notices, writes, play, refresh, baselines, scan, change, read, save,
        edit(value) {editing = value;}};
}

test('未保存笔画与连续外部修改合并，保留选区、其余撤销和重做，不自动写盘', async () => {
    const {editor,core,main,change,read,save,writes,play,scan} = setup();
    const current = editor.currentFloorData, ui = editor.uivalues;
    editor.map[0][0] = editor.ids[1];
    const ours = {name:'map', x:0, y:0}, other = {name:'map', x:1, y:0};
    ui.preMapData.push([ours,other],[{name:'events',loc:'2,0'}]);
    ui.postMapData.push([other],[{name:'fgmap',x:0,y:0}]);
    core.status.mapBlockObjs.A = core.status.bgmaps.A = {};
    scan();
    assert.equal(editor.drawn, undefined);
    change(f => { f.map[0][1] = 2; f.events['2,0'] = ['新事件']; f.bgmap = []; f.title = '改名'; });
    assert.equal(editor.currentFloorData, current);
    assert.equal(core.status.thisMap, core.status.maps.A);
    assert.equal(core.status.thisMap.title, '改名');
    assert.equal(main.floors.A.events['2,0'][0], '新事件');
    assert.equal(core.initStatus.maps.A.map[0][1], 2);
    assert.equal(core.status.bgmaps.A, undefined);
    assert.equal(core.status.mapBlockObjs.A, undefined);
    assert.equal(editor.bgmap[0][0], 0);
    assert.equal(ui.preMapData.length, 1);
    assert.equal(ui.preMapData[0].length, 1);
    assert.equal(ui.preMapData[0][0], ours);
    assert.equal(ui.postMapData.length, 1);
    change(f => { f.map[0][1] = 3; f.fgmap = [[0,2,0]]; });
    assert.equal(editor.map[0][0].idnum, 1);
    assert.equal(editor.map[0][1].idnum, 3);
    assert.equal(editor.fgmap[0][1].idnum, 2);
    assert.deepEqual(play, ['A','A']);
    assert.equal(writes.length, 0);
    assert.deepEqual(read().map, [[0,3,0]]);
    assert.equal(await save(), null);
    assert.deepEqual(read().map, [[1,3,0]]);
    scan();
    assert.equal(editor.drawn, 2);
});

test('同格和同一事件冲突只保留冲突处基线，保存仍会拦截，撤销后接收外部版本', async () => {
    const {editor,change,save,writes,scan,baselines,notices} = setup();
    editor.map[0][0] = editor.ids[1];
    editor.bgmap[0][0] = editor.ids[2];
    editor.currentFloorData.events['0,0'] = ['本地'];
    assert.equal(change(f => {
        f.map = [[3,2,0]]; f.bgmap = []; f.events = {'0,0':['外部'], '2,0':['其他']};
    }), false);
    assert.equal(editor.map[0][0].idnum, 1);
    assert.equal(editor.bgmap[0][0].idnum, 2);
    assert.equal(editor.map[0][1].idnum, 2);
    assert.equal(editor.currentFloorData.events['0,0'][0], '本地');
    assert.equal(editor.currentFloorData.events['2,0'][0], '其他');
    const base = json(baselines.get(pathOf('A')));
    assert.deepEqual(base.map, [[0,2,0]]);
    assert.deepEqual(base.bgmap, [[1,0,0]]);
    assert.deepEqual(base.events, {'2,0':['其他']});
    assert.match(notices[0][1], /3 处/);
    assert.match(await save(), /同一位置/);
    assert.equal(writes.length, 0);
    editor.map[0][0] = 0;
    editor.bgmap[0][0] = editor.ids[1];
    delete editor.currentFloorData.events['0,0'];
    scan();
    assert.equal(editor.map[0][0].idnum, 3);
    assert.equal(editor.bgmap[0][0], 0);
    assert.equal(editor.currentFloorData.events['0,0'][0], '外部');
});

test('编辑属性或保存期间推迟刷新，其他楼层独立生效，保存时合并的内容也会回到视图', async () => {
    const {edit,editor,core,read,scan,change,play,refresh,save} = setup();
    edit(true);
    assert.equal(change(f => f.map[0][1] = 3), false);
    change(f => f.map[0][0] = 1, 'B');
    assert.equal(core.floors.B.map[0][0], 1);
    assert.equal(editor.drawn, undefined);
    assert.deepEqual(refresh, [['B',false]]);
    editor.map[0][0] = editor.ids[2];
    edit(false);
    const saving = save();
    assert.equal(scan(), false);
    assert.equal(await saving, null);
    assert.deepEqual(read().map, [[2,3,0]]);
    scan();
    assert.equal(editor.map[0][1].idnum, 3);
    assert.deepEqual(play, ['B','A']);
});

test('语法错误、动态代码、错误 ID、缺图及未知素材不会替换地图或推进基线，修正后继续同步', () => {
    const {editor, files, baselines, api, scan, play} = setup();
    const path = pathOf('A'), start = files.get(path), f = json(start);
    for (const text of ['main.floors.A={', start+'; touched = true', start.replace('"title":"A"','"title":(touched=true)'),
        start.replace('"floorId":"A"','"floorId":"B"'), serialize({...f,map:[]}), serialize({...f,width:2}),
        serialize({...f,fgmap:[[0,0,99]]}), serialize({...f,events:'invalid'})]) {
        files.set(path, text);
        assert.throws(() => scan());
        assert.equal(baselines.get(path), start);
        assert.equal(editor.drawn, undefined);
    }
    assert.equal(api.touched, undefined);
    files.set(path, '\uFEFF/* 注释 */' + start.replace('"title":"A"', "title:'已恢复'").replace(/}$/,',};'));
    scan();
    assert.equal(editor.currentFloorData.title, '已恢复');
    assert.deepEqual(play, ['A']);
});

test('有本地改动时保留旧尺寸，解除冲突后再重建地图并清理旧坐标的历史', () => {
    const {editor, core, change, scan} = setup();
    editor.map[0][2] = editor.ids[1];
    editor.uivalues.preMapData.push([{name:'map',x:2,y:0}]);
    assert.equal(change(f => { f.width = 2; f.map = [[0,2]]; f.bgmap = []; }), false);
    assert.equal(editor.map[0][2].idnum, 1);
    editor.map[0][2] = 0;
    scan();
    assert.equal(core.resized, 'A');
    assert.equal(editor.map[0].length, 2);
    assert.equal(editor.uivalues.preMapData.length, 0);
});
