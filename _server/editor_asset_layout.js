// 宽屏固定侧栏，窄屏和并排试玩沿用抽屉。只记住用户的选择，不把临时限宽写回偏好。
function installWorkshopAssetLayout(options) {
    'use strict';
    const {studio, locateFloor, icon} = options;
    const $ = id => document.getElementById(id);
    const floors = $('floors'), assets = $('assets'), inspector = $('inspector');
    const toggle = $('railToggle'), close = $('closeFloors');
    const widthKey = 'mota.workshop.assetWidth', foldKey = 'mota.workshop.floorsCollapsed';
    let preferred = Number(localStorage.getItem(widthKey)) || 0;
    let collapsed = localStorage.getItem(foldKey) === 'true';
    let min, max, drag, frame;
    const drawer = el => getComputedStyle(el).position === 'fixed';

    close.innerHTML = icon('left');
    toggle.setAttribute('aria-controls','floors');
    function setFloors(open) {
        if (studio.classList.contains('focus')) $('focus').click();
        studio.classList.remove('assetsOpen');
        if (drawer(floors)) studio.classList.toggle('leftOpen',open);
        else {
            collapsed = !open;
            localStorage.setItem(foldKey,String(collapsed));
        }
        layout();
        if (open && !$('floorQuery').value) locateFloor();
    }
    close.onclick = () => setFloors(false);
    toggle.onclick = () => setFloors(toggle.getAttribute('aria-expanded') !== 'true');

    const grip = document.createElement('div');
    grip.id = 'assetResize';
    grip.tabIndex = 0;
    grip.title = '拖动调整素材库宽度，双击还原';
    grip.setAttribute('role','separator');
    grip.setAttribute('aria-label','调整素材库宽度');
    grip.setAttribute('aria-orientation','vertical');
    grip.setAttribute('aria-controls','assets');
    assets.prepend(grip);

    function resize(size) {
        // 原图面板和地图选点、楼层、图块属性面板也使用 --right。
        const width = size ? size + 'px' : '';
        studio.style.setProperty('--right',width);
        inspector.style.setProperty('--right',width);
        grip.setAttribute('aria-valuenow',size || assets.offsetWidth);
    }
    function clamp(size) { return Math.max(min,Math.min(max,Math.round(size))); }
    function layout() {
        const floating = drawer(floors), overlay = drawer(assets);
        studio.classList.toggle('floorsCollapsed',!floating && collapsed);
        if (!floating && studio.classList.contains('leftOpen')) studio.classList.remove('leftOpen');
        const open = floating ? studio.classList.contains('leftOpen') : !collapsed;
        toggle.innerHTML = icon(floating ? 'panel' : 'right');
        toggle.title = open ? '收起楼层列表' : '展开楼层列表';
        toggle.setAttribute('aria-label',toggle.title);
        toggle.setAttribute('aria-expanded',String(open));

        const left = floating || collapsed ? 0 : floors.offsetWidth;
        // 并排试玩的最小尺寸与 editor_play.css 一致：地图 410px，游戏 360px。
        const reserved = overlay ? 32 : left + (studio.classList.contains('playing') ? 410+360 : 420);
        max = Math.max(240,studio.clientWidth-reserved);
        min = Math.min(max,overlay ? 280 : 255);
        grip.setAttribute('aria-valuemin',min);
        grip.setAttribute('aria-valuemax',max);
        resize(preferred ? clamp(preferred) : 0);
    }
    function save(size) {
        preferred = size;
        resize(size);
        if (size) localStorage.setItem(widthKey,String(size));
        else localStorage.removeItem(widthKey);
    }
    grip.onpointerdown = e => {
        if (drag || e.button !== 0) return;
        e.preventDefault();
        grip.setPointerCapture(e.pointerId);
        grip.classList.add('dragging');
        drag = {id:e.pointerId, origin:assets.offsetWidth+e.clientX};
    };
    grip.onpointermove = e => {
        if (e.pointerId !== drag?.id) return;
        drag.size = clamp(drag.origin-e.clientX);
        if (!frame) frame = requestAnimationFrame(() => {
            frame = 0;
            resize(drag.size);
        });
    };
    grip.onpointerup = grip.onlostpointercapture = e => {
        if (e.pointerId !== drag?.id) return;
        cancelAnimationFrame(frame);
        frame = 0;
        grip.classList.remove('dragging');
        if (e.type === 'pointerup' && drag.size) save(clamp(drag.origin-e.clientX));
        else layout();
        drag = null;
    };
    grip.ondblclick = () => save(0);
    grip.onkeydown = e => {
        const step = e.shiftKey ? 64 : 16;
        const keys = {ArrowLeft:assets.offsetWidth + step, ArrowRight:assets.offsetWidth - step,
            Home:min, End:max, Enter:0};
        if (!Object.hasOwn(keys,e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        save(e.key === 'Enter' ? 0 : clamp(keys[e.key]));
    };
    layout();
    new MutationObserver(layout).observe(studio,{attributes:true,attributeFilter:['class']});
    window.addEventListener('resize',layout);
}
