const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const read = file => fs.readFileSync(require.resolve(file), 'utf8');
const createSync = vm.runInNewContext(read('../editor_play_map.js') + '\ncreatePlayMapSync');
const createProject = vm.runInNewContext(read('../editor_play_project.js') + '\ncreatePlayProjectSync', {AbortController});

// 让引擎与编辑器使用不同的 JS 全局对象。保留真实的图块解析、压缩存档、
// 事件预编译和取图缓存，仅以计数器代替画布的重绘。
function setup() {
    const realm = vm.createContext();
    for (const lib of ['maps', 'utils', 'control', 'events'])
        vm.runInContext(read('../../libs/' + lib + '.js'), realm);
    const win = vm.runInContext(`
        var window = this, main = {mode:'play'};
        var core = {
            floorIds: ['A', 'B'], floors: {}, maps: Object.create(maps.prototype), utils:utils.prototype,
            initStatus: {maps: {}, autoEvents: [{symbol:'equip'}], bgmaps:{}, fgmaps:{},
                hero: {hp: 900, flags: {}}, mapBlockObjs:{}, floorId:'A'},
            icons: {getTilesetOffset() {}, _getAnimateFrames() {return 1}},
            dom: {gif:{}}, dymCanvas: {}, material: {enemys:{}}
        };
        core.maps.blocksInfo = {
            1: {cls:'animates', id:'wall'}, 21: {cls:'items', id:'key'},
            81: {cls:'animates', id:'door'}, 201: {cls:'enemys', id:'slime'}
        };
        for (const api of [core.maps, utils.prototype, events.prototype, control.prototype]) {
            for (const key in api)
                if (typeof api[key] === 'function') core[key] = api[key].bind(api);
        }
        core.redraws = 0;
        core.redrawMap = () => core.redraws++;
        core.generateGroundPattern = core.updateStatusBar = core.checkAutoEvents = () => {};
        this;
    `, realm);
    const floor = id => ({
        floorId:id, width:3, height:2, title:id, ratio:1,
        map:[[21,201,81],[0,0,0]], bgmap:[], fgmap:[], events:{}, changeFloor:{}, autoEvent:{}
    });
    const core = {floorIds:['A', 'B'], floors:{A:floor('A'), B:floor('B')},
        material:{enemys:{slime:{hp:5,atk:3,def:1}}, items:{key:{cls:'tools',name:'钥匙'}}}};
    const editor = {
        currentFloorId:'A', dom:{maps:['map','bgmap','fgmap'], canvas:['bg','fg']},
        map:[[{idnum:21},{idnum:201},{idnum:81}],[0,0,{idnum:1}]],
        bgmap:[[0,0,0],[1,1,0]], fgmap:[[0,0,0],[0,0,0]]
    };
    const sync = createSync(editor, core, win);
    sync.prepare();
    const game = win.core;
    game.status = game.clone(game.initStatus);
    win.flags = game.status.hero.flags;
    game.status.thisMap = game.status.maps.A;
    game.extractBlocks('A');
    return {sync, editor, core, game, win};
}

test('保存图块属性后只同步修改的字段，保留其他剧情数值及已拾取的道具', () => {
    const {sync, core, game, win} = setup();
    game.enemys = {enemys:structuredClone(core.material.enemys)};
    game.items = {items:structuredClone(core.material.items)};
    const slime = game.material.enemys.slime = {hp:5,atk:30,def:15};
    game.material.items = structuredClone(core.material.items);
    game.status.hero.flags.enemyInfo = {slime:{atk:30}};
    game.removeBlockByIndex(0);
    core.material.enemys = {slime:{hp:8,atk:6,def:1,special:[2]}};
    core.material.items = {key:{cls:'tools',name:'黄钥匙'}};
    assert.equal(sync.hasChanges(), true);
    assert.equal(sync.hasChanges(), true);
    assert.equal(slime.hp, 5);
    assert.equal(game.enemys.enemys.slime.atk, 3);
    assert.equal(game.material.items.key.name, '钥匙');
    sync.apply();
    assert.equal(sync.hasChanges(), false);
    assert.equal(slime.hp, 8);
    assert.equal(slime.atk, 30);
    assert.equal(slime.def, 15);
    assert.equal(game.enemys.enemys.slime.atk, 6);
    assert.ok(slime.special instanceof win.Array);
    assert.equal(game.material.items.key.name, '黄钥匙');
    assert.equal(game.getBlockId(0, 0), null);
});

