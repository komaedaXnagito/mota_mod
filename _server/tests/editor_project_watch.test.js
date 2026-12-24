const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const io = require('node:fs');
const source = io.readFileSync(require.resolve('../editor_project_watch.js'), 'utf8');
const main = 'project/data.js', image = 'project/images/封面.png', floor = 'project/floors/MT1.js';
const tablePaths = ['data', 'enemys', 'events', 'functions', 'icons', 'items', 'maps', 'plugins']
    .map(name => 'project/' + name + '.js');

function create(overrides = {}) {
    const disk = new Map(), events = [], errors = [], headers = [], bodies = [];
    const win = new EventTarget(), doc = new EventTarget(), timers = new Set();
    const p = {disk, events, errors, headers, bodies, win, doc, timers, now:Date.now(), registered:['MT1']};
    const context = vm.createContext({
        window:win, document:doc, TextEncoder, Date:class extends Date { static now() { return p.now; } }, atob, setTimeout,
        setInterval(cb) { timers.add(cb); return cb; }, clearInterval(cb) { timers.delete(cb); }
    });
    vm.runInContext(source, context);
    function getFile(path, data) {
        return {size:Buffer.byteLength(data), lastModified:data.charCodeAt(0),
            async arrayBuffer() { bodies.push(path); return Buffer.from(data); }};
    }
    function directory(prefix = '') {
        return {kind:'directory', name:prefix.split('/').at(-2), async *values() {
            const dirs = new Set();
            for (const [path, value] of disk) {
                if (!path.startsWith(prefix)) continue;
                const name = path.slice(prefix.length);
                if (name.includes('/')) dirs.add(name.split('/')[0]);
                else yield {name, kind:'file', getFile:async () => getFile(path, value)};
            }
            for (const sub of dirs) yield directory(prefix + sub + '/');
        }};
    }
    const fs = {
        readdir(dir, done) {
            const prefix = dir === '.' ? '' : dir + '/';
            done(null, [...disk.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length))
                .filter(k => !k.includes('/')));
        }
    };
    async function fetch(url, {method}) {
        if (url === '/__workshop_files__') {
            if (p.fail) return {ok:false, status:500};
            if (p.legacy) return {ok:false, status:404};
            const files = Object.fromEntries(disk);
            if (p.pause) await p.pause;
            return {ok:true, json:async () => ({version:1, files})};
        }
        const path = decodeURIComponent(url);
        if (!disk.has(path)) return {ok:false, status:404};
        const file = getFile(path, disk.get(path));
        if (method === 'HEAD') {
            headers.push(path);
            return {ok:true, headers:new Headers(p.noVersion ?
                {'content-length':String(file.size)} : {'last-modified':String(file.lastModified)})};
        }
        return {ok:true, arrayBuffer:file.arrayBuffer};
    }
    p.local = () => ({root:directory(), files:new Map([...disk].map(([path, value]) => [path, getFile(path, value)]))});
    p.make = extra => context.createWorkshopProjectWatcher({
        fs, fetch, getFloorIds:() => p.registered, settle:0,
        async onChange(path, kind, info) {
            events.push([path, kind]);
            p.last = info;
            if (p.retry) return false;
        },
        onError:(path, error) => errors.push([path, error.message]), ...overrides, ...extra
    });
    return Object.assign(p, {fs, fetch});
}

test('元数据服务首轮仅交付八张主表，后续覆盖整个工程并跳过注册楼层和无关文件', async () => {
    const p = create(), w = p.make();
    const watched = [image, 'index.html', 'editor-modern.html', 'main.js', 'styles.css', 'logo.png',
        'project/bgm/a.mp3', 'project/floors/unregistered.js', 'libs/maps.js', 'extensions/new/helper.js',
        '_server/css/editor.css', '_server/editor_map_selection.js', '_server/table/comment.js',
        'editor-modern/editor.js', '_server/blockly/mota_renderer.js', 'editor-modern/template.html',
        'project/config.json', '_server/monaco/monaco.js', '_server/thirdparty/acorn8.js'];
    const ignored = [floor, 'editor-modern/config.json', '_server/config.json', 'project/.git/a', 'project/abc.js~',
        '_server/tests/editor.js', 'project/node_modules/a.js', 'project/tests/a.js', '_saves/data.js',
        'libs/thirdparty/LICENSE', 'project/../x', 'extensions/.tmp/a', '_server/monaco/LICENSE'];
    for (const path of [...tablePaths, ...watched, ...ignored]) p.disk.set(path, 'a');
    await w.scan();
    assert.deepEqual(p.events, tablePaths.map(path => [path,'initial']));
    p.events.length = 0;
    for (const path of p.disk.keys()) p.disk.set(path, 'b');
    await w.scan();
    await w.scan();
    assert.deepEqual(p.events, [...tablePaths, ...watched].map(path => [path,'change']));
    assert.deepEqual(p.bodies, []);
    assert.deepEqual(p.errors, []);
});

