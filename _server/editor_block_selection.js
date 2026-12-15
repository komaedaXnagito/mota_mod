// 同一语句列表内多选。Blockly 的 getParent() 也会返回上一条指令，
// 因而从栈顶的输入口识别列表，避免跨过分支边界或把值块算成独立事件。
'use strict';
window.installBlockSelection = function ({ws, area, icon}) {
    const B = window.Blockly;
    const style = document.createElement('style');
    style.textContent = `
        #blocklyArea .motaPicked>.blocklyPath {
            stroke:var(--mota-focus,var(--accent))!important;stroke-width:3!important;
            stroke-linejoin:round;vector-effect:non-scaling-stroke}
        #left6 #motaBlockActions:not([hidden]) {
            position:absolute;bottom:22px;right:195px;z-index:2;display:flex;align-items:center;
            gap:2px;background:var(--surface);border:1px solid var(--edge);box-shadow:var(--shade);
            color:var(--accent);border-radius:10px;padding:3px;font-weight:600;font-size:12px}
        #left6 #motaBlockActions.compact {bottom:68px;right:14px;max-width:calc(100% - 28px);flex-wrap:wrap}
        #left6 #motaBlockActions span {padding:0 7px;font-size:12px;white-space:nowrap}
        #left6 #motaBlockActions button {
            background:transparent;padding:0 8px;height:30px;display:inline-flex;align-items:center;
            justify-content:center;gap:4px;cursor:pointer;border:none;border-radius:6px;
            color:var(--secondary);font-size:12px;white-space:nowrap}
        #left6 #motaBlockActions button:disabled {opacity:.35;cursor:default}
        #left6 #motaBlockActions button:enabled:hover {background:var(--wash);color:var(--accent)}
        #left6 #motaBlockActions [data-act=delete]:enabled:hover {color:var(--error)}
        #left6 #motaBlockActions .ico {width:15px;height:15px}
        #left6 #motaBlockActions.compact button {padding:0 6px}
        #left6 #motaBlockActions.compact :is([data-act=copy],[data-act=delete]) .ico {display:none}
    `;
    document.head.appendChild(style);

    const bar = document.createElement('div');
    bar.id = 'motaBlockActions';
    bar.hidden = true;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '所选事件块');
    const count = document.createElement('span');
    count.setAttribute('aria-live', 'polite');
    bar.append(count);
    const buttons = {};
    for (const [act, image, label, title] of [
        ['up', 'up', '', '上移 Alt+↑'], ['down', 'down', '', '下移 Alt+↓'],
        ['copy', 'copy', '复制', '复制选中事件块 Ctrl+C'],
        ['cut', null, '剪切', '剪切选中事件块 Ctrl+X'],
        ['paste', null, '粘贴', '粘贴到选区之后 Ctrl+V'],
        ['delete', 'trash', '删除', '删除选中事件块 Delete'], ['close', 'close', '', '取消多选 Esc']
    ]) {
        const btn = buttons[act] = document.createElement('button');
        btn.type = 'button';
        btn.dataset.act = act;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.innerHTML = (image ? icon(image) : '') + label;
        btn.onclick = () => run(act);
        bar.append(btn);
    }
    area.append(bar);
    let anchor, picked = [], clipboard, pasteSlot, timer;
    const alive = b => b?.workspace === ws && !b.disposed;
    const selectable = b => alive(b) && b.previousConnection && !b.isShadow()
        && !b.isInsertionMarker() && !b.isInFlyout && b.isMovable() && b.isDeletable();
    const slotOf = b => alive(b) && b.previousConnection
        ? b.getTopStackBlock().previousConnection.targetConnection : null;
    const list = slot => {
        const blocks = [];
        for (let b = slot?.targetBlock(); b && !b.isShadow(); b = b.getNextBlock()) blocks.push(b);
        return blocks;
    };
    function paint(blocks = [], start = null) {
        clearTimeout(timer);
        for (const b of picked) b.getSvgRoot()?.classList.remove('motaPicked');
        anchor = start;
        picked = blocks;
        bar.hidden = !blocks.length;
        if (bar.hidden) return;
        for (const b of blocks) b.getSvgRoot().classList.add('motaPicked');
        count.textContent = '已选 ' + blocks.length + ' 块';
        const preceding = blocks[0].getPreviousBlock();
        buttons.up.disabled = !selectable(preceding) || preceding.getNextBlock() !== blocks[0];
        buttons.down.disabled = !selectable(blocks.at(-1).getNextBlock());
        buttons.paste.disabled = !clipboard;
    }
    function message(text) {
        clearTimeout(timer);
        count.textContent = text;
        timer = setTimeout(() => count.textContent = '已选 ' + picked.length + ' 块', 1400);
    }
    new ResizeObserver(([entry]) => {
        bar.classList.toggle('compact', entry.contentRect.width < 730);
        if (!entry.contentRect.width) {
            paint();
            pasteSlot = null;
        }
    }).observe(area);
    // 切换公共事件时可能在关闭事件通知的情况下清空画布。
    new MutationObserver(() => {
        if (anchor && !alive(anchor) || picked.some(b => !alive(b))) paint();
        if (pasteSlot && !alive(pasteSlot.getSourceBlock())) pasteSlot = null;
    }).observe(ws.getCanvas(), {childList: true});

    area.addEventListener(window.PointerEvent ? 'pointerdown' : 'mousedown', e => {
        if (bar.contains(e.target) || e.target.closest('#blockZoom,.blocklyScrollbar') ||
            e.button !== 0 || ws.isDragging()) return;
        const group = e.target.closest('g[data-id]');
        let b = group && ws.getBlockById(group.dataset.id);
        while (b?.outputConnection) b = b.getParent();
        const toggle = e.ctrlKey || e.metaKey, slot = slotOf(b);
        pasteSlot = b?.isShadow() ? slot : null;
        if (!slot || !selectable(b) || !(e.shiftKey || toggle)) {
            paint([], slot && selectable(b) ? b : null);
            return; // 普通点击、编辑字段、拖拽和工具箱都交还 Blockly。
        }
        e.preventDefault();
        e.stopPropagation();
        B.hideChaff();
        B.selected?.unselect();
        area.tabIndex = -1;
        area.focus({preventScroll:true});
        const siblings = list(slot);
        const same = siblings.includes(anchor);
        const set = new Set(same ? (picked.length ? picked : [anchor]) : []);
        if (e.shiftKey) {
            if (!toggle) set.clear();
            const from = same ? siblings.indexOf(anchor) : siblings.indexOf(b), to = siblings.indexOf(b);
            for (const item of siblings.slice(Math.min(from,to), Math.max(from,to)+1)) {
                if (selectable(item)) set.add(item);
            }
        } else if (set.has(b)) set.delete(b);
        else set.add(b);
        const chosen = siblings.filter(item => set.has(item));
        paint(chosen, e.shiftKey && same ? anchor : set.has(b) ? b : chosen.at(-1));
    }, true);

    // Blockly 将后续指令放在 <next> 下。只序列化一次并拆掉顶层串联，
    // 保留每个选中块自己的字段、值块、折叠信息及完整的子事件。
    function fragments(blocks, copying) {
        const wanted = new Set(blocks), result = [];
        let xml = B.Xml.blockToDom(blocks[0], copying);
        for (let b = blocks[0]; b && xml; b = b.getNextBlock()) {
            const next = Array.from(xml.children).find(node => node.localName === 'next')?.firstElementChild;
            B.Xml.deleteNext(xml);
            if (wanted.has(b)) result.push(xml);
            if (b === blocks.at(-1)) break;
            xml = next;
        }
        return result;
    }

    // 原生 move 会触发 disableOrphans，重新启用用户手动禁用的后续指令。
    // 一次批量操作只提交一条 change，撤销时按 ID 接回积木，仅重建增删的块。
    function change(slot, order, fragments) {
        const parent = slot.getSourceBlock(), input = slot.getParentInput().name;
        const before = list(slot).map(b => b.id);
        const archive = new Map(fragments.map(node => [node.getAttribute('id'), node]));
        const event = new B.Events.Change(parent, 'motaOrder', B.utils.genUid(), before, order);
        function apply(connection, ids) {
            const previous = list(connection);
            const next = ids.map(id => ws.getBlockById(id) || B.Xml.domToBlock(archive.get(id).cloneNode(true), ws));
            const targets = new Map(next.map((b,i) => [b, i ? next[i-1].nextConnection : connection]));
            // 先检查整条链，再断开旧连接。单项输入或类型不匹配时不能挤掉原有积木。
            for (const [b, target] of targets) {
                if (!target?.checkType(b.previousConnection)) {
                    for (const copy of next) if (!previous.includes(copy)) copy.dispose(false);
                    return false;
                }
            }
            const shadow = connection.getShadowDom();
            connection.setShadowDom(null);
            try {
                for (const b of previous) {
                    if (targets.get(b) !== b.previousConnection.targetConnection) b.previousConnection.disconnect();
                }
                for (const b of previous) if (!targets.has(b)) b.dispose(false);
                for (const [b, target] of targets) target.connect(b.previousConnection);
                if (!ids.length && shadow && !connection.isConnected()) {
                    connection.connect(B.Xml.domToBlock(shadow.cloneNode(true), ws).previousConnection);
                }
            } finally {
                connection.setShadowDom(shadow);
            }
            return true;
        }
        function update(ids) {
            const connection = ws.getBlockById(event.blockId).getInput(input).connection;
            B.Events.disable();
            try { return apply(connection, ids); }
            finally { B.Events.enable(); }
        }
        event.run = forward => {
            paint();
            update(forward ? event.newValue : event.oldValue);
            // 撤销和重做时也通知公共事件草稿及原始字段的代码同步监听器。
            const changed = new B.Events.Change(ws.getBlockById(event.blockId), event.element, event.name, 0, 1);
            changed.recordUndo = false;
            B.Events.fire(changed);
        };
        if (!update(order)) return false;
        B.Events.fire(event);
        return true;
    }

    function run(action) {
        if (action === 'close') {
            B.hideChaff();
            return paint();
        }
        const slot = slotOf(picked[0] || anchor || B.selected);
        if (action === 'paste') {
            const after = picked.at(-1) || anchor || B.selected;
            const roots = ws.getTopBlocks(false);
            const target = pasteSlot || slot || B.selected?.getFirstStatementConnection?.() ||
                (roots.length === 1 && !B.selected && roots[0].getFirstStatementConnection());
            if (!target || !alive(target.getSourceBlock())) return;
            const current = list(target);
            if (clipboard.some(xml => {
                const check = target.getCheck();
                return check && !check.includes(xml.getAttribute('type'));
            })) {
                if (picked.length) message('积木类型不匹配');
                return;
            }
            const copy = clipboard.map(xml => {
                const block = xml.cloneNode(true);
                // 首次粘贴时就确定子块 ID，重做后后续字段的撤销记录仍能找到对应块。
                for (const node of [block, ...block.querySelectorAll('block,shadow')]) {
                    node.setAttribute('id', B.utils.genUid());
                }
                return block;
            });
            const ids = copy.map(xml => xml.getAttribute('id'));
            const order = current.map(b => b.id);
            order.splice(after || pasteSlot ? current.indexOf(after)+1 : order.length, 0, ...ids);
            B.selected?.unselect();
            if (!change(target, order, copy)) return message('此处不能追加积木');
            const created = ids.map(id => ws.getBlockById(id));
            paint(created, created[0]);
            pasteSlot = null;
            return;
        }
        if (!slot || !picked.length || !picked.every(b => selectable(b) && slotOf(b) === slot)) return paint();
        if (action === 'copy' || action === 'cut') {
            clipboard = fragments(picked, true);
            buttons.paste.disabled = false;
            if (action === 'copy') return message('已复制 ' + picked.length + ' 块');
        }
        const blocks = list(slot), set = new Set(picked);
        if (action === 'delete' || action === 'cut') {
            const keep = blocks.filter(b => !set.has(b));
            const previous = blocks[blocks.indexOf(picked[0])-1];
            if (!change(slot, keep.map(b => b.id), fragments(picked, false))) return message('无法删除此组合');
            paint([], previous);
            pasteSlot = action === 'cut' ? slot : null;
            return;
        }
        if (buttons[action].disabled) return;
        const step = action === 'up' ? -1 : 1;
        for (let i = step < 0 ? 1 : blocks.length-2; i >= 0 && i < blocks.length; i -= step) {
            const neighbor = blocks[i+step];
            if (set.has(blocks[i]) && !set.has(neighbor) && selectable(neighbor)) {
                [blocks[i], blocks[i+step]] = [neighbor, blocks[i]];
            }
        }
        if (!change(slot, blocks.map(b => b.id), [])) return message('无法移动此组合');
        paint(picked, anchor);
    }

    document.addEventListener('keydown', e => {
        if (!area.offsetWidth || !window.editor_blockly?.id || e.isComposing || ws.isDragging() ||
            window.editor_multi?.id || window.editor?.uievent?.isOpen || document.querySelector('dialog[open]') ||
            e.target.closest('input,textarea,select,[contenteditable=true],.monaco-editor,.blocklyWidgetDiv,.blocklyDropDownDiv')) return;
        const key = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
        // 旧版 Blockly 撤销后未拦截浏览器的原生撤销，可能将焦点送回搜索框。
        if (ctrl && (key === 'z' || key === 'y')) {
            e.preventDefault();
            e.stopPropagation();
            B.hideChaff();
            ws.undo(key === 'y' || e.shiftKey);
            return;
        }
        let action;
        if (ctrl && ['c','x'].includes(key) && !picked.length) clipboard = null;
        if (ctrl && key === 'v' && clipboard) action = 'paste';
        else if (!picked.length) return;
        else if (ctrl && key === 'c') action = 'copy';
        else if (ctrl && key === 'x') action = 'cut';
        else if (key === 'delete' || key === 'backspace') action = 'delete';
        else if (key === 'escape') action = 'close';
        else if (e.altKey && key === 'arrowup') action = 'up';
        else if (e.altKey && key === 'arrowdown') action = 'down';
        if (!action) return;
        e.preventDefault();
        e.stopPropagation();
        run(action);
    }, true);
};
