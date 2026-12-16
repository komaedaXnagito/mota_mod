// 调整当前楼层的入口共用这个窗口。编辑宽高和锚点期间只生成预览，确认后才写文件。
function installWorkshopResize(hooks) {
    'use strict';
    const $ = id => document.getElementById(id);
    const dialog = $('resizeDialog'), form = $('resizeForm'), apply = $('resizeApply');
    const width = $('resizeWidth'), height = $('resizeHeight'), left = $('resizeLeft'), top = $('resizeTop');
    const spawnX = $('resizeSpawnX'), spawnY = $('resizeSpawnY'), accept = $('resizeAccept');
    const canvas = $('resizePreview'), thumbnail = document.createElement('canvas');
    const names = ['左上','上方居中','右上','左侧居中','居中','右侧居中','左下','下方居中','右下'];
    const points = {upFloor:'上楼点',downFloor:'下楼点',flyPoint:'楼传落点'};
    let source, spawn, anchor, plan, dx, dy, frame, saving = false;

    // 调整时允许一并保存尚未写回 currentFloorData 的笔画。
    function snapshot() {
        const floor = {...editor.currentFloorData};
        if (hooks.dirty()) {
            for (const key of editor.dom.maps)
                floor[key] = editor[key].map(row => row.map(tile => tile?.idnum ?? tile));
        }
        return floor;
    }
    function hint(text, problem = false) {
        $('resizeHint').textContent = text;
        $('resizeHint').classList.toggle('problem',problem);
    }
    function paint() {
        if (!dialog.open || !source) return;
        const w = canvas.clientWidth, h = canvas.clientHeight, ratio = window.devicePixelRatio || 1;
        if (!w || !h) return;
        canvas.width = Math.round(w*ratio);
        canvas.height = Math.round(h*ratio);
        const ctx = canvas.getContext('2d'), style = getComputedStyle(dialog);
        const color = name => style.getPropertyValue('--' + name).trim();
        ctx.scale(ratio,ratio);
        const oldW = source.width, oldH = source.height;
        const {width:cols,height:rows} = plan?.floor || source;
        const unionW = Math.max(cols,oldW), unionH = Math.max(rows,oldH);
        const cell = Math.min((w-32)/unionW,(h-28)/unionH);
        const ox = (w-unionW*cell)/2, oy = (h-unionH*cell)/2;
        const x = ox+Math.max(0,plan ? -dx : 0)*cell, y = oy+Math.max(0,plan ? -dy : 0)*cell;
        const oldX = ox+Math.max(0,plan ? dx : 0)*cell, oldY = oy+Math.max(0,plan ? dy : 0)*cell;
        frame = {x,y,cell,cols,rows};
        ctx.fillStyle = color('wash');
        ctx.fillRect(x,y,cols*cell,rows*cell);
        // drawFloorThumb 将非方形地图居中画在正方形缩略图内。
        const scale = thumbnail.width/Math.max(oldW,oldH);
        ctx.imageSmoothingEnabled = cell < 16;
        ctx.drawImage(thumbnail,(thumbnail.width-oldW*scale)/2,(thumbnail.height-oldH*scale)/2,
            oldW*scale,oldH*scale,oldX,oldY,oldW*cell,oldH*cell);
        if (cols<oldW || rows<oldH) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(oldX,oldY,oldW*cell,oldH*cell);
            ctx.clip();
            ctx.beginPath();
            ctx.rect(0,0,w,h);
            ctx.rect(x,y,cols*cell,rows*cell);
            ctx.clip('evenodd');
            ctx.fillStyle = '#d42e466e';
            ctx.fillRect(0,0,w,h);
            ctx.strokeStyle = '#ff879aab';
            ctx.beginPath();
            for (let i=-h;i<w;i+=9) {ctx.moveTo(i,0);ctx.lineTo(i+h,h);}
            ctx.stroke();
            ctx.restore();
        }
        if (cell>=6) {
            ctx.strokeStyle = color('secondary');
            ctx.globalAlpha = .21;
            ctx.lineWidth = .8;
            ctx.beginPath();
            for (let i=1;i<cols;i++) {ctx.moveTo(x+i*cell,y);ctx.lineTo(x+i*cell,y+rows*cell);}
            for (let i=1;i<rows;i++) {ctx.moveTo(x,y+i*cell);ctx.lineTo(x+cols*cell,y+i*cell);}
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = color('accent');
        ctx.lineWidth = 2;
        ctx.strokeRect(x,y,cols*cell,rows*cell);
        if (plan?.spawn) {
            const radius = Math.max(5,Math.min(10,cell*.47));
            ctx.beginPath();
            ctx.arc(x+(plan.spawn.x+.5)*cell,y+(plan.spawn.y+.5)*cell,radius,0,Math.PI*2);
            ctx.fillStyle = '#102c25';
            ctx.fill();
            ctx.strokeStyle = '#62e0bf';
            ctx.stroke();
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold '+Math.round(radius*1.35)+'px sans-serif';
            ctx.fillText('S',x+(plan.spawn.x+.5)*cell,y+(plan.spawn.y+.5)*cell);
        }
    }

    function offset(field, delta, index, label, dir) {
        const range = Math.abs(delta);
        field.max = range;
        field.disabled = !range;
        $(label).textContent = dir+(delta<0?'裁剪':'新增')+'（格）';
        if (anchor!==null) field.value = Math.floor(range*index/2);
        if (!range) field.value = 0;
        const amount = field.valueAsNumber;
        if (!Number.isSafeInteger(amount) || amount<0 || amount>range)
            throw Error(dir+'格数应为 0 至 '+range+' 之间的整数');
        return delta<0 ? -amount : amount;
    }
    function update(reset = true) {
        if (reset) {
            accept.checked = false;
            spawnX.value = spawnY.value = '';
        }
        apply.disabled = true;
        plan = null;
        $('resizeSpawn').hidden = $('resizeAcknowledgement').hidden = true;
        canvas.classList.remove('picking');
        $('resizeTarget').textContent = $('resizeSides').textContent = '';
        $('resizeAnchorLabel').textContent = anchor===null ? '自定义' : names[anchor];
        [...$('resizeAnchors').children].forEach((button,i)=>button.setAttribute('aria-pressed',i===anchor));
        try {
            const w = width.valueAsNumber, h = height.valueAsNumber;
            for (const [input,label] of [[width,'宽度'],[height,'高度']]) {
                if (!input.validity.valid) throw Error(label+'须为 '+input.min+' 至 '+input.max+' 之间的整数');
            }
            const dw = w-source.width, dh = h-source.height;
            dx = offset(left,dw,anchor%3,'resizeLeftLabel','左侧');
            dy = offset(top,dh,Math.floor(anchor/3),'resizeTopLabel','上方');
            const side = (dir,n) => dir + (n<0?'裁剪 ':'新增 ') + Math.abs(n)+' 格';
            $('resizeSides').textContent = side('右侧',dw-dx)+' · '+side('下方',dh-dy);
            $('resizeTarget').textContent = w+' × '+h+' 格';
            plan = planWorkshopResize(source, {
                width:w,height:h,dx,dy,spawn,minSize:core.__SIZE__,layerNames:editor.dom.maps,
                locationFields:Object.keys(editor.file.comment._data.floors._data.loc._data)
            });
            if (!dw && !dh) {
                hint('修改宽高后，选择希望保持不动的位置。');
                return;
            }
            const {lostTiles,lostEvents,lostPoints,clippedDestinations,spawnClipped} = plan;
            const warnings = [];
            if (lostTiles || lostEvents) warnings.push('将裁掉 '+lostTiles+' 个非空图块、'+lostEvents+' 条事件及通行限制');
            if (lostPoints.length) warnings.push('将移除'+lostPoints.map(k=>points[k]).join('、'));
            if (clippedDestinations.length) warnings.push(clippedDestinations.length+' 个同层传送目标将移到边界');
            if (spawnClipped) {
                warnings.push('原出生点在新地图外');
                $('resizeSpawn').hidden = false;
                canvas.classList.add('picking');
                spawnX.max = w-1;
                spawnY.max = h-1;
                const x = spawnX.valueAsNumber, y = spawnY.valueAsNumber;
                plan.spawn = Number.isInteger(x) && Number.isInteger(y) && x>=0 && x<w && y>=0 && y<h ? {x,y} : null;
            }
            $('resizeAcknowledgement').hidden = !warnings.length;
            const lines = warnings.slice();
            if (plan.spawn) lines.push('出生点 S ('+plan.spawn.x+', '+plan.spawn.y+')');
            if (dx || dy || dw<0 || dh<0) lines.push('请核对脚本和其他楼层中指向本层的固定坐标');
            hint(lines.join('。') || '原地图坐标保持不变，新增区域填充为空地。',!!warnings.length);
            apply.disabled = (warnings.length>0 && !accept.checked) || (spawnClipped && !plan.spawn);
        } catch (error) {
            hint(error.message,true);
        } finally { paint(); }
    }
    function reset(preset) {
        width.value = preset?.[0] ?? source.width;
        height.value = preset?.[1] ?? source.height;
        left.value = preset?.[2] ?? 0;
        top.value = preset?.[3] ?? 0;
        anchor = Number(left.value) || Number(top.value) ? null : 0;
        update();
    }
    for (const [i,arrow] of [...'↖↑↗←◎→↙↓↘'].entries()) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = names[i];
        button.setAttribute('aria-label',names[i]);
        button.textContent = arrow;
        button.onclick = () => { anchor = i; update(); };
        $('resizeAnchors').append(button);
    }
    width.oninput = height.oninput = () => update();
    left.oninput = top.oninput = () => { anchor = null; update(); };
    accept.onchange = spawnX.oninput = spawnY.oninput = () => update(false);
    canvas.onclick = event => {
        if (!plan?.spawnClipped || saving) return;
        const x = Math.floor((event.offsetX-frame.x)/frame.cell), y = Math.floor((event.offsetY-frame.y)/frame.cell);
        if (x<0 || y<0 || x>=frame.cols || y>=frame.rows) return;
        spawnX.value = x;
        spawnY.value = y;
        update(false);
    };
    new ResizeObserver(paint).observe(canvas);
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    dialog.onclose = () => { source = plan = frame = null; };
    $('resizeReset').onclick = () => reset();
    $('resizeClose').onclick = $('resizeCancel').onclick = () => dialog.close();
    form.onsubmit = async event => {
        event.preventDefault();
        if (!plan || apply.disabled || saving) return;
        saving = dialog.inert = true;
        apply.textContent = '正在保存…';
        try {
            await editor.fs.whenIdle?.();
            if (source.floorId!==editor.currentFloorId || JSON.stringify(snapshot())!==JSON.stringify(source))
                throw Error('当前地图有变化，请关闭窗口后重新预览');
            const message = await hooks.save(plan,dx,dy);
            dialog.close();
            hooks.status(message,'done');
        } catch (error) { hint(error.message || String(error),true); }
        finally {
            saving = dialog.inert = false;
            apply.textContent = '调整并保存';
        }
    };

    function open({focusHeight = false, preset} = {}) {
        if (dialog.open || saving) return;
        source = JSON.parse(JSON.stringify(snapshot()));
        const loc = hooks.getSpawn();
        spawn = loc ? {x:loc.x,y:loc.y} : null;
        $('resizeSource').textContent = source.floorId+' · '+source.width+' × '+source.height+' 格';
        for (const [input,size] of [[width,source.width],[height,source.height]]) {
            input.min = Math.min(size,core.__SIZE__);
            input.max = Math.max(size,128);
        }
        $('resizeRange').textContent = '宽 '+width.min+'–'+width.max+' 格 · 高 '+height.min+'–'+height.max+' 格';
        $('resizeNotice').textContent = [
            hooks.dirty() ? '当前未保存的绘制内容将一并写入。' : '',
            '调整后会清空本层的绘图撤销记录。',
            $('playToggle').classList.contains('running') ? '当前试玩需要重开。' : ''
        ].join('');
        thumbnail.width = thumbnail.height = Math.min(1024,32*Math.max(source.width,source.height));
        editor.drawFloorThumb(thumbnail.getContext('2d'),thumbnail.width);
        dialog.showModal();
        reset(preset);
        (focusHeight ? height : width).select();
    }
    $('resizeMap').onclick = $('resizeFromManager').onclick = () => open();
    const advanced = $('changeFloorSize');
    const button = advanced.querySelector('button');
    button.textContent = '预览调整';
    button.onclick = () => open({preset:[...advanced.querySelectorAll('input')].map(input=>input.value)});
    return open;
}