test('未同步标记只统计可同步的图块字段，撤回修改不推进基线', () => {
    const {sync, core, game} = setup();
    game.enemys = {enemys:structuredClone(core.material.enemys)};
    game.items = {items:structuredClone(core.material.items)};
    game.material = structuredClone(core.material);
    core.material.enemys = {slime:{hp:5,atk:3,def:1,bigImage:'other.png'}};
    core.material.items = {key:{cls:'constants',name:'新名字'}, extra:{cls:'tools',name:'新增道具'}};
    assert.equal(sync.hasChanges(true), false);
    core.material.items = {key:{cls:'tools',name:'修改钥匙'}};
    assert.equal(sync.hasChanges(), true);
    core.material.items = {key:{cls:'tools',name:'钥匙'}};
    assert.equal(sync.hasChanges(), false);
    assert.equal(game.material.items.key.name, '钥匙');
});

test('查询未同步状态不改变游戏，选点、重绘与暂停后撤销不误报', () => {
    const {sync, editor, core, game} = setup();
    const floor = core.floors.A;
    floor.autoEvent['0,1'] = {0:{condition:'flag:go',data:['触发']}};
    floor.events = {'1,1':['甲'], '0,1':['乙']};
    sync.apply();
    game.removeBlockByIndex(0);
    const before = JSON.stringify(game.status);
    editor.pos = {x:0, y:1};
    floor.autoEvent['0,1'][1] = null;
    editor.map[0][0] = {idnum:21, images:'items'};
    assert.equal(sync.hasChanges(), false);
    for (const key of editor.dom.maps) {
        const old = editor[key][1][1];
        editor[key][1][1] = {idnum:81};
        assert.equal(sync.hasChanges(), true);
        editor[key][1][1] = old;
        assert.equal(sync.hasChanges(), false);
    }
    delete floor.events['1,1'];
    assert.equal(sync.hasChanges(), true);
    floor.events['1,1'] = ['甲'];
    assert.equal(sync.hasChanges(), false);
    assert.equal(sync.apply(), 0);
    assert.equal(JSON.stringify(game.status), before);
    assert.equal(game.redraws, 1);
});

test('切层不误报，按需检查非当前层和楼层列表，实际应用后标记才消失', () => {
    const {sync, editor, core, game} = setup();
    const a = core.floors.A;
    a.map = editor.map.map(row => row.map(tile => tile.idnum || 0));
    a.bgmap = editor.bgmap;
    a.fgmap = editor.fgmap;
    editor.currentFloorId = 'B';
    editor.map = core.floors.B.map;
    editor.bgmap = editor.fgmap = [[0,0,0],[0,0,0]];
    assert.equal(sync.hasChanges(), false);
    assert.equal(sync.apply(), 0);
    a.title = '更新楼层';
    assert.equal(sync.hasChanges(), false);
    assert.equal(sync.hasChanges(true), true);
    assert.equal(game.status.maps.A.title, 'A');
    sync.apply(true);
    assert.equal(sync.hasChanges(true), false);
    assert.equal(game.status.maps.A.title, '更新楼层');
    core.floorIds.reverse();
    assert.equal(sync.hasChanges(), true);
    assert.equal(game.floorIds.join(), 'A,B');
    sync.apply();
    assert.equal(sync.hasChanges(), false);
    core.floors.B.width++;
    assert.equal(sync.hasChanges(), true);
    core.floorIds.pop();
    assert.equal(sync.hasChanges(), true);
});

