// 「全部」只保存栏目顺序和收起状态。工程新增的分类照常显示，搜索与浮窗不受此设置影响。
function workshopSectionOrder(keys, preferred) {
    const known = new Set(keys);
    const order = Array.isArray(preferred) ? preferred.filter(key=>known.has(key)) : [];
    return [...new Set([...order,...keys])];
}

function installWorkshopAssetSections(options) {
    'use strict';
    const {viewport,icon,storageKey,refresh} = options;
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
    let order = saved?.order;
    const folded = new Set(Array.isArray(saved?.folded) ? saved.folded : []);
    const nodes = () => [...viewport.querySelectorAll('.assetSection')];
    const find = key => nodes().find(el=>el.dataset.group===key);
    const menu = document.createElement('div');
    menu.id = 'sectionOrderMenu';
    menu.popover = 'auto';
    viewport.parentNode.append(menu);
    function save(key,focus) {
        try { localStorage.setItem(storageKey,JSON.stringify({order,folded:[...folded]})); } catch {}
        refresh();
        const section = find(key);
        if (!section) return;
        const control = section.querySelector(focus);
        control.focus({preventScroll:true});
        // 吸顶标题可能已经可见，但实际内容还在可视区上方。
        const rect = section.getBoundingClientRect(), view = viewport.getBoundingClientRect();
        if (rect.top < view.top) viewport.scrollTop += rect.top-view.top;
        else {
            const bottom = rect.top+Math.min(rect.height,200,view.height);
            if (bottom>view.bottom) viewport.scrollTop += bottom-view.bottom;
        }
    }
    function move(key,to) {
        const visible = nodes().map(el=>el.dataset.group);
        const from = visible.indexOf(key);
        if (to<0 || to>=visible.length || from===to || from<0) return;
        visible.splice(from,1);
        visible.splice(to,0,key);
        order = visible;
        save(key,'.sectionGrip');
    }
    function showMenu(key,grip) {
        const list = nodes(), i = list.indexOf(find(key));
        menu.replaceChildren();
        for (const [label,to] of [['移到顶部',0],['上移一栏',i-1],['下移一栏',i+1],['移到底部',list.length-1]]) {
            const button = document.createElement('button');
            button.textContent = label;
            button.disabled = to<0 || to===i || to>=list.length;
            button.onclick = () => { menu.hidePopover(); move(key,to); };
            menu.append(button);
        }
        menu.showPopover();
        const rect = grip.getBoundingClientRect();
        menu.style.left = Math.min(rect.left,innerWidth-menu.offsetWidth-6)+'px';
        menu.style.top = (rect.bottom+menu.offsetHeight+5<=innerHeight ? rect.bottom : rect.top-menu.offsetHeight)+'px';
        menu.querySelector('button:enabled')?.focus({preventScroll:true});
    }
    function controls(head,key,title,collapsed,detached) {
        const grip = document.createElement('button');
        grip.className = 'sectionGrip';
        grip.innerHTML = icon('grip');
        grip.title = '拖动排序，点击选择位置，也可按 ↑ ↓ 移动';
        grip.setAttribute('aria-label','调整'+title+'顺序');
        grip.setAttribute('aria-haspopup','true');
        grip.onkeydown = e => {
            const list = nodes(), i = list.indexOf(find(key));
            const dest = {ArrowUp:i-1,ArrowDown:i+1,Home:0,End:list.length-1};
            if (!Object.hasOwn(dest,e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            move(key,dest[e.key]);
        };
        const toggle = document.createElement('button');
        toggle.className = 'sectionToggle';
        toggle.innerHTML = icon(detached?'float':collapsed?'right':'down');
        toggle.append(...head.children);
        toggle.title = detached ? '定位'+title+'浮窗' : (collapsed?'展开':'收起')+title;
        toggle.setAttribute('aria-label',toggle.title);
        if (!detached) toggle.setAttribute('aria-expanded',!collapsed);
        head.classList.add('sortable');
        head.classList.toggle('collapsed',collapsed);
        head.append(grip,toggle);
        let dragged = false;
        toggle.onclick = e => {
            if (dragged && e.detail) return;
            if (detached) return options.focus(key);
            if (collapsed) folded.delete(key);
            else folded.add(key);
            save(key,'.sectionToggle');
        };
        grip.onclick = e => { if (!dragged || !e.detail) showMenu(key,grip); };
        grip.onpointerdown = toggle.onpointerdown = event => {
            if (event.button!==0 || !event.isPrimary) return;
            dragged = false;
            if (event.pointerType==='touch' && event.currentTarget===toggle) return;
            const handle = event.currentTarget, list = nodes(), from = list.indexOf(find(key));
            const chip = document.createElement('div');
            chip.className = 'sectionMoving';
            chip.textContent = title;
            let line, frame, y = event.clientY, to = from;
            function update() {
                frame = 0;
                if (!handle.isConnected) return cancel();
                const view = viewport.getBoundingClientRect();
                const old = viewport.scrollTop;
                if (y<view.top+28) viewport.scrollTop -= 12;
                else if (y>view.bottom-28) viewport.scrollTop += 12;
                if (old!==viewport.scrollTop) frame = requestAnimationFrame(update);
                // 以标题中心为换位点，拖到某栏标题即可跨过该栏，不用穿过整张长图。
                const centers = list.map(el=>{
                    const b = el.querySelector('.groupHead').getBoundingClientRect();
                    return b.top+b.height/2;
                });
                to = from;
                while (to>0 && y<=centers[to-1]+4) to--;
                while (to<list.length-1 && y>=centers[to+1]-4) to++;
                line?.classList.remove('insertBefore','insertAfter');
                line = list[to];
                if (to!==from) line.classList.add(to<from?'insertBefore':'insertAfter');
                chip.style.top = Math.max(view.top,Math.min(y-14,view.bottom-28))+'px';
                chip.textContent = title+' · 第 '+(to+1)+' 栏';
                chip.style.left = Math.max(6,view.left-chip.offsetWidth-8)+'px';
            }
            function cancel() {
                cancelAnimationFrame(frame);
                chip.remove();
                head.classList.remove('moving');
                line?.classList.remove('insertBefore','insertAfter');
                handle.onpointermove = handle.onpointerup = handle.onlostpointercapture = null;
                document.removeEventListener('keydown',escape,true);
                if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
            }
            function escape(e) {
                if (e.key==='Escape') { e.preventDefault(); cancel(); }
            }
            handle.setPointerCapture(event.pointerId);
            handle.onpointermove = e => {
                if (event.pointerId!==e.pointerId) return;
                y = e.clientY;
                if (!dragged) {
                    if (Math.abs(y-event.clientY)<4) return;
                    dragged = true;
                    head.classList.add('moving');
                    document.body.append(chip);
                }
                if (!frame) frame = requestAnimationFrame(update);
            };
            handle.onpointerup = e => {
                if (event.pointerId!==e.pointerId) return;
                if (dragged) { y=e.clientY; cancelAnimationFrame(frame); update(); }
                cancel();
                if (dragged) move(key,to);
            };
            handle.onlostpointercapture = cancel;
            document.addEventListener('keydown',escape,true);
        };
    }
    return {controls,keys:defaults=>workshopSectionOrder(defaults,order),folded:key=>folded.has(key)};
}
