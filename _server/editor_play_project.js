// 每局独立的工程更新队列。文件读取和素材解码可以异步，写入游戏只在空闲的 tick 内进行。
function createPlayProjectSync(options) {
    'use strict';
    const {signal, onReloadRequired} = options || {};
    const pending = new Map(), errors = new Map();
    let weak;
    signal?.addEventListener('abort', () => {
        for (const job of pending.values()) job.controller?.abort();
        pending.clear();
        weak = null;
    }, {once:true});

    // 新文件可能损坏或已删除，不能等下一份成功解码后才作废旧任务。
    // 表没有 controller，脚本按独立 Symbol 排队，只有完整资源使用文件路径作键。
    function cancel(path) {
        const job = pending.get(path);
        if (!job?.controller) return false;
        pending.delete(path);
        job.controller.abort();
        return true;
    }

    function enqueue(change) {
        if (signal?.aborted) return;
        const path = change.path || 'project/' + change.table + '.js';
        // 函数补丁依赖上次的版本，须按顺序应用。素材是完整文件，同一路径只取最新。
        const key = change.apply && path.endsWith('.js') ? Symbol(path) : path;
        const previous = pending.get(key);
        cancel(path);
        const job = {...change, path};
        if (change.apply) job.controller = new AbortController();
        else if (previous) {
            job.before = previous.before;
            if (change.table === 'data') {
                // data 的通知只包含允许热更新的字段，各次通知的字段可以不同。
                const combine = (a, b) => Object.fromEntries(['values','flags','firstData']
                    .map(key => [key, {...a[key], ...b[key]}]));
                job.before = combine(change.before, previous.before);
                job.after = combine(previous.after, change.after);
            }
        }
        pending.set(key, job);
    }

    function failed(key, job, error) {
        if (signal?.aborted || pending.get(key) !== job) return;
        pending.delete(key);
        const reason = error?.message || String(error);
        errors.set(job.path, job.path + ' 更新失败，' + reason + '，请重开试玩');
        onReloadRequired?.(job.path, reason);
    }

    function apply(win) {
        const game = win.core;
        let redraw = false, refresh = false;
        if (weak && !game.status.hero.flags.weak) {
            if (game.values.weakValue === weak.before) game.values.weakValue = weak.after;
            weak = null;
            refresh = true;
        }
        for (const [key, job] of pending) {
            if (job.loading) continue;
            try {
                if (job.apply) {
                    const result = job.ready ? job.commit : job.apply(win, job.controller.signal);
                    if (result?.then) {
                        job.loading = true;
                        result.then(commit => {
                            if (pending.get(key) !== job) return;
                            Object.assign(job, {loading:false, ready:true, commit});
                        }, error => failed(key, job, error));
                        continue;
                    }
                    if (typeof result === 'function') result();
                    redraw ||= job.redraw !== false;
                } else {
                    applyWorkshopPlayTable(win, job, (before, after) => {
                        // 解除衰弱时引擎按原值恢复攻防，不能在两次操作间更换扣减值。
                        weak = {before:weak?.before ?? before, after};
                        if (weak.before === weak.after) weak = null;
                    });
                    redraw ||= job.table === 'maps' || job.table === 'icons';
                    refresh = true;
                }
                pending.delete(key);
                if (errors.delete(job.path)) options?.onRecovered?.(job.path);
            } catch (error) { failed(key, job, error); }
        }
        if (refresh || redraw) {
            if (game.status.checkBlock) game.status.checkBlock.cache = new win.Object();
            game.status.number2Block = new win.Object();
            game.status.id2number = new win.Object();
        }
        return {redraw, refresh};
    }

    return {
        enqueue, apply, cancel,
        get pending() { return pending.size > 0 || !!weak; },
        get error() { return errors.values().next().value; },
        get waiting() {
            if (!pending.size && weak) return '等待衰弱解除后更新衰弱值';
            for (const job of pending.values()) if (job.loading) return '正在加载 ' + job.path;
        }
    };
}

