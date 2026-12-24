// 磁盘热更新和试玩共用同一份视图。画笔和撤销先改 editor.map 等数组，
// 保存时才写回 currentFloorData。切层后展开的全零图层仍等同于 []。
function workshopFloorSnapshot(editor, core, id) {
    const floor = {...core.floors[id]};
    if (id === editor.currentFloorId) {
        for (const key of editor.dom.maps)
            floor[key] = editor[key].map(row => row.map(tile => tile?.idnum ?? tile ?? 0));
    }
    floor.autoEvent ??= {};
    for (const layer of editor.dom.canvas) {
        const key = layer + 'map';
        if (!floor[key]?.some(row => row.some(Boolean))) floor[key] = [];
    }
    return floor;
}

// 只更新试玩窗口的数据。基线来自上一次编辑器快照，不能用游戏地图代替，
// 否则每次画图都会把已经捡走的物品、打掉的怪物和打开的门复原。
function createPlayMapSync(editor, core, gameWindow) {
    'use strict';
    const game = gameWindow.core;
    const baseline = new Map();
    // 外部文件可以更新任意楼层。暂停或等候事件期间累计楼层 ID，恢复后只读最新快照。
    const external = new Set();
    let lastFloor = editor.currentFloorId, resized = [];
    // 单项或批量编辑保存成功后，工坊会用一份新表刷新显伤预览。
    // 仅比较刷新过的表，避免每次画图都扫描所有怪物和道具。
    const tables = {enemys:core.material?.enemys, items:core.material?.items};
    const fields = {
        enemys:['name','hp','atk','def','money','exp','experience','point','special','value','n','range','zoneSquare','add'],
        items:['name','text','itemEffect','itemEffectTip','useItemEffect','canUseItemEffect','useItemEvent']
    };
    function updateTables(checkOnly = false) {
        let changed = false;
        for (const key of Object.keys(tables)) {
            const before = tables[key], after = core.material?.[key];
            if (!before || !after || before === after) continue;
            for (const [id, item] of Object.entries(after)) {
                const prev = before[id], source = game[key]?.[key]?.[id], live = game.material[key]?.[id];
                if (!item || !prev || !source || !live || prev.cls !== item.cls) continue;
                // 多朝向怪物的非正面属性由引擎映射，不能把映射结果写回原表。
                if (source.faceIds?.down && source.faceIds.down !== id) continue;
                for (const field of fields[key]) {
                    if (prev[field] === item[field]) continue;
                    const text = JSON.stringify(item[field]);
                    if (JSON.stringify(prev[field]) === text) continue;
                    if (checkOnly) return true;
                    if (JSON.stringify(source[field]) === text) continue;
                    const targets = [source];
                    // 外部工程表可能已经应用过同一份更新，不能再覆盖本局剧情或脚本改写的属性。
                    const override = key === 'enemys' && Object.hasOwn(game.status.hero.flags.enemyInfo?.[id] || {}, field);
                    if (!override && (field === 'useItemEvent' || JSON.stringify(live[field]) === JSON.stringify(source[field])))
                        targets.push(live);
                    for (const target of targets) {
                        if (text === undefined) delete target[field];
                        else target[field] = gameWindow.JSON.parse(text);
                    }
                    changed = true;
                }
            }
            if (!checkOnly) tables[key] = after;
        }
        if (changed) game.status.number2Block = new gameWindow.Object();
        return changed;
    }

    function changedBlocks(prev, next) {
        const changed = new Set();
        for (let y = 0; y < next.height; y++) {
            for (let x = 0; x < next.width; x++) {
                if ((prev.map[y]?.[x] || 0) !== (next.map[y]?.[x] || 0)) changed.add(y * next.width + x);
            }
        }
        // 空地上的事件、传送点也有 block。战后/拾取等事件由引擎直接查楼层数据。
        for (const key of ['events', 'changeFloor']) {
            const a = prev[key] || {}, b = next[key] || {};
            for (const loc of new Set([...Object.keys(a), ...Object.keys(b)])) {
                if (game.same(a[loc], b[loc])) continue;
                const [x, y] = loc.split(',').map(Number);
                if (x >= 0 && x < next.width && y >= 0 && y < next.height)
                    changed.add(y * next.width + x);
            }
        }
        return changed;
    }

    function replaceBlocks(map, floor, changed) {
        const {floorId: id, width} = floor, {flags} = game.status.hero;
        // 只清除被编辑位置的临时覆盖，同一楼层其余位置仍保留游戏进度。
        const disabled = flags.__disabled__?.[id];
        if (disabled) flags.__disabled__[id] = disabled.map(list => list.filter(i => !changed.has(i)));
        map.blocks = map.blocks.filter(block => !changed.has(block.y * width + block.x));
        for (const i of changed) {
            const x = i % width, y = Math.floor(i / width), loc = x + ',' + y;
            delete flags.__opacity__?.[id]?.[i];
            delete flags.__filter__?.[id]?.[i];
            delete flags.enemyOnPoint?.[id]?.[loc];
            // 此工程的「彻底删除」插件另存事件禁用标记。
            if (game.removeBlockThoroughly) delete flags['R' + id + ',' + loc];
            const block = game.maps.initBlock(x, y, floor.map[y]?.[x] || 0, true, floor);
            if (block.id || block.event.trigger) map.blocks.push(block);
        }
        delete game.status.mapBlockObjs[id];
        game.getMapArray(id, true);
    }

    function updateLayers(prev, floor) {
        const id = floor.floorId, {flags} = game.status.hero;
        for (const layer of editor.dom.canvas) {
            const key = layer + 'map';
            if (game.same(prev[key], floor[key])) continue;
            // 背景和前景的变更及显隐都存在 flags 中，重绘前需去掉同一格的覆盖。
            for (const suffix of ['v__', 'd__']) {
                const values = flags['__' + layer + suffix];
                if (values?.[id]) values[id] = values[id].filter(([x, y]) =>
                    (prev[key]?.[y]?.[x] || 0) === (floor[key]?.[y]?.[x] || 0));
            }
            delete game.status[key + 's']?.[id];
        }
    }

    // 与 core._init_flags 的自动事件编译、排序规则保持一致。保留装备和插件事件，
    // 不重置本局已执行的自动事件标记。
    function refreshAutoEvents(ids, initial) {
        const compiled = [];
        for (const floorId of ids) {
            for (const [loc, group] of Object.entries(game.floors[floorId].autoEvent || {})) {
                const [x, y] = loc.split(',').map(Number);
                for (const [index, source] of Object.entries(group || {})) {
                    if (!source?.condition || !source.data) continue;
                    const entry = game.clone(source);
                    Object.assign(entry, {floorId, x, y, index, symbol: [floorId, x, y, index].join('@')});
                    entry.condition = game.replaceValue(entry.condition);
                    entry.data = game.precompile(entry.data);
                    compiled.push(entry);
                }
            }
        }
        function compare(a, b) {
            if (a.floorId == null || b.floorId == null) return Number(a.floorId == null) - Number(b.floorId == null);
            return (b.priority || 0) - (a.priority || 0) ||
                game.floorIds.indexOf(a.floorId) - game.floorIds.indexOf(b.floorId) ||
                a.x - b.x || a.y - b.y || a.index - b.index;
        }
        for (const target of initial ? [game.initStatus] : [game.initStatus, game.status]) {
            const events = target.autoEvents.filter(event => !ids.has(event.floorId));
            for (const entry of compiled) events.push(game.clone(entry));
            target.autoEvents = events.sort(compare);
        }
    }

    function sync(all, {initial = false, checkOnly = false, redraw = false, refresh = false} = {}) {
        const reordered = core.floorIds.length !== game.floorIds.length ||
            core.floorIds.some((id, i) => id !== game.floorIds[i]);
        if (checkOnly && reordered) return true;
        if (!initial && reordered && game.floorIds.some(id => !core.floorIds.includes(id)))
            throw Error('已删除或重命名楼层，请重新开始试玩');
        const ids = all || reordered ? core.floorIds : new Set([lastFloor, editor.currentFloorId, ...external, ...resized]);
        const edits = [], autoEvents = new Set(), skipped = [];
        for (const id of ids) {
            if (!core.floors[id] && !core.floorIds.includes(id)) continue;
            const before = baseline.get(id);
            if (!initial && before) {
                // 显隐、透明度等进度用 y * width + x 编号。保留旧尺寸和旧地图，其他层仍可同步。
                const old = game.floors[id], next = core.floors[id];
                const incompatible = old.width !== next.width || old.height !== next.height;
                // 只在尺寸失配或恢复时更新提示，不让每次选点都触发一次失败的同步。
                if (checkOnly && incompatible !== resized.includes(id)) return true;
                if (incompatible) {
                    skipped.push(id);
                    continue;
                }
            }
            const text = JSON.stringify(workshopFloorSnapshot(editor, core, id));
            if (!initial && text === before) continue;
            // 游戏大量使用 instanceof Array / Object，需在 iframe 内创建数据。
            const floor = gameWindow.JSON.parse(text);
            const prev = initial || !before ? null : gameWindow.JSON.parse(before);
            // 撤销可能改变事件键的顺序。选点时表格还会给已有自动事件补一个 null 槽位。
            // 仅在快照文本不同时做结构比较，忽略这两类无实际效果的变化。
            if (prev && game.same(prev, floor)) continue;
            if (checkOnly) return true;
            edits.push({id, floor, prev, text});
        }

        // 查询不能推进楼层或图块表基线，否则暂停期间的修改会被提前消费。
        if (checkOnly) {
            // 所有被通知的楼层均与基线一致（例如暂停后又撤销）。
            external.clear();
            return updateTables(true);
        }
        if (reordered) game.floorIds.splice(0, game.floorIds.length, ...core.floorIds);
        for (const {id, floor, prev, text} of edits) {
            const map = prev && game.status.maps[id];
            const changed = map && !map.deleted && changedBlocks(prev, floor);
            // 先用旧楼层解开尚未访问楼层的压缩存档。
            if (changed?.size) game.extractBlocks(id);
            game.floors[id] = floor;
            game.maps._initFloors(id);
            const fresh = game.initStatus.maps[id] = game.maps.loadFloor(id);
            if (!game.same(prev?.autoEvent, floor.autoEvent)) autoEvents.add(id);
            if (!initial && !map) game.status.maps[id] = game.clone(fresh);
            if (map && !map.deleted) {
                if (changed.size) replaceBlocks(map, floor, changed);
                updateLayers(prev, floor);
                // 运行时楼层属性（例如脚本修改的 ratio）仅在编辑器也改动该字段时覆盖。
                for (const key of new Set([...Object.keys(prev), ...Object.keys(floor)])) {
                    if (key === 'map' || game.same(prev[key], floor[key])) continue;
                    if (key in fresh) map[key] = game.clone(fresh[key]);
                    else delete map[key];
                }
            }
            baseline.set(id, text);
        }
        lastFloor = editor.currentFloorId;
        if (autoEvents.size || reordered) refreshAutoEvents(autoEvents, initial);
        const dataChanged = !initial && updateTables();
        if (!initial && (redraw || edits.some(edit => edit.id === game.status.floorId))) {
            // drawMap 会清除天气和界面。只重绘地图，清除旧图块的动画和大图画布。
            game.removeGlobalAnimate();
            game.dom.gif.innerHTML = '';
            for (const name of Object.keys(game.dymCanvas))
                if (name.startsWith('_bigImage_')) game.deleteCanvas(name);
            game.generateGroundPattern();
            game.redrawMap();
            if (redraw) game.drawHero();
            game.updateStatusBar();
        } else if (dataChanged || refresh) game.updateStatusBar();
        else if (!initial && autoEvents.size) game.checkAutoEvents();
        external.clear();
        resized = skipped;
        if (resized.length)
            throw Object.assign(Error(resized.join('、') + ' 的尺寸已变化，请重新开始试玩'), {resized});
        return edits.length;
    }

    return {
        prepare: () => sync(true, {initial:true}),
        floorChanged(id) { external.add(id); },
        apply: (all = false, updates) => sync(all, updates),
        hasChanges: (all = false) => sync(all, {checkOnly:true})
    };
}