test('新增、删除、恢复、切换楼层登记状态，网络故障不能冒充删除', async () => {
    const p = create(), w = p.make();
    p.disk.set(floor, 'x');
    await w.scan();
    p.registered = [];
    p.disk.set(image, 'a');
    await w.scan();
    p.disk.set(floor, 'y');
    p.fail = true;
    await w.scan();
    await w.scan();
    assert.equal(p.errors.length, 1);
    p.fail = false;
    await w.scan();
    p.registered = ['mt1'];
    p.disk.delete(image);
    p.disk.set(floor, 'b');
    await w.scan();
    p.disk.set(image, 'a');
    await w.scan();
    assert.deepEqual(p.events, [[image,'add'], [floor,'change'], [image,'delete'], [image,'add']]);
});

test('本地订阅用启动快照检测首轮改动，遍历子目录但不读取大文件正文', async () => {
    const p = create();
    p.disk.set('project/extra/a.js', 'before');
    p.disk.set(image,'A');
    p.disk.set(floor,'A');
    p.disk.set(main,'A');
    const w = p.make({local:p.local()});
    p.disk.delete('project/extra/a.js');
    p.disk.set(image,'B');
    p.disk.set('extensions/新增/1.js', 'code');
    await w.scan();
    assert.deepEqual(p.events.sort(), [[image,'change'], ['extensions/新增/1.js','add'],
        ['project/extra/a.js','delete'], [main,'initial']].sort());
    p.disk.set(image,'C');
    p.disk.set(floor,'B');
    await w.scan();
    assert.equal(p.last.file.lastModified, 'C'.charCodeAt(0));
    assert.deepEqual(p.bodies, []);
});

test('自写仅忽略相同内容，保存后紧接外部编辑、合并和返回 false 的重试均重新交付', async () => {
    const p = create(), w = p.make();
    p.disk.set(main,'A');
    await w.scan();
    p.disk.set(main,'中文');
    w.acknowledge('./' + main,'中文');
    await w.scan();
    p.disk.set(main,'外部');
    w.acknowledge(main,'编辑器');
    await w.scan();
    assert.equal(Buffer.from(p.last.bytes).toString(),'外部');
    w.invalidate(main);
    p.retry = true;
    await w.scan();
    p.retry = false;
    await w.scan();
    await w.scan();
    p.disk.set(image,'abc');
    w.acknowledge(image,Buffer.from('abc'));
    await w.scan();
    w.acknowledge(image,null);
    p.disk.delete(image);
    await w.scan();
    assert.deepEqual(p.events, [[main,'initial'], [main,'change'], [main,'change'], [main,'change']]);
});

