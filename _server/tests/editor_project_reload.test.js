const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync(require.resolve('../editor_project_reload.js'),'utf8');

function setup() {
    const calls = [], warnings = new Map(), stale = [];
    let hooks, saved, writing, reading;
    const env = vm.createContext({
        TextDecoder, atob, core:{floorIds:['MT0']},
        editor:{fs:{
            readFile(path, encoding, done) {reading = done;},
            writeFile(path, value, encoding, done) {writing = done;}
        }},
        createWorkshopProjectWatcher(options) {
            hooks = options;
            return {start(){}, invalidate:path=>calls.push(['invalidate',path]),
                acknowledge:(path,data)=>calls.push(['ack',path,data])};
        },
        createWorkshopTableReload() {
            return (table,path,text)=>{
                calls.push([table,text]);
                return {changed:true};
            };
        },
        createWorkshopResourceReload() {
            return async(path,info)=>{calls.push(['resource',path,info.kind]);return true;};
        }
    });
    vm.runInContext(script,env);
    const saves={inform(){},onProjectSaved(fn){saved=fn;}};
    env.installWorkshopProjectReload({
        busy:()=>false, saves, play:{cancelProjectChange:path=>stale.push(path)},
        report:(path,reason)=>reason?warnings.set(path,reason):warnings.delete(path)
    });
    return {saves, warnings, calls, stale, hooks, saved, write:env.editor.fs.writeFile,
        readDone:text=>reading(null,Buffer.from(text).toString('base64')), writeDone:()=>writing(null,'0')};
}

test('本页保存使在途读取作废，合并后的文件需再次核对', async ()=>{
    const p=setup(), file='project/events.js';
    const pending=p.hooks.onChange(file,'change');
    p.saved(file,{text:'本页内容'},false);
    p.readDone('旧版本');
    assert.equal(await pending,false);
    p.saved(file,{text:'合并版本'},true);
    p.saves.busy=true;
    assert.equal(await p.hooks.onChange(file,'change'),false);
    p.saves.busy=false;
    await p.hooks.onChange(file,'change',{bytes:Buffer.from('合并版本')});
    assert.deepEqual(p.calls,[['ack',file,'本页内容'],['invalidate',file],['events','合并版本']]);
});

test('删除素材、脚本和非热更新文件只提示，恢复后重新接收素材，忽略本页追加产生的回声',async ()=>{
    const p=setup(), path='project/materials/items.png';
    for (const file of [path,'libs/core.js','project/custom.js','styles.css','project/fonts/word.ttf'])
        await p.hooks.onChange(file,file===path?'delete':'change');
    assert.equal(p.warnings.size,5);
    assert.equal(p.calls.length,0);
    assert.deepEqual(p.stale,[path]);
    await p.hooks.onChange(path,'add',{bytes:new Uint8Array([1])});
    assert.equal(p.warnings.has(path),false);
    assert.deepEqual(p.calls[0],['resource',path,'add']);
    let done;
    p.write('./'+path,'AQI=','base64',err=>{done=err;});
    assert.equal(await p.hooks.onChange(path,'change'),false);
    p.writeDone();
    assert.equal(done,null);
    assert.deepEqual(p.calls[1].slice(0,2),['ack',path]);
    assert.deepEqual([...p.calls[1][2]],[1,2]);
});

test('底栏重载列表按路径去重，重开试玩不清除工程提醒，所有问题消失后自动收起',()=>{
    const nodes={reloadCount:{hidden:true},reloadList:{replaceChildren(...items){this.items=items;}},
        reloadDialog:{showModal(){this.open=true;}, close(){this.open=false;}}};
    const env=vm.createContext({document:{getElementById:id=>nodes[id],createElement:()=>({append(){}}),createTextNode:t=>t}});
    vm.runInContext(script,env);
    let count=0;
    const report=env.installWorkshopReloadNotices(()=>count++);
    report('main.js','重开工程');
    report('main.js','重开工程');
    report.play('project/plugins.js','插件启动时绑定了事件');
    assert.equal(count,2);
    nodes.reloadCount.onclick();
    assert.equal(nodes.reloadList.items.length,2);
    report.stop();
    assert.equal(nodes.reloadList.items.length,1);
    assert.equal(nodes.reloadDialog.open,true);
    report('main.js');
    assert.equal(nodes.reloadDialog.open,false);
    assert.equal(nodes.reloadCount.hidden,true);
});
