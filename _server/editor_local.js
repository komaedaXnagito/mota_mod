// 与 fs.readdir('project') 使用相同的只读请求。静态站也可能返回 200 和一段 HTML。
async function hasWorkshopServer() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
        const response = await fetch('/listFile', {
            method: 'POST', body: 'name=project', cache: 'no-store',
            redirect: 'error', signal: controller.signal
        });
        if (!response.ok) return false;
        const names = await response.json();
        return Array.isArray(names) && names.includes('data.js') && names.includes('maps.js');
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

// 本地模式下入口自带界面和 Monaco，工程提供引擎、素材、表格及配套的积木语法。
async function openWorkshopDirectory(bootstrapPath, icon, fail) {
    'use strict';
    const $ = id => document.getElementById(id);
    const loading = $('loading'), studio = $('studio');
    studio.inert = true;
    loading.classList.add('local');
    loading.replaceChildren($('localWelcome').content.cloneNode(true));
    $('localMessage').after($('workshopDownload'));
    const brand = document.querySelector('.brand').cloneNode(true);
    brand.insertAdjacentHTML('beforeend', '<small>本地模式</small>');
    $('localStart').prepend(brand);
    const open = $('openDirectory'), recent = $('recentDirectory'), message = $('localMessage');
    open.insertAdjacentHTML('afterbegin', icon('folder'));
    recent.insertAdjacentHTML('afterbegin', icon('history'));
    function tell(text, error = false) {
        message.textContent = text;
        message.classList.toggle('problem', error);
    }
    if (!window.isSecureContext || typeof window.showDirectoryPicker !== 'function') {
        open.hidden = true;
        tell(!window.isSecureContext
            ? '未检测到魔塔服务。浏览器限制了此地址的本地目录访问，请使用 HTTPS、localhost 或双击本地的 editor-modern.html。'
            : '当前浏览器不支持本地目录读写。请改用桌面版 Chrome 或 Edge，或通过魔塔启动服务打开。', true);
        return null;
    }

    // 只在用户点击“继续编辑”时申请权限。浏览器禁止保存句柄时仍可正常选目录。
    function lastProject(handle) {
        return new Promise((resolve, reject) => {
            const db = indexedDB.open('mota-workshop-folders', 1);
            db.onupgradeneeded = () => db.result.createObjectStore('last');
            db.onerror = () => reject(db.error);
            db.onsuccess = () => {
                try {
                    const tx = db.result.transaction('last', handle ? 'readwrite' : 'readonly');
                    const store = tx.objectStore('last');
                    const req = handle ? store.put(handle, location.pathname) : store.get(location.pathname);
                    tx.oncomplete = () => resolve(req.result);
                    tx.onabort = () => reject(tx.error);
                } catch (error) { reject(error); }
                finally { db.result.close(); }
            };
        });
    }
    const boot = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.onload = () => resolve(window.workshopLocalBoot);
        script.onerror = () => reject(Error('缺少 ' + bootstrapPath + '，请检查编辑器文件是否完整。'));
        script.src = bootstrapPath;
        document.head.append(script);
    });
    open.disabled = true;
    const {template, worker} = await boot;
    let last;
    lastProject().then(handle => {
        if (!handle || handle.kind !== 'directory') return;
        last = handle;
        recent.querySelector('span').textContent = handle.name;
        recent.hidden = false;
    }).catch(() => {});
    open.disabled = false;
    open.focus();

    const {root, catalog} = await new Promise(resolve => {
        async function choose(root) {
            open.disabled = recent.disabled = true;
            tell('');
            try {
                const access = {mode:'readwrite'};
                if (root) {
                    if (await root.requestPermission(access) !== 'granted')
                        throw Error('未获得读写权限，请点击“打开本地工程”重新选择。');
                } else {
                    root = await window.showDirectoryPicker({id:'mota-workshop', ...access});
                }
                tell('正在读取 ' + root.name + '…');
                const catalog = await readWorkshopProject(root, template);
                resolve({root, catalog});
            } catch (err) {
                open.disabled = recent.disabled = false;
                if (err.name === 'AbortError') tell('已取消选择，可重新打开工程。');
                else if (err.name === 'NotAllowedError' || err.name === 'SecurityError')
                    tell('浏览器未允许读写，请只选择魔塔工程文件夹并授予权限。', true);
                else tell(err.message, true);
            }
        }
        open.onclick = () => choose();
        recent.onclick = () => choose(last);
    });

    $('coords').before($('workshopDownload'));
    loading.classList.remove('local');
    loading.textContent = '正在载入 ' + root.name + '…';
    const session = installWorkshopFiles(window, root, catalog, error => {
        if (!loading.hidden && !loading.classList.contains('error')) fail(error);
    });
    return {
        template, helpers:catalog.helpers, session, root, files:catalog.files,
        connect() {
            const workerUrl = URL.createObjectURL(new Blob([worker], {type:'text/javascript'}));
            window.MonacoEnvironment.getWorker = (_, name) => new Worker(workerUrl, {name});
            session.watchMaterials();
            // 从独立增量包打开未安装工坊的工程，也能使用工程原有的编辑器设置。
            if (!catalog.hasModernConfig) {
                const load = editor_config.prototype.load;
                editor_config.prototype.load = function (callback) {
                    this.address = '_server/config.json';
                    return load.call(this, callback);
                };
            }
        },
        ready(status) {
            lastProject(root).catch(() => {});
            studio.inert = false;
            const play = $('playExternal');
            play.href = '#play';
            play.removeAttribute('target');
            play.onclick = event => {
                event.preventDefault();
                session.preview().catch(error => status('试玩失败，' + error.message, 'problem'));
            };
            const change = studio.querySelector('a[href="editor.html"]');
            change.href = location.href;
            change.removeAttribute('target');
            change.innerHTML = icon('folder') + '切换工程';
            change.title = '当前本地目录 · ' + root.name;
            change.onclick = event => { event.preventDefault(); location.reload(); };
            $('project').title = '本地工程 · ' + root.name;
            const folder = document.createElement('span');
            folder.className = 'localFolder';
            folder.textContent = root.name;
            change.prepend(folder);
        }
    };
}

