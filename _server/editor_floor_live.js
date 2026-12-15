// 仅在新版编辑器启动后安装。楼层文件、全塔配置都保存成功后才切换运行中的地图。
function installLiveFloors(hooks) {
    'use strict';
    const $ = id => document.getElementById(id);
    const data = data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d;
    const listPath = "['main']['floorIds']";
    const firstPath = "['firstData']['floorId']";
    const request = start => new Promise((resolve, reject) =>
        start((error, value) => error ? reject(error) : resolve(value)));
    const listFiles = () => request(done => editor.fs.readdir('project/floors', done));
    const saveFloor = floor => request(done => editor.file.saveFloor(floor, done));
    let busy = false;

    function validate(ids) {
        if (!Array.isArray(ids) || !ids.length) throw Error('至少需要保留一个楼层');
        const names = new Set();
        for (const id of ids) {
            if (typeof id !== 'string' || !/^[a-zA-Z_]\w*$/.test(id) || id in Object.prototype)
                throw Error('楼层 ID 不合法，请使用字母、数字和下划线，不能以数字开头');
            const name = id.toLowerCase();
            if (names.has(name)) throw Error('楼层 ID 重复（不区分大小写） ' + id);
            names.add(name);
        }
    }

    async function checkNew(ids) {
        validate(core.floorIds.concat(ids));
        const files = new Set((await listFiles()).map(name => name.toLowerCase()));
        for (const id of ids) {
            if (files.has(id.toLowerCase() + '.js'))
                throw Error(id + '.js 已存在，可在全塔属性的楼层列表中重新加入');
        }
    }

    // 旧版先保存列表，再异步检查文件。这里在写入前完成检查，避免留下打不开的工程。
    editor.mode.checkFloorIds = ids => {
        if (busy || hooks.dirty()) {
            hooks.status(busy ? '正在更新楼层列表' : '请先保存地图再管理楼层。', 'problem');
            return false;
        }
        try { validate(ids); return true; }
        catch (error) { hooks.status(error.message, 'problem'); return false; }
    };

    async function run(operation, tower = false) {
        if (busy) return;
        if (hooks.dirty()) {
            hooks.status('请先保存地图再管理楼层。', 'problem');
            return;
        }
        busy = true;
        const studio = $('studio'), panel = $('inspector');
        studio.inert = panel.inert = true;
        try {
            const message = await operation();
            if (message) hooks.status(message, 'done');
        } catch (error) {
            // 楼层顺序面板会先移动行，保存失败时还原为磁盘上的顺序。
            if (tower) editor.mode.change('tower');
            hooks.status('楼层操作失败，' + (error.message || error), 'problem');
        } finally {
            studio.inert = panel.inert = false;
            busy = false;
        }
    }

    // 和 main.loadFloor 一样加载工程自己的 JS，兼容注释、函数、批量文件的尾逗号。
    // 新文件暂放在 main.floors，取到独立副本后立即移除，防止写配置失败时残留。
    function readFloor(id) {
        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const previous = main.floors[id];
            script.src = 'project/floors/' + id + '.js?v=' + Date.now();
            script.onload = script.onerror = event => {
                const floor = main.floors[id];
                if (previous) main.floors[id] = previous;
                else delete main.floors[id];
                script.remove();
                if (event.type !== 'load' || floor?.floorId !== id || !Array.isArray(floor.map)) {
                    reject(Error('无法加载楼层 ' + id + '，请检查文件和 floorId'));
                    return;
                }
                try {
                    const loaded = JSON.parse(JSON.stringify(floor, editor.game.replacerWithoutRecord));
                    hooks.rememberFloor(loaded);
                    resolve(loaded);
                }
                catch (error) { reject(error); }
            };
            document.head.append(script);
        });
    }

    // 引擎通过 core.floors[id] 解析宽高和图块。预先生成运行时地图，不污染原楼层。
    function prepare(floor) {
        const id = floor.floorId, old = core.floors[id];
        core.floors[id] = floor;
        try {
            core.maps._initFloors(id);
            return {floor, map: core.maps.loadFloor(id)};
        } finally {
            if (old) core.floors[id] = old;
            else delete core.floors[id];
        }
    }

    function publish(ids, prepared, preferred, keepPanel = false) {
        const removed = core.floorIds.filter(id => !ids.includes(id));
        const caches = ['mapBlockObjs', ...editor.dom.canvas.map(name => name + 'maps')];
        for (const id of removed.concat(prepared.map(item => item.floor.floorId))) {
            for (const cache of caches) {
                if (core.status[cache]) delete core.status[cache][id];
            }
        }
        for (const id of removed) {
            delete main.floors[id];
            delete core.floors[id];
            delete core.status.maps[id];
            delete core.initStatus.maps[id];
            delete editor.viewportLoc[id];
        }
        for (const {floor, map} of prepared) {
            const id = floor.floorId;
            if (main.floors !== core.floors) main.floors[id] = core.clone(floor);
            core.floors[id] = floor;
            core.status.maps[id] = map;
            core.initStatus.maps[id] = core.clone(map);
            editor.addUsedFlags(JSON.stringify(floor));
        }
        // Blockly 及下拉选项可能保留旧数组的引用，原位同步。
        core.floorIds.splice(0, core.floorIds.length, ...ids);
        main.floorIds = core.floorIds;
        for (const first of [core.firstData, core.data.firstData]) {
            first.floorId = data.firstData.floorId;
            Object.assign(first.hero.loc, data.firstData.hero.loc);
        }
        const select = editor.file.dataComment?._data?.firstData?._data?.floorId?._select;
        if (select) select.values = core.floorIds;
        const ui = editor.uivalues;
        ui.recentFloors = ui.recentFloors.filter(id => ids.includes(id));
        if (preferred !== editor.currentFloorId && ids.includes(editor.currentFloorId))
            ui.recentFloors.push(editor.currentFloorId);
        hooks.refreshFloors(preferred, keepPanel);

        // Monaco 的 Tern 补全在启动时记录了楼层名称。
        const defs = window.terndefs_f6783a0a_522d_417e_8407_94c67b692e50?.[2]?.core?.status;
        if (defs && (removed.length || prepared.length)) {
            for (const name of ['maps', 'bgmaps', 'fgmaps']) {
                if (!defs[name]) continue;
                for (const id of removed) delete defs[name][id];
                for (const {floor} of prepared) defs[name][floor.floorId] = {
                    '!type': name === 'maps' ? 'floor' : '[[number]]',
                    '!doc': floor.title || ''
                };
            }
            window.editor_multi?.ternServer?.reset?.();
        }
    }

    // 初始楼层移动或被移除时仅修正发生变化的出生坐标。
    function spawnChanges(floor, dx = 0, dy = 0) {
        const loc = data.firstData.hero.loc, actions = [];
        for (const [axis, offset, size] of [['x', dx, floor.width], ['y', dy, floor.height]]) {
            const next = Math.max(0, Math.min(size - 1, loc[axis] + offset));
            if (loc[axis] !== next)
                actions.push(['change', "['firstData']['hero']['loc']['" + axis + "']", next]);
        }
        return actions;
    }

    async function saveSettings(actions) {
        const oldIds = data.main.floorIds, oldFirst = data.firstData.floorId;
        const oldLoc = {...data.firstData.hero.loc};
        try {
            await request(done => editor.file.editTower(actions, result => done(result.at(-1))));
        } catch (error) {
            // editTower 在发出写文件请求之前就会替换配置字段。
            data.main.floorIds = oldIds;
            data.firstData.floorId = oldFirst;
            Object.assign(data.firstData.hero.loc, oldLoc);
            throw error;
        }
    }

    async function updateList(ids, preferred, options = {}) {
        validate(ids);
        const missing = ids.filter(id => !core.floors[id] && id !== options.floor?.floorId);
        if (missing.length) {
            const names = new Set(await listFiles());
            for (const id of missing) {
                if (!names.has(id + '.js')) throw Error('找不到楼层文件 ' + id + '.js');
            }
        }
        const floors = await Promise.all(missing.map(readFloor));
        if (options.floor) floors.push(options.floor);
        const prepared = floors.map(prepare);
        const actions = options.actions || [['change', listPath, ids]];
        if (!ids.includes(data.firstData.floorId) && !actions.some(action => action[1] === firstPath)) {
            const start = core.floors[preferred] || floors.find(floor => floor.floorId === preferred);
            actions.push(['change', firstPath, preferred], ...spawnChanges(start));
        }
        await saveSettings(actions);
        publish(ids, prepared, preferred, options.keepPanel);
    }

    function number(input) {
        const value = Number(input.value);
        if (!/^-?\d+$/.test(input.value.trim()) || !Number.isSafeInteger(value)) throw Error('请输入有效的整数');
        return value;
    }

    async function create(batch) {
        const prefix = batch ? 'newMaps' : 'newMap';
        const width = number($(prefix + 'Width')), height = number($(prefix + 'Height'));
        if (Math.min(width, height) < core.__SIZE__ || Math.max(width, height) > 128)
            throw Error('楼层宽高须在 ' + core.__SIZE__ + ' 至 128 格之间');
        const ids = [];
        if (batch) {
            const from = number($('newMapsFrom')), to = number($('newMapsTo'));
            if (to < from || to - from >= 100) throw Error('请输入有效的楼层范围，一次最多创建 100 层');
            const pattern = $('newFloorIds').value.trim();
            for (let i = from; i <= to; i++) {
                // 保留原版批量命名的 ${i} 及其计算表达式。
                ids.push(pattern.replace(/\${(.*?)}/g, (_, expression) => eval(expression)));
            }
            await checkNew(ids);
            await request(done => editor.file.saveNewFiles(ids, from, to, done));
        } else {
            ids.push($('newFileName').value.trim());
            await checkNew(ids);
            // 原写入函数借用当前楼层字段构造文件，发出请求后立即恢复。
            const {currentFloorId, currentFloorData} = editor;
            await request(done => {
                try { editor.file.saveNewFile(ids[0], done); }
                finally { Object.assign(editor, {currentFloorId, currentFloorData}); }
            });
        }
        await updateList(core.floorIds.concat(ids), ids[0]);
        if (!batch) $('newFileName').value = '';
        return batch ? '已创建 ' + ids.length + ' 个楼层' : '已创建楼层 ' + ids[0];
    }

    async function remove() {
        const old = editor.currentFloorId, ids = core.floorIds.slice();
        if (ids.length === 1) throw Error('至少需要保留一个楼层');
        if (!confirm('确定从楼层列表移除 ' + old + ' 吗？原楼层文件将保留。')) return;
        const index = ids.indexOf(old);
        ids.splice(index, 1);
        await updateList(ids, ids[index] || ids[index - 1]);
        return '已移除 ' + old + '，原楼层文件已保留';
    }

    async function rename() {
        const field = $('changeFloorId').querySelector('input');
        const old = editor.currentFloorId, id = field.value.trim();
        await checkNew([id]);
        const floor = core.clone(editor.currentFloorData);
        floor.floorId = id;
        await saveFloor(floor);
        await updateList(core.floorIds.map(name => name === old ? id : name), id, {floor});
        field.value = '';
        return '已改名为 ' + id + '，保留原文件，请检查其他楼层对 ' + old + ' 的引用';
    }

    async function resize() {
        const inputs = Array.from($('changeFloorSize').querySelectorAll('input'));
        const [width, height, x, y] = inputs.map(number);
        if (Math.min(width, height) < core.__SIZE__ || x < 0 || y < 0)
            throw Error('宽高不得小于 ' + core.__SIZE__ + '，偏移量不得小于 0');
        const old = editor.currentFloorData, floor = core.clone(old);
        const dx = width < old.width ? -x : x, dy = height < old.height ? -y : y;
        floor.width = width;
        floor.height = height;
        for (const name of editor.dom.maps) {
            floor[name] = old[name]?.length ? Array.from({length: height}, (_, row) =>
                Array.from({length: width}, (_, col) => old[name][row - dy]?.[col - dx] || 0)) : [];
        }
        const fields = Object.keys(editor.file.comment._data.floors._data.loc._data);
        for (const key of new Set([...fields, 'beforeBattle', 'cannotMoveIn'])) {
            if (!old[key]) continue;
            floor[key] = {};
            for (const [pos, value] of Object.entries(old[key])) {
                const [a, b] = pos.split(',').map(Number);
                const nx = a + dx, ny = b + dy;
                if (nx >= 0 && nx < width && ny >= 0 && ny < height)
                    floor[key][nx + ',' + ny] = value;
            }
        }
        for (const key of ['upFloor', 'downFloor', 'flyPoint']) {
            const pos = floor[key];
            if (Array.isArray(pos) && pos.length === 2) { pos[0] += dx; pos[1] += dy; }
        }
        const ready = prepare(floor);
        const changes = data.firstData.floorId === floor.floorId ? spawnChanges(floor, dx, dy) : [];
        await saveFloor(floor);
        if (changes.length) {
            try { await saveSettings(changes); }
            catch (error) {
                try { await saveFloor(old); }
                catch { throw Error('出生点保存失败，原地图也未能恢复，请检查楼层文件和出生点'); }
                throw error;
            }
        }
        inputs[2].value = inputs[3].value = '0';
        publish(core.floorIds.slice(), [ready], floor.floorId);
        const loc = data.firstData.hero.loc;
        return '已调整为 ' + width + ' × ' + height +
            (changes.length ? '，出生点已调整至 (' + loc.x + ', ' + loc.y + ')' : '') + '，请检查传送坐标';
    }

    $('newMap').onclick = () => run(() => create(false));
    $('createNewMaps').onclick = () => run(() => create(true));
    $('deleteMap').onclick = () => run(remove);
    $('changeFloorId').querySelector('button').onclick = () => run(rename);
    $('changeFloorSize').querySelector('button').onclick = () => run(resize);

    // 原版仅写楼层文件，地图绘制和缩略图还会从运行时地图读取地面与贴图。
    const editFloor = editor.file.editFloor;
    editor.file.editFloor = function (actions, callback) {
        if (!actions?.length) return editFloor.apply(this, arguments);
        const floor = editor.currentFloorData, id = floor.floorId;
        return editFloor.call(this, actions, result => {
            if (!result.at(-1) && core.floors[id] === floor) {
                // 旧版写入 undefined，JSON 中已省略该字段，但表格仍会枚举到它。
                for (const [op, path] of actions) {
                    if (op !== 'delete') continue;
                    const parts = Array.from(path.matchAll(/\['([^']+)'\]/g), m => m[1]);
                    const key = parts.pop();
                    const owner = parts.reduce((obj, part) => obj?.[part], floor);
                    if (owner && owner[key] === undefined) delete owner[key];
                }
                for (const key of ['title', 'name', 'defaultGround', 'ratio', 'images']) {
                    if (!actions.some(action => action[1] === "['" + key + "']")) continue;
                    for (const target of [main.floors[id], core.initStatus.maps[id], core.status.maps[id]]) {
                        if (target && target !== floor) target[key] = core.clone(floor[key]);
                    }
                    if (key === 'defaultGround' && editor.currentFloorId === id) core.generateGroundPattern(id);
                }
            }
            callback(result);
        });
    };

    // 同时覆盖全塔属性中的上下移动和高级表格直接修改楼层列表。
    const apply = editor.mode.doActionList;
    editor.mode.doActionList = function (mode, actions, callback) {
        const list = mode === 'tower' && actions.find(action => action[1] === listPath);
        if (!list) return apply.apply(this, arguments);
        return run(async () => {
            const ids = list[2];
            validate(ids);
            const keepPanel = ids.length === core.floorIds.length && core.floorIds.every(id => ids.includes(id));
            const preferred = ids.includes(editor.currentFloorId) ? editor.currentFloorId : ids[0];
            await updateList(ids, preferred, {actions: actions.slice(), keepPanel});
            if (callback) callback();
            if (keepPanel) $('towerStatus').textContent = '楼层列表已保存';
            return '楼层列表已更新';
        }, true);
    };
}
