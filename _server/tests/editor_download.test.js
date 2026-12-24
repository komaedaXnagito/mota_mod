const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const root = path.resolve(__dirname,'../..');
const api = vm.createContext({TextDecoder, TextEncoder});
vm.runInContext(fs.readFileSync(require.resolve('../editor_download.js'),'utf8'), api);
const collect = api.collectWorkshopPackage;

async function source(name) {
    if (name) assert.match(name, /^(?:editor\.html|_server\/)/);
    assert.doesNotMatch(name, /(?:^|\/)(?:project|_saves|config\.json)(?:\/|$)|\.zip$/);
    return fs.readFileSync(path.join(root, name || 'editor-modern.html'));
}
const text = data => new TextDecoder().decode(data);

function bundledBlockly(parts) {
    const source = text(parts.get('editor-modern/editor_blockly.js'));
    const start = source.lastIndexOf(';installWorkshopBlocklyCompat(');
    assert.notEqual(start,-1);
    let bundled;
    vm.runInNewContext(source.slice(start),{
        installWorkshopBlocklyCompat(parser, grammar) { bundled = {parser, grammar}; }
    });
    return bundled;
}

test('从源码站点下载，带齐离线资源、内嵌脚本和空设置，不读取本地工程', async () => {
    const progress = [];
    const parts = await collect('_server/', source, (done,total) => progress.push([done,total]));
    assert.equal(progress.length,progress.at(-1)[1]);
    for (const file of parts.keys()) assert.match(file,/^(?:editor-modern(?:\.html|\/.+)|安装说明\.txt)$/);
    assert.deepEqual([...parts.keys()].filter(name => name.endsWith('安装说明.txt')), ['安装说明.txt']);
    assert.match(text(parts.get('安装说明.txt')), /双击打开/);
    const html = text(parts.get('editor-modern.html'));
    assert.match(html,/function installWorkshopWriteGuard/);
    assert.match(html,/function createWorkshopFloorWatcher/);
    assert.match(html,/function installWorkshopFloorReload/);
    for (const fn of ['createWorkshopProjectWatcher','installWorkshopProjectReload','createWorkshopTableReload',
        'prepareWorkshopScripts','createWorkshopResourceReload','createPlayProjectSync'])
        assert.ok(html.includes('function ' + fn + '('),fn);
    assert.match(html,/function installWorkshopPlay/);
    assert.match(html,/function installWorkshopDownload/);
    assert.match(html,/function installWorkshopAssetLayout/);
    assert.match(html,/function createWorkshopTileGrid/);
    assert.match(html,/function createWorkshopSheets/);
    assert.match(html,/function createWorkshopAssetPanels/);
    assert.match(html,/function createWorkshopStampStore/);
    assert.match(html,/function createWorkshopStamps/);
    assert.match(html,/function installWorkshopAssetSections/);
    assert.match(html,/function installWorkshopAssetLibrary/);
    for (const name of ['editor_asset_layout.css','editor_asset_panels.css','editor_asset_stamps.css']) {
        const file = 'editor-modern/css/'+name;
        assert.ok(html.includes(file) && parts.has(file),file);
    }
    assert.doesNotMatch(html,/<script src="_server\/editor_/);
    assert.match(html,/editor-modern\/thirdparty\/acorn8\.js/);
    assert.equal(text(parts.get('editor-modern/config.json')), '{}\n');
    assert.ok(parts.get('editor-modern/monaco/monaco.js').length>1000000);
    const target = {};
    vm.runInNewContext(text(parts.get('editor-modern/monaco/local_boot.js')), {window:target});
    assert.equal(target.workshopLocalBoot.template,text(parts.get('editor-modern/template.html')));
    assert.equal(target.workshopLocalBoot.worker,text(parts.get('editor-modern/monaco/editor.worker.js')));
    assert.match(target.workshopLocalBoot.template,/editor-modern\/editor_monaco\.js/);
    assert.match(target.workshopLocalBoot.template,/_server\/CodeMirror\/acorn\.min\.js/);
    // 编辑器继续加载目标工程自己的文件。发行版修复只附在适配器末尾。
    assert.match(target.workshopLocalBoot.template,/_server\/MotaActionParser\.js/);
    const bundled = bundledBlockly(parts);
    assert.ok(bundled.parser && bundled.grammar, '标准文件已修改，请核对 pack_modern.py 的 BLOCKLY_RELEASE 并刷新清单');
    const parser = vm.runInNewContext(text(await source('_server/MotaActionParser.js')) + '\nMotaActionParser');
    const grammar = text(await source('_server/MotaAction.g4'));
    assert.equal(String(bundled.parser),String(parser).replace(/\r\n?/g,'\n'));
    assert.equal(bundled.grammar,grammar.replace(/\r\n?/g,'\n').trim());
    const scope = vm.createContext({window:{}, TextEncoder});
    vm.runInContext(text(await source('_server/editor_download.js')), scope);
    scope.installWorkshopBlocklyCompat(bundled.parser, bundled.grammar);
    const resolve = scope.window.workshopBlocklyCompat;
    const custom = function () { throw Error('不应自动执行'); };
    for (const [fn, data] of [[parser,grammar], [custom,grammar + '\n// 自定义']]) {
        const result = resolve(fn, data);
        assert.equal(result.parser, fn);
        assert.equal(result.grammar, data);
    }
    const standalone = await collect('editor-modern/', async name => {
        assert.ok(!name.endsWith('config.json') && !name.endsWith('.md'));
        const bytes = parts.get(name || 'editor-modern.html');
        assert.ok(bytes,name);
        return bytes;
    });
    assert.equal(standalone.size,parts.size);
    for (const [file,bytes] of standalone) assert.deepEqual(Buffer.from(bytes),Buffer.from(parts.get(file)),file);
});

test('站点曾自行修改积木文件时，下载包不带出自定义内容且两项独立判断', async () => {
    for (const name of ['MotaActionParser.js','MotaAction.g4']) {
        const parts = await collect('_server/', async path => path === '_server/' + name ?
            Buffer.from(text(await source(path)) + '\n// 自定义内容标记') : source(path));
        const bundled = bundledBlockly(parts);
        const parser = name.endsWith('.js');
        assert.equal(bundled.parser === null, parser);
        assert.equal(bundled.grammar === null, !parser);
        assert.doesNotMatch(text(parts.get('editor-modern/editor_blockly.js')), /自定义内容标记/);
    }
});

test('站点文件缺失、入口不匹配或清单越界时停止下载', async () => {
    await assert.rejects(collect('_server/', async name => {
        if (name.endsWith('/monaco.js')) throw Error('缺少 Monaco');
        return source(name);
    }), /缺少 Monaco/);
    await assert.rejects(collect('editor-modern/',source),/editor-modern|版本/);
    await assert.rejects(collect('_server/',async name=> {
        if (name.endsWith('workshop_files.json'))
            return Buffer.from(JSON.stringify({assets:['css/../../project/data.js'],sources:[]}));
        return source(name);
    }),/无效路径/);
});
