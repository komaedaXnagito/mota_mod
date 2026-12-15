// 地图多选仅接管事件层的修饰键点选。保留普通选点、拖动交换和右键框选。
window.installMapSelection = function (options) {
    'use strict';
    const {canvas, ui, fns, position, icon, status, closePanel, getTool, getPanel} = options;
    const work = document.getElementById('work');
    const bar = document.createElement('div');
    bar.id = 'mapSelection';
    bar.hidden = true;
    bar.className = 'floatBar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '地图多选');
    bar.innerHTML = '<strong aria-live="polite"></strong><i class="sep"></i>';
    const style = document.createElement('style');
    style.textContent = `
        #mapSelection {left:50%;transform:translateX(-50%);bottom:16px;gap:2px;padding:4px 6px;
            white-space:nowrap;font-size:13px;max-width:calc(100% - 10px);overflow-x:auto}
        #mapSelection strong {color:var(--accent);font-weight:600;margin-left:6px}
        #mapSelection button {padding:5px 8px;gap:5px}
        #mapSelection .ico {width:16px;height:16px}
        #mapSelection [data-op="delete"] {color:var(--error)}
        #mapSelection [data-op="paste"]:not(:disabled) {background:var(--wash);color:var(--accent)}
        .stage:has(#mapSelection:not([hidden])) #zoom {left:14px;transform:none}
        @container (max-width:910px) {
            .stage:has(#mapSelection:not([hidden])) #zoom {display:none}
            #mapSelection {left:14px;transform:none}
        }
        @container (max-width:630px) {
            .stage:has(#mapSelection:not([hidden])) #viewportButtons {display:none}
            #mapSelection {left:50%;transform:translateX(-50%)}
        }
        @container (max-width:430px) {
            #mapSelection button {padding:4px}
            #mapSelection button:not([data-op="cancel"]) .ico {display:none}
            #mapSelection .sep {margin:0 3px}
        }`;
    document.head.append(style);
    work.querySelector('.stage').append(bar);
    const selected = new Map();
    let anchor, target, handled = false, pendingPaste = false;
    const index = p => p.x + ',' + p.y;
    const active = () => editor.layerMod === 'map' && getTool() === 'select' && !selectBox.isSelected() &&
        ui.bindSpecialDoor.loc == null && !ui.holdingPath;
    function blocked() {
        return editor_multi.id || editor_blockly.id || editor.uievent?.isOpen ||
            document.querySelector('dialog[open]') || getPanel() && !document.getElementById('inspector').classList.contains('side');
    }
    function controls() {
        const count = selected.size;
        bar.hidden = !count && !target;
        bar.firstElementChild.textContent = count ? '已选 ' + count + ' 格' : '起点 ' + index(target);
        for (const button of bar.querySelectorAll('button')) {
            button.hidden = !count && !['paste', 'cancel'].includes(button.dataset.op);
            if (button.dataset.op === 'paste') button.disabled = !ui.copyedInfo;
        }
    }
    function draw() {
        const ctx = editor.dom.euiCtx;
        ctx.save();
        ctx.clearRect(0, 0, editor.map[0].length * 32, editor.map.length * 32);
        ctx.fillStyle = 'rgba(39, 224, 184, .30)';
        ctx.strokeStyle = 'rgba(129, 255, 224, .48)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const {x, y} of selected.values()) {
            const l = x * 32, t = y * 32, r = l + 32, b = t + 32;
            ctx.fillRect(l, t, 32, 32);
            ctx.strokeRect(l + .5, t + .5, 31, 31);
            if (!selected.has((x - 1) + ',' + y)) ctx.rect(l, t, 2, 32);
            if (!selected.has((x + 1) + ',' + y)) ctx.rect(r - 2, t, 2, 32);
            if (!selected.has(x + ',' + (y - 1))) ctx.rect(l, t, 32, 2);
            if (!selected.has(x + ',' + (y + 1))) ctx.rect(l, b - 2, 32, 2);
        }
        ctx.fillStyle = '#7cffdb';
        ctx.fill();
        if (anchor && selected.has(index(anchor))) {
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#fff';
            ctx.strokeRect(anchor.x * 32 + 4, anchor.y * 32 + 4, 24, 24);
        }
        ctx.restore();
    }
    function reset(keepPaste = false) {
        if (!keepPaste) pendingPaste = false;
        anchor = target = null;
        if (selected.size) {
            selected.clear();
            draw();
        }
        bar.hidden = true;
    }
    function select(p, shift, ctrl) {
        target = null;
        if (shift) {
            anchor ||= p;
            if (!ctrl) selected.clear();
            for (let x = Math.min(anchor.x, p.x); x <= Math.max(anchor.x, p.x); ++x) {
                for (let y = Math.min(anchor.y, p.y); y <= Math.max(anchor.y, p.y); ++y) {
                    selected.set(x + ',' + y, {x, y});
                }
            }
        } else {
            // 第一次 Ctrl 点选延续刚刚单击的格子，不自动带入开机默认的 (0,0)。
            if (!selected.size && anchor) selected.set(index(anchor), anchor);
            if (selected.delete(index(p))) anchor = selected.values().next().value;
            else selected.set(index(p), anchor = p);
        }
        editor.pos = anchor || p;
        ui.selectedArea = null;
        fns.hideMidMenu();
        editor.drawEventBlock();
        draw();
        if (!selected.size) { reset(); status(); return; }
        controls();
        status('Ctrl 点选增减，Shift 选矩形，Ctrl + Shift 追加矩形，Esc 取消。');
    }
    function origin() {
        if (!selected.size) return target || editor.pos;
        const min = {x: Infinity, y: Infinity};
        for (const p of selected.values()) {
            min.x = Math.min(min.x, p.x);
            min.y = Math.min(min.y, p.y);
        }
        return min;
    }
    function copy() {
        const min = origin();
        // 只存有选中的点和相对坐标。空格也是有效数据，未选中的洞不能清空粘贴目标。
        const cells = Array.from(selected.values(), p => ({
            dx: p.x - min.x, dy: p.y - min.y, tile: editor.copyFromPos(p).data[0]
        }));
        ui.copyedInfo = {layer: 'map', cells};
        pendingPaste = true;
        controls();
        status('已复制 ' + cells.length + ' 格，单击粘贴区域左上角后按 Ctrl + V。', 'done');
    }
    // 右键菜单也通过 pasteToPos 粘贴。保留旧版单格、右键矩形及其他图层的剪贴板格式。
    const pasteOne = editor.pasteToPos;
    editor.pasteToPos = function (info, pos = editor.pos) {
        if (!info?.cells) return pasteOne.call(this, info, pos);
        for (const {dx, dy, tile} of info.cells) {
            pasteOne.call(this, {layer: info.layer, data: [tile]}, {x: pos.x + dx, y: pos.y + dy});
        }
    };
    function paste() {
        const info = ui.copyedInfo;
        if (!info) return status('请先复制或剪切地图格子。', 'problem');
        const min = origin();
        const cells = info.cells || info.data.map((tile, i) => ({
            dx: Math.floor(i / info.h), dy: i % info.h, tile
        }));
        const writes = [];
        if (selected.size > 1 && cells.length === 1) {
            for (const pos of selected.values()) writes.push({pos, tile: cells[0].tile});
        } else {
            for (const {dx, dy, tile} of cells) {
                const pos = {x: min.x + dx, y: min.y + dy};
                if (selected.size > 1 && !selected.has(index(pos))) continue;
                if (pos.x >= editor.map[0].length || pos.y >= editor.map.length)
                    return status('粘贴范围超出楼层，请重新选择左上角。', 'problem');
                writes.push({pos, tile});
            }
        }
        if (!writes.length) return status('选区与复制的格子没有重合，请单击一个粘贴起点。', 'problem');
        editor.savePreMap();
        for (const {pos, tile} of writes) pasteOne.call(editor, {layer: info.layer, data: [tile]}, pos);
        pendingPaste = false;
        if (target) { target = null; bar.hidden = true; }
        finish('粘贴', writes.length);
    }
    function finish(verb, count) {
        // trackChanges 在 updateMap 之前一次性记录全部图块和事件差异。
        editor.updateMap();
        fns.highlightSaveFloorButton();
        if (getPanel() === 'loc') editor.mode.change('loc');
        // 面板刷新时的默认提示也通过 MutationObserver 更新，让操作反馈最后显示。
        queueMicrotask(() => status('已' + verb + ' ' + count + ' 格，可撤销。保存地图后写入文件。', 'done'));
    }
    function run(op) {
        if (!active() || blocked()) return;
        if (op === 'cancel') { reset(); status(); return; }
        if (op === 'paste') return paste();
        if (!selected.size) return;
        if (op === 'copy' || op === 'cut') copy();
        if (op === 'copy') return;
        editor.savePreMap();
        const empty = {layer: 'map', data: [{map: 0, events: {}}]};
        for (const p of selected.values()) pasteOne.call(editor, empty, p);
        finish(op === 'cut' ? '剪切' : '删除', selected.size);
    }
    for (const [op, label, key, glyph] of [
        ['copy', '复制', 'Ctrl+C', 'copy'], ['cut', '剪切', 'Ctrl+X'], ['paste', '粘贴', 'Ctrl+V'],
        ['delete', '删除', 'Delete', 'trash'], ['cancel', '取消', 'Esc', 'close']
    ]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.op = op;
        button.title = label + ' (' + key + ')';
        button.innerHTML = (glyph ? icon(glyph) : '') + label;
        button.onclick = () => run(op);
        bar.append(button);
    }
    function stop(e) { e.preventDefault(); e.stopImmediatePropagation(); }
    canvas.addEventListener('mousedown', e => {
        if (e.button === 1) return;
        handled = false;
        if (e.button !== 0 || !active() || blocked() || e.altKey) return reset();
        const p = position(e);
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
            reset(true);
            anchor = p;
            return;
        }
        stop(e);
        handled = true;
        // 普通选点面板已关闭时，不要把上一次点过的格子也加入新选区。
        if (!selected.size) anchor = getPanel() === 'loc' && !ui.selectedArea ? editor.pos : null;
        document.activeElement?.blur();
        if (getPanel()) closePanel();
        select(p, e.shiftKey, e.ctrlKey || e.metaKey);
    }, true);
    canvas.addEventListener('mouseup', e => {
        if (e.button !== 0) return;
        if (handled) { handled = false; stop(e); return; }
        if (!anchor || !ui.startPos || !active() || index(anchor) !== index(position(e))) {
            anchor = null;
            return;
        }
        if (pendingPaste && ui.copyedInfo?.cells) { target = anchor; controls(); }
    }, true);
    canvas.addEventListener('dblclick', e => {
        if (active() && (e.shiftKey || e.ctrlKey || e.metaKey)) stop(e);
    }, true);
    // 多选数据从右键粘贴时也做边界检查，避免旧菜单提前保存截断的结果。
    editor.dom.pasteLoc.addEventListener('mouseup', e => {
        if (!ui.copyedInfo?.cells || !active() || blocked()) return;
        stop(e);
        fns.hideMidMenu();
        paste();
    }, true);
    document.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.altKey || e.isComposing || !active() || blocked()) return;
        if (e.target.closest('input,textarea,select,[contenteditable],#multiLineCode,.monaco-editor,.blocklyWidgetDiv')) return;
        const key = e.key.toLowerCase();
        const op = e.ctrlKey || e.metaKey ? {c:'copy', x:'cut', v:'paste'}[key] :
            key === 'delete' ? 'delete' : key === 'escape' ? 'cancel' : null;
        if (!op || !(selected.size || op === 'paste' && ui.copyedInfo?.cells || op === 'cancel' && target)) return;
        stop(e);
        if (!e.repeat) run(op);
    }, true);
    const setLayer = fns.setLayerMod, render = editor.drawMapLayers;
    fns.setLayerMod = function (name) {
        if (name !== editor.layerMod) reset();
        return setLayer.apply(this, arguments);
    };
    let floor = editor.currentFloorData, width = floor.width, height = floor.height;
    editor.drawMapLayers = function () {
        if (floor !== editor.currentFloorData || width !== floor.width || height !== floor.height) {
            reset();
            floor = editor.currentFloorData;
            width = floor.width;
            height = floor.height;
        }
        return render.apply(this, arguments);
    };
    new MutationObserver(() => { if (getTool() !== 'select') reset(); })
        .observe(work, {attributes: true, attributeFilter: ['data-tool']});
};
