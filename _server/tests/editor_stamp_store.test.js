const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../editor_stamp_store.js'),'utf8');
const file = 'workshop_stamps.json', path = '_server/' + file;
const first = {name:'蓝顶圆亭 & 🌲',images:'Sl3.png',x:0,y:27,width:3,height:5};
const second = {...first,name:'白色神庙',y:19,width:6,height:8};
const renamed = {...first,name:'新圆亭'};
const plain = value => JSON.parse(JSON.stringify(value));

function project() {
    let tail = Promise.resolve();
    const p = {
        writes:0,
        locks: {
            request(key,run) {
                assert.equal(key,'mota-workshop:project-write');
                const result = tail.then(run);
                tail = result.catch(()=>{});
                return result;
            }
        },
        fs: {
            readdir(dir,callback) {
                assert.equal(dir,'_server');
                callback(p.listError,p.data==null ? [] : [file]);
            },
            readFile(name,encoding,callback) {
                assert.equal(name,path);
                assert.equal(encoding,'base64');
                const value = p.data;
                p.onRead?.();
                setImmediate(()=>callback(p.readError,value));
            },
            writeFile(name,value,encoding,callback) {
                assert.equal(name,path);
                assert.equal(encoding,'base64');
                p.writes++;
                setImmediate(()=>{
                    if (p.writeError) return callback(p.writeError);
                    p.data = value;
                    callback(null,'1');
                });
            }
        },
        page() {
            const ctx = vm.createContext({navigator:{locks:p.locks},TextEncoder,TextDecoder,btoa,atob});
            vm.runInContext(source,ctx);
            return ctx.createWorkshopStampStore(p.fs);
        }
    };
    return p;
}

test('打开不创建文件，按工程持久化 Unicode 名称与原图范围，支持改名和删除', async()=>{
    const p = project(), a = p.page();
    assert.deepEqual(plain(await a.read()),[]);
    assert.equal(p.writes,0);
    assert.deepEqual(plain(await a.save({...first,idnum:120216})),[first]);
    assert.deepEqual(JSON.parse(Buffer.from(p.data,'base64').toString()),[first]);
    assert.deepEqual(plain(await project().page().read()),[]);
    const b = p.page();
    assert.deepEqual(plain(await b.read()),[first]);
    assert.deepEqual(plain(await b.save(second)),[second,first]);
    assert.deepEqual(plain(await a.save(renamed,first)),[second,renamed]);
    assert.deepEqual(plain(await b.remove(second)),[renamed]);
    assert.deepEqual(plain(await a.remove(renamed)),[]);
    assert.deepEqual(plain(await p.page().read()),[]);
});

test('两页同时新增均保留，过期的改名或删除不得覆盖新内容',async()=>{
    const p = project(), a = p.page(), b = p.page();
    await Promise.all([a.save(first),b.save(second)]);
    assert.deepEqual(plain(await a.read()),[second,first]);
    await a.save(renamed,first);
    await assert.rejects(b.save({...first,name:'另一页'},first),/已被修改/);
    await assert.rejects(b.remove(first),/已被修改/);
    assert.equal(p.writes,3);
    assert.deepEqual(plain(await b.read()),[second,renamed]);
});

test('拒绝重名、相同选区和无效范围，允许不同原图同一位置',async()=>{
    const p = project(), a = p.page();
    await a.save(first);
    await assert.rejects(a.save({...second,name:' '+first.name+' '}),/名称已存在/);
    await assert.rejects(a.save(renamed),/已经保存/);
    for (const bad of [{name:' '},{images:''},{x:-1},{y:2.1},{width:0},{height:null}])
        await assert.rejects(a.save({...second,...bad}),/名称|无效/);
    assert.equal(p.writes,1);
    const other = {...renamed,images:'另一张图.png'};
    assert.deepEqual(plain(await a.save(other)),[other,first]);
    await assert.rejects(a.save(renamed,other),/已经保存/);
});

test('目录、文件读取失败或数据损坏时停止写入，错误之后仍可继续',async()=>{
    const p = project(), a = p.page();
    p.listError = '拒绝读取';
    await assert.rejects(a.save(first),/拒绝读取/);
    p.listError = null;
    for (const bad of ['', '{', '{}', '[null]', JSON.stringify([first,first]), JSON.stringify([{...first,width:-1}])]) {
        p.data = Buffer.from(bad).toString('base64');
        await assert.rejects(a.save(second),/为空|格式错误/);
    }
    p.data = Buffer.from('[]').toString('base64');
    p.readError = '文件不可读';
    await assert.rejects(a.save(first),/文件不可读/);
    assert.equal(p.writes,0);
    p.readError = null;
    p.writeError = '文件只读';
    await assert.rejects(a.save(first),/文件只读/);
    assert.equal(p.writes,1);
    p.writeError = null;
    assert.deepEqual(plain(await a.save(first)),[first]);
});

test('没有 Web Locks 时同页按顺序执行、写前发现外部变化则中止',async()=>{
    const p = project();
    p.locks = null;
    const a = p.page();
    const results = await Promise.all([a.save(first),a.save(second),a.read()]);
    assert.deepEqual(plain(results[2]),[second,first]);
    p.onRead = ()=>{ p.data = Buffer.from('[]').toString('base64'); };
    await assert.rejects(a.remove(first),/文件刚被修改/);
    assert.equal(p.writes,2);
    assert.deepEqual(plain(await a.read()),[]);
});
