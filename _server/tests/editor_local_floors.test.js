const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const sources = ['editor_local_fs', 'editor_local'].map(name =>
    fs.readFileSync(require.resolve('../' + name + '.js'), 'utf8')).join('\n');
const folder = 'project/floors/';
const first = 'main.floors.sl1 = {"floorId":"sl1"}';
const second = 'main.floors.Sl01 = {"floorId":"Sl01"}';

// 目录用大小写敏感的 Map，模拟独立编辑器和内嵌试玩各自建立的文件索引。
function setup(names = ['Sl1.js', 'Sl01.js']) {
    const entries = new Map(names.map(name => [name, new Blob([name === 'Sl01.js' ? second : first])]));
    const floors = {
        async getFileHandle(name, {create}) {
            if (!entries.has(name) && !create) throw new DOMException(name,'NotFoundError');
            return {
                getFile: async () => entries.get(name),
                async createWritable() {
                    let contents;
                    return {write: async data => { contents = data; }, close: async () => entries.set(name,contents)};
                }
            };
        }
    };
    const project = {getDirectoryHandle: async name => name === 'floors' && floors};
    const root = {getDirectoryHandle: async name => name === 'project' && project};
    const context = vm.createContext({window:{}, location:{href:'https://example.test/tower/'}, URL, Blob, atob, btoa});
    vm.runInContext(sources, context);
    const listeners = {};
    const win = {
        main:{floorIds:['sl1','Sl01']}, document:{addEventListener(type,fn){listeners[type]=fn;}}, Array, URL, fetch(){},
        XMLHttpRequest:class { open(){} }, HTMLScriptElement:class { set src(value) { this.url = value; } },
        HTMLImageElement:class { set src(v){} }, HTMLLinkElement:class { set href(v){} },
        HTMLMediaElement:class { set src(v){} }, HTMLVideoElement:class { set poster(v){} }
    };
    const errors = [];
    const files = new Map([...entries].map(([name,file])=>[folder+name,file]));
    files.set('project/plugins.js', new Blob(['// plugins']));
    const session = context.installWorkshopFiles(win, root, {files}, e => errors.push(e.message));
    const write = value => new Promise((resolve,reject) =>
        win.fs.writeFile('./' + folder + 'sl1.js',value,'utf8',err=>err?reject(Error(err)):resolve()));
    return {win, entries, errors, write, url: session.urlFor, listeners};
}

test('大小写不同的楼层按 ID 顺序加载，单层和合并脚本都读取保存后的原文件', async () => {
    const {win, entries, errors, write, url} = setup();
    const read = async path => (await fetch(url(path))).text();
    assert.equal(await read('__all_floors__.js?v=1'), first + '\n;\n' + second);
    assert.equal(url(folder + 'sl1.js'), url(folder + 'Sl1.js?v=2'));
    assert.equal(await read(folder + 'sl1.js'), first);
    assert.equal(await (await win.fs.getFile(folder + 'sl1.js')).text(), first);
    await write(first + ' // 已修改');
    assert.deepEqual([...entries.keys()], ['Sl1.js','Sl01.js']);
    assert.equal(await read(folder + 'sl1.js'), first + ' // 已修改');
    assert.equal(await read('__all_floors__.js'), first + ' // 已修改\n;\n' + second);
    assert.deepEqual(errors, []);
});

test('精确文件名优先，大小写冲突不猜测、不覆盖、不执行残缺的楼层包', async () => {
    const {win, entries, errors, write, url} = setup(['Sl1.js','SL1.js','Sl01.js']);
    assert.notEqual(url(folder+'Sl1.js'), url(folder+'SL1.js'));
    const script = new win.HTMLScriptElement();
    script.src = '__all_floors__.js';
    assert.equal(script.url,undefined);
    assert.match(errors[0],/歧义/);
    await assert.rejects(write('test'),/歧义/);
    assert.equal(entries.size,3);
    assert.equal(await entries.get('Sl1.js').text(),first);
});

test('真正缺失楼层时只报告缺失路径，Sl01 不会被误配给 sl1', () => {
    const {win, errors} = setup(['Sl01.js']);
    const script = new win.HTMLScriptElement();
    script.src = '__all_floors__.js?v=1';
    assert.equal(script.url,undefined);
    assert.deepEqual(errors, ['无法加载楼层 project/floors/sl1.js']);
});

test('本地试玩跳过 Node 双端点热重载，保留其他同名插件', () => {
    const {win, listeners, url} = setup();
    const plugins = win.plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1 = {};
    const target = {tagName:'SCRIPT',src:url('project/plugins.js?v=8')};
    const custom = () => '/reload';
    plugins.hotReload = custom;
    listeners.load({target});
    assert.equal(plugins.hotReload, custom);
    plugins.hotReload = function () { return ['/reload', "/hotReload"]; };
    listeners.load({target});
    assert.equal(plugins.hotReload, null);
});
