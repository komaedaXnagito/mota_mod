const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../editor_resize_data.js'), 'utf8');
const plan = vm.runInThisContext('(() => {\n' + source + '\nreturn planWorkshopResize; })()');

function example() {
    return {
        floorId:'A', width:3, height:2, title:'测试',
        map:[[1,2,3],[4,5,6]], bgmap:[], fgmap:[[0,0,0],[12,0,13]],
        bg2map:[[0,1,0],[2,0,0]], fg2map:[], extraMap:[[0,0,17],[0,0,0]],
        events:{'0,0':[{type:'setBlock',loc:[0,1]}]}, autoEvent:{'1,0':{0:null,1:null}},
        cannotMove:{'2,1':['up']}, custom:{'2,0':{id:'特殊'}, note:'注释'},
        upFloor:[0,0], downFloor:[2,1], flyPoint:[1,1],
        images:[{name:'sprite.png',x:7,y:4,sx:40,sy:15},{name:'repeat.png',repeat:true,x:0,y:0}],
        story:{note:'不变',array:[{x:2,y:1}]}
    };
}

test('扩图会平移所有图层、坐标和贴图，保留脚本内容和原始对象', () => {
    const old = example(), original = structuredClone(old);
    const result = plan(old,{width:6,height:4,dx:2,dy:1,layerNames:['map','extraMap'],
        locationFields:['custom'],spawn:{x:0,y:1,direction:'up'}});
    const {floor} = result;
    assert.equal(floor.width,6);
    assert.equal(floor.height,4);
    assert.deepEqual(floor.map,[[0,0,0,0,0,0],[0,0,1,2,3,0],[0,0,4,5,6,0],[0,0,0,0,0,0]]);
    assert.deepEqual(floor.bgmap,[]);
    assert.deepEqual(floor.fg2map,[]);
    assert.equal(floor.fgmap[2][4],13);
    assert.equal(floor.bg2map[2][2],2);
    assert.equal(floor.extraMap[1][4],17);
    assert.deepEqual(floor.upFloor,[2,1]);
    assert.deepEqual(floor.downFloor,[4,2]);
    assert.deepEqual(floor.flyPoint,[3,2]);
    assert.deepEqual(floor.cannotMove,{'4,2':['up']});
    assert.deepEqual(floor.custom,{'4,1':{id:'特殊'},note:'注释'});
    assert.deepEqual(floor.events,{'2,1':[{type:'setBlock',loc:[0,1]}]});
    assert.deepEqual(floor.images[0],{name:'sprite.png',x:71,y:36,sx:40,sy:15});
    assert.deepEqual(floor.images[1],original.images[1]);
    assert.deepEqual(result.spawn,{x:2,y:2,direction:'up'});
    assert.equal(result.spawnClipped,false);
    assert.equal(result.lostTiles,0);
    assert.equal(result.lostEvents,0);
    floor.map[0][0] = 9;
    assert.equal(floor.map[3][0],0);
    floor.events['2,1'][0].loc[0] = 20;
    floor.story.array[0].x = 9;
    assert.deepEqual(old,original);
});

test('缩窄并增高时逐层统计图块，只统计真实事件、自动事件页与通行限制', () => {
    const old = example();
    old.autoEvent = {'0,0':{0:null,1:null},'0,1':{0:{condition:'true'},1:null,2:{condition:'false'}}};
    old.afterBattle = {'0,0':[], '1,0':['战后']};
    old.beforeBattle = {'0,0':['战前']};
    old.cannotMoveIn = {'0,1':['left']};
    old.afterOpenDoor = {'2,1':['开门']};
    old.afterGetItem = {'0,0':['道具']};
    old.images.push({name:'start.png'});
    const {floor,lostTiles,lostEvents,lostPoints,spawn,spawnClipped} =
        plan(old,{minSize:2,width:2,height:3,dx:-1,dy:1,spawn:{x:0,y:0}});
    assert.deepEqual(floor.map,[[0,0],[2,3],[5,6]]);
    assert.equal(lostTiles,4);
    assert.equal(lostEvents,6);
    assert.deepEqual(lostPoints,['upFloor']);
    assert.ok(!Object.hasOwn(floor,'upFloor'));
    assert.deepEqual(floor.flyPoint,[0,2]);
    assert.deepEqual(floor.afterBattle,{'0,1':['战后']});
    assert.deepEqual(floor.afterOpenDoor,{'1,2':['开门']});
    assert.deepEqual(floor.autoEvent,{});
    assert.deepEqual(floor.images[2],{name:'start.png',x:-32,y:32});
    assert.equal(spawnClipped,true);
    assert.deepEqual(spawn,{x:0,y:1});
});

test('只调整保留起点的本层固定传送目标，裁掉的传送目标移至边界并报告', () => {
    const old = {floorId:'F',width:4,height:3,map:[],changeFloor:{
        '0,0':{loc:[3,2]},
        '1,0':{floorId:':now',loc:[1,1],time:0},
        '2,0':{floorId:'F',loc:[0,1]},
        '3,0':{loc:[2,0]},
        '1,1':{floorId:':next',loc:[3,2]},
        '2,1':{floorId:'B',loc:[0,0]},
        '3,1':{floorId:'F',loc:['flag:x',2]},
        '1,2':{stair:'upFloor'}
    }};
    const {floor,clippedDestinations,lostEvents,spawn} = plan(old,{width:3,height:4,minSize:1,dx:-1,dy:1});
    assert.equal(lostEvents,1);
    assert.deepEqual(clippedDestinations,['2,0']);
    assert.equal(spawn,null);
    assert.deepEqual(floor.changeFloor,{
        '0,1':{floorId:':now',loc:[0,2],time:0}, '1,1':{floorId:'F',loc:[0,2]},
        '2,1':{loc:[1,1]}, '0,2':{floorId:':next',loc:[3,2]},
        '1,2':{floorId:'B',loc:[0,0]}, '2,2':{floorId:'F',loc:['flag:x',2]}, '0,3':{stair:'upFloor'}
    });
});

test('未指定偏移时固定左上角，兼容旧工程小地图和超大地图', () => {
    const old = {width:150,height:11,map:Array.from({length:11},()=>Array(150).fill(0))};
    old.map[10][149] = 1;
    const same = plan(old,{width:150,height:11});
    assert.deepEqual(same.floor,old);
    const changed = plan(old,{width:141,height:12});
    assert.equal(changed.lostTiles,1);
    assert.equal(changed.floor.map.length,12);
    assert.equal(changed.floor.map[0].length,141);
    assert.throws(()=>plan(old,{width:151,height:13}),/宽度/);
    assert.throws(()=>plan(old,{width:130,height:10}),/高度/);
});

test('拒绝非法尺寸、超出扩缩范围的偏移和无效图块编号', () => {
    for (const width of [NaN,Infinity,0,'15',false,13.1,129,Number.MAX_SAFE_INTEGER])
        assert.throws(()=>plan(example(),{width,height:13}),/宽度/);
    for (const dx of [-1,2,0.5,NaN,'1'])
        assert.throws(()=>plan(example(),{width:4,height:2,dx}),/偏移/);
    for (const dy of [-2,1]) assert.throws(()=>plan(example(),{minSize:1,width:3,height:1,dy}),/偏移/);
    const old = example();
    old.map[0][1] = {idnum:1};
    assert.throws(()=>plan(old,{width:5,height:5}),/编号无效/);
});
