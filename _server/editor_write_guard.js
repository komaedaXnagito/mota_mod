// 工坊和原版编辑器共用 fs 接口，只在新版启动后接管工程表和楼层的保存。
function installWorkshopWriteGuard(options) {
    'use strict';
    const {fs, baselines, parser, onConflict, resolveConflict, onSaved, onMerged} = options;
    const {readFile, writeFile, writeMultiFiles, readdir, whenIdle} = fs;
    const decode = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
    const encode = new TextEncoder();
    let pending = Promise.resolve(), writing = 0, locks;
    try { locks = globalThis.navigator?.locks; } catch { /* 部分本地页面禁止访问 Web Locks */ }

    function tracked(name) {
        if (typeof name !== 'string' || /^[\\/]/.test(name)) return;
        const path = name.split(/[\\/]/).filter(part => part && part !== '.').join('/');
        if (/^project\/(data|enemys|maps|icons|items|events|functions|plugins|floors\/[^/]+)\.js$/i.test(path)) return path;
    }
    function fromBase64(value) {
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(value) :
            Uint8Array.from(atob(value), char => char.charCodeAt(0));
        return decode.decode(bytes);
    }
    function toBase64(text) {
        const bytes = encode.encode(text);
        if (bytes.toBase64) return bytes.toBase64();
        let binary = '';
        for (let i = 0; i < bytes.length; i += 32768)
            binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(binary);
    }
    const request = (method, ...args) => new Promise((resolve, reject) =>
        method.call(fs, ...args, (error, value) => error ? reject(error) : resolve(value)));
    function problem(entry, reason, kind = 'error', fields) {
        const {path, localText, baseText, diskText} = entry;
        // 原版有些失败提示经 printe 写入 innerHTML，原文只用于新版的纯文本对比框。
        const message = (path + ' 未保存，' + (reason?.message || reason))
            .replace(/[&<>]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
        const info = {path, kind, message, localText, baseText, diskText, conflicts:[], details:[], canResolve:false, ...fields};
        return Object.assign(Error(message), {info});
    }

    // 同源下所有保存共用一把锁，批量创建楼层时也不与单个文件的保存交错。
    async function exclusive(operation) {
        if (locks?.request) {
            let entered = false;
            try {
                return await locks.request('mota-workshop:project-write', () => {
                    entered = true;
                    return operation(false);
                });
            } catch (error) {
                // 已执行的操作绝不自动重试，避免写入失败后误报成功。
                if (entered || !['SecurityError','NotSupportedError'].includes(error.name)) throw error;
                locks = null;
            }
        }
        return operation(true);
    }

    async function inspect(entries, verify) {
        let names;
        for (const entry of entries) {
            const {path} = entry;
            try {
                if (entry.create) {
                    if (!names) {
                        const list = await request(readdir, 'project/floors');
                        names = new Set(list.map(name => name.toLowerCase()));
                    }
                    if (names.has(path.split('/').pop().toLowerCase()))
                        throw problem(entry, '磁盘中已存在同名楼层', 'conflict');
                } else {
                    const content = await request(readFile, path, 'base64');
                    if (!content) throw Error('磁盘文件为空或已删除');
                    const text = fromBase64(content);
                    if ((entry.approved || verify) && text !== entry.diskText)
                        throw problem(entry, '确认后文件又有变化，请重新保存', 'conflict', {diskText:text});
                    entry.diskText = text;
                }
            } catch (error) {
                throw error.info ? error : problem(entry, error);
            }
        }
    }

    async function commit(entries, paths, values, batch, verify) {
        await inspect(entries, false);
        for (const entry of entries) {
            const {path, baseText, localText, diskText, approved} = entry;
            if (entry.create) {
                entry.text = localText;
                continue;
            }
            let merged;
            try {
                merged = mergeWorkshopFile(path, baseText, localText, diskText, parser, {useLocal:!!approved});
            } catch (error) { throw problem(entry, error); }
            if (merged.conflicts.length) {
                const {conflicts, details, canResolve} = merged;
                throw problem(entry, '同一位置已被修改（' + conflicts[0] + '）', 'conflict',
                    {conflicts, details, canResolve:!!canResolve && !approved});
            }
            if (typeof merged.text !== 'string' || !merged.text.trim()) throw problem(entry, '合并结果为空');
            entry.text = merged.text;
            entry.external = merged.external;
        }
        // 单文件内容未变时不改文件时间，仍按正常保存更新本页基线、回调和通知。
        const write = batch || entries[0].text !== entries[0].diskText;
        if (write) for (const entry of entries) values[entry.index] = toBase64(entry.text);
        // 无 Web Locks 时尽量缩短检查与写盘的间隔，发现任何变化即停，不冒充原子写入。
        if (verify) await inspect(entries, true);
        const result = !write ? '0' : batch ? await request(writeMultiFiles, paths, values) :
            await request(writeFile, paths[0], values[0], 'base64');
        // 当前页内存仍是 localText。若记下合并结果，下次保存就会把别页的更新当成删除。
        for (const entry of entries) baselines.set(entry.path, entry.localText);
        return result;
    }

    async function save(entries, paths, values, encoding, batch) {
        if (paths.length !== values.length) throw Error('文件名与内容数量不一致');
        const seen = new Set();
        for (const entry of entries) {
            const {index, path} = entry;
            if (seen.has(path.toLowerCase())) throw problem(entry, '同一次保存包含重复的文件名', 'conflict');
            seen.add(path.toLowerCase());
            paths[index] = path;
            entry.baseText = baselines.get(path);
            entry.create = !baselines.has(path) && path.startsWith('project/floors/');
            if (!entry.create && typeof entry.baseText !== 'string') throw problem(entry, '缺少本页打开时的版本');
            try {
                const value = values[index];
                if (typeof value !== 'string' || !['base64','utf8','utf-8'].includes(encoding)) throw Error('编码无效');
                entry.localText = encoding === 'base64' ? fromBase64(value) : value;
                if (!entry.localText.trim()) throw Error('待保存内容为空');
            } catch (error) { throw problem(entry, error); }
        }
        while (true) {
            try {
                return await exclusive(verify => commit(entries, paths, values, batch, verify));
            } catch (error) {
                // 对比窗口只暂停本页的队列，其他页面在用户考虑期间仍可正常保存。
                const info = error.info;
                if (!info?.canResolve || !resolveConflict || await resolveConflict(info) !== true) throw error;
                entries.find(entry => entry.path === info.path).approved = true;
            }
        }
    }

    function enqueue(entries, paths, values, encoding, batch, callback) {
        writing++;
        pending = pending.then(() => save(entries, paths, values, encoding, batch)).then(result => {
            writing--;
            try {
                for (const {path, external, baseText, localText, diskText, text} of entries) {
                    const versions = {baseText, localText, diskText, text};
                    onSaved?.(path, versions, external);
                    if (external) onMerged?.(path, versions);
                }
            } finally { callback?.(null, result); }
        }, error => {
            writing--;
            const info = error.info || problem(entries[0], error).info;
            try { onConflict?.(info); }
            finally { callback?.(info.message, null); }
        }).catch(error => console.error(error));
    }
    fs.writeFile = function (name, data, encoding, callback) {
        const path = tracked(name);
        if (!path) return writeFile.apply(this, arguments);
        enqueue([{path, index:0}], [name], [data], encoding, false, callback);
    };
    fs.writeMultiFiles = function (names, data, callback) {
        const entries = names.map((name, index) => ({path:tracked(name), index})).filter(entry => entry.path);
        if (!entries.length) return writeMultiFiles.apply(this, arguments);
        enqueue(entries, names.slice(), data.slice(), 'base64', true, callback);
    };
    // 本地试玩装载前等待实际的磁盘写入，包括上个回调刚刚发起的下一次保存。
    fs.whenIdle = async () => {
        let last;
        do {
            last = pending;
            await last;
            await whenIdle?.call(fs);
        } while (last !== pending);
    };
    return {whenIdle:fs.whenIdle, get hasLocks() { return !!locks?.request; }, get busy() { return writing > 0; }};
}
