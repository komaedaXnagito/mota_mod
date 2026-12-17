// 主素材库与浮窗共用。每组只用一个占位元素撑起完整滚动范围，保留视口前后各三行。
function createWorkshopTileGrid(options) {
    'use strict';
    const {viewport, createTile, bindTile, makeView} = options;
    const gap = 6, buffer = 3;
    let groups = [], columns = 0, pitch = 0, width = 0, height = 0, inset = 0;
    let frame = null, lastTop = 0, lastHeight = 0, anchor = null, disposed = false;

    function paint(layoutChanged = false, pool = []) {
        // display:none 会先触发 scroll 而后触发 ResizeObserver。不要把收起后的 0 当作新位置。
        if (!columns || !height || !viewport.clientHeight) return;
        const top = viewport.scrollTop;
        if (top !== lastTop) anchor = null;
        lastTop = top;
        for (const g of groups) {
            if (g.view) continue;
            const row = Math.floor((top - g.gridTop) / pitch);
            const first = Math.max(0, row - buffer) * columns;
            const end = Math.min(g.count, (row + Math.ceil(height / pitch) + 1 + buffer) * columns);
            if (!layoutChanged && first === g.first && end === g.end) continue;
            g.first = first;
            g.end = end;

            // 仅回收离开的格子。滚动一行时新进的一行沿用旧按钮和画布。
            for (const [i, button] of g.visible) {
                if (first <= i && i < end) continue;
                g.visible.delete(i);
                button.remove();
                pool.push(button);
            }
            // 保持 DOM 顺序，向上滚动时也能按素材顺序选择和聚焦。
            let next = null;
            for (let i = end - 1; i >= first; i--) {
                let button = g.visible.get(i);
                if (!button || layoutChanged) {
                    if (!button) {
                        button = pool.pop() || createTile();
                        bindTile(button, g.items[i]);
                        g.visible.set(i, button);
                        g.box.insertBefore(button, next);
                    }
                    button.style.width = button.style.height = pitch - gap + 'px';
                    button.style.left = inset + (i % columns) * pitch + 'px';
                    button.style.top = Math.floor(i / columns) * pitch + 'px';
                }
                next = button;
            }
        }
    }

    // 吸顶标题会盖住首行的上方；若顶部落在行间空隙，下一行才是可见行。
    function firstRow(g, top) {
        return Math.max(0, Math.floor((top - g.top + gap) / pitch));
    }

    function firstVisible(choose = false) {
        if (!columns) return null;
        const top = height && viewport.clientHeight ? viewport.scrollTop : lastTop;
        for (const g of groups) {
            if (!g.count || top >= g.bottom || height && top + height <= g.gridTop) continue;
            if (g.view) {
                if (choose && g.view.chooseHit?.()) return;
                return g.view.first(top - g.top, choose);
            }
            const row = firstRow(g, top);
            const index = row * columns;
            if (index >= g.count) continue;
            if (choose) {
                // 键盘选择可视区首项，不要选到顶部缓冲行中尚未回收的图块。
                paint();
                g.visible.get(index)?.click();
            }
            return g.items[index];
        }
        return null;
    }

    // 浮窗和侧栏的列数不同。已滚到底时以末项定位，避免收回后最后几行跑出视口。
    function bookmark() {
        const g = groups.at(-1);
        const top = height && viewport.clientHeight ? viewport.scrollTop : lastTop;
        if (g?.count && top > 0 && top + lastHeight >= g.bottom - 1) return g.items[g.count - 1];
        // 两个窗口每行格数不同，未经滚动时继续用原定位图块，来回切换不会逐行前移。
        if (anchor && top === lastTop) return anchor.group.items[anchor.index];
        return firstVisible();
    }

    function position(top) {
        if (anchor && anchor.index >= anchor.group.count) anchor = null;
        let wanted = top;
        if (anchor) {
            const {group:g, index, offset, context} = anchor;
            wanted = g.top + (g.view ? Math.max(0,g.view.offset(g.items[index])-(context ? height/4 : 0)) :
                Math.floor(index / columns) * pitch + Math.min(pitch - gap - 1, offset));
        }
        viewport.scrollTop = Math.max(0, wanted);
        lastTop = viewport.scrollTop;
    }

    function reveal(info, context = false) {
        if (disposed || !info) return false;
        for (const g of groups) {
            let index = g.items.indexOf(info);
            if (index < 0 && info.id != null) index = g.items.findIndex(item => item.id === info.id);
            if (index < 0 || (height && index >= g.count)) continue;
            anchor = {group:g, index, offset:0, context};
            // 隐藏中的侧栏或尚未插入页面的浮窗在首次布局时定位。
            if (columns && height) {
                position(0);
                paint();
            }
            return true;
        }
        return false;
    }

    function layout(pool = []) {
        if (disposed || !groups.length) return;
        const style = getComputedStyle(viewport);
        const viewWidth = Math.floor(viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
        const viewHeight = viewport.clientHeight;
        if (viewWidth <= 0 || !viewHeight) { height = 0; return; }
        if (columns && height && viewWidth === width) {
            height = lastHeight = viewHeight;
            paint();
            return;
        }
        width = viewWidth;
        const top = columns && height ? viewport.scrollTop : lastTop;
        if (top !== lastTop) anchor = null;
        // 连续拖动时保留同一素材作参照。每次都按新行首重算会不断向上漂移。
        if (columns && !anchor) {
            const g = groups.find(item => item.bottom > top);
            if (g?.count && g === groups.at(-1) && top > 0 && top + lastHeight >= g.bottom - 1) {
                anchor = {group:g, index:g.count-1, offset:0};
            } else if (g?.view) {
                const index = g.items.indexOf(g.view.first(top - g.top));
                if (index >= 0) anchor = {group:g,index};
            } else if (g) {
                const row = firstRow(g, top);
                anchor = {group:g, index:row * columns, offset:top - g.top - row * pitch};
            }
        }
        // 常规侧栏显示五列；窄窗确保每格能装下 32px 的图，宽窗增加列数。
        columns = Math.max(1, Math.min(5, Math.floor((width + gap) / 42)), Math.floor((width + gap) / 52));
        pitch = Math.floor((width + gap) / columns);
        inset = Math.floor((width + gap - pitch * columns) / 2);
        height = lastHeight = viewHeight;
        let y = parseFloat(style.paddingTop);
        for (const g of groups) g.headerHeight = g.header?.offsetHeight || 0;
        for (const g of groups) {
            g.top = y;
            g.gridTop = y + g.headerHeight;
            // 组合卡片的预览列数由可用宽度决定，布局后才知道实际显示数量。
            const customHeight = g.view?.layout(width,g.headerHeight);
            g.count = g.view ? g.view.count : Math.min(g.items.length, (g.previewRows || Infinity) * columns);
            if (g.more) g.more.hidden = g.view ? g.view.hasMore===false : g.count >= g.items.length;
            const pixels = customHeight ?? Math.max(0, Math.ceil(g.count / columns) * pitch - gap);
            g.box.style.height = pixels + 'px';
            y = g.bottom = g.gridTop + pixels;
        }
        position(top);
        // 隐藏中的浮窗要等第一次实际布局后才能定位。混合结果中保留前面分类的可见性。
        if (groups[0].locate && groups[0].view?.locate?.()) groups[0].locate = false;
        paint(true, pool);
    }

    function setSections(sections, resetScroll = false) {
        if (disposed) return;
        const pool = [];
        if (resetScroll) lastTop = 0;
        else if (columns && height && viewport.clientHeight) lastTop = viewport.scrollTop;
        for (const g of groups) {
            g.view?.destroy();
            for (const button of g.visible.values()) pool.push(button);
        }
        columns = 0;
        anchor = null;
        groups = sections.map(({name, header, items, previewRows, hits}) => {
            const section = document.createElement('section'), box = document.createElement('div');
            section.className = 'assetSection';
            section.dataset.group = name;
            const view = items.length ? makeView?.(name,box,items,previewRows,hits) : null;
            if (!view) box.className = 'palette';
            if (header) section.append(header);
            section.append(box);
            return {section, box, header, items, previewRows, view, locate:!!hits?.length,
                more:header?.querySelector('.assetMore'), visible:new Map()};
        });
        viewport.replaceChildren(...groups.map(g => g.section));
        layout(pool);
    }

    function scroll() {
        if (frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            paint();
        });
    }
    const resize = new ResizeObserver(() => layout());
    resize.observe(viewport);
    viewport.addEventListener('scroll', scroll, {passive:true});
    function destroy() {
        disposed = true;
        resize.disconnect();
        viewport.removeEventListener('scroll', scroll);
        if (frame !== null) cancelAnimationFrame(frame);
        for (const g of groups) g.view?.destroy();
        groups = [];
        anchor = null;
        viewport.replaceChildren();
    }
    const highlight = () => groups.forEach(g=>g.view?.highlight());
    return {setSections, firstVisible, chooseFirst:()=>firstVisible(true), bookmark, reveal, highlight, destroy};
}
