const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = name => fs.readFileSync(require.resolve('../' + name), 'utf8');

// 和 editor_blockly.runOne 一样编译工程自己的语法。只替代 Blockly 的界面层，
// 保留真实字段顺序、缺省值、事件解析器和代码生成器。
const js = {statementToCode: (block, key) => block.fields[key] || ' '};
const api = vm.createContext({
    window:{}, core:{material:{items:{}, enemys:{}}},
    Blockly:{JavaScript:js, Blocks:{}, Extensions:{registerMixin(){}}}
});
vm.runInContext(read('blockly/Converter.bundle.min.js'),api);
vm.runInContext(read('MotaActionParser.js'),api);
const converter = new api.Converter().init();
converter.generBlocks(read('MotaAction.g4'));
converter.renderGrammerName();
converter.generMainFile();
vm.runInContext(converter.mainFile[5],api);

const {MotaActionFunctions:actions, MotaActionBlocks:blocks} = api;
actions.xmlText = (type,inputs=[],shadow,comment,collapsed,disabled) => ({type,inputs,collapsed,disabled});

function generate({type,inputs,collapsed,disabled}) {
    const rule = blocks[type], fields = {};
    rule.args.forEach((key,i) => {
        if (rule.argsType[i] === 'statement') {
            fields[key] = inputs[i] && generate(inputs[i]);
            return;
        }
        const value = inputs[i] ?? rule.fieldDefault(key);
        const kind = blocks[rule.argsGrammarName[i]].type;
        fields[key] = kind === 'field_checkbox' ? (value ? 'TRUE' : 'FALSE') :
            kind === 'field_number' ? Number(value) : String(value ?? '');
    });
    const code = js[type]({fields, getFieldValue:k=>fields[k],
        isCollapsed:()=>!!collapsed, isEnabled:()=>!disabled});
    const next = inputs[rule.args.length];
    return next ? code + generate(next) : code;
}

// 跨窗口的 Array 不能通过样板的 instanceof 检查。structuredClone 也保留数组空位，
// 避免 JSON.stringify 把误生成的稀疏数组转成 null 后掩盖问题。
const decode = node => structuredClone(vm.runInContext('[' + generate(node) + ']',api)[0]);
const parseJSON = vm.runInContext('JSON.parse',api);

test('中文替换不改写 JS 属性和字符串，脚本中的换行、字面量和正则分别保留', () => {
    const body = "var o = {item: false, flag: 1};\nvar t = 'item:yellowKey\\n';\nvar ok = /\\d+/.test('3');";
    assert.equal(actions.scriptFromField(actions.scriptToField(body)),body);
    const event = {type:'function',function:'function(){\n'+body+'\n}'};
    const original = actions.workspace;
    api.Blockly.Xml = {textToDom:()=>null,domToWorkspace(){}};
    actions.workspace = ()=>({clear(){}});
    try {
        actions.parse([event],'common');
        assert.deepEqual(decode(api.xml_text),[event]);
    } finally {
        actions.workspace=original;
        delete api.Blockly.Xml;
    }
});

test('展开条件保留括号和非运算的作用范围，0 和 false 也能回读', () => {
    const parse = expression => actions.actionParser.expandEvalBlock([expression]);
    const unary = parse('!flag:a&amp;&amp;flag:b');
    assert.equal(unary.type,'expression_arithmetic_0');
    assert.equal(unary.inputs[0].type,'negate_e');
    assert.equal(unary.inputs[1],'&amp;&amp;');
    assert.equal(parse('!(flag:a&amp;&amp;flag:b)').type,'negate_e');
    const both = parse('(flag:a&gt;0)&amp;&amp;(flag:b&lt;5)');
    assert.equal(both.inputs[1],'&amp;&amp;');
    assert.equal(both.inputs[0].inputs[1],'&gt;');
    assert.equal(both.inputs[2].inputs[1],'&lt;');
    assert.equal(parse('flag:x=="A&amp;&amp;B"').type,'evalString_e');
    assert.equal(parse("core.hasEquip('sword1')&amp;&amp;core.hasEquip('shield1')").type,'evalString_e');
    assert.equal(parse(false).inputs[0],false);
    assert.equal(parse(0).inputs[0],'0');
});

