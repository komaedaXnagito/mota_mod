const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const acorn = require('../thirdparty/acorn8.js');
const context = vm.createContext({touched:0});
const merge = vm.runInContext(fs.readFileSync(require.resolve('../editor_merge.js'), 'utf8') +
    '\nmergeWorkshopFile', context);
const data = obj => 'var a = ' + JSON.stringify(obj);
const floor = obj => 'main.floors.MT1 = ' + JSON.stringify(obj);
const value = text => JSON.parse(text.slice(text.indexOf('=') + 1));
const patchFloor = (base, local, disk, options) =>
    merge('project/floors/MT1.js', floor(base), floor(local), floor(disk), acorn, options);

test('异页修改同一条怪物的不同属性，保留磁盘注释、尾逗号、缩进、引号和 BOM', () => {
    const before = data({slime:{atk:1, def:2, name:'史莱姆'}});
    const ours = data({slime:{atk:5, def:2, name:'史莱姆'}});
    const disk = "\uFEFF// 说明\r\nvar a={slime: {\r\n\tatk: 1 /* 攻击 */, def: 9, name: '史莱姆',\r\n}};\r\n";
    const result = merge('project/enemys.js', before, ours, disk, acorn);
    assert.equal(result.conflicts.length, 0);
    assert.equal(result.text, disk.replace('atk: 1', 'atk: 5'));
    assert.equal(result.external, true);
    const clean = merge('project/enemys.js', before, ours, disk.replace('def: 9','def: 2'), acorn);
    assert.equal(clean.external, false);
    assert.equal(merge('project/enemys.js', before, before, disk, acorn).text, disk);
    assert.equal(merge('project/enemys.js', before, ours, result.text, acorn).text, result.text);
});

test('字段新增和删除保留其他页的增改，包含同时添加空对象的情形', () => {
    const base = {a:{one:1, two:2}, b:0};
    const ours = {a:{one:1, three:3}, extra:{aa:true}};
    const disk = {a:{one:5, two:2}, b:0, extra:{bb:'外部'}, another:[1]};
    const result = merge('project/data.js', data(base), data(ours), data(disk), acorn);
    assert.deepEqual(value(result.text), {a:{one:5, three:3}, extra:{aa:true, bb:'外部'}, another:[1]});
    assert.equal(result.conflicts.length, 0);
});

