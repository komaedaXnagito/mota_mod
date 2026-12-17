// 浮窗留在工坊内，共享主素材库的数据和画笔，不另开浏览器窗口。
function createWorkshopAssetPanels(options) {
    'use strict';
    const {studio, icon, storageKey, makeGrid, getList, onDock} = options;
    const layer = document.createElement('div');
    layer.id = 'assetWindows';
    studio.append(layer);
    const panels = new Map();
    // 窄屏工具栏会换行，给切换楼层、图层和打开素材抽屉始终留出位置。
    const bar = studio.querySelector('.mapbar');
    function align() {
        layer.style.top = bar.getBoundingClientRect().bottom+'px';
        panels.forEach(p=>place(p));
    }
    align();
    const resize = new ResizeObserver(align);
    resize.observe(bar);
    resize.observe(studio);
    let saved = {}, last = 0;
    try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
    function remember(p, open = true) {
        saved[p.key] = {...p.preferred, minimized:p.minimized, open};
        localStorage.setItem(storageKey,JSON.stringify(saved));
    }

    const clamp = (v, min, max) => Math.max(min,Math.min(max,v));
    function place(p, rect) {
        if (rect) p.preferred = rect;
        else rect = p.preferred;
        const w = layer.clientWidth, h = layer.clientHeight;
        const width = clamp(rect.width,Math.min(232,w),w);
        const height = clamp(rect.height,Math.min(190,h),h);
        const b = p.bounds = {
            x:clamp(rect.x,0,w-width), y:clamp(rect.y,0,h-(p.minimized ? 45 : height)),
            width,height
        };
        Object.assign(p.node.style, {left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px'});
    }
    function front(p) {
        p.node.style.zIndex = ++last;
        const old = layer.querySelector('.front');
        if (old!==p.node) {
            old?.classList.remove('front');
            p.node.classList.add('front');
        }
    }
    function minimize(p, value) {
        p.minimized = value;
        p.node.classList.toggle('minimized',value);
        p.fold.innerHTML = icon(value?'down':'minus');
        p.fold.title = value?'展开浮窗':'最小化';
        p.fold.setAttribute('aria-label',p.fold.title);
        p.fold.setAttribute('aria-expanded',!value);
        place(p);
    }
    function focus(key) {
        const p = panels.get(key);
        if (!p) return;
        studio.classList.remove('assetsOpen','leftOpen');
        front(p);
        minimize(p,false);
        remember(p);
        p.input.select();
    }
    function reveal(key,info) {
        const p = panels.get(key);
        if (!p) return;
        focus(key);
        p.input.blur();
        if (p.input.value) {
            p.input.value = '';
            render(p,true);
        }
        p.grid.reveal(info,true);
    }

    // 按住标题移动，四边和四角均可调节。调整左边/上边时固定对边。
    function handles(p, header) {
        const node = p.node;
        for (const edge of ['n','s','w','e','nw','ne','sw','se']) {
            const grip = document.createElement('i');
            grip.dataset.edge = edge;
            node.append(grip);
        }
        let drag, frame;
        function move() {
            frame = 0;
            const {edge, bounds:b, dx, dy} = drag;
            if (!edge) {
                place(p,{...b, x:b.x+dx, y:b.y+dy});
                return;
            }
            let x = b.x, y = b.y, right = x+b.width, bottom = y+b.height;
            if (edge.includes('w')) x = clamp(x+dx,0,right-232);
            if (edge.includes('n')) y = clamp(y+dy,0,bottom-190);
            if (edge.includes('e')) right = clamp(right+dx,x+232,layer.clientWidth);
            if (edge.includes('s')) bottom = clamp(bottom+dy,y+190,layer.clientHeight);
            place(p,{x,y,width:right-x,height:bottom-y});
        }
        node.onpointerdown = e => {
            front(p);
            if (drag || e.button!==0 || e.target.closest('button')) return;
            const edge = e.target.dataset.edge;
            if (!edge && !header.contains(e.target)) return;
            e.preventDefault();
            drag = {edge, id:e.pointerId, x:e.clientX, y:e.clientY, dx:0, dy:0, bounds:p.bounds};
            (edge ? node : header).setPointerCapture(e.pointerId);
            node.classList.add('dragging');
        };
        node.onpointermove = e => {
            if (drag?.id!==e.pointerId) return;
            drag.dx = e.clientX-drag.x;
            drag.dy = e.clientY-drag.y;
            if (!frame) frame = requestAnimationFrame(move);
        };
        node.onpointerup = node.onlostpointercapture = e => {
            if (drag?.id!==e.pointerId) return;
            if (frame) { cancelAnimationFrame(frame); move(); }
            drag = null;
            node.classList.remove('dragging');
            remember(p);
        };
        header.ondblclick = e => { if (!e.target.closest('button')) p.fold.click(); };
    }
    function render(p, reset = false) {
        const {title,items,count,hits,empty} = getList(p.key,p.input.value);
        p.title.textContent = title;
        p.count.textContent = p.input.value ? (hits || items).length+' / '+count : count;
        p.grid.setSections(items.length ? [{name:p.key,items,hits}] : [],reset);
        if (!items.length) {
            const blank = document.createElement('p');
            blank.className = 'blank';
            blank.textContent = empty || (p.input.value ? '没有匹配的图块' : '暂无素材');
            p.viewport.append(blank);
        }
    }
    function refresh(key) {
        if (key===undefined) panels.forEach(p=>render(p));
        else if (panels.has(key)) render(panels.get(key));
    }
    function dock(key) {
        const p = panels.get(key);
        if (!p) return;
        const first = p.grid.bookmark();
        remember(p,false);
        p.grid.destroy();
        p.node.remove();
        panels.delete(key);
        onDock(key,p.expanded,first);
    }

    function open(key, {restore = false, expanded = false, first, query = ''} = {}) {
        if (panels.has(key)) return focus(key);
        const node = document.createElement('section');
        node.className = 'assetWindow';
        node.dataset.assetWindow = key;
        const label = getList(key,'').title;
        node.setAttribute('aria-label',label+'浮窗');
        node.innerHTML = '<header>'+icon('grip')+'<strong></strong><small></small>'+
            '<button class="square fold"></button><button class="square dock">'+icon('close')+'</button></header>'+
            '<label class="search">'+icon('search')+'<input type="search" placeholder="搜索名称、ID 或编号" autocomplete="off"></label>'+
            '<div class="floatingTiles scroll"></div>';
        const header = node.querySelector('header'), input = node.querySelector('input');
        const viewport = node.querySelector('.floatingTiles'), close = header.querySelector('.dock');
        header.title = '拖动标题移动，双击收起或展开';
        close.title = '收回素材库';
        close.setAttribute('aria-label','收回'+label);
        input.setAttribute('aria-label','搜索'+label);
        if (key==='stamps') input.placeholder = '搜索组合名称或原图文件名';
        input.value = query;
        layer.append(node);
        const p = {node, key, input, viewport, expanded, title:header.querySelector('strong'),
            count:header.querySelector('small'), fold:header.querySelector('.fold'), grid:makeGrid(viewport,key)};
        const prev = saved[key], index = panels.size;
        const width = key==='额外素材' ? 454 : 316;
        const right = document.getElementById('assets').getBoundingClientRect().left;
        p.preferred = prev && [prev.x,prev.y,prev.width,prev.height].every(Number.isFinite) ? prev : {
            x:index%2 ? 14 : right-width-12, y:16+Math.floor(index/2)*62,
            width,height:key==='额外素材'?460:366
        };
        panels.set(key,p);
        minimize(p,restore && !!prev?.minimized);
        front(p);
        handles(p,header);
        close.onclick = () => dock(key);
        p.fold.onclick = () => { minimize(p,!p.minimized); remember(p); };
        input.oninput = () => render(p,true);
        input.onkeydown = e => {
            if (e.isComposing || (e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') return;
            if (e.key==='Enter') { p.grid.chooseFirst(); input.blur(); }
            if (e.key==='Escape') {
                e.preventDefault();
                input.value = '';
                input.blur();
                render(p,true);
            }
            e.stopPropagation();
        };
        node.onfocusin = () => front(p);
        render(p);
        if (first && !query) p.grid.reveal(first);
        if (!restore) {
            studio.classList.remove('assetsOpen','leftOpen');
            remember(p);
        }
    }
    function restore(keys) {
        for (const key of keys) if (saved[key]?.open) open(key,{restore:true});
    }
    const highlight = () => panels.forEach(p=>p.grid.highlight());
    return {open,restore,dock,focus,reveal,refresh,highlight,has:key=>panels.has(key)};
}
