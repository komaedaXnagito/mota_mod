// 额外素材的每一个文件都是独立的二维图集。只显示完整的 32px 图块，
// 取格、框选和平铺都使用原图行宽，不用素材栏的列数推算坐标。
function workshopSheetRect(a,b) {
    return {x:Math.min(a.x,b.x), y:Math.min(a.y,b.y),
        width:Math.abs(a.x-b.x)+1, height:Math.abs(a.y-b.y)+1};
}

function workshopSheetCell(sheet,rect,x,y) {
    const cell = (p,start,length,count) => Math.max(0,Math.min(count-1,Math.floor((p-start)*count/length)));
    return {x:cell(x,rect.left,rect.width,sheet.cols), y:cell(y,rect.top,rect.height,sheet.rows)};
}

// 命中任意一格时，仍按工程中该文件的原始顺序展示所有格。整图匹配无需逐格导航。
function workshopSheetSearch(allItems,matchedItems) {
    if (!matchedItems.length || matchedItems.length===allItems.length)
        return {items:matchedItems,hits:null};
    const files = new Set(matchedItems.map(item=>item.images));
    const items = allItems.filter(item=>files.has(item.images));
    return {items,hits:items.length===matchedItems.length ? null : matchedItems};
}

function workshopSheets(items,images,preview) {
    const list = [];
    // 只有完整图集才能按原图坐标选材，缺格时不能把不同文件拼到一起。
    for (let start=0;start<items.length;) {
        const name = items[start].images, image = images[name];
        const cols = Math.floor(image?.width/32), rows = Math.floor(image?.height/32);
        const count = cols*rows;
        if (!count || start+count>items.length || items[start].x || items[start].y ||
            items[start+count-1].images!==name) return null;
        list.push({name,image,cols,rows,start});
        if (preview) break;
        start += count;
    }
    return list;
}