test('带入未保存笔画，局内捡物、战斗、开门后再画图和撤销均保留进度', () => {
    const {editor, core, sync, game, win} = setup();
    assert.equal(core.floors.A.map[1][2], 0);
    assert.equal(game.getBlockId(2, 1), 'wall');
    assert.ok(game.status.maps.A.map instanceof win.Array);
    assert.equal(sync.apply(true), 0);
    const hero = game.status.hero;
    hero.hp = 700;
    game.status.thisMap.ratio = 5;
    for (let i = 0; i < 3; i++) game.removeBlockByIndex(0);
    editor.map[1][0] = {idnum:201};
    assert.equal(sync.apply(), 1);
    assert.equal(game.getBlock(0, 1).event.trigger, 'battle');
    assert.equal(game.status.thisMap.ratio, 5);
    assert.equal(game.status.hero, hero);
    assert.equal(game.status.hero.hp, 700);
    editor.map[1][0] = 0;
    sync.apply();
    assert.equal(game.getBlock(0, 1), null);
    for (let x = 0; x < 3; x++) assert.equal(game.getBlock(x, 0), null);
    editor.map[0][0] = {idnum:201};
    sync.apply();
    assert.equal(game.getBlockId(0, 0), 'slime');
    assert.equal(game.isMapBlockDisabled('A', 1, 0), true);
    assert.equal(sync.apply(), 0);
    assert.equal(game.redraws, 3);
    game.status.maps = game.loadMap(game.saveMap(), null, win.flags);
    game.status.mapBlockObjs = {};
    assert.equal(game.getBlockId(0, 0), 'slime');
    assert.equal(game.getBlockId(1, 0), null);
    assert.equal(game.getBlockId(2, 0), null);
});

test('只清除前景、背景中改动坐标的运行时覆盖与缓存', () => {
    const {editor, sync, game, win} = setup();
    win.flags.__bgd__ = {A:[[0,1],[1,1]]};
    win.flags.__fgv__ = {A:[[1,0,81],[2,0,81]]};
    assert.equal(game.getBgNumber(0, 1), 0);
    assert.equal(game.getFgNumber(1, 0), 81);
    editor.bgmap[1][0] = {idnum:21};
    editor.fgmap[0][1] = {idnum:1};
    sync.apply();
    assert.equal(game.getBgNumber(0, 1), 21);
    assert.equal(game.getBgNumber(1, 1), 0);
    assert.equal(game.getFgNumber(1, 0), 1);
    assert.equal(game.getFgNumber(2, 0), 81);
});

test('热替换空地事件与传送点，自动事件使用游戏窗口的数组和预编译规则', () => {
    const {core, sync, game, win} = setup();
    const a = core.floors.A;
    a.events['0,1'] = ['对话'];
    a.changeFloor['1,1'] = {floorId:'B', loc:[0,0]};
    a.autoEvent['1,1'] = {0:{condition:'flag:go', data:['触发']}};
    sync.apply();
    assert.equal(game.getBlock(0, 1).event.data[0], '对话');
    assert.ok(game.getBlock(0, 1).event.data instanceof win.Array);
    assert.equal(game.getBlock(1, 1).event.trigger, 'changeFloor');
    assert.equal(game.status.autoEvents[0].condition, "core.getFlag('go', 0)");
    assert.equal(game.status.autoEvents[1].symbol, 'equip');
    assert.equal(a.autoEvent['1,1'][0].condition, 'flag:go');
    a.events = a.changeFloor = a.autoEvent = {};
    sync.apply();
    assert.equal(game.getBlock(0, 1), null);
    assert.equal(game.getBlock(1, 1), null);
    assert.equal(game.status.autoEvents.length, 1);
});

test('切换编辑楼层时提交上一层待同步笔画，空图层展开不会误判为变更', () => {
    const {core, sync, editor, game} = setup();
    const a = core.floors.A;
    a.map = editor.map.map(row => row.map(tile => tile.idnum || 0));
    a.bgmap = editor.bgmap;
    a.fgmap = editor.fgmap;
    a.map[1][1] = 81;
    editor.currentFloorId = 'B';
    editor.map = core.floors.B.map;
    editor.bgmap = editor.fgmap = [[0,0,0],[0,0,0]];
    assert.equal(sync.apply(), 1);
    assert.equal(game.getBlockId(1, 1, 'A'), 'door');
    assert.equal(sync.apply(true), 0);
});

test('其他层读档的压缩地图保留局内改变，新增和重排楼层同步，不重绘当前层', () => {
    const {core, sync, game, win} = setup();
    game.status.maps.B.map = win.JSON.parse('[[0,-1,-1],0]');
    core.floors.B.map[1][0] = 1;
    core.floors.B.title = '新标题';
    core.floors.C = {...core.floors.A, floorId:'C'};
    core.floorIds = ['A', 'C', 'B'];
    assert.equal(sync.apply(true), 2);
    assert.equal(game.floorIds.join(), 'A,C,B');
    assert.equal(game.getBlock(0, 0, 'B'), null);
    assert.equal(game.getBlockId(0, 1, 'B'), 'wall');
    assert.equal(game.getBlockId(0, 0, 'C'), 'key');
    assert.equal(game.status.maps.B.title, '新标题');
    assert.equal(game.redraws, 0);
    core.floors.B.width = 4;
    assert.throws(() => sync.apply(true), /尺寸/);
    core.floorIds = ['A', 'B'];
    assert.throws(() => sync.apply(true), /楼层/);
});

