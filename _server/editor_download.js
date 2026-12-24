// 编辑器启动和浏览器打包都可能收到 CRLF，按统一换行后的 UTF-8 字节辨认版本。
function workshopBlocklyVersion(text) {
    const bytes = new TextEncoder().encode(text.replace(/\r\n?/g, '\n').trim());
    let value = 2166136261;
    for (const byte of bytes) value = Math.imul(value ^ byte, 16777619);
    return bytes.length + ':' + (value >>> 0);
}

// 由增量包的 editor_blockly.js 安装。只在内存中替换仍使用原版的部分，
// 保留新版本和自定义实现，不从用户的项目中复制或写入任何文件。
function installWorkshopBlocklyCompat(parser, grammar) {
    window.workshopBlocklyCompat = (current, source) => {
        const useParser = parser && typeof current === 'function' &&
            workshopBlocklyVersion(Function.prototype.toString.call(current)) === '73324:1382284638';
        const useGrammar = grammar && workshopBlocklyVersion(source) === '143729:377307186';
        return {parser:useParser ? parser : current, grammar:useGrammar ? grammar : source};
    };
}

// 只用站点发布的静态文件打包。read('') 读取入口原文，不序列化当前页面的 DOM。
async function collectWorkshopPackage(root, read, progress) {
    'use strict';
    const packed = root === 'editor-modern/';
    if (!packed && root !== '_server/') throw Error('无法识别工坊目录');
    const output = new Map(), folder = 'editor-modern/', manifest = 'workshop_files.json', guide = '安装说明.txt';
    const decoder = new TextDecoder('utf-8', {fatal:true}), encoder = new TextEncoder();
    const decode = bytes => decoder.decode(bytes).replace(/\r\n?/g, '\n');
    const put = (path, text) => output.set(path, encoder.encode(text));
    const [entry, list] = await Promise.all([read(''), read(root + manifest)]);
    let html = decode(entry);
    if (!html.includes('id="workshopDownload"') || !html.includes(root + 'monaco/local_boot.js'))
        throw Error('入口和资源版本不一致，请刷新页面后重试');
    const rules = JSON.parse(decode(list));
    const scripts = /<script src="(_server\/editor_[a-z_]+\.js)"><\/script>/g;
    const modules = packed ? [] : Array.from(html.matchAll(scripts), match => match[1]);
    const paths = [...rules.assets, ...rules.sources];
    for (const name of paths) {
        if (!/^(?:editor(?:_[a-z_]+)?\.js|(?:monaco|blockly|css|thirdparty)\/[a-z0-9._/-]+)$/i.test(name)
            || name.includes('..')) throw Error('下载清单包含无效路径');
    }
    const queue = paths.filter(name => !Object.hasOwn(rules.notices, name)).map(name => root + name).concat(modules, packed ?
        [root + 'template.html', root + 'monaco/local_boot.js', guide] :
        ['editor.html', root + 'modern_install.txt', root + 'MotaActionParser.js', root + 'MotaAction.g4']);
    const files = new Map(), total = queue.length;
    for (const [name, notice] of Object.entries(rules.notices)) files.set(root + name, encoder.encode(notice));
    let completed = 0;
    async function load() {
        while (queue.length) {
            const name = queue.shift();
            files.set(name, await read(name));
            progress?.(++completed, total);
        }
    }
    await Promise.all(Array.from({length:6}, load));
    const text = name => decode(files.get(name));
    output.set(folder + manifest, list);
    // 不能读取现有的 config.json，里面可能保存了私人偏好或工程信息。
    put(folder + 'config.json', '{}\n');
    if (packed) {
        output.set(guide, files.get(guide));
        for (const name of [...paths, 'template.html', 'monaco/local_boot.js'])
            output.set(folder + name, files.get(root + name));
    } else {
        // 与 pack_modern.py 共用清单和替换规则。先改入口路径，再内嵌工坊专属脚本。
        const redirect = (source, names) => names.reduce((s, name) =>
            s.replaceAll('_server/' + name, folder + name), source);
        const replaceOnce = (code, from, to) => {
            if (!code.includes(from) || code.indexOf(from) !== code.lastIndexOf(from))
                throw Error('工坊资源与清单不匹配，请刷新后重试');
            return code.replace(from, () => to);
        };
        const close = '</' + 'script>';
        html = redirect(html, rules.entryPaths).replace(scripts, (_, name) => {
            const code = text(name);
            if (/<\/script/i.test(code)) throw Error('无法内嵌 ' + name);
            return '<script>\n' + code + '\n' + close;
        });
        let template = text('editor.html');
        for (const name of rules.helpers) template = replaceOnce(template, '_server/monaco/' + name, '_server/CodeMirror/' + name);
        template = redirect(template, rules.templatePaths);
        put(folder + 'template.html', template);
        const worker = decoder.decode(files.get(root + 'monaco/editor.worker.js'));
        put(folder + 'monaco/local_boot.js', '// 由 _server/pack_modern.py 自动生成。\nwindow.workshopLocalBoot = ' +
            JSON.stringify({template, worker}, null, 2) + ';\n');
        put(guide, '\ufeff' + text(root + 'modern_install.txt').replace(/\n/g, '\r\n'));
        for (const name of rules.assets) output.set(folder + name, files.get(root + name));
        // 与 pack_modern.py 的 blockly_compat 保持一致。解析器以函数表达式附加，
        // 语法作为普通字符串，无需动态求值或额外的 file: 网络请求。
        function published(name) {
            let source = text(root + name).trim();
            if (name === 'MotaActionParser.js') source = source.replace(/^MotaActionParser\s*=\s*/, '');
            return workshopBlocklyVersion(source) === rules.blocklyRelease?.[name] ? source : null;
        }
        for (const name of rules.sources) {
            let code = text(root + name);
            for (const [from,to] of rules.patches[name] || []) code = replaceOnce(code, from, to);
            if (name === 'editor_blockly.js') {
                const parser = published('MotaActionParser.js'), grammar = published('MotaAction.g4');
                code += '\n;installWorkshopBlocklyCompat(' + parser + ', ' + JSON.stringify(grammar) + ');\n';
            }
            put(folder + name, code);
        }
    }
    put('editor-modern.html', html);
    return output;
}

