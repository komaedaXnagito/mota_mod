// 右栏、展开分类和浮窗只保存视图状态。选材、收藏、最近使用和属性编辑共用工程图块 ID。
function installWorkshopAssetLibrary(options) {
    'use strict';
    const {studio,icon,groups,tiles,favorites,tileName,drawTile,favorite,selectTile,closePanel,status} = options;
    const $ = id => document.getElementById(id);
    const library = $('library'), input = $('tileQuery'), tabs = [...$('assetTabs').children];
    const normalize = text => text.trim().toLowerCase().replace(/史来姆/g,'史莱姆');
    let category = 'all', group = '', selected = null, initialized = false;
    let width = 1, height = 1;
    let terms = new WeakMap(), pinned = new Set();
    const positions = new Map();
    const overview = () => category==='all' && !group && !input.value.trim();
    const sections = installWorkshopAssetSections({
        viewport:library,icon,storageKey:'mota.workshop.assetSections.'+core.firstData.name,
        refresh:()=>render(),focus:key=>windows.focus(key)
    });
    // 新增收藏、读入组合时，上方栏目的高度可能变化，保持当前浏览的位置。
    function refreshOverview() {
        const top = library.getBoundingClientRect().top;
        const current = library.scrollTop && [...library.children].find(el=>el.getBoundingClientRect().bottom>top);
        const offset = current && current.getBoundingClientRect().top-top;
        render();
        if (current) {
            const next = [...library.children].find(el=>el.dataset.group===current.dataset.group);
            if (next) library.scrollTop += next.getBoundingClientRect().top-top-offset;
        }
    }
    const selection = () => ({info:tiles.get(selected),width,height});
    function choose(info,size) {
        closePanel();
        selectTile(info,size);
        studio.classList.remove('assetsOpen');
        status(size[0]*size[1]===1 ? '拖动可框选多格，Ctrl+A 选中整张原图，右键收藏单格。' :
            '已选 '+size.join(' × ')+' 格。单击地图放置整块，拖动平铺，超出地图的部分会裁掉。');
    }
    function reveal(info,size=[1,1]) {
        if (!info?.isTile) return;
        choose(info,size);
        if (windows.has('额外素材')) return windows.reveal('额外素材',info);
        if (studio.classList.contains('focus')) $('focus').click();
        studio.classList.toggle('assetsOpen',getComputedStyle($('assets')).position==='fixed');
        input.value = '';
        category = 'all';
        group = '额外素材';
        render(true);
        grid.reveal(info,true);
    }
    const stamps = createWorkshopStamps({
        store:createWorkshopStampStore(editor.fs),icon,status,selected:selection,choose,reveal,
        changed() {
            if (overview()) refreshOverview();
            else if (category==='stamps' || group==='stamps' || (category==='all' && input.value &&
                (library.querySelector('.stampList') || stamps.list(normalize(input.value),true).items.length))) render();
            windows.refresh('stamps');
            grid.highlight();
            windows.highlight();
            options.updateSelection();
        }
    });
    $('saveStamp').onclick = stamps.saveCurrent;
    $('locateTile').onclick = () => reveal(tiles.get(selected),[width,height]);

    function getList(key, text) {
        if (key==='stamps') return stamps.list(normalize(text));
        let title = key, items = groups.get(key) || [];
        if (key === 'recent') {
            title = editor.uivalues.lastUsedType === 'frequent' ? '最常使用' : '最近使用';
            items = editor.uivalues.lastUsed.map(v => tiles.get(v.id)).filter(Boolean);
        } else if (key === 'star') {
            title = '我的收藏';
            items = [...favorites].map(id => tiles.get(id)).filter(Boolean);
        }
        const query = normalize(text), count = items.length;
        if (/^#\d+$/.test(query)) items = items.filter(v => '#'+v.idnum === query);
        else if (query && !title.includes(query)) {
            items = items.filter(v => {
                if (!terms.has(v)) terms.set(v,normalize([tileName(v),v.id,v.idnum,v.images].join(' ')));
                return terms.get(v).includes(query);
            });
        }
        if (key==='额外素材' && query) return {title,count,...workshopSheetSearch(groups.get(key),items)};
        return {title,items,count};
    }

    // 额外素材从原图直接取 32px 背景切片，避免逐块分配位图和 2D 绘图上下文。
    // 普通图块沿用原先的绘制逻辑，兼容 48px 大图、自动元件及工程生成的画布。
    function paint(button, info) {
        const src = info.isTile && core.material.images.tilesets[info.images]?.src;
        let child = button.firstChild;
        if (src && !src.startsWith('data:')) {
            if (child?.className !== 'sheetTile') {
                child = document.createElement('span');
                child.className = 'sheetTile';
                button.replaceChildren(child);
            }
            if (child.sheetSource !== src) {
                child.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
                child.sheetSource = src;
            }
            child.style.backgroundPosition = (-32*(info.x||0))+'px '+(-32*(info.y||0))+'px';
        } else {
            if (child?.tagName !== 'CANVAS') {
                child = document.createElement('canvas');
                child.width = child.height = 32;
                button.replaceChildren(child);
            }
            drawTile(child,info);
        }
    }
    function makeGrid(viewport, key) {
        const recent = () => (viewport === library ? category : key) === 'recent';
        function createTile() {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'tile';
            return button;
        }
        function bindTile(button,info) {
            const name = tileName(info);
            button.dataset.tile = info.id;
            button.dataset.hint = name+'  ·  #'+info.idnum+'\n'+info.id+'  ·  '+info.images+(info.y==null?'':' ['+info.y+']');
            button.setAttribute('aria-label',name+' '+info.id);
            button.classList.toggle('active',selected===info.id);
            button.classList.toggle('pinned',(recent()?pinned:favorites).has(info.id));
            paint(button,info);
        }
        function fromEvent(event) {
            const button = event.target.closest('.tile[data-tile]');
            return button && tiles.get(button.dataset.tile);
        }
        viewport.onclick = event => {
            const info = fromEvent(event);
            if (!info) return;
            closePanel();
            selectTile(info);
            studio.classList.remove('assetsOpen');
            status(recent() ? '双击查看属性，右键置顶或取消置顶。' : '双击素材查看属性，右键收藏。按 Esc 退出绘制。');
        };
        viewport.ondblclick = event => {
            if (fromEvent(event)) editor.mode.change('enemyitem');
        };
        viewport.oncontextmenu = event => {
            const info = fromEvent(event);
            if (!info) return;
            event.preventDefault();
            if (!recent()) return favorite(info);
            const entry = editor.uivalues.lastUsed.find(v=>v.id===info.id);
            if (!entry) return;
            entry.istop = entry.istop ? 0 : 1;
            editor.config.set('lastUsed',editor.uivalues.lastUsed);
            editor.updateLastUsedMap();
            refreshRecent();
        };
        function makeView(name,box,items,preview,hits) {
            if (name==='stamps') return stamps.view(viewport,box,items,preview);
            if (name!=='额外素材') return;
            box.className = 'atlasStack';
            return createWorkshopSheets({
                viewport,box,items,preview,favorite,hits,images:core.material.images.tilesets,
                selected:selection,select:choose,reveal,stamps
            });
        }
        return createWorkshopTileGrid({viewport,createTile,bindTile,makeView});
    }
    const grid = makeGrid(library);
    const windows = createWorkshopAssetPanels({
        studio,icon,makeGrid,getList,storageKey:'mota.workshop.assetPanels.'+core.firstData.name,
        onDock(key,expanded,first) {
            if (first) positions.set(key,first);
            if (expanded && category==='all' && !group && !input.value) group = key;
            render();
            if (group===key || category===key) grid.reveal(first);
        }
    });
    function header(key, title, count, detached, preview, collapsed) {
        const head = document.createElement('div');
        head.className = 'groupHead';
        head.classList.toggle('detached',detached);
        head.classList.toggle('special',category!=='all');
        const label = document.createElement('strong'), number = document.createElement('small');
        label.textContent = title;
        number.textContent = count;
        head.append(label,number);
        if (preview) {
            sections.controls(head,key,title,collapsed,detached);
            if (!count && !collapsed && !detached)
                head.dataset.empty = key==='star' ? '右键点击图块即可收藏' : '在额外素材中框选多格后保存组合';
        }
        function action(text, fn, css = '', hint = '') {
            const button = document.createElement('button');
            button.className = css;
            button.innerHTML = text;
            if (hint) { button.title = hint; button.setAttribute('aria-label',hint); }
            button.onclick = fn;
            head.append(button);
        }
        if (detached) {
            action('定位',()=>windows.focus(key),'','定位'+title+'浮窗');
        } else if (group || (preview && !collapsed && count)) {
            action(group ? icon('left')+'全部分类' : '更多'+icon('right'),()=>{
                if (group) positions.set(key,grid.bookmark());
                group = group ? '' : key;
                render(true);
                if (group) grid.reveal(positions.get(key));
            },group?'assetBack':'assetMore');
        }
        if (key==='recent') {
            const frequent = editor.uivalues.lastUsedType === 'frequent';
            action(frequent?'按时间':'按次数',()=>{
                editor.setLastUsedType(frequent?'recent':'frequent');
                editor.config.set('lastUsedType',editor.uivalues.lastUsedType);
                refreshRecent();
            });
            action('清除',()=>{ $('clearLastUsedBtn').click(); refreshRecent(); });
        }
        if (windows.has(key)) {
            action(icon('dock')+'<span>收回</span>',()=>windows.dock(key),'assetDock','收回'+title+'浮窗');
        } else {
            action(icon('float')+'<span>悬浮</span>',()=>{
                const expanded = group===key;
                const first = expanded || category===key ? grid.bookmark() : positions.get(key);
                windows.open(key,{expanded,first,query:input.value});
                if (expanded) group = '';
                render();
            },'assetFloat','将'+title+'悬浮');
        }
        return head;
    }

    function render(reset = false) {
        const sheet = category==='sheet';
        $('right').hidden = !sheet;
        tabs.forEach(btn=>btn.classList.toggle('active',btn.dataset.category===category));
        input.placeholder = sheet ? '输入关键词返回图块搜索' :
            category==='stamps' ? '搜索组合名称或原图文件名' : '搜索名称、ID 或编号';
        if (sheet) {
            input.value = '';
            grid.setSections([],true);
            status('可在原图上框选额外素材，再到地图上平铺。');
            return;
        }
        const preview = overview();
        // 「全部」中的收藏与组合使用和专属标签相同的数据。搜索只列一次原始图块。
        const keys = preview ? sections.keys(['star','stamps',...groups.keys()]) :
            category!=='all' ? [category] : group ? [group] : [...groups.keys()];
        if (!preview && category==='all' && !group && !/^#?\d+$/.test(input.value.trim())) keys.unshift('stamps');
        const rows = [];
        for (const key of keys) {
            const {title,items,hits} = key==='stamps' && category==='all' && !preview && !group
                ? stamps.list(normalize(input.value),true) : getList(key,input.value);
            const personal = key==='star' || key==='stamps';
            if (!items.length && !(personal && (preview || group===key))) continue;
            const detached = preview && windows.has(key);
            const collapsed = preview && !detached && sections.folded(key);
            const label = preview && personal ? (key==='star'?'收藏':'组合') : title;
            rows.push({name:key,hits,header:header(key,label,(hits||items).length,detached,preview,collapsed),
                items:detached || collapsed ? [] : items,previewRows:preview ? 2 : undefined});
        }
        grid.setSections(rows,reset);
        if (!rows.length || (group && !rows[0].items.length)) {
            const blank = document.createElement('p');
            blank.className = 'blank';
            blank.textContent = (group || category)==='stamps' ? stamps.list(input.value).empty :
                input.value ? '没有匹配的图块' : (group || category)==='star' ? '右键点击素材即可收藏' : '尚无使用记录';
            library.append(blank);
        }
    }
    function refreshRecent() {
        if (category!=='recent' && !windows.has('recent')) return;
        pinned = new Set(editor.uivalues.lastUsed.filter(v=>v.istop).map(v=>v.id));
        if (category==='recent') render();
        windows.refresh('recent');
    }
    function refreshFavorites() {
        if (overview()) refreshOverview();
        else if (category==='star' || group==='star') render();
        windows.refresh('star');
        for (const el of studio.querySelectorAll('.palette [data-tile]')) {
            if (el.closest('#library') ? category==='recent' : el.closest('[data-asset-window="recent"]')) continue;
            el.classList.toggle('pinned',favorites.has(el.dataset.tile));
        }
    }
    function refresh() {
        terms = new WeakMap();
        stamps.index(groups.get('额外素材'));
        pinned = new Set(editor.uivalues.lastUsed.filter(v=>v.istop).map(v=>v.id));
        if (initialized) windows.refresh();
        else {
            initialized = true;
            windows.restore([...groups.keys(),'recent','star','stamps']);
            stamps.load();
        }
        render();
    }
    function select(id, size) {
        if (id===selected && width===size[0] && height===size[1]) return;
        selected = id;
        [width,height] = size;
        grid.highlight();
        windows.highlight();
        for (const el of studio.querySelectorAll('.palette [data-tile]'))
            el.classList.toggle('active',el.dataset.tile===id);
    }
    function changeTab(key) {
        group = '';
        category = key;
        input.value = '';
        if (key==='stamps' || key==='all') stamps.load();
        if (key==='recent') {
            pinned = new Set(editor.uivalues.lastUsed.filter(v=>v.istop).map(v=>v.id));
            status('右键点击最近使用的图块，可置顶或取消置顶。');
        }
        render(true);
    }
    tabs.forEach(btn=>btn.onclick=()=>changeTab(btn.dataset.category));
    input.oninput = () => {group='';if (category!=='stamps') category='all';render(true);};
    input.onkeydown = e => {
        if (e.key==='Enter' && !e.isComposing) {
            grid.chooseFirst();
            input.blur();
        }
    };
    return {refresh,refreshRecent,refreshFavorites,select,currentStamp:stamps.current,showSheet:()=>changeTab('sheet')};
}
