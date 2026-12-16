// 预览和保存共用同一份变换结果。dx、dy 为原点在新图中的坐标，
// 例如左边扩两列为 2，从上方裁一行为 -1。
function planWorkshopResize(oldFloor, options) {
    'use strict';
    const {width, height, dx = 0, dy = 0, minSize = 13, layerNames = [], locationFields = []} = options;
    function validate(label, oldSize, size, offset) {
        if (!Number.isSafeInteger(oldSize) || oldSize <= 0 || !Number.isSafeInteger(minSize) || minSize <= 0)
            throw Error('原地图尺寸或地图尺寸下限无效');
        const min = Math.min(oldSize, minSize), max = Math.max(oldSize, 128);
        if (!Number.isSafeInteger(size) || size < min || size > max)
            throw Error(label + '须为 ' + min + ' 至 ' + max + ' 之间的整数');
        const delta = size - oldSize;
        if (!Number.isSafeInteger(offset) || offset < Math.min(0, delta) || offset > Math.max(0, delta))
            throw Error(label + '方向的偏移超出可调整范围');
    }
    validate('宽度', oldFloor.width, width, dx);
    validate('高度', oldFloor.height, height, dy);
    const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
    const clamp = (x, y) => [Math.max(0, Math.min(width-1, x)), Math.max(0, Math.min(height-1, y))];
    const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(Number.isSafeInteger);
    const floor = JSON.parse(JSON.stringify(oldFloor));
    floor.width = width;
    floor.height = height;
    let lostTiles = 0, lostEvents = 0;
    const lostPoints = [], clippedDestinations = [];

    // 即使本次没有启用五图层插件，也要保留原文件中的附加层。
    const layers = new Set(['map', 'bgmap', 'fgmap', 'bg2map', 'fg2map', ...layerNames]);
    for (const name of layers) {
        const rows = oldFloor[name];
        if (name !== 'map' && (rows == null || Array.isArray(rows) && rows.length === 0)) continue;
        if (!Array.isArray(rows) || rows.length > oldFloor.height)
            throw Error(name + ' 图层高度异常，请先检查原地图');
        const next = Array.from({length:height}, () => Array(width).fill(0));
        rows.forEach((row, y) => {
            if (!Array.isArray(row) || row.length > oldFloor.width)
                throw Error(name + ' 图层第 ' + (y+1) + ' 行宽度异常，请先检查原地图');
            row.forEach((tile, x) => {
                if (!Number.isSafeInteger(tile) || tile < 0)
                    throw Error(name + ' 图层 (' + x + ', ' + y + ') 的图块编号无效');
                if (inside(x + dx, y + dy)) next[y + dy][x + dx] = tile;
                else if (tile) lostTiles++;
            });
        });
        floor[name] = next;
    }

    const fields = new Set(['events', 'autoEvent', 'changeFloor', 'beforeBattle', 'afterBattle',
        'afterGetItem', 'afterOpenDoor', 'cannotMove', 'cannotMoveIn', ...locationFields]);
    for (const name of fields) {
        const values = floor[name];
        if (!values || typeof values !== 'object' || Array.isArray(values)) continue;
        const moved = [];
        for (const [pos, value] of Object.entries(values)) {
            if (!/^\d+,\d+$/.test(pos)) {
                moved.push([pos, value]);
                continue;
            }
            const [x, y] = pos.split(',').map(Number);
            if (!inside(x + dx, y + dy)) {
                // 编辑器给自动事件补的空页和空方向列表不计入损失。
                if (name === 'autoEvent') lostEvents += Object.values(value || {}).filter(Boolean).length;
                else if (value != null && (!Array.isArray(value) || value.length)) lostEvents++;
                continue;
            }
            // 只平移明确指向本层的固定坐标，不解析脚本表达式或改写跨层目标。
            if (name === 'changeFloor' && isPoint(value?.loc) &&
                (!value.floorId || value.floorId === ':now' || value.floorId === floor.floorId)) {
                const tx = value.loc[0] + dx, ty = value.loc[1] + dy;
                if (!inside(tx, ty)) clippedDestinations.push(pos);
                value.loc = clamp(tx, ty);
            }
            moved.push([(x + dx) + ',' + (y + dy), value]);
        }
        floor[name] = Object.fromEntries(moved);
    }
    for (const key of ['upFloor', 'downFloor', 'flyPoint']) {
        if (!isPoint(floor[key])) continue;
        const x = floor[key][0] + dx, y = floor[key][1] + dy;
        if (inside(x, y)) floor[key] = [x, y];
        else {
            delete floor[key];
            lostPoints.push(key);
        }
    }

    // 贴图的绘制坐标是像素，裁剪起点 sx、sy 位于图片内部，保持不变。
    if (Array.isArray(floor.images)) {
        for (const image of floor.images) {
            if (!image || typeof image !== 'object' || Array.isArray(image) ||
                image.tiled || image.tile || image.repeat && image.repeat !== 'no-repeat') continue;
            if (dx && Number.isFinite(image.x ?? 0)) image.x = (image.x ?? 0) + dx * 32;
            if (dy && Number.isFinite(image.y ?? 0)) image.y = (image.y ?? 0) + dy * 32;
        }
    }
    let spawn = null, spawnClipped = false;
    if (options.spawn) {
        const {x, y} = options.spawn;
        if (!isPoint([x, y])) throw Error('请先检查初始勇士的出生坐标');
        spawnClipped = !inside(x + dx, y + dy);
        const [nx, ny] = clamp(x + dx, y + dy);
        spawn = {...options.spawn, x:nx, y:ny};
    }
    return {floor, lostTiles, lostEvents, lostPoints, clippedDestinations, spawn, spawnClipped};
}