function installWorkshopDownload(root) {
    'use strict';
    if (!/^https?:$/.test(location.protocol)) return;
    // 打开本地工程后 window.fetch 会改为读取授权目录，提前保存站点的原始读取方法。
    const fetchSite = window.fetch.bind(window);
    const entry = new URL(location.pathname, location.origin);
    const button = document.getElementById('downloadWorkshop'), message = document.getElementById('downloadStatus');
    document.getElementById('workshopDownload').hidden = false;
    function report(text, state = 'busy') {
        message.dataset.state = state;
        message.textContent = message.title = text;
        message.classList.toggle('problem', state === 'error');
    }
    button.onclick = async () => {
        if (button.disabled) return;
        button.disabled = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 90000);
        async function read(name) {
            const url = name ? new URL(name, entry) : entry;
            const res = await fetchSite(url, {cache:'no-cache', signal:controller.signal, mode:'same-origin'});
            if (!res.ok) throw Error('无法下载 ' + (name || '编辑器入口') + ' (HTTP ' + res.status + ')');
            const bytes = new Uint8Array(await res.arrayBuffer());
            if (!bytes.length || (name && !name.endsWith('.html') &&
                /^\s*(?:<!doctype html|<html)/i.test(new TextDecoder().decode(bytes.subarray(0, 160)))))
                throw Error('请检查站点文件 ' + name);
            return bytes;
        }
        try {
            report('正在获取编辑器清单…');
            const files = await collectWorkshopPackage(root, read, (n,total) => report('正在获取文件 ' + n + ' / ' + total));
            clearTimeout(timeout);
            const zip = await createWorkshopZip(files, (n,total) => report('正在打包 ' + n + ' / ' + total));
            const link = document.createElement('a');
            link.href = URL.createObjectURL(zip);
            link.download = '魔塔工坊-新版编辑器.zip';
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
            report('已发起下载 · ' + (zip.size / 1048576).toFixed(2) + ' MB', 'done');
        } catch (error) {
            controller.abort();
            report((error.name === 'AbortError' ? '下载超时' : error.message) + '，点击按钮重试', 'error');
        } finally {
            clearTimeout(timeout);
            button.disabled = false;
        }
    };
}