// 只为运行时需要的目录建立索引，不递归扫描存档、版本库等无关内容。
// File 是磁盘快照，贴图和音乐由浏览器按需读取，无需将整个工程转为 base64。
async function readWorkshopProject(root, template) {
    const fs = createEditorLocalFS(root);
    const files = new Map();
    async function required(path) {
        try {
            const file = await fs.getFile(path);
            files.set(path, file);
            return file;
        } catch (err) {
            if (err.name !== 'NotFoundError' && err.name !== 'TypeMismatchError') throw err;
            throw Error('缺少 ' + path + '，请选择包含完整样板的工程根目录。');
        }
    }
    async function exists(path) {
        try { await fs.getFile(path); return true; }
        catch (err) { if (err.name !== 'NotFoundError') throw err; return false; }
    }
    const index = await required('index.html');
    if ((await index.text()).split('<!-- injection -->').length !== 3)
        throw Error('index.html 缺少魔塔编辑器需要的注入标记，请检查工程版本。');
    const helpers = await exists('_server/monaco/beautify.min.js') ? '_server/monaco/' : '_server/CodeMirror/';
    const hasModernConfig = await exists('editor-modern/config.json');
    const scripts = new DOMParser().parseFromString(template, 'text/html').querySelectorAll('script[src]');
    const requiredPaths = ['main.js', 'project/data.js', 'libs/core.js', '_server/MotaAction.g4'];
    for (const script of scripts) {
        const src = script.getAttribute('src');
        // 由工坊提供的新版脚本相对于入口加载，其余脚本必须与所选工程配套。
        if (!src.startsWith('_server/') || /^_server\/(monaco\/|fs\.js$|editor(?:_monaco|_multi|_blockly|_mappanel)?\.js$)/.test(src)) continue;
        requiredPaths.push(src.replace('_server/CodeMirror/', helpers));
    }
    for (const table of ['comment', 'data.comment', 'functions.comment', 'plugins.comment', 'events.comment'])
        requiredPaths.push('_server/table/' + table + '.js');
    await Promise.all(requiredPaths.map(required));

    const queue = [];
    async function collect(dir, prefix) {
        for await (const item of dir.values()) {
            const path = prefix + item.name;
            if (item.kind === 'directory') {
                if ((!prefix && ['project', 'libs', 'extensions'].includes(item.name)) ||
                    (prefix && !item.name.startsWith('.') && item.name !== 'node_modules'))
                    await collect(item, path + '/');
            } else if (!files.has(path) && (prefix || /^(logo\.png|[^/]+\.css)$/i.test(path))) {
                queue.push([path, item]);
            }
        }
    }
    await collect(root, '');
    async function load() {
        while (queue.length) {
            const [path, item] = queue.pop();
            files.set(path, await item.getFile());
        }
    }
    await Promise.all(Array.from({length:12}, load));
    return {files, helpers, hasModernConfig};
}

