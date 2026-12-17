// 组合只引用原图上的矩形。加载时重新匹配工程内的图块，图集顺序改变后也能使用。
function createWorkshopStamps(options) {
    'use strict';
    const {store, icon, selected, choose, reveal, changed, status} = options;
    const $ = id => document.getElementById(id);
    const dialog = $('stampDialog'), input = $('stampName'), remove = $('stampRemove');
    const message = dialog.querySelector('p');
    const origins = new Map();
    let records = [], error = '', busy = false, previous, draft, confirming;
    function index(items) {
        origins.clear();
        for (const tile of items) {
            if (!origins.has(tile.images)) origins.set(tile.images,new Map());
            origins.get(tile.images).set(tile.x+','+tile.y,tile);
        }
    }
    function resolve(s) {
        const image = core.material.images.tilesets[s.images];
        if (!image || 32*(s.x+s.width)>image.width || 32*(s.y+s.height)>image.height) return;
        return origins.get(s.images)?.get(s.x+','+s.y);
    }
    function current() {
        const {info,width,height} = selected();
        if (!info?.isTile || width*height===1) return;
        return records.find(s=>s.images===info.images && s.x===info.x && s.y===info.y &&
            s.width===width && s.height===height);
    }
    function list(query,nameOnly=false) {
        const items = !query ? records : records.filter(s=>
            s.name.toLowerCase().includes(query) || !nameOnly && s.images.toLowerCase().includes(query));
        return {items,title:'组合素材',count:records.length,
            empty:error || (query?'没有匹配的组合':'在「额外素材」里拖动框选多格，再点「保存组合」。')};
    }
    async function load() {
        try {
            const next = await store.read();
            if (!error && JSON.stringify(next)===JSON.stringify(records)) return;
            records = next;
            error = '';
        } catch (e) {
            error = e.message;
            records = [];
            status(error,'problem');
        }
        changed();
    }
    function preview(canvas,s) {
        const ctx = canvas.getContext('2d'), side = canvas.width;
        ctx.clearRect(0,0,side,side);
        if (!resolve(s)) return;
        const scale = side/Math.max(s.width,s.height);
        const w = s.width*scale, h = s.height*scale;
        ctx.imageSmoothingEnabled = scale<32;
        ctx.drawImage(core.material.images.tilesets[s.images],32*s.x,32*s.y,32*s.width,32*s.height,
            (side-w)/2,(side-h)/2,w,h);
    }
    function feedback(text,alert = false) {
        message.textContent = text;
        message.classList.toggle('problem',alert);
    }
    function edit(record) {
        if (dialog.open) return;
        previous = record;
        if (record) draft = record;
        else {
            const {info,width,height} = selected();
            if (!info?.isTile || width*height===1) return;
            const {images,x,y} = info;
            const name = images.replace(/\.[^.]+$/,'')+' ('+x+', '+y+')';
            draft = {name,images,x,y,width,height};
        }
        const s = draft;
        $('stampHeading').textContent = record ? '管理组合素材' : '保存组合素材';
        preview(dialog.querySelector('canvas'),s);
        dialog.querySelector('strong').textContent = s.images;
        dialog.querySelector('small').textContent = s.width+' × '+s.height+' 格 · 起点 ('+s.x+', '+s.y+')';
        input.value = s.name;
        remove.hidden = !record;
        remove.textContent = '删除组合';
        confirming = false;
        if (resolve(s)) feedback('保存在当前工程的「组合」中，单击即可整块绘制。');
        else feedback('找不到原图或选区已越界。恢复原图后可继续使用。',true);
        dialog.showModal();
        input.select();
    }
    function saveCurrent() { edit(current()); }
    async function commit(deleting) {
        if (busy) return;
        if (!deleting && !input.value.trim()) {
            feedback('请输入组合名称。',true);
            return input.focus();
        }
        busy = true;
        const controls = dialog.querySelectorAll('input,button');
        controls.forEach(el=>el.disabled=true);
        try {
            const stamp = {...draft,name:input.value.trim()};
            records = deleting ? await store.remove(previous) : await store.save(stamp,previous);
            error = '';
            dialog.close();
            changed();
            status(deleting ? '已移除组合，原图和地图保持不变。' : '已保存「'+stamp.name+'」，在素材库的「组合」中单击使用。','done');
        } catch (e) {
            feedback(e.message,true);
        } finally {
            controls.forEach(el=>el.disabled=false);
            busy = false;
        }
    }
    dialog.querySelector('form').onsubmit = e => { e.preventDefault(); commit(false); };
    dialog.oncancel = e => { if (busy) e.preventDefault(); };
    dialog.onkeydown = e => {
        e.stopPropagation();
        if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s') {
            e.preventDefault();
            commit(false);
        }
    };
    $('stampCancel').onclick = () => dialog.close();
    remove.onclick = () => {
        if (confirming) return commit(true);
        confirming = true;
        remove.textContent = '确认删除';
        feedback('再次点击确认删除「'+previous.name+'」。已绘制的地图和原图不受影响。',true);
    };

    // 列表和浮窗共用一套卡片；只为靠近视口的条目画缩略图。
    function view(viewport,box,items,previewRows) {
        box.className = 'stampList';
        const pitch = 84, cards = [];
        let columns = 1;
        const observer = new IntersectionObserver(entries=>{
            for (const entry of entries) if (entry.isIntersecting) {
                const canvas = entry.target;
                observer.unobserve(canvas);
                preview(canvas,items[canvas.dataset.index]);
            }
        },{root:viewport,rootMargin:'100px'});
        function makeCard(s,i) {
            const tile = resolve(s), card = document.createElement('div');
            card.className = 'stampCard';
            card.innerHTML = '<button class="stampPick"><canvas width="112" height="112"></canvas>'+
                '<span><strong></strong><small></small></span></button><div>'+
                '<button class="square stampLocate" title="定位到原图">'+icon('target')+'</button>'+
                '<button class="square stampEdit" title="改名或删除">'+icon('pencil')+'</button></div>';
            const [pick,locate,manage] = card.querySelectorAll('button');
            const canvas = card.querySelector('canvas');
            canvas.dataset.index = i;
            card.querySelector('strong').textContent = s.name;
            card.querySelector('small').textContent = tile ? s.width+' × '+s.height+' 格' : '原图缺失或越界';
            pick.title = s.name+' · '+s.images+' ('+s.x+', '+s.y+')';
            locate.setAttribute('aria-label','定位原图 '+s.name);
            manage.setAttribute('aria-label','管理组合 '+s.name);
            locate.disabled = pick.disabled = !tile;
            if (tile) {
                observer.observe(canvas);
                pick.onclick = () => choose(tile,[s.width,s.height]);
                locate.onclick = () => reveal(tile,[s.width,s.height]);
            }
            manage.onclick = () => edit(s);
            box.append(card);
            return card;
        }
        function highlight() {
            const active = current();
            cards.forEach((card,i)=>card.classList.toggle('chosen',items[i]===active));
        }
        // 「全部」只挂载预览行。拖动分隔条时保留仍可见的卡片和已绘制的缩略图。
        function resizeCards() {
            const count = Math.min(items.length,(previewRows || Infinity)*columns);
            if (count===cards.length) return;
            while (cards.length>count) {
                const card = cards.pop();
                observer.unobserve(card.querySelector('canvas'));
                card.remove();
            }
            while (cards.length<count) cards.push(makeCard(items[cards.length],cards.length));
            highlight();
        }
        if (!previewRows) resizeCards();
        return {
            get count() { return cards.length; },
            get hasMore() { return cards.length<items.length; },
            highlight,
            layout(width) {
                columns = Math.max(1,Math.floor((width+8)/216));
                resizeCards();
                box.style.gridTemplateColumns = 'repeat('+columns+',minmax(0,1fr))';
                return Math.ceil(cards.length/columns)*pitch;
            },
            offset:item=>Math.floor(items.indexOf(item)/columns)*pitch,
            first(y,apply) {
                const index = Math.max(0,Math.floor(y/pitch))*columns;
                if (index>=cards.length) return;
                if (apply) cards[index].querySelector('.stampPick').click();
                return items[index];
            },
            destroy:()=>observer.disconnect()
        };
    }
    return {index,current,load,list,view,saveCurrent};
}
