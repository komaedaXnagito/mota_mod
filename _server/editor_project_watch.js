// 只负责发现磁盘变化。解析工程脚本、更新画布和处理冲突由调用方完成。
function createWorkshopProjectWatcher(options) {
    'use strict';
    const {fs, local, getFloorIds, onChange, onError, interval = 1000, settle = 120,
        batchSize = local ? 48 : 8, fetch:request = globalThis.fetch} = options;
    const tables = /^project\/(?:data|enemys|events|functions|icons|items|maps|plugins)\.js$/;
    const project = /^(?:project|extensions|libs)\//;
    const editor = /^(?:_server|editor-modern)\/(?:editor[^/]*\.(?:js|css)|template\.html|fs\.js|MotaAction(?:\.g4|Parser\.js)|(?:css|table|blockly|monaco|CodeMirror|thirdparty|vendor)\/[^/]+\.(?:js|css))$/;
    const rootFile = /^(?:index\.html|editor[^/]*\.html|main\.js|styles\.css|logo\.png)$/;
    const ignore = /(?:^|\/)(?:\.|(?:node_modules|__pycache__|_saves|tests?|cache)\/)|(?:~|\.(?:bak|tmp|swp|pyc))$|[\\:\0]/i;
    const win = globalThis.window, doc = globalThis.document;
    const states = new Map(), errors = new Map(), listings = new Map();
    const opened = globalThis.performance?.timeOrigin || Date.now();
    let ready = false, legacy = !request, head = true, cursor = 0, dirCursor = 0, generation = 0, timer, pending;

    function tracked(path) {
        if (!path || ignore.test(path) || path.startsWith('/')) return false;
        if (path.startsWith('libs/thirdparty/')) return path.endsWith('.js');
        return project.test(path) || editor.test(path) || rootFile.test(path);
    }
    function report(path, error) {
        const message = String(error.message || error);
        if (errors.get(path) === message) return;
        errors.set(path, message);
        onError?.(path, error instanceof Error ? error : Error(message));
    }
    // 用新的状态对象作废已经开始的读取。保存与外部写入紧邻时，只忽略自己写入的内容。
    function acknowledge(path, expected) {
        path = path.replace(/\\/g, '/').replace(/^\.\//, '');
        if (!tracked(path)) return;
        if (typeof expected === 'string') expected = new TextEncoder().encode(expected);
        states.set(path, {own:true, expected});
    }
    function invalidate(path) {
        path = path.replace(/\\/g, '/').replace(/^\.\//, '');
        if (tracked(path)) states.set(path, {force:true});
    }

    async function parallel(list, worker, count = 6) {
        let index = 0;
        async function next() {
            while (index < list.length) await worker(list[index++]);
        }
        await Promise.all(Array.from({length:Math.min(list.length, count)}, next));
    }
    function rotate(paths, size, start) {
        if (!paths.length) return [];
        start %= paths.length;
        return paths.slice(start, start + size).concat(paths.slice(0, Math.max(0, start + size - paths.length)));
    }

    // 目录授权模式只枚举工程内容，不递归遍历用户选择目录里的存档、版本库或其他资料。
    async function directories(root) {
        const found = new Map();
        async function visit(folder, prefix) {
            for await (const child of folder.values()) {
                const path = prefix + child.name;
                if (child.kind === 'file') {
                    if (tracked(path)) found.set(path, {handle:child});
                } else if (!ignore.test(path + '/') && (project.test(path + '/') ||
                    /^(?:_server|editor-modern)(?:\/(?:css|table|blockly|monaco|CodeMirror|thirdparty|vendor))?$/.test(path)))
                    await visit(child, path + '/');
            }
        }
        await visit(root, '');
        return found;
    }

    // 旧启动服务的 listFile 只列文件，没有子目录或修改时间。按标准工程目录分批轮查。
    const dirs = ['.', 'project', 'project/floors', 'libs', 'libs/thirdparty', 'extensions',
        ...['animates','autotiles','bgms','fonts','images','materials','sounds','tilesets'].map(d => 'project/' + d),
        '_server', '_server/css', '_server/table', '_server/blockly', '_server/monaco',
        '_server/thirdparty','_server/CodeMirror','_server/vendor'];
    if (doc?.querySelector?.('script[src^="editor-modern/"],link[href^="editor-modern/"]'))
        dirs.push('editor-modern', 'editor-modern/css', 'editor-modern/blockly', 'editor-modern/monaco', 'editor-modern/thirdparty');
    const absent = new Set();
    function parent(path) { return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.'; }
    async function legacyIndex(recheck) {
        const available = dirs.filter(d => !absent.has(d));
        let next = recheck ? recheck.map(parent) : ready ? rotate(available, 2, dirCursor) : available;
        if (!recheck) {
            dirCursor += next.length;
            for (const [path, state] of states) if (state.own || state.force) next.push(parent(path));
        }
        next = Array.from(new Set(next));
        await parallel(next, async dir => {
            const names = await new Promise(resolve => fs.readdir(dir, (error, list) => {
                if (!error) return resolve(list);
                // 不存在的可选目录只探测一次。连接问题保留上次结果，避免误报整目录删除。
                if (!listings.has(dir) && !['project','libs','_server'].includes(dir)) {
                    absent.add(dir);
                    return resolve(null);
                }
                if (listings.has(dir) && /404|NotFound|找不到/.test(String(error))) return resolve([]);
                report(dir, error);
                resolve(null);
            }));
            if (!Array.isArray(names)) return;
            absent.delete(dir);
            errors.delete(dir);
            listings.set(dir, names.filter(name => typeof name === 'string' && !/[\\/]/.test(name))
                .map(name => dir === '.' ? name : dir + '/' + name).filter(tracked));
        });
        const found = new Map();
        for (const paths of listings.values()) for (const path of paths) found.set(path, {});
        return found;
    }
    async function index(recheck) {
        if (local?.root) return directories(local.root);
        if (!local && !legacy) {
            const response = await request('/__workshop_files__', {cache:'no-store', redirect:'error'});
            if (response.ok) {
                let listing;
                try { listing = await response.json(); } catch { /* 旧服务可能返回 HTML */ }
                if (listing?.version === 1 && listing.files && typeof listing.files === 'object' && !Array.isArray(listing.files)) {
                    const found = new Map();
                    for (const [path, stamp] of Object.entries(listing.files))
                        if (tracked(path)) found.set(path, {stamp});
                    return found;
                }
            }
            if (ready || response.status >= 500) throw Error('工程文件清单读取失败');
            legacy = true;
        }
        return legacyIndex(recheck);
    }

    const fileStamp = file => file.lastModified + ':' + file.size;
    const url = path => path.split('/').map(encodeURIComponent).join('/');
    async function bytes(path, info) {
        if (info.bytes) return info.bytes;
        if (info.file) return new Uint8Array(await info.file.arrayBuffer());
        if (request) {
            const response = await request(url(path), {cache:'no-store'});
            if (!response.ok) throw Error('HTTP ' + response.status);
            return info.bytes = new Uint8Array(await response.arrayBuffer());
        }
        const data = await new Promise((resolve, reject) =>
            fs.readFile(path, 'base64', (error, value) => error ? reject(Error(error)) : resolve(value)));
        return info.bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    }
    async function observe(path, state, info) {
        if (info.stamp != null) return; // 新版服务一次返回全工程的纳秒时间戳及文件长度
        if (local) {
            info.file = await (info.handle ? info.handle.getFile() : fs.getFile(path));
            info.stamp = fileStamp(info.file);
            return;
        }
        // 老服务优先用 HEAD。只有没有版本头的文件才退回内容比较，大文件降低读取频率。
        let size;
        if (request && head) {
            const response = await request(url(path), {method:'HEAD', cache:'no-store'});
            if (response.ok) {
                const etag = response.headers.get('etag'), modified = response.headers.get('last-modified');
                size = response.headers.get('content-length');
                if (etag || modified) {
                    const time = Date.parse(modified), server = Date.parse(response.headers.get('date')) || Date.now();
                    info.early = time > server - (Date.now() - opened) + 1000;
                    info.version = (etag || modified) + ':' + size;
                    // HTTP 修改时间精确到秒。刚写过的文件在秒界两侧校验正文，避免漏掉等长连写。
                    info.verify = (!etag || etag.startsWith('W/')) && Math.abs(time - server) < 2000;
                    if (!info.verify && !state.verify) {
                        info.stamp = info.version === state.version ? state.stamp : info.version;
                        return;
                    }
                }
            } else if ([405,501].includes(response.status)) head = false;
            else throw Error('HTTP ' + response.status);
        }
        if (!info.version && state.next > Date.now() && (!size || Number(size) === state.size)) {
            Object.assign(info, {stamp:state.stamp, next:state.next, size:state.size});
            return;
        }
        const data = await bytes(path, info);
        let hash = 2166136261;
        for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data[i], 16777619);
        info.stamp = hash + ':' + data.length;
        info.size = data.length;
        if (data.length > 512 * 1024) info.next = Date.now() + 60000;
    }

    // 本地初始 File 来自真正加载进工坊的工程，即使启动期间文件已被替换也能识别。
    if (local?.files) for (const [path, file] of local.files) {
        if (tracked(path)) states.set(path, {stamp:fileStamp(file), first:true});
    }
    async function check(epoch) {
        await fs.whenIdle?.();
        if (generation !== epoch) return;
        const previous = new Map(states), found = await index();
        if (generation !== epoch) return;
        const floors = new Set(getFloorIds().map(id => 'project/floors/' + id.toLowerCase() + '.js'));
        const priority = [], rest = [];
        for (const path of new Set([...found.keys(), ...previous.keys()])) {
            if (previous.get(path) !== states.get(path)) continue;
            if (floors.has(path.toLowerCase())) {
                // 楼层本身交给地图检测器。仅改变登记状态时，不误判为新增或删除文件。
                if (found.has(path)) states.set(path, {first:true});
                else states.delete(path);
                continue;
            }
            if (!previous.has(path)) {
                const first = !ready && !(local?.files && project.test(path));
                const state = {first, added:!first};
                previous.set(path, state);
                states.set(path, state);
            }
            const state = previous.get(path);
            if (!found.has(path) || found.get(path).stamp != null || tables.test(path) ||
                state.added || state.force || state.own || state.retry) priority.push(path);
            else rest.push(path);
        }
        ready = true;
        // 旧版服务首次分批建立元数据基线，完成后降低后台请求量。
        const warming = legacy && !local && !options.batchSize && rest.some(path => previous.get(path).stamp == null);
        const background = rotate(rest, Math.min(rest.length, warming ? 32 : batchSize), cursor);
        cursor += background.length;
        const selected = priority.concat(background);
        const current = path => generation === epoch && previous.get(path) === states.get(path);
        const changes = new Map();
        await parallel(selected, async path => {
            if (!current(path)) return;
            const info = found.get(path), state = previous.get(path);
            try {
                if (info) await observe(path, state, info);
                let kind;
                if (!info) kind = 'delete';
                else if (state.first && tables.test(path)) kind = 'initial';
                else if (state.added) kind = 'add';
                else if (state.force || state.retry || (state.first && info.early) ||
                    (state.stamp != null && state.stamp !== info.stamp))
                    kind = 'change';
                if (state.own) {
                    const expected = state.expected;
                    let matches = expected === undefined || (!info && expected === null);
                    if (info && expected != null) {
                        const disk = await bytes(path, info);
                        matches = expected.length === disk.length && disk.every((byte, i) => byte === expected[i]);
                    }
                    kind = matches ? null : info ? 'change' : 'delete';
                }
                changes.set(path, kind);
            } catch (error) {
                if (current(path)) report(path, error);
            }
        });
        // 先清空再写入或先删后建都是常见保存方式。二次取样只对发生变化的文件做确认。
        const confirm = selected.filter(path => {
            const kind = changes.get(path);
            return kind && kind !== 'initial' && !previous.get(path).retry;
        });
        if (settle && confirm.length) {
            await new Promise(resolve => setTimeout(resolve, settle));
            if (generation !== epoch) return;
            const verified = await index(confirm);
            await parallel(confirm, async path => {
                if (!current(path)) return;
                const latest = verified.get(path);
                try {
                    if (latest) await observe(path, previous.get(path), latest);
                    if (latest?.stamp !== found.get(path)?.stamp) changes.delete(path);
                    else if (latest?.file || latest?.bytes) found.set(path, latest);
                } catch {
                    changes.delete(path); // 可能正在替换，等下轮重新确认
                }
            });
        }
        await fs.whenIdle?.();
        // 先并行取元数据，再串行通知，避免多个文件同时改写工坊内存。false 表示稍后重试。
        for (const path of selected) {
            if (!current(path) || !changes.has(path)) continue;
            const kind = changes.get(path), info = found.get(path);
            const next = info && {stamp:info.stamp, size:info.size, next:info.next,
                version:info.version, verify:info.verify};
            try {
                if (kind && await onChange(path, kind, info || {}) === false) {
                    if (current(path)) states.set(path, {...previous.get(path), retry:true});
                    continue;
                }
                errors.delete(path);
            } catch (error) {
                if (current(path)) report(path, error);
            }
            if (!current(path)) continue;
            if (next) states.set(path, next);
            else states.delete(path);
        }
    }
    function scan() {
        if (doc?.hidden) return;
        if (pending) return pending;
        const epoch = generation;
        const task = check(epoch).then(() => errors.delete(''), error => {
            if (epoch === generation) report('', error);
        }).finally(() => { if (pending === task) pending = null; });
        return pending = task;
    }
    function start() {
        if (timer != null) return pending;
        win?.addEventListener('focus', scan);
        doc?.addEventListener('visibilitychange', scan);
        timer = setInterval(scan, interval);
        return scan();
    }
    function stop() {
        generation++;
        clearInterval(timer);
        timer = pending = null;
        win?.removeEventListener('focus', scan);
        doc?.removeEventListener('visibilitychange', scan);
    }
    return {start, stop, scan, acknowledge, invalidate};
}