test('删除末尾、连续字段或全部同名定义，不破坏注释中的逗号', () => {
    const before = data({first:1, second:3, last:4});
    const disk = 'var a={first:1 /* , */, second:2, second:3, // ,\nlast:4}';
    const r = merge('project/items.js', before, data({first:1}), disk, acorn);
    assert.match(r.text, /first:1 \/\* , \*\//);
    assert.doesNotMatch(r.text, /second|last/);
    assert.equal(r.external, false);
    assert.deepEqual(value(merge('project/data.js', before, data({first:1}), before, acorn).text), {first:1});
    assert.deepEqual(value(merge('project/data.js', before, data({}), before, acorn).text), {});
    assert.equal(merge('project/items.js', before, data({first:1, second:9, last:4}), disk, acorn).text,
        disk.replace('second:3', 'second:9'));
});

test('删除与修改冲突显示原文。明确采用本页后只覆盖冲突项，磁盘其他增改继续保留', () => {
    const args = ['project/data.js', data({hero:{hp:10, atk:1, def:3}, a:5, b:2}),
        data({hero:{hp:20, atk:7, def:3}, b:4}), 'var a={"hero":{"hp":30,"atk":1,"def":9},"a":7,"c":6}', acorn];
    const r = merge(...args);
    assert.equal(r.text, args[3]);
    assert.deepEqual([...r.conflicts], ['hero.hp','a','b']);
    assert.deepEqual(JSON.parse(JSON.stringify(r.details)), [
        {path:'hero.hp',local:'20',disk:'30'},
        {path:'a',local:'已删除',disk:'7'},
        {path:'b',local:'4',disk:'已删除'}
    ]);
    assert.equal(r.canResolve, true);
    const resolved = merge(...args, {useLocal:true});
    assert.equal(resolved.conflicts.length, 0);
    assert.deepEqual(value(resolved.text), {hero:{hp:20, atk:7, def:9}, b:4, c:6});
});

test('普通数组和每个公共事件独立提交，禁止拼接同一事件内部的两份编辑', () => {
    const base = {commonEvent:{商店:{text:'旧', action:[1]}, 开门:['原']}, ids:[1,2]};
    const ours = {commonEvent:{商店:{text:'新', action:[1]}, 开门:['原']}, ids:[3,2]};
    const disk = {commonEvent:{商店:{text:'旧', action:[2]}, 开门:['外部']}, ids:[1,4]};
    const args = ['project/events.js', data(base), data(ours), data(disk), acorn];
    assert.deepEqual([...merge(...args).conflicts], ['commonEvent.商店', 'ids']);
    assert.deepEqual(value(merge(...args,{useLocal:true}).text),
        {commonEvent:{商店:{text:'新', action:[1]}, 开门:['外部']}, ids:[3,2]});
});

test('插件按项合并，函数原文仅忽略 CRLF，不执行任何工程命令', () => {
    const base = 'var a = {"预览":function () {\n touched++;\n}, "其他": async () => 1, "配置":{a:1,b:2}}';
    const local = base.replace('touched++','touched += 2');
    const disk = base.replace('=> 1','=> 7').replace(/\n/g,'\r\n');
    const r = merge('project/plugins.js', base, local, disk, acorn);
    assert.equal(context.touched, 0);
    assert.equal(r.text, disk.replace('touched++','touched += 2'));
    const change = disk.replace('touched++','touched += 3').replace('b:2','b:9');
    const both = merge('project/plugins.js', base, local.replace('a:1','a:5'), change, acorn);
    assert.deepEqual([...both.conflicts], ['预览','配置']);
    assert.equal(both.details[0].disk, 'function () {\r\n touched += 3;\r\n}');
    assert.equal(both.text, change);
    const scripts = merge('project/functions.js', base, local.replace('a:1','a:5'), change, acorn, {useLocal:true});
    assert.equal(scripts.text, change.replace('touched += 3','touched += 2').replace('a:1','a:5'));
});

test('插件表之外的独立辅助函数保留原文，合并和冲突处理只针对插件表', () => {
    const path = 'project/plugins.js';
    const before = 'var plugins_abc = {init:function () { setup(); }, next:null};';
    const local = before.replace('setup();', 'setup(2);');
    const prefix = '\uFEFF/* 背景视频 */\r\nvar setup = function (n) {\r\n  touched++; return n ?? 0;\r\n};\r\n';
    const suffix = '\r\n// 保留辅助代码\r\nvar resize = function (obj) { return obj?.x; };\r\n';
    const original = prefix + before + suffix;
    const saved = merge(path,before,local,original,acorn);
    assert.equal(saved.text, prefix + local + suffix);
    assert.equal(saved.external, false);
    const disk = original.replace('next:null','next:() => resize({x:1})');
    const combined = merge(path,before,local,disk,acorn);
    assert.equal(combined.text, disk.replace('setup();','setup(2);'));
    assert.equal(combined.external, true);
    const conflict = disk.replace('setup();','setup(3);');
    const result = merge(path,before,local,conflict,acorn);
    assert.deepEqual([...result.conflicts], ['init']);
    assert.equal(result.text,conflict);
    assert.equal(merge(path,before,local,conflict,acorn,{useLocal:true}).text, combined.text);
    assert.equal(context.touched,0);
});

test('插件辅助函数兼容仅用于磁盘版本，拒绝重复声明、动态语句和非插件文件', () => {
    const path = 'project/plugins.js', base = 'var p={x:1};', local = 'var p={x:2};';
    const helper = 'var f=function () { touched++; };';
    for (const disk of [
        helper + helper + base, helper + base + base, helper + base + 'var p=function(){};',
        helper + 'var q={x:3};', helper + 'var g=function(){};', base + 'p={x:3};',
        'var f=(function(){ touched++; })();' + base, base + 'touched++;',
        'var f=function(){}, g=function(){};' + base, base + 'var other={};',
        base + 'const f=function(){};', base + 'var f=async function(){};'
    ]) assert.throws(() => merge(path,base,local,disk,acorn,{useLocal:true}), /无法安全合并/);
    assert.throws(() => merge(path,helper+base,local,base,acorn), /无法安全合并/);
    assert.throws(() => merge(path,base,helper+local,base,acorn), /无法安全合并/);
    assert.throws(() => merge('project/functions.js',base,local,helper+base,acorn), /无法安全合并/);
    assert.equal(context.touched,0);
});

test('异步及生成器简写方法也按整个函数比较，保留其他插件的外部修改', () => {
    const base = 'var p = {init() {return 1}, start:()=>true}';
    const local = base.replace('init()', 'async init()');
    const disk = base.replace('true', 'false');
    assert.equal(merge('project/plugins.js',base,local,disk,acorn).text, local.replace('true','false'));
    const both = merge('project/plugins.js',base,local,disk.replace('init()', '*init()'),acorn);
    assert.deepEqual([...both.conflicts], ['init']);
    assert.match(both.details[0].local,/^async init/);
});

test('按坐标合并主图层、背景和前景，事件独立。空图层与全 0 等价', () => {
    const base = {width:3,height:2,map:[[1,2,3],[4,5,6]],bgmap:[],fgmap:[],events:{}};
    const local = {...base,map:[[1,2,3],[4,8,6]],bgmap:[[1,0,0],[0,0,0]],events:{'0,1':['左']}};
    const disk = {...base,map:[[7,2,3],[4,5,6]],bgmap:[[0,2,0],[0,0,0]],fgmap:[[0,0,0],[0,0,8]],events:{'2,1':['右']}};
    const r = patchFloor(base,local,disk);
    assert.equal(r.conflicts.length, 0);
    assert.deepEqual(value(r.text), {...disk,map:[[7,2,3],[4,8,6]],bgmap:[[1,2,0],[0,0,0]],events:{'2,1':['右'],'0,1':['左']}});
    const expanded = {...base, fgmap:[[0,0,0],[0,0,0]]};
    assert.equal(patchFloor(base,local,expanded).external, false);
    assert.equal(patchFloor(base,expanded,disk).text, floor(disk));
});

test('主图层同格冲突采用 x,y 坐标，覆盖时保留其他格子与注释', () => {
    const base = {map:[[0,1,2],[3,4,5]], events:{'2,0':['旧']}};
    const ours = {map:[[0,1,3],[3,4,6]], events:{'2,0':['本地']}};
    const other = {map:[[0,7,9],[3,4,5]], events:{'2,0':['磁盘']}};
    const r = patchFloor(base,ours,other);
    assert.deepEqual([...r.conflicts], ['map[2,0]', 'events[2,0]']);
    assert.equal(r.details[0].local, '3');
    assert.equal(r.details[0].disk, '9');
    const disk = floor(other).replace('[0,7,9]', '[ 0, /*值*/ 7, 9 ]');
    const resolved = merge('project/floors/MT1.js', floor(base), floor(ours), disk, acorn, {useLocal:true});
    assert.equal(resolved.text, disk.replace('7, 9','7, 3').replace('4,5','4,6').replace('磁盘','本地'));
});

test('同一落点不能合并出 loc 和 stair 两种目标，独立修改动画时间仍可合并', () => {
    const make = target => ({map:[[88]],changeFloor:{'0,0':{floorId:'MT1',...target}}});
    const base = make({}), local = make({loc:[0,5]}), disk = make({stair:'upFloor'});
    assert.deepEqual([...patchFloor(base,local,disk).conflicts],['changeFloor[0,0]']);
    assert.deepEqual(value(patchFloor(base,local,disk,{useLocal:true}).text),local);
    assert.deepEqual(value(patchFloor(base,local,make({time:0})).text),make({loc:[0,5],time:0}));
});

test('另一页清空背景后继续添加新图块，不能复活已删除的图块', () => {
    const base = {map:[[1,2]],bgmap:[[1,0]]}, local = {...base,bgmap:[[1,3]]}, disk = {...base,bgmap:[]};
    assert.deepEqual(value(patchFloor(base,local,disk).text).bgmap, [[0,3]]);
    assert.deepEqual(value(patchFloor(base,disk,local).text).bgmap, [[0,3]]);
});

test('改动楼层尺寸遇到其他修改时禁止强制合并，尺寸单边变化允许保存', () => {
    const base = {width:2,height:1,map:[[1,2]]};
    const local = {...base,width:3,map:[[1,2,3]]};
    for (const options of [{}, {useLocal:true}]) {
        const r = patchFloor(base,local,{...base,title:'改名'},options);
        assert.equal(r.canResolve,false);
        assert.ok(r.conflicts.length > 0);
    }
    assert.deepEqual(value(patchFloor(base,local,base).text),local);
});

test('老楼层默认字段不会导致误报，扩展空地图也要写入正确的尺寸与网格', () => {
    const disk = {map:[[0,0]]};
    const base = {...disk, width:2, height:1, bgmap:[], beforeBattle:{}, autoEvent:{}, cannotMoveIn:{}};
    const local = {...base, width:3, map:[[0,0,0]], beforeBattle:{'1,0':['新增']}};
    const r = patchFloor(base,local,disk);
    assert.equal(r.external, false);
    assert.equal(r.conflicts.length, 0);
    assert.deepEqual(value(r.text), {width:3,height:1,map:local.map,beforeBattle:local.beforeBattle});
    assert.equal(patchFloor(base,local,{...disk,map:[[1,0]]}).canResolve,false);
});

test('自动事件面板自动补齐的空槽与缺省等价，新增和编辑事件仍生效', () => {
    const slot = {condition:'flag:a',data:['触发']};
    const base = {map:[[1,2]],autoEvent:{'0,0':{0:slot}}};
    const opened = {map:[[1,2]],autoEvent:{'0,0':{0:slot,1:null},'1,0':{0:null,1:null}}};
    assert.equal(patchFloor(base,opened,base).text, floor(base));
    const changed = structuredClone(opened);
    changed.autoEvent['0,0'][0].data = ['修改'];
    changed.autoEvent['1,0'][0] = slot;
    const result = patchFloor(opened,changed,base);
    assert.equal(result.external,false);
    assert.equal(result.conflicts.length,0);
    assert.deepEqual(value(result.text).autoEvent['0,0'][0].data, ['修改']);
    assert.deepEqual(value(result.text).autoEvent['1,0'][0], slot);
});

test('同时改动楼层顺序或增删楼层时禁止整项覆盖，其他全塔字段仍能独立合并', () => {
    const source = (floorIds, title = '旧') => data({main:{floorIds},firstData:{title}});
    const before = source(['A','B']), local = source(['B','A']), disk = source(['A','B','C']);
    for (const options of [{}, {useLocal:true}]) {
        const result = merge('project/data.js',before,local,disk,acorn,options);
        assert.equal(result.text,disk);
        assert.deepEqual([...result.conflicts], ['main.floorIds']);
        assert.equal(result.canResolve,false);
    }
    const result = merge('project/data.js',before,source(['A','B'],'新'),disk,acorn);
    assert.equal(result.text,source(['A','B','C'],'新'));
});

test('单边改格保留原行排版，冲突时按源码显示数字字面量', () => {
    const before = floor({map:[[1,2]]}), local = floor({map:[[1,3]]});
    const disk = 'main.floors.MT1 = {map:[[  1, /* 行内说明 */  2 ]]}';
    const r = merge('project/floors/MT1.js',before,local,disk,acorn);
    assert.equal(r.text,disk.replace('2 ]','3 ]'));
    const changed = merge('project/floors/MT1.js',before,local,disk.replace('2 ]','0xF ]'),acorn);
    assert.equal(changed.details[0].disk,'0xF');
});

test('危险或无法识别的表达式、额外语句、入口变化均阻止写入', () => {
    for (const source of ['var a={x:touched++}', 'var a={...o}', 'var a={get a(){return 1}}',
        'var a={x:1};touched++', 'var a={x:[1,,3]}', 'var b={x:2}', 'var a={', 'var a={__proto__:{}}'])
        assert.throws(() => merge('project/data.js',data({x:1}),data({x:2}),source,acorn), /无法安全合并/);
    assert.equal(context.touched, 0);
});