// 主编辑器已筛选允许变动的字段。这里只处理纯数据，不跨窗口传递可变对象。
function applyWorkshopPlayTable(win, update, deferWeak) {
    'use strict';
    const {table, before, after} = update;
    const game = win.core, flags = game.status.hero.flags;
    const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
    const copy = value => value == null ? value : win.JSON.parse(JSON.stringify(value));
    function patch(target, old, next, skip) {
        for (const field of new Set([...Object.keys(old), ...Object.keys(next)])) {
            if (equal(old[field], next[field]) || skip?.(field)) continue;
            if (!Object.hasOwn(next, field)) delete target[field];
            else target[field] = copy(next[field]);
        }
    }
    if (table === 'events') {
        // 公共事件由引擎在触发时预编译，旧数组可能已经变过，按事件名替换。
        patch(game.events.commonEvent, before.commonEvent, after.commonEvent);
        return;
    }
    if (table === 'data') {
        for (const key of ['values','flags','firstData']) {
            const old = before[key] || {}, next = after[key] || {};
            if (!Object.keys(next).length) continue;
            patch(game[key], old, next, field => {
                // 存档读取会核对 core.firstData.version，本次试玩保留原存档版本。
                if (key === 'firstData' && field === 'version') return true;
                if (key === 'flags' && Object.hasOwn(flags.globalFlags || {}, field)) return true;
                if (key === 'values' && field === 'weakValue' && flags.weak) {
                    deferWeak(old[field], next[field]);
                    return true;
                }
                return !equal(game[key][field], old[field]);
            });
            patch(game.data[key], old, next);
        }
        const info = after.firstData;
        if (info?.title != null) {
            if (game.dom.logoLabel) game.dom.logoLabel.textContent = info.title;
            const logo = win.document?.getElementById('startLogo');
            if (logo) logo.textContent = info.title;
            if (win.document) win.document.title = info.title + ' - HTML5魔塔';
        }
        if (info?.version != null && game.dom.versionLabel) game.dom.versionLabel.textContent = info.version;
        return;
    }
    if (!['maps','icons','enemys','items'].includes(table)) throw Error('该表需要重新初始化');
    const changed = Object.keys(after).filter(id => !equal(before[id], after[id]));
    const source = table === 'maps' ? game.maps.blocksInfo : game[table][table];
    for (const id of changed) {
        if (!source[id] || !before[id] || (table !== 'maps' && !game.material[table][id]))
            throw Error('找不到原有配置 ' + id);
    }
    if (table === 'maps') {
        const numbers = new Set(changed.map(Number)), blocks = [];
        // 仅刷新仍存在的图块。不能按原地图重建，否则会复活怪物并覆盖剧情换块。
        for (const [id, map] of Object.entries(game.status.maps)) {
            if (map.deleted || !map.blocks) continue;
            for (const block of map.blocks) {
                if (!numbers.has(block.id)) continue;
                const init = () => game.maps.initBlock(block.x, block.y, block.id, true, game.floors[id]).event;
                blocks.push({block, init, old:init()});
            }
        }
        for (const id of changed) patch(source[id], before[id], after[id]);
        for (const {block, init, old} of blocks)
            patch(block.event, old, init(), field => !equal(block.event[field], old[field]));
        return;
    }
    for (const id of changed) {
        const live = game.material[table][id], old = before[id], next = after[id];
        const reverse = table === 'enemys' && source[id].faceIds?.down && source[id].faceIds.down !== id;
        if (!reverse) patch(live, old, next, field => {
            if (table === 'enemys' && Object.hasOwn(flags.enemyInfo?.[id] || {}, field)) return true;
            // useItemEvent 和公共事件一样会被预编译，其余字段保留脚本对本局的直接修改。
            return field !== 'useItemEvent' && !equal(live[field], old[field]);
        });
        patch(source[id], old, next);
    }
    if (table === 'icons') delete game.icons.allIconIds;
}
