// 只读取已登记的楼层。首次读取也交给调用方与打开工程时的基线比较。
function createWorkshopFloorWatcher(options) {
    'use strict';
    const {fs, local, getFloorIds, getCurrentId, getPriorityIds, onChange, onError,
        interval = 1000, batchSize = local ? 12 : 3, settle = 100} = options;
    const entries = new Map(), decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
    const win = globalThis.window, doc = globalThis.document;
    let cursor = 0, timer, pending;

    // 工坊自己保存时废弃在途读取。即使合并后文件与上次读取相同，也要重新核对。
    function invalidate(id) { entries.delete(id); }

    async function read(path, previous) {
        if (local) {
            const file = await fs.getFile(path);
            const stamp = file.lastModified + ':' + file.size;
            // 时间戳精度有限，等长改写也要定期重新核对正文。
            if (previous?.stamp === stamp && Date.now() < previous.until) return previous;
            return {text:decoder.decode(await file.arrayBuffer()), stamp, until:Date.now() + 10000};
        }
        // 启动服务的 fs 以 x-user-defined 接收响应，用 base64 保留中文和换行。
        const encoded = await new Promise((resolve, reject) =>
            fs.readFile(path, 'base64', (error, data) => error ? reject(Error(error)) : resolve(data)));
        const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(encoded) :
            Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        return {text:decoder.decode(bytes)};
    }

    function report(entry, error) {
        // 文件删除又恢复，或修正成最后一次成功读取的内容，也需要清除上一次错误。
        entry.file = undefined;
        const message = String(error.message || error);
        if (entry.error !== message) {
            entry.error = message;
            onError?.(entry.id, error);
        }
    }
    function live(entry) {
        return entries.get(entry.id) === entry && getFloorIds().includes(entry.id);
    }
    async function inspect(entry) {
        const path = 'project/floors/' + entry.id + '.js';
        try {
            let file;
            try { file = await read(path, entry.file); }
            catch (error) { if (!settle) throw error; }
            if (!live(entry)) return;
            if (settle && (!file || file.text !== entry.file?.text)) {
                // 外部编辑器可能先删后建或分段写入。只报告持续的错误、交付稳定的正文。
                await new Promise(resolve => setTimeout(resolve, settle));
                await fs.whenIdle?.();
                if (!live(entry)) return;
                const verified = await read(path);
                if (verified.text !== file?.text) return;
                file = verified;
            }
            if (!file.text.trim()) throw Error('楼层文件为空');
            return file;
        } catch (error) {
            if (live(entry)) report(entry, error);
        }
    }

    async function check() {
        const ids = new Set(getFloorIds());
        for (const id of entries.keys()) if (!ids.has(id)) invalidate(id);
        const selected = new Set([getCurrentId(), ...(getPriorityIds?.() || [])].filter(id => ids.has(id)));
        // 当前编辑层、试玩层每轮都查。其余楼层轮转，限制大型塔每秒的读取量。
        const all = [...ids], limit = selected.size + batchSize;
        for (let i = 0; i < all.length && selected.size < limit; i++) {
            cursor %= all.length;
            selected.add(all[cursor++]);
        }
        const batch = Array.from(selected, id => {
            if (!entries.has(id)) entries.set(id, {id});
            return entries.get(id);
        });
        await fs.whenIdle?.();
        const files = await Promise.all(batch.map(entry => live(entry) && inspect(entry)));
        // 读取可并行，更新工坊状态则按优先顺序逐个执行。
        for (const [i, entry] of batch.entries()) {
            const file = files[i];
            if (!file || !live(entry)) continue;
            try {
                if (entry.retry || file.text !== entry.file?.text)
                    entry.retry = await onChange(entry.id, file.text) === false;
                entry.error = undefined;
                entry.file = file;
            } catch (error) {
                if (live(entry)) report(entry, error);
            }
        }
    }

    function scan() {
        if (doc?.hidden) return;
        if (pending) return pending;
        const task = check().finally(() => { if (pending === task) pending = null; });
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
        clearInterval(timer);
        timer = pending = null;
        entries.clear();
        win?.removeEventListener('focus', scan);
        doc?.removeEventListener('visibilitychange', scan);
    }
    return {start, stop, scan, invalidate};
}
