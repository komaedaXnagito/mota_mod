const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const acorn = require('../thirdparty/acorn8.js');
const scripts = ['editor_merge','editor_script_reload','editor_table_reload','editor_project_saves']
    .map(name => fs.readFileSync(require.resolve('../' + name + '.js'),'utf8')).join('\n');
const pathOf = name => 'project/' + name + '.js';
const clone = json => JSON.parse(JSON.stringify(json));

// 和样板一样让事件、怪物等表保留原始引用，函数表由单独的编辑器源码索引保存。
function setup() {
    const changes = [], refreshed = [], drafts = new Set();
    const api = vm.createContext({workshopAcorn:acorn});
    vm.runInContext(scripts, api);
    vm.runInContext([
        'window=this; var editor={file:{},game:{}};',
        'var core={floorIds:[], clone:v=>JSON.parse(JSON.stringify(v)), same:(a,b)=>JSON.stringify(a)===JSON.stringify(b),',
        'material:{images:{items:{height:64}}},plugin:{}};',
        'var data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d={main:{floorIds:["A"]}, firstData:{title:"塔"},values:{redGem:1},flags:{enableNegativeDamage:false}};',
        'var enemys_fcae963b_31c9_42b4_b48c_bb48d09f3f80={green:{id:"green",hp:10,atk:2,def:1}};',
        'var items_296f5d02_12fd_4166_a7c1_b5e830c9ee3a={key:{id:"key",cls:"items",itemEffect:"hp += 1"}};',
        'var icons_4665ee12_3a1f_44a4_bea3_0fccba634dc1={items:{key:0}};',
        'var maps_90f36752_8815_4be8_b32b_d7fad1d0542e={1:{id:"wall",cls:"terrains",noPass:true}};',
        'var events_c12a15a8_c380_4b28_8144_256cba95f760={commonEvent:{shop:["旧"]}};',
        'var functions_d6ad677b_427a_4623_b50f_a445a3b0ef8a={events:{win:function () { return 1; }}};',
        'var plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1={tool:function () { this.count = function (x) { return x+1; }; }};',
        'plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1.tool.call(core.plugin);',
        'editor.file.functionsJSON=JSON.stringify({events:{win:"func"}});',
        'editor.file.functionsMap={func:String(functions_d6ad677b_427a_4623_b50f_a445a3b0ef8a.events.win)};',
        'editor.file.pluginsObj={tool:"pl"};editor.file.pluginsMap={pl:String(plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1.tool)};',
        'core.events={eventdata:functions_d6ad677b_427a_4623_b50f_a445a3b0ef8a.events,commonEvent:events_c12a15a8_c380_4b28_8144_256cba95f760.commonEvent};',
        'core.enemys={enemys:enemys_fcae963b_31c9_42b4_b48c_bb48d09f3f80,getEnemys(){return core.clone(this.enemys)}};',
        'core.items={items:items_296f5d02_12fd_4166_a7c1_b5e830c9ee3a,getItems(){return core.clone(this.items)}};',
        'core.data=core.clone(data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d); Object.assign(core,core.clone(core.data));'
    ].join('\n'), api);
    const saves = api.workshopProjectVersions(api.editor,api.core,api);
    const reload = api.createWorkshopTableReload({
        saves,play:{projectChanged:change=>changes.push(change)},refresh:key=>refreshed.push(key),
        hasDraft:(panel,key)=>drafts.has(key)
    });
    const data = name => api[saves.variables[name]];
    const source = name => saves.baselines.get(pathOf(name));
    const edit = (name,from,to) => {
        assert.ok(source(name).includes(from),from);
        return reload(name,pathOf(name),source(name).replace(from,to));
    };
    return {api,core:api.core,changes,refreshed,drafts,saves,data,source,edit,reload};
}

test('初次核对和只修改排版不会触发更新；怪物属性保留编辑中的字段及运行时 id', () => {
    const {core,edit,source,reload,saves,changes} = setup();
    for (const key in saves.variables) reload(key,pathOf(key),source(key)+'\n// 注释');
    assert.equal(changes.length,0);
    const enemy = core.enemys.enemys.green;
    enemy.def = 12;
    edit('enemys','"atk":2','"atk":20');
    assert.equal(core.material.enemys.green.atk,20);
    assert.equal(core.enemys.enemys.green,enemy);
    assert.deepEqual(clone(enemy),{id:'green',hp:10,atk:20,def:12});
    assert.match(source('enemys'), /"def":1/);
    assert.equal(changes[0].before.green.def,12);
    assert.equal(changes[0].after.green.def,12);
    assert.throws(()=>edit('enemys','"def":1','"def":42'),/同时被修改/);
    assert.equal(enemy.def,12);
    assert.equal(changes.length,1);
});