function createWorkshopSheets(options) {
    'use strict';
    const {viewport,box,items,preview,images,select,favorite,selected,hits,reveal} = options;
    const sheets = workshopSheets(items,images,!hits?.length && preview);
    if (!sheets?.length) return null;
    const barHeight = 34, findHeight = hits?.length ? 30 : 0;
    let drag, frame, headerHeight;
    const get = (s,x,y) => items[s.start+y*s.cols+x];
    const dimensions = (w,h) => w+'×'+h;
    function outline(s,el,rect) {
        el.hidden = !rect;
        if (!rect) return;
        Object.assign(el.style,{left:100*rect.x/s.cols+'%',top:100*rect.y/s.rows+'%',
            width:100*rect.width/s.cols+'%',height:100*rect.height/s.rows+'%'});
    }
    function highlight() {
        const {info,width,height} = selected();
        const saved = options.stamps?.current();
        for (const s of sheets) {
            const active = info?.images===s.name;
            if (s.save) {
                s.save.hidden = !active || width*height===1;
                if (!s.save.hidden) s.save.textContent = saved ? '管理组合' : '保存组合';
            }
            outline(s,s.mark,active && {x:info.x,y:info.y,width,height});
            s.size.textContent = active ? dimensions(width,height) : dimensions(s.cols,s.rows);
            s.size.classList.toggle('chosen',active);
        }
    }
    function choose(s,rect) {
        select(get(s,rect.x,rect.y),[rect.width,rect.height]);
    }
    // 搜索与画笔选区互不影响。即使命中上万格，也只为当前命中保留一个标记。
    let hitIndex = 0, marker, navigation;
    function locate() {
        const hit = hits?.[hitIndex];
        if (!hit) return false;
        const s = sheets.find(v=>v.name===hit.images);
        const available = viewport.clientHeight-headerHeight-barHeight;
        if (!s?.cell || available<=0) return false;
        const center = (hit.y+.5)*s.cell-available/2;
        const offset = Math.max(0,Math.min(center,s.rows*s.cell-available));
        viewport.scrollTop += s.board.getBoundingClientRect().top-viewport.getBoundingClientRect().top
            -headerHeight-barHeight+offset;
        return true;
    }
    function chooseHit() {
        if (!hits?.length) return false;
        select(hits[hitIndex],[1,1]);
        locate();
        return true;
    }
    function showHit(step) {
        hitIndex = (hitIndex+step+hits.length)%hits.length;
        const hit = hits[hitIndex], s = sheets.find(v=>v.name===hit.images);
        s.board.append(marker);
        outline(s,marker,{x:hit.x,y:hit.y,width:1,height:1});
        navigation.querySelector('.atlasTarget').textContent = '#'+hit.idnum;
        navigation.querySelector('small').textContent = (hitIndex+1)+'/'+hits.length;
        if (step) locate();
    }
    if (findHeight) {
        marker = document.createElement('i');
        marker.className = 'atlasHit';
        navigation = document.createElement('div');
        navigation.className = 'atlasFind';
        navigation.style.height = findHeight+'px';
        navigation.innerHTML = '<button type="button" class="atlasTarget" title="定位当前匹配的图块"></button>'+
            '<button type="button" class="atlasSource" title="清除搜索并在原图中选中当前图块">原图</button>'+
            '<small aria-live="polite"></small>'+
            '<button type="button" title="上一个匹配" aria-label="上一个匹配">↑</button>'+
            '<button type="button" title="下一个匹配" aria-label="下一个匹配">↓</button>';
        const [target,source,prev,next] = navigation.querySelectorAll('button');
        target.onclick = locate;
        source.hidden = !reveal;
        source.onclick = () => reveal(hits[hitIndex]);
        prev.hidden = next.hidden = hits.length===1;
        prev.onclick = () => showHit(-1);
        next.onclick = () => showHit(1);
        box.append(navigation);
    }
    function stop() {
        cancelAnimationFrame(frame);
        frame = null;
        if (!drag) return;
        const {s,id} = drag;
        drag = null;
        if (s.board.hasPointerCapture(id)) s.board.releasePointerCapture(id);
        s.board.classList.remove('selecting');
        s.hover.hidden = true;
        highlight();
    }
    function point(s,e) {
        return workshopSheetCell(s,s.board.getBoundingClientRect(),e.clientX,e.clientY);
    }
    function extend() {
        const {s,start,event} = drag;
        const rect = workshopSheetRect(start,point(s,event));
        outline(s,s.hover,rect);
        s.size.textContent = dimensions(rect.width,rect.height);
    }
    // 按住鼠标靠近可视区边缘时自动滚动，选择始终限于按下时的文件。
    function scrollDrag() {
        frame = null;
        if (!drag || !box.isConnected) return;
        const {s,event} = drag;
        const view = viewport.getBoundingClientRect(), sheet = s.board.getBoundingClientRect();
        const top = view.top+headerHeight+barHeight, y = event.clientY;
        let speed = 0;
        if (y < top+18 && sheet.top<top) speed = -Math.min(22,Math.ceil((top+18-y)/2),top-sheet.top);
        if (y > view.bottom-18 && sheet.bottom>view.bottom) speed = Math.min(22,Math.ceil((y-view.bottom+18)/2),sheet.bottom-view.bottom);
        if (!speed) return;
        const old = viewport.scrollTop;
        viewport.scrollTop += speed;
        if (old===viewport.scrollTop) return;
        extend();
        frame = requestAnimationFrame(scrollDrag);
    }
    function bind(s) {
        const {board,all,menu} = s;
        // 每张图只创建一个图像节点。文件下拉列表在首次展开时才填充。
        const populate = () => {
            if (menu.options.length===sheets.length) return;
            menu.replaceChildren(...sheets.map(v=>new Option(v.name,v.name)));
            menu.value = s.name;
        };
        menu.onfocus = menu.onpointerdown = populate;
        menu.onkeydown = e=>e.stopPropagation();
        menu.onchange = () => {
            const dest = sheets[menu.selectedIndex];
            menu.value = s.name;
            menu.blur();
            viewport.scrollTop += dest.node.getBoundingClientRect().top-viewport.getBoundingClientRect().top-headerHeight;
        };
        all.onclick = () => {
            board.focus({preventScroll:true});
            choose(s,{x:0,y:0,width:s.cols,height:s.rows});
        };
        board.onkeydown = e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='a') {
                e.preventDefault();
                e.stopPropagation();
                all.click();
            }
            if (e.key==='Escape' && drag) {
                e.preventDefault();
                e.stopPropagation();
                stop();
            }
        };
        board.onpointerdown = e => {
            if (e.button!==0 || drag) return;
            e.preventDefault();
            board.focus({preventScroll:true});
            board.setPointerCapture(e.pointerId);
            drag = {s,id:e.pointerId,start:point(s,e),event:e};
            board.classList.add('selecting');
            extend();
        };
        board.onpointermove = e => {
            if (!drag) {
                const cell = point(s,e);
                outline(s,s.hover,{...cell,width:1,height:1});
                s.size.textContent = '#'+get(s,cell.x,cell.y).idnum;
            } else if (e.pointerId===drag.id) {
                drag.event = e;
                extend();
                if (!frame) frame = requestAnimationFrame(scrollDrag);
            }
        };
        board.onpointerleave = () => {
            if (!drag) {
                s.hover.hidden = true;
                highlight();
            }
        };
        board.onpointerup = e => {
            if (drag?.id!==e.pointerId) return;
            const rect = workshopSheetRect(drag.start,point(s,e));
            stop();
            choose(s,rect);
        };
        board.onlostpointercapture = board.onpointercancel = e => {
            if (drag?.id===e.pointerId) stop();
        };
        board.oncontextmenu = e => {
            e.preventDefault();
            const {x,y} = point(s,e);
            favorite(get(s,x,y));
        };
        board.ondblclick = () => editor.mode.change('enemyitem');
    }
    for (const s of sheets) {
        const node = s.node = document.createElement('div');
        node.className = 'atlasSheet';
        node.dataset.sheet = s.name;
        node.innerHTML = '<div class="atlasBar"><select aria-label="跳转到素材原图"></select><small></small>'+
            '<button type="button" title="选中这张图的所有完整图块 (Ctrl+A)">全选</button></div>'+
            '<div class="atlasBoard" tabindex="0"><img draggable="false" loading="lazy" decoding="async" alt=""><i class="atlasMark" hidden></i><i class="atlasHover" hidden></i></div>';
        s.menu = node.querySelector('select');
        s.menu.add(new Option(s.name,s.name));
        s.menu.title = s.name+' · '+dimensions(s.cols,s.rows)+' 格';
        s.menu.disabled = sheets.length===1;
        s.size = node.querySelector('small');
        s.all = node.querySelector('button');
        if (options.stamps) {
            s.save = document.createElement('button');
            s.save.type = 'button';
            s.save.className = 'atlasSave';
            s.save.onclick = options.stamps.saveCurrent;
            s.all.after(s.save);
        }
        s.board = node.querySelector('.atlasBoard');
        s.board.setAttribute('aria-label',s.name+'，单击选一格，拖动框选，Ctrl+A 全选');
        s.mark = node.querySelector('.atlasMark');
        s.hover = node.querySelector('.atlasHover');
        const img = node.querySelector('img');
        img.src = s.image.src || s.image.toDataURL();
        // 图片尾部可能有不足一格的像素。保持原始比例，由 board 裁掉多余边缘。
        img.style.width = (100*s.image.width/(s.cols*32))+'%';
        img.style.height = (100*s.image.height/(s.rows*32))+'%';
        box.append(node);
        bind(s);
    }
    if (findHeight) showHit(0);
    highlight();
    function layout(width,head) {
        headerHeight = head+findHeight;
        if (navigation) navigation.style.top = head+'px';
        box.style.setProperty('--atlasHead',headerHeight+'px');
        box.style.setProperty('--atlasBar',barHeight+'px');
        let height = 0;
        for (const s of sheets) {
            s.top = height;
            s.cell = Math.min(64,Math.floor(width/s.cols) || width/s.cols);
            s.board.style.width = s.cell*s.cols+'px';
            s.board.style.height = s.cell*s.rows+'px';
            height += barHeight+s.cell*s.rows;
        }
        return height+findHeight;
    }
    function first(y,apply) {
        const s = sheets.findLast(v=>v.top<=y) || sheets[0];
        const row = Math.max(0,Math.min(s.rows-1,Math.floor((y-s.top)/s.cell)));
        const info = get(s,0,row);
        if (apply) select(info,[1,1]);
        return info;
    }
    function offset(info) {
        const s = sheets.find(v=>v.name===info.images);
        return s.top+s.cell*info.y;
    }
    const end = sheets.at(-1);
    return {layout,first,offset,highlight,locate,chooseHit,destroy:stop,count:end.start+end.cols*end.rows};
}
