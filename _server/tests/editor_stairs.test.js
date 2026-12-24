const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const read = name => fs.readFileSync(require.resolve('../' + name), 'utf8');

function setup(type = 'changeFloor_m') {
    const Blockly = {Events:{isEnabled:()=>true, recordUndo:true}};
    for (const name of ['FieldColour','FieldTextInput','FieldMultilineInput','WorkspaceSvg','Generator','BlockSvg','FieldDropdown'])
        Blockly[name] = class {};
    Blockly.FieldTextInput.prototype.doValueUpdate_ = function (value) { this.value_ = value; };
    const core = {floorIds:['MT1','MT2'], events:{}};
    const editor = {config:{get(){}},uivalues:{},pos:{x:1,y:1},currentFloorId:'MT2',uievent:{}};
    const api = vm.createContext({Blockly,editor,core,document:{getElementById:()=>({}),getElementsByClassName:()=>[]},
        XMLHttpRequest:class { open(){} send(){} },monaco:{KeyCode:{}},
        editor_monaco:{create:()=>({updateOptions(){},onDidChangeModelContent(){}}),bind(){}}});
    vm.runInContext(read('editor_blockly.js'),api);
    const adapter = api.editor_blockly();
    const data = {Floor_List_0:':before',IdString_0:'MTx',Stair_List_0:'upFloor',PosString_0:'',PosString_1:''};
    const block = {type,getFieldValue:name=>data[name],setFieldValue:(value,name)=>{data[name]=value;},
        isEnabled:()=>true,getInheritedDisabled:()=>false};
    const workspace = {getAllBlocks:()=>[block]};
    function input(name, text) {
        const field = Object.assign(new Blockly.FieldTextInput(),{name,sourceBlock_:block});
        field.doValueUpdate_(text);
        data[name] = field.value_;
    }
    return {adapter,input,data,block,editor,core,events:Blockly.Events,check:()=>adapter.checkBlockInput(workspace)};
}

for (const type of ['changeFloor_m','changeFloor_s']) {
    test(type+' 手填楼层和坐标只切换对应菜单，接受 0，保留之后手动选的相对目标',()=>{
        const {data,input,check}=setup(type);
        input('IdString_0','MT7');
        assert.equal(data.Floor_List_0,'floorId');
        assert.equal(data.Stair_List_0,'upFloor');
        input('PosString_0','0');
        assert.equal(data.Stair_List_0,'loc');
        assert.match(check(),/x 和 y/);
        input('PosString_1','5');
        assert.equal(check(),undefined);
        data.Floor_List_0=':next';
        data.Stair_List_0='downFloor';
        input('IntString_0','100');
        assert.equal(data.Floor_List_0,':next');
        assert.equal(data.Stair_List_0,'downFloor');
    });
}

test('地图、跳跃和图片积木不丢单边坐标，允许双空、0 及成对表达式',()=>{
    const {block,data,check}=setup('jump_s');
    assert.equal(check(),undefined);
    data.PosString_2='0';
    data.PosString_3='';
    assert.match(check(),/终点/);
    data.PosString_3='flag:y';
    assert.equal(check(),undefined);
    block.type='setBlock_s';
    data.EvalString_1='1,2';
    data.EvalString_2='3';
    assert.match(check(),/数量不一致/);
    data.EvalString_2='0,3';
    assert.equal(check(),undefined);
    block.type='moveImage_s';
    data.PosString_0='flag:x';
    assert.match(check(),/同时填写/);
    block.isEnabled=()=>false;
    assert.equal(check(),undefined);
});

test('加载积木、撤销、工具箱和无关积木不能触发楼梯模式切换',()=>{
    const {events,input,block,data}=setup();
    events.isEnabled=()=>false;
    input('IdString_0','MTx');
    events.isEnabled=()=>true;
    events.recordUndo=false;
    input('PosString_0','2');
    events.recordUndo=true;
    block.isInFlyout=true;
    input('IdString_0','MT8');
    block.isInFlyout=false;
    block.type='changePos_s';
    input('PosString_1','0');
    assert.equal(data.Floor_List_0,':before');
    assert.equal(data.Stair_List_0,'upFloor');
});

test('相对楼层从实际的目标楼梯开始选点，选中后保存指定楼层和坐标',()=>{
    const {adapter,core,editor,block,data,check}=setup();
    core.events._changeFloor_getInfo=(mode,stair)=>{
        assert.equal(mode,':before');
        assert.equal(stair,'upFloor');
        return {floorId:'MT1',heroLoc:{x:2,y:1}};
    };
    editor.uievent.selectPoint=(id,x,y,bigmap,done)=>{
        assert.deepEqual([id,x,y],['MT1',2,1]);
        done('MT1',0,5);
    };
    adapter.selectPoint(block,['PosString_0','PosString_1','IdString_0',true]);
    assert.deepEqual(data,{Floor_List_0:'floorId',IdString_0:'MT1',Stair_List_0:'loc',PosString_0:'0',PosString_1:'5'});
    data.IdString_0='MTx';
    assert.match(check(),/MTx/);
    core.floorIds.push('MTx');
    assert.equal(check(),undefined);
});

test('重画同一楼梯保留自定义传送，换向或新放置仍自动绑定',()=>{
    const custom={floorId:'MT7',loc:[0,5],time:0};
    const editor=Object.assign(new (class Editor {})(),{
        uifunctions:{},uivalues:{tileSize:[1,1],lastMoveE:{buttons:0}},
        dom:{euiCtx:{save(){},setTransform(){},clearRect(){},restore(){},canvas:{}}},
        map:[[{id:'downFloor'},0]],layerMod:'map',brushMod:'line',savePreMap(){},updateMap(){},
        currentFloorData:{changeFloor:{'0,0':custom}}
    });
    const api=vm.createContext({core:{tilesets:[]},selectBox:{isSelected:()=>true}});
    vm.runInContext(read('editor_mappanel.js'),api);
    api.editor_mappanel_wrapper(editor);
    editor.uifunctions.highlightSaveFloorButton=()=>{};
    function paint(id) {
        editor.info={id};
        editor.uivalues.stepPostfix=[{x:0,y:0},{x:1,y:0}];
        editor.uifunctions.map_onup({preventDefault(){},stopPropagation(){}});
    }
    paint('downFloor');
    assert.equal(editor.currentFloorData.changeFloor['0,0'],custom);
    assert.deepEqual({...editor.currentFloorData.changeFloor['1,0']},{floorId:':before',stair:'upFloor'});
    paint('upFloor');
    assert.deepEqual({...editor.currentFloorData.changeFloor['0,0']},{floorId:':next',stair:'downFloor'});
});