// Windows 工程的楼层 ID 和实际文件名可能只差大小写。保留原 ID，读写均使用
// 已授权目录中的真实文件名。精确匹配优先，多个候选时不能猜测要覆盖哪个文件。
function workshopFloorPath(files, path) {
    if (!path.startsWith('project/floors/') || files.has(path)) return path;
    const key = path.toLowerCase();
    let match;
    for (const name of files.keys()) {
        if (name.toLowerCase() !== key) continue;
        if (match) throw Error('楼层文件名有歧义，' + path + ' 同时匹配 ' + match + ' 和 ' + name);
        match = name;
    }
    return match || path;
}

// 本地模式下把所选工程的路径映射为 Blob URL，避免从静态站加载同名素材。
// 经典脚本仍由浏览器正常执行，保留 onload 顺序、脚本文件名和插件报错行号。
function installWorkshopFiles(win, root, catalog, onFailure) {
    const files = new Map(catalog.files), urls = new Map();
    const base = new URL('.', location.href).href;
    const doc = win.document;
    function pathOf(value, from = base) {
        if (typeof value !== 'string' || /^(?:blob:|data:|\/\/|#)/i.test(value)) return '';
        try {
            const url = new URL(value.replace(/^\/(project|libs|extensions|_server)\//, '$1/'), from);
            return url.href.startsWith(base) ? decodeURIComponent(url.href.slice(base.length).split(/[?#]/)[0]) : '';
        } catch { return ''; }
    }
    function objectUrl(key, blob) {
        const url = win.URL.createObjectURL(blob) + '#/' + encodeURI(key);
        urls.set(key, url);
        return url;
    }
    function forget(key) {
        if (urls.has(key)) win.URL.revokeObjectURL(urls.get(key).split('#')[0]);
        urls.delete(key);
    }
    function changed(path, file) {
        if (!files.has(path) && !/^(project|extensions|_server\/table)\//.test(path)) return;
        forget(path);
        if (path.startsWith('project/floors/')) forget('__all_floors__.js');
        if (path.startsWith('project/animates/')) forget('__all_animates__');
        if (file) files.set(path, file);
        else files.delete(path);
    }
    const resolveFile = path => workshopFloorPath(files, path);
    const fs = createEditorLocalFS(root, changed, resolveFile);
    win.fs = fs;
    fs.resourceChanged = changed;
    if (win !== window) {
        // 老版扩展用 instanceof Array 判断读取结果。
        const read = fs.readdir;
        fs.readdir = (path, cb) => read(path, (err, list) => cb(err, list && win.Array.from(list)));
    }
    function urlFor(value, from) {
        const path = resolveFile(pathOf(value, from));
        if (!path) return value;
        if (urls.has(path)) return urls.get(path);
        if (path === '__all_floors__.js' || path === '__all_animates__') {
            const floors = path === '__all_floors__.js';
            const parts = [];
            for (const id of floors ? win.main.floorIds : win.core.animates) {
                const name = floors ? resolveFile('project/floors/' + id + '.js') : 'project/animates/' + id + '.animate';
                if (!files.has(name) && floors) throw Error('无法加载楼层 ' + name);
                if (parts.length) parts.push(floors ? '\n;\n' : '@@@~~~###~~~@@@');
                parts.push(files.get(name) || '');
            }
            return objectUrl(path, new Blob(parts, {type:floors ? 'text/javascript' : 'text/plain'}));
        }
        if (files.has(path)) {
            let file = files.get(path);
            // Chrome 在异常栈中会省略 Blob URL 的片段，给插件保留可定位的原文件名。
            if (/\.js$/i.test(path)) {
                const source = path === 'project/plugins.js' ? '\n//# sourceURL=' + new URL(path, base).href + '\n' : '';
                file = new Blob([file, source], {type:'text/javascript'});
            }
            return objectUrl(path, file);
        }
        // 缺失素材绝不能回退到安装目录的另一个工程。
        if (/^(project|libs|extensions|_server\/table)\//.test(path)) return 'blob:null/missing#/' + encodeURI(path);
        return value;
    }
    const xhrOpen = win.XMLHttpRequest.prototype.open;
    win.XMLHttpRequest.prototype.open = function(method, url, ...args) {
        return xhrOpen.call(this, method, /^GET$/i.test(method) ? urlFor(url) : url, ...args);
    };
    const fetch = win.fetch.bind(win);
    win.fetch = (url, options) => fetch(urlFor(url), options);
    for (const [proto, attr] of [[win.HTMLScriptElement.prototype,'src'], [win.HTMLImageElement.prototype,'src'],
        [win.HTMLLinkElement.prototype,'href'],
        [win.HTMLMediaElement.prototype,'src'], [win.HTMLVideoElement.prototype,'poster']]) {
        const prop = Object.getOwnPropertyDescriptor(proto, attr);
        Object.defineProperty(proto, attr, {...prop, set(value) {
            let url;
            try { url = urlFor(value); }
            catch (error) {
                // 不执行缺层的合并脚本，避免引擎继续初始化后又报 beforeBattle 未定义。
                if (proto !== win.HTMLScriptElement.prototype) throw error;
                return onFailure(error);
            }
            prop.set.call(this, url);
        }});
    }

    // 工程自带的经典 Worker 可能继续用相对路径 importScripts。Blob 本身没有可用的相对基址。
    function startWorker({data:{base, scripts}}) {
        self.onmessage = null;
        const load = self.importScripts.bind(self);
        self.importScripts = (...paths) => load(...paths.map(path => {
            const absolute = new URL(path, base);
            absolute.search = absolute.hash = '';
            const file = scripts[absolute.href];
            if (!file) return path;
            // file: 的首页与 Worker 不共享 Blob 来源。只在真正 import 时读取依赖。
            return new FileReaderSync().readAsDataURL(new Blob([file], {type:'text/javascript'}));
        }));
        self.importScripts(base);
    }
    if (win.Worker) win.Worker = class extends win.Worker {
        constructor(src, options) {
            const file = pathOf(src);
            if (!files.has(file) || options?.type === 'module') {
                super(urlFor(src), options);
                return;
            }
            const scripts = {};
            for (const path of files.keys()) {
                if (/^(?:project|libs|extensions)\/.+\.js$/.test(path) && !path.startsWith('project/floors/'))
                    scripts[new URL(path, base).href] = files.get(path);
            }
            const entry = new URL(file, base).href;
            scripts[entry] = files.get(file);
            const url = win.URL.createObjectURL(new Blob(['self.onmessage = ', startWorker.toString()], {type:'text/javascript'}));
            try {
                super(url, options);
                this.postMessage({base:entry, scripts});
            }
            finally { win.URL.revokeObjectURL(url); }
        }
    };

    doc.addEventListener('load', event => {
        const el = event.target;
        if (el.tagName !== 'SCRIPT') return;
        // 本地试玩没有样板 Node 服务。仅跳过同时轮询这两个端点的旧版热重载插件，
        // 以免向静态站或 file:/// 发送 POST。编辑器中的插件原文和同名自定义插件保持不变。
        if (win !== window && el.src === urls.get('project/plugins.js')) {
            const plugins = win.plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1;
            if (typeof plugins?.hotReload === 'function') {
                const source = Function.prototype.toString.call(plugins.hotReload);
                if (/['"]\/reload['"]/.test(source) && /['"]\/hotReload['"]/.test(source))
                    plugins.hotReload = null;
            }
        }
        if (el.src === urls.get('libs/core.js') && win.core?.platform) {
            // 旧引擎把是否可以导入/导出文件等同于 HTTP。目录已授权，只接管初始化时的那次赋值。
            Object.defineProperty(win.core.platform, 'isOnline', {
                configurable:true, enumerable:true, get:() => true,
                set() { Object.defineProperty(this, 'isOnline', {configurable:true, enumerable:true, writable:true, value:true}); }
            });
        }
        if (el.src === urls.get('main.js') && win.main) {
            if (win !== window) win.main.useCompress = false;
            win.main.importFonts = fonts => {
                for (const name of fonts || []) {
                    const face = new win.FontFace(name, 'url("' + urlFor('project/fonts/' + name + '.ttf') + '")');
                    doc.fonts.add(face);
                }
            };
        }
        if (el.src === urls.get('libs/loader.js') && win.loader?.prototype._loadMusic_sync) {
            // 引擎转发公共函数后再适配，避免老版本的 instanceof Function 跨窗口判断失效。
            const init = win.loader.prototype._loadMusic_sync;
            win.loader.prototype._loadMusic_sync = function () {
                win.loader.prototype._loadMusic_sync = init;
                setupAudio(this);
                return init.apply(this, arguments);
            };
        }
    }, true);
    function setupAudio(loader) {
        for (const [method, dir] of [['loadOneSound','sounds'], ['loadOneMusic','bgms']]) {
            const load = loader[method];
            if (!load) continue;
            loader[method] = function (name) {
                const path = 'project/' + dir + '/' + name;
                if (files.has(path) || (dir === 'bgms' && win.main.bgmRemote)) return load.call(this, name);
                win.console.warn('工程中缺少音频文件', path);
            };
        }
        if (win !== window && win.navigator.userActivation?.hasBeenActive === false) {
            // 试玩页是新窗口。浏览器禁止自动播放时，等第一次交互再播标题音乐。
            const control = win.core.control, play = control.playBgm;
            let pending;
            control.playBgm = function (bgm, startTime) {
                pending = [this, bgm, startTime];
            };
            const start = () => {
                doc.removeEventListener('click', start, true);
                doc.removeEventListener('keydown', start, true);
                control.playBgm = play;
                if (pending) play.call(...pending);
            };
            doc.addEventListener('click', start, true);
            doc.addEventListener('keydown', start, true);
        }
    }
    doc.addEventListener('error', event => {
        const el = event.target;
        if (el.tagName === 'SCRIPT') onFailure(Error('无法加载 ' + (el.src.split('#/')[1] || el.src)));
    }, true);
    // 原版素材选择面板通过 innerHTML 创建音频，不经过 .src 赋值。
    function watchMaterials() {
        const materials = doc.getElementById('uieventDiv');
        if (!materials) return;
        new win.MutationObserver(() => {
            for (const audio of materials.querySelectorAll('audio[src]:not([src^="blob:"])')) {
                const src = audio.getAttribute('src'), target = urlFor(src);
                if (src !== target) audio.src = target;
            }
        }).observe(materials, {subtree:true, childList:true});
    }

    // 弹窗和内嵌试玩都从编辑器的最新文件索引装载，Blob URL 由各自的游戏窗口持有。
    async function previewPage(game, onFailure) {
        await fs.whenIdle();
        // 其他工坊页面可能更新了脚本。之前缓存的 File 在文件被改写后会失效。
        const previewFiles = new Map(files);
        const paths = [];
        for (const dir of ['project', 'project/floors']) {
            const names = await new Promise((resolve, reject) =>
                fs.readdir(dir, (err, list) => err ? reject(Error(err)) : resolve(list)));
            for (const name of names) if (/\.js$/i.test(name)) paths.push(dir + '/' + name);
        }
        async function refresh() {
            while (paths.length) {
                const path = paths.pop();
                previewFiles.set(path, await fs.getFile(path));
            }
        }
        await Promise.all(Array.from({length:12}, refresh));
        const source = await (await fs.getFile('index.html')).text();
        const html = new DOMParser().parseFromString(source, 'text/html');
        const runtime = installWorkshopFiles(game, root, {files:previewFiles}, onFailure);
        for (const link of html.querySelectorAll('link[rel="stylesheet"]')) {
            const path = pathOf(link.getAttribute('href'));
            if (!path || !files.has(path)) continue;
            const css = await files.get(path).text();
            const style = html.createElement('style');
            style.textContent = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (all, _, url) => {
                const mapped = runtime.urlFor(url, new URL(path, base).href);
                return mapped === url ? all : 'url("' + mapped + '")';
            });
            link.replaceWith(style);
        }
        for (const el of html.querySelectorAll('[src]')) el.setAttribute('src', runtime.urlFor(el.getAttribute('src')));
        return html;
    }

    async function preview() {
        const game = window.open('about:blank', '_blank');
        if (!game) throw Error('请允许浏览器打开试玩窗口。');
        game.opener = null;
        const target = game.document;
        target.title = '正在载入 ' + root.name;
        try {
            target.open();
            const html = await previewPage(game, err => {
                target.title = '试玩加载失败';
                game.console.error(err);
            });
            target.write('<!DOCTYPE html>\n' + html.documentElement.outerHTML);
            target.close();
        } catch (error) {
            game.close();
            throw error;
        }
    }
    return {urlFor, preview, previewPage, watchMaterials, changed};
}