test('外部修改试玩所在层与编辑层，暂停时累积，恢复后按最新格子和事件更新并保留进度', () => {
    const {editor, core, game, sync} = setup();
    const hero = game.status.hero;
    hero.loc = {x:2,y:1,direction:'left'};
    hero.hp = 417;
    hero.flags.story = 3;
    game.status.floorId = 'B';
    game.status.thisMap = game.status.maps.B;
    game.extractBlocks('B');
    for (let i = 0; i < 3; i++) game.removeBlockByIndex(0);
    const changed = core.floors.B;
    changed.map[1][0] = 1;
    sync.floorChanged('B');
    assert.equal(sync.hasChanges(), true);
    changed.map[1][0] = 201;
    changed.events['1,1'] = ['更新对话'];
    changed.afterBattle = {'0,1':['胜利']};
    changed.bgmap = [[1,0,0],[0,0,0]];
    sync.floorChanged('B');
    editor.map[1][0] = {idnum:81};
    sync.floorChanged('A');
    assert.equal(sync.hasChanges(), true);
    assert.equal(game.getBlock(0,1), null);
    assert.equal(game.redraws, 0);
    assert.equal(sync.apply(), 2);
    assert.equal(game.getBlockId(0,1), 'slime');
    assert.equal(game.getBlock(1,1).event.data[0], '更新对话');
    assert.equal(game.floors.B.afterBattle['0,1'][0], '胜利');
    assert.equal(game.getBgNumber(0,0), 1);
    assert.equal(game.getBlockId(0,1,'A'), 'door');
    assert.equal(game.getBlockId(2,1,'A'), 'wall');
    assert.equal(game.status.hero, hero);
    assert.equal(hero.hp, 417);
    assert.equal(hero.flags.story, 3);
    assert.deepEqual(hero.loc, {x:2,y:1,direction:'left'});
    for (let x = 0; x < 3; x++) assert.equal(game.getBlock(x,0), null);
    assert.equal(game.redraws, 1);
    sync.floorChanged('B');
    assert.equal(sync.hasChanges(), false);
    assert.equal(sync.apply(), 0);
    assert.equal(game.redraws, 1);
});

test('外部调整一层尺寸时原地图保留，其他层照常更新，恢复尺寸后可继续同步', () => {
    const {editor, core, game, sync} = setup();
    game.extractBlocks('B');
    game.removeBlockByIndex(0,'B');
    core.floors.B.width = 4;
    core.floors.B.map = [[21,201,81,0],[0,1,0,0]];
    sync.floorChanged('B');
    editor.map[1][0] = {idnum:81};
    assert.throws(() => sync.apply(), err => err.resized?.[0] === 'B');
    assert.equal(game.floors.B.width, 3);
    assert.equal(game.getBlock(1,1,'B'), null);
    assert.equal(game.getBlockId(0,1,'A'), 'door');
    assert.equal(sync.hasChanges(), false);
    editor.map[1][0] = {idnum:201};
    assert.throws(() => sync.apply(), /尺寸/);
    assert.equal(game.getBlockId(0,1,'A'), 'slime');
    core.floors.B.width = 3;
    core.floors.B.map = [[21,201,81],[0,1,0]];
    sync.floorChanged('B');
    assert.equal(sync.hasChanges(), true);
    assert.equal(sync.apply(), 1);
    assert.equal(game.getBlockId(1,1,'B'), 'wall');
    assert.equal(game.getBlock(0,0,'B'), null);
    assert.equal(sync.hasChanges(), false);
});