test('保存及停止会作废在途读取，后台暂停，恢复焦点立即检查', async () => {
    const p = create(), w = p.make();
    p.disk.set(main,'A');
    await w.start();
    assert.equal(p.timers.size,1);
    let resume;
    p.pause = new Promise(resolve => { resume = resolve; });
    p.disk.set(main,'B');
    const read = w.scan();
    await new Promise(resolve => setImmediate(resolve));
    w.acknowledge(main,'C');
    p.disk.set(main,'C');
    resume();
    await read;
    await w.scan();
    p.doc.hidden = true;
    p.disk.set(main,'D');
    await w.scan();
    assert.equal(p.events.length,1);
    p.doc.hidden = false;
    p.win.dispatchEvent(new Event('focus'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(p.events.length,2);
    p.pause = new Promise(resolve => { resume = resolve; });
    p.disk.set(main,'E');
    const stopped = w.scan();
    await new Promise(resolve => setImmediate(resolve));
    w.stop();
    resume();
    await stopped;
    assert.equal(p.timers.size,0);
    assert.deepEqual(p.events, [[main,'initial'], [main,'change']]);
});

test('旧启动服务轮转目录及 HEAD 元数据，无需下载音频，支持新增文件', async () => {
    const p = create(), w = p.make({batchSize:1});
    p.legacy = true;
    for (const path of [image,main,'project/bgms/large.mp3','extensions/a.js']) p.disk.set(path,'A');
    for (let i = 0; i < 3; i++) await w.scan();
    assert.equal(p.headers.length, 6);
    p.disk.set(image,'B');
    p.disk.set('project/materials/hero.png','x');
    for (let i = 0; i < 14; i++) await w.scan();
    assert.deepEqual(p.events,[[main,'initial'], [image,'change'], ['project/materials/hero.png','add']]);
    assert.deepEqual(p.bodies, []);
});

test('没有版本头的旧服务按内容识别等长改动，避免反复下载大文件', async () => {
    const p = create(), w = p.make();
    p.legacy = p.noVersion = true;
    p.disk.set(image, 'a'.repeat(600000));
    p.disk.set(main,'A');
    await w.scan();
    p.disk.set(image, 'b'.repeat(600000));
    p.disk.set(main,'B');
    await w.scan();
    assert.equal(p.bodies.filter(path => path === image).length,1);
    p.now += 61000;
    await w.scan();
    assert.equal(p.last.bytes.length,600000);
    assert.deepEqual(p.events,[[main,'initial'], [main,'change'], [image,'change']]);
});

test('旧服务跳过未安装的可选目录，工坊自己新增文件时先更新目录列表', async () => {
    const p = create();
    p.legacy = true;
    const seen = [];
    const fs = {readdir(dir, done) {
        seen.push(dir);
        if (dir === '_server/monaco') return done('error:路径不存在');
        p.fs.readdir(dir, done);
    }};
    const w = p.make({fs});
    await w.scan();
    p.disk.set(image, 'new');
    w.acknowledge(image, 'new');
    for (let n = 0; n < 20; n++) await w.scan();
    assert.equal(seen.filter(d => d === '_server/monaco').length, 1);
    assert.equal(seen.some(d => d.startsWith('editor-modern')), false);
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.events, []);
});

test('旧服务没有 HEAD 时回退正文，修改时间仅到秒时识别同秒等长写入', async () => {
    for (const supported of [false, true]) {
        const p = create();
        const modified = new Date(p.now).toUTCString();
        p.legacy = true;
        const w = p.make({fetch:(url, options) => {
            if (options.method === 'HEAD') return supported
                ? {ok:true, headers:new Headers({'last-modified':modified, date:new Date(p.now).toUTCString()})}
                : {ok:false,status:405};
            return p.fetch(url, options);
        }});
        p.disk.set(main,'A');
        await w.scan();
        p.disk.set(main,'B');
        await w.scan();
        p.disk.set(main,'C');
        p.now += 3000;
        await w.scan();
        await w.scan();
        assert.deepEqual(p.events,[[main,'initial'], [main,'change'], [main,'change']]);
        assert.deepEqual(p.errors,[]);
    }
});

test('未列入本地启动快照的编辑器脚本只建立基线，不误判新增', async () => {
    const p = create(), local = p.local();
    const script = '_server/editor.js';
    p.disk.set(script,'A');
    p.disk.set('_server/config.json','A');
    p.disk.set('_server/thirdparty/unrelated.js','A');
    const w = p.make({local});
    await w.scan();
    assert.deepEqual(p.events,[]);
    p.disk.set(script,'B');
    p.disk.set('_server/config.json','C');
    await w.scan();
    assert.deepEqual(p.events,[[script,'change']]);
});

test('新版清单启动失败后可恢复，两次采样间正在写入的文件留给后续扫描', async () => {
    const p = create();
    p.disk.set(main,'A');
    p.fail = true;
    let reading = false;
    const w = p.make({settle:1, fetch:async (url, options) => {
        const response = await p.fetch(url, options);
        if (reading) { reading = false; p.disk.set(main,'C'); }
        return response;
    }});
    await w.scan();
    p.fail = false;
    await w.scan();
    reading = true;
    p.disk.set(main,'B');
    await w.scan();
    assert.deepEqual(p.events,[[main,'initial']]);
    await w.scan();
    assert.deepEqual(p.events,[[main,'initial'],[main,'change']]);
    assert.equal(p.errors.length,1);
});