test('同名道具和怪物保留各自 ID，重新打开时按当前名称更新映射', () => {
    const {items,enemys} = api.core.material;
    items.centerFly = {name:'瞬移'};
    items.centerFly3 = {name:'瞬移'};
    enemys.a = {name:'卫兵'};
    enemys.b = {name:'卫兵'};
    try {
        actions.refreshNames();
        for (const id of ['centerFly','centerFly3','a','b']) {
            assert.equal(actions.replaceToName_token(id),id);
            assert.equal(actions.replaceFromName_token(actions.replaceToName_token(id)),id);
        }
        const text='item:centerFly+item:centerFly3+enemy:a:atk+enemy:b:atk';
        assert.equal(actions.replaceFromName(actions.replaceToName(text)),text);
        items.centerFly3.name='高级瞬移';
        actions.refreshNames();
        assert.equal(actions.replaceToName_token('centerFly3'),'高级瞬移');
        assert.equal(actions.replaceFromName_token('瞬移'),'centerFly');
    } finally {
        delete items.centerFly;
        delete items.centerFly3;
        delete enemys.a;
        delete enemys.b;
        actions.refreshNames();
    }
});

function reopen(data, entry) {
    const value = parseJSON(JSON.stringify(entry ? data : [data]));
    const parser = actions.actionParser;
    const node = entry ? parser.parse(value,entry) : parser.parseList(value);
    assert.ok(node, '缺失积木 ' + JSON.stringify(data));
    return decode(node);
}

test('确认框的「不计入录像」和「默认选中」独立保存，更新状态栏保留不检查自动事件', () => {
    for (const key of ['norecord','default']) {
        const action = {type:'confirm',text:'继续吗？',[key]:true,yes:['继续'],no:['返回']};
        assert.deepEqual(reopen(action),action);
    }
    const update = {type:'update',doNotCheckAutoEvents:true};
    assert.deepEqual(reopen(update),update);
});

test('对话只有不等待时保留 async，单独输入宽度时用原点补齐对话位置', () => {
    const text = {type:'text',text:'继续',async:true};
    assert.deepEqual(reopen(text),text);
    for (const type of ['text_1_s','text_2_s']) {
        const inputs = ['','','','','','260',0,false,'继续'];
        if (type === 'text_2_s') inputs.push(actions.xmlText('textDrawing',['bg.png','null','1','2']));
        const action = decode(actions.xmlText(type,inputs));
        assert.deepEqual(action.pos,[0,0,260]);
        assert.deepEqual(reopen(action),action);
    }
});

test('清空可选时长、次数、淡入、层级和椭圆旋转角后不再套用新建积木默认值', () => {
    const color = [255,0,0,1], steps = ['up:2'];
    for (const action of [
        {type:'screenFlash',color,time:0}, {type:'setVolume',value:60},
        {type:'setCurtain'}, {type:'setCurtain',color}, {type:'move',steps},
        {type:'generateMove',id:'yellowDoor',steps,keep:false},
        {type:'jump'}, {type:'jump',dxy:[0,2]}, {type:'jumpHero'}, {type:'jumpHero',dxy:[1,0]},
        {type:'fillEllipse',x:1,y:2,a:3,b:4}, {type:'strokeEllipse',x:1,y:2,a:3,b:4}
    ]) assert.deepEqual(reopen(action),action,JSON.stringify(action));
});

test('行距和编号为零时保留显式值，旧版自定义动作不被吞掉', () => {
    for (const action of [
        {type:'scrollText',text:'一行',lineHeight:0,time:10},
        {type:'showTextImage',text:'一行',code:1,loc:[0,0],lineHeight:0,opacity:1,time:0},
        {type:'animateImage',code:1,extra:'保留'},
        {type:'drawSelector',code:0}
    ]) assert.deepEqual(reopen(action),action);
    assert.deepEqual(reopen({type:'clearTextBox',code:0}),{type:'clearTextBox',code:[0]});
});

test('插入事件省略坐标表示当前点，和指定原点区分', () => {
    const action = {type:'insert',floorId:'MT1',which:'afterBattle'};
    assert.deepEqual(reopen(action),action);
    assert.deepEqual(reopen({...action,loc:[0,0]}),{...action,loc:[0,0]});
});

test('裁剪显示图片保留独立的宽和高，不生成稀疏数组', () => {
    const sizes = [[],[32],[null,64],[32,64]];
    for (const crop of sizes) for (const output of sizes) {
        const action = {type:'showImage',code:1,image:'bg.png',sloc:[0,1,...crop],
            loc:[2,3,...output],opacity:0,time:0};
        assert.deepEqual(reopen(action),action);
    }
});

test('门信息保留普通和不消耗钥匙各自的数量、零时长及缺省的开关门音效', () => {
    const door = {time:0, keys:{yellowKey:2,'yellowKey:o':4,'customKey:o':3}};
    assert.deepEqual(reopen(door,'doorInfo'),door);
});