test('工程表与笔画同批提交，保留局内覆盖、已移除图块、点事件与图块脚本修改', () => {
    const {editor, core, game, win, sync} = setup(), queue = createProject();
    let heroes = 0;
    game.drawHero = () => {heroes++;};
    core.floors.A.events['2,0'] = {noPass:false, data:['点事件']};
    sync.apply();
    const before = structuredClone(game.maps.blocksInfo);
    game.removeBlockByIndex(0);
    const slime = game.getBlock(1,0);
    slime.event.animate = 7;
    const changes = {
        21:{canPass:false}, 81:{canPass:false,doorInfo:{keys:{yellowKey:3}}},
        201:{canPass:true,animate:2}, 1:{cannotIn:['left']}
    };
    const after = structuredClone(before);
    for (const id in changes) Object.assign(after[id], changes[id]);
    const oldIcons = game.icons.icons = {enemys:{slime:0}};
    game.material.icons = structuredClone(oldIcons);
    game.icons.allIconIds = ['slime'];
    game.getBlockByNumber(1);
    queue.enqueue({table:'maps', before, after});
    queue.enqueue({table:'icons',before:structuredClone(oldIcons),after:{enemys:{slime:3}}});
    editor.map[1][0] = {idnum:1};
    assert.equal(game.getBlockId(0,1), null);
    assert.equal(slime.event.noPass, true);
    const updates = queue.apply(win);
    assert.equal(queue.error, undefined);
    assert.equal(updates.redraw, true);
    sync.apply(false, updates);
    assert.equal(game.redraws, 2);
    assert.equal(heroes, 1);
    assert.equal(game.getBlock(0,0), null);
    assert.equal(slime.event.noPass, false);
    assert.equal(slime.event.animate, 7);
    assert.equal(game.getBlock(2,0).event.noPass, false);
    assert.equal(game.getBlock(2,0).event.data[0], '点事件');
    assert.equal(game.getBlock(2,0).event.doorInfo.keys.yellowKey, 3);
    assert.equal(game.getBlock(0,1).event.cannotIn[0], 'left');
    assert.equal(game.getBlockByNumber(1).event.cannotIn[0], 'left');
    assert.equal(game.getBlock(2,0,'B').event.doorInfo.keys.yellowKey, 3);
    assert.equal(game.material.icons.enemys.slime, 3);
    assert.equal(game.icons.allIconIds, undefined);
});

test('外部道具、怪物与公共事件修改传入试玩窗口，不覆盖剧情或重复应用', () => {
    const {game, win, core, sync} = setup(), queue = createProject();
    const {items,enemys} = core.material;
    game.items = {items:structuredClone(items)};
    game.enemys = {enemys:structuredClone(enemys)};
    game.material = structuredClone(core.material);
    game.material.enemys.slime.atk = 33;
    game.status.hero.flags.enemyInfo = {slime:{def:1}};
    const nextEnemy = core.material.enemys = {slime:{hp:17, atk:12, def:5, special:[2], extra:60}};
    const nextItem = core.material.items = {key:{cls:'tools',name:'新钥匙',useItemEvent:['开门']}};
    queue.enqueue({table:'enemys', before:enemys, after:nextEnemy});
    queue.enqueue({table:'items', before:items, after:nextItem});
    game.events = {commonEvent:{旧:['旧']}};
    queue.enqueue({table:'events',before:structuredClone(game.events),after:{commonEvent:{新:['剧情']}}});
    const updates = queue.apply(win);
    const firstEffect = game.material.items.key.useItemEvent;
    const firstSpecial = game.enemys.enemys.slime.special;
    sync.apply(false, updates);
    assert.equal(game.material.items.key.useItemEvent, firstEffect);
    assert.equal(game.enemys.enemys.slime.special, firstSpecial);
    assert.equal(queue.error, undefined);
    assert.equal(game.enemys.enemys.slime.atk, 12);
    assert.equal(game.material.enemys.slime.atk, 33);
    assert.equal(game.material.enemys.slime.def, 1);
    assert.equal(game.material.enemys.slime.hp, 17);
    assert.equal(game.material.enemys.slime.extra, 60);
    assert.ok(game.material.enemys.slime.special instanceof win.Array);
    assert.equal(game.material.items.key.name, '新钥匙');
    assert.ok(game.material.items.key.useItemEvent instanceof win.Array);
    assert.ok(game.events.commonEvent.新 instanceof win.Array);
    assert.equal(game.events.commonEvent.旧, undefined);
    assert.equal(sync.hasChanges(), false);
});