test('道具效果只验证语法且不执行，图标、图块和公共事件同步，删除草稿条目须暂停', () => {
    const {api,core,edit,data,drafts,changes} = setup();
    edit('items','hp += 1','touched = true');
    assert.equal(core.material.items.key.itemEffect,'touched = true');
    assert.equal(api.touched,undefined);
    edit('maps','true','false');
    edit('icons','"key":0','"key":1');
    edit('events','"旧"','"外部"');
    assert.equal(data('maps')[1].noPass,false);
    assert.equal(data('icons').items.key,1);
    assert.equal(core.events.commonEvent.shop[0],'外部');
    drafts.add('shop');
    assert.throws(()=>edit('events','"shop":["外部"]',''),/草稿/);
    assert.deepEqual(changes.map(change=>change.table),['items','maps','icons','events']);
});

test('data 只接收可立即更新的数值和开关，未应用的结构变化仍能被保存保护发现', () => {
    const {core,changes,source,reload,saves,api} = setup();
    const path=pathOf('data'), original=source('data');
    const text=original.replace('["A"]','["A","B"]').replace('"redGem":1','"redGem":7').replace('false','true');
    assert.match(reload('data',path,text).reason,/main/);
    assert.equal(core.values.redGem,7);
    assert.equal(core.data.flags.enableNegativeDamage,true);
    assert.deepEqual(clone(changes[0].after),{values:{redGem:7},flags:{enableNegativeDamage:true}});
    assert.ok(source('data').includes('["A"]'));
    const saved=api.mergeWorkshopFile(path,source('data'),saves.tableText('data').replace('"redGem":7','"redGem":8'),text,acorn);
    assert.ok(saved.text.includes('["A","B"]'));
    assert.ok(saved.text.includes('"redGem":8'));
});

test('表格式错误、未注册图标行、装备类型更换、动态表达式不会覆盖内存或基线', () => {
    const {api,edit,source,changes} = setup();
    for (const [table,from,to] of [
        ['enemys','"atk":2','"atk":"xx"'],['items','hp += 1','x ('],['items','"items"','"equips"'],
        ['icons','"key":0','"key":2'],['maps','"wall"','"void"'],['events','["旧"]','[8]'],
        ['events','["旧"]','(touched=true)'],['functions','return 1;','return x(;']
    ]) {
        const original=source(table);
        assert.throws(()=>edit(table,from,to));
        assert.equal(source(table),original);
    }
    assert.equal(api.touched,undefined);
    assert.equal(changes.length,0);
});

test('脚本替换使用各自窗口的全局对象，不执行函数体，遇到已覆盖的实现停止', () => {
    const {core,api,edit,changes,saves} = setup(), game=setup();
    edit('functions','return 1;','return window.value;');
    assert.match(saves.tableText('functions'),/window.value/);
    api.value=12;
    game.api.value=34;
    assert.equal(core.events.eventdata.win(),12);
    assert.equal(game.core.events.eventdata.win(),1);
    changes[0].apply(game.api.window)();
    assert.equal(game.core.events.eventdata.win(),34);
    core.events.eventdata.win=()=>56;
    assert.throws(()=>edit('functions','window.value','77'),/改写/);
    assert.equal(core.events.eventdata.win(),56);
});

test('纯方法插件可替换，初始化、匿名立即执行、事件监听等不能自动执行', () => {
    const {api,core,edit,changes}=setup();
    edit('plugins','x+1','x+5');
    assert.equal(core.plugin.count(5),10);
    for (const code of ['touched=true; ', 'window.addEventListener("focus",function(){}); ', 'let value=1; '])
        assert.throws(()=>edit('plugins','this.count',code+'this.count'),/不能重复运行/);
    assert.throws(()=>edit('functions','function () { return 1; }','(function () { touched=true; })()'));
    assert.throws(()=>edit('functions','function () { return 1; }','"function () { touched=true; }"'));
    assert.equal(api.touched,undefined);
    assert.equal(changes.length,1);
});
