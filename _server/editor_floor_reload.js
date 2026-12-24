// 只更新内存和视图。基线始终是已接收的磁盘内容，不把未保存的笔画写回文件。
function installWorkshopFloorReload(options) {
    'use strict';
    const {local, saves, play, busy, recordStroke, refresh, report} = options;
    const pathOf = id => 'project/floors/' + id + '.js';
    const pending = new Map(), failed = new Set();
    const serialize = (id, floor) => 'main.floors.' + id + ' = ' +
        JSON.stringify(floor, editor.game.replacerForSaving);

    function validate(id, floor) {
        if (floor.floorId !== id) throw Error('floorId 与文件名不符');
        const width = floor.width ?? core.__SIZE__, height = floor.height ?? core.__SIZE__;
        if (floor.map.length !== height || floor.map[0].length !== width)
            throw Error('地图与楼层宽高不符');
        for (const name of editor.dom.maps) {
            for (const [y, row] of (floor[name] || []).entries()) {
                for (const [x, n] of row.entries()) {
                    // fetchMapFromCore 会把未知编号读成空格。校验通过前不能替换正在编辑的图。
                    if (n && editor.ids[editor.indexs[n]?.[0]]?.idnum !== n)
                        throw Error(name + '[' + x + ',' + y + '] 的图块 ' + n + ' 未注册');
                }
            }
        }
        for (const key of Object.keys(editor.file.comment._data.floors._data.loc._data)) {
            floor[key] ??= {};
            if (typeof floor[key] !== 'object' || Array.isArray(floor[key]))
                throw Error(key + ' 应为坐标表');
        }
        if (floor.images != null && !Array.isArray(floor.images)) throw Error('images 应为数组');
    }

    // 撤销记录按笔画分组。只移除外部实际替换过的位置，保留同一笔的其余格子。
    function rebaseHistory(before, after, resized) {
        const ui = editor.uivalues;
        function unchanged({name, x, y, loc}) {
            if (loc) return core.same(before[name]?.[loc], after[name]?.[loc]);
            return (before[name]?.[y]?.[x] || 0) === (after[name]?.[y]?.[x] || 0);
        }
        for (const key of ['preMapData', 'postMapData'])
            ui[key] = resized ? [] : ui[key].map(stroke => stroke.filter(unchanged)).filter(stroke => stroke.length);
    }

    function apply(id, before, floor) {
        const current = editor.currentFloorId === id;
        const prepared = prepareWorkshopFloor(floor);
        const resized = before.width !== floor.width || before.height !== floor.height;
        if (current) {
            // 单击选点可能留下尚未结算的 savePreMap 快照，外部改动不能算入这一笔。
            recordStroke();
            rebaseHistory(before, floor, resized);
            // 保持楼层对象的身份，普通改格时不会取消框选或改变当前工具。
            const view = editor.currentFloorData;
            for (const key of Object.keys(view)) if (!Object.hasOwn(floor, key)) delete view[key];
            prepared.floor = Object.assign(view, floor);
        }
        publishWorkshopFloor(prepared);
        if (current) {
            core.status.thisMap = prepared.map;
            if (resized) core.resizeMap(id);
            core.generateGroundPattern(id);
            editor.game.fetchMapFromCore();
            editor.updateMap();
        }
        play.floorChanged(id);
        refresh(id, current);
    }

    function onChange(id, diskText) {
        if (saves.busy || busy(id === editor.currentFloorId)) return false;
        const path = pathOf(id), base = saves.baselines.get(path);
        if (!base || !core.floors[id]) return false;
        const before = workshopFloorSnapshot(editor, core, id);
        const localText = serialize(id, before);
        const last = pending.get(id);
        if (!failed.has(id) && last?.diskText === diskText && last.localText === localText) return false;
        const result = mergeWorkshopFile(path, base, localText, diskText, window.workshopAcorn, {previewFloor:true});
        pending.delete(id);
        if (result.external && result.floor) {
            validate(id, result.floor);
            if (result.changed) apply(id, before, result.floor);
            saves.baselines.set(path, result.baseline);
        }
        const recovered = failed.delete(id);
        if (recovered) report?.(path);
        if (result.conflicts.length) {
            // 若用户撤销了本页冲突笔画，即使文件没再变化，也要重新尝试接收该格。
            const count = result.conflicts.length;
            const where = result.conflicts[0] + (count > 1 ? ' 等 ' + count + ' 处' : '');
            const reason = result.floor ? where + ' 有冲突，已保留本页修改。保存时可对比。' :
                '尺寸与本页修改有冲突，已保留当前地图。';
            if (recovered || last?.reason !== reason) saves.inform(path, id + ' · ' + reason, true);
            pending.set(id, {diskText, reason, localText:result.changed ?
                serialize(id, workshopFloorSnapshot(editor, core, id)) : localText});
            return false;
        }
        if (result.changed || last) saves.inform(path, id + ' 已同步外部地图修改。');
        else if (recovered) saves.inform(path, id + ' 楼层文件已恢复。');
    }

    const watcher = createWorkshopFloorWatcher({
        fs:editor.fs, local, getFloorIds:() => core.floorIds, getCurrentId:() => editor.currentFloorId,
        getPriorityIds:() => [play.getFloorId()], onChange,
        onError(id, error) {
            failed.add(id);
            if (report) report(pathOf(id), '保留当前地图，' + (error.message || error));
            else saves.inform(pathOf(id), id + ' 暂未更新，' + (error.message || error), true);
        }
    });
    saves.onFloorSaved(id => {
        report?.(pathOf(id));
        failed.delete(id);
        pending.delete(id);
        watcher.invalidate(id);
    });
    watcher.start();
    return watcher;
}
