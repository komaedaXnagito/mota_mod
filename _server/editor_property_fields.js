// 侧栏控件只处理展示和交互，写入与校验沿用当前工程的表格。
function createPropertyFields(options) {
    'use strict';
    const {node,button,caption,get,save,feedback}=options;
    const $=id=>document.getElementById(id);

    // 仍使用原来的 Monaco 实例和保存入口，保留提示、校验、快捷键及滚动位置。
    function expand(f) {
        const host=$('left7'), parent=host.parentNode, next=host.nextSibling;
        const dialog=node(document.body,'dialog');
        dialog.id='propertySource';
        const header=node(dialog,'header');
        node(header,'strong','',f.label);
        node(header,'span','',$('panelContext').textContent);
        dialog.setAttribute('aria-label',f.label);
        const zoom=button(header,'放大','expand',()=>{
            zoom.lastChild.textContent=dialog.classList.toggle('large')?'还原':'放大';
            editor_multi.codeEditor.layout();
        },'resizeSource');
        button(header,'保存并返回','check',()=>editor_multi.confirm(),'saveSource').title='保存并返回 (Ctrl+S)';
        button(header,'','close',()=>cancel(),'closeSource').setAttribute('aria-label','关闭编辑器');
        dialog.append(host);
        const hide=editor_multi.hide;
        function restore() {
            editor_multi.hide=hide;
            parent.insertBefore(host,next);
            dialog.close();
            dialog.remove();
        }
        editor_multi.hide=function() {
            hide.call(this);
            restore();
        };
        dialog.showModal();
        try {
            editor.table.onEditBtnClick(f.edit);
        } catch(err) {
            restore();
            throw err;
        }
        if(!editor_multi.id) return restore();
        const original=editor_multi.codeEditor.getValue();
        function cancel() {
            if(editor_multi.codeEditor.getValue()===original||confirm('放弃「'+f.label+'」未保存的修改？'))
                editor_multi.cancel();
        }
        dialog.oncancel=e=>{e.preventDefault();cancel()};
        // 补全和查找仍由 Monaco 先处理，其余情况下 Esc 返回原属性行。
        dialog.addEventListener('keydown',e=>{
            if(e.key!=='Escape'||e.isComposing||e.keyCode===229||
                host.querySelector('.suggest-widget.visible,.find-widget.visible,.rename-box.visible,.monaco-editor .context-view')) return;
            e.stopPropagation();
            e.preventDefault();
            cancel();
        },true);
    }

    function group(parent,f) {
        const wrap=node(parent,'div','towerField wide propertyWidget');
        wrap.dataset.setting=f.key;
        caption(wrap,f,'strong');
        if(f.edit&&f.type==='textarea') button(wrap.firstElementChild,'源码',null,()=>expand(f),'expandText');
        return wrap;
    }

    function choices(parent,f) {
        const wrap=group(parent,f);
        const box=node(wrap,'div','propertyChoices');
        const {key,prefix}=f.meta._checkboxSet;
        const all=[...new Set([...key,...(f.value||[])])];
        all.forEach((id,i)=>{
            const btn=button(box,prefix[i]||id,null,()=>{
                const selected=new Set(f.value||[]);
                if(selected.has(id)) selected.delete(id);
                else selected.add(id);
                if(save({[f.key]:all.filter(k=>selected.has(k))})) btn.setAttribute('aria-pressed',selected.has(id));
            },'');
            btn.setAttribute('aria-pressed',!!f.value?.includes(id));
        });
    }

    function matrix(parent,f) {
        const wrap=group(parent,f), box=node(wrap,'div','shapeBox');
        const area=node(box,'div','shapeArea scroll');
        const grid=node(area,'div','shapeGrid');
        const tools=node(box,'div','shapeTools');
        const summary=node(tools,'span');
        const initial=f.value;
        function change(next) {
            if(!next.some(row=>row.includes(1))) {
                feedback('形状至少需要一个占用格',true);
                return;
            }
            if(save({[f.key]:next})) draw();
        }
        function resize(rows,delta) {
            const next=f.value.map(row=>row.slice());
            const occupied=rows?next[next.length-1].includes(1):next.some(row=>row[row.length-1]===1);
            if(delta<0&&occupied&&!confirm('移除最后一'+(rows?'行':'列')+'的占用格？')) return;
            if(rows) {
                if(delta>0) next.push(Array(next[0].length).fill(0));
                else next.pop();
            } else next.forEach(row=>delta>0?row.push(0):row.pop());
            change(next);
        }
        function stepper(rows) {
            const line=node(tools,'div','shapeSize');
            const unit=rows?'行':'列';
            const minus=button(line,'','minus',()=>resize(rows,-1),'');
            minus.setAttribute('aria-label','减少一'+unit);
            const label=node(line,'span');
            const plus=button(line,'','plus',()=>resize(rows,1),'');
            plus.setAttribute('aria-label','增加一'+unit);
            return size=>{minus.disabled=size<=1;label.textContent=size+' '+unit};
        }
        const rowSize=stepper(true), colSize=stepper(false);
        const reset=button(tools,'还原形状',null,()=>change(initial),'restoreValue');
        function draw() {
            const value=f.value, width=value[0].length;
            rowSize(value.length);
            colSize(width);
            summary.textContent='占用 '+value.flat().filter(Boolean).length+' 格';
            reset.disabled=core.same(value,initial);
            // 改变占用状态时不替换按钮，键盘焦点留在原格。
            if(grid.children.length!==width*value.length||grid.dataset.cols!==String(width)) {
                grid.replaceChildren();
                grid.dataset.cols=width;
                grid.style.gridTemplateColumns='repeat('+width+', 24px)';
                value.forEach((row,y)=>row.forEach((_,x)=>{
                    const cell=button(grid,'',null,()=>{
                        const next=f.value.map(row=>row.slice());
                        next[y][x]=1-next[y][x];
                        change(next);
                    },'shapeCell');
                    cell.setAttribute('aria-label','第 '+(y+1)+' 行，第 '+(x+1)+' 列');
                }));
            }
            value.flat().forEach((v,i)=>grid.children[i].setAttribute('aria-pressed',v===1));
        }
        grid.setAttribute('role','group');
        grid.setAttribute('aria-label','点击格子切换占用状态');
        draw();
    }

    function crop(parent,f) {
        const description='依次为裁剪区域的左边距、上边距、宽度和高度，单位为像素。'+
            (f.value.length===6?'最后两项是原图的实际宽度和高度。':'');
        const wrap=group(parent,{...f,description}), box=node(wrap,'div','cropBox');
        const preview=node(box,'div','cropPreview');
        const source=node(preview,'canvas'), result=node(preview,'canvas');
        source.setAttribute('aria-label','原图与选区');
        result.setAttribute('aria-label','裁剪效果');
        for(const canvas of [source,result]) {canvas.width=240;canvas.height=168}
        const note=node(box,'p');
        const fields=node(box,'div','cropFields');
        const labels=['左边距 X','上边距 Y','裁剪宽','裁剪高','原图宽','原图高'];
        const initial=f.value, inputs=[];
        const actions=node(box,'div','cropActions');
        const reset=button(actions,'还原裁剪',null,()=>commit(initial),'restoreValue');
        const fit=button(actions,'使用整张图',null,()=>{
            const dims=[img.naturalWidth,img.naturalHeight];
            commit([0,0,...dims,...(f.value.length===6?dims:[])]);
        },'restoreValue');
        let img;
        function draw(canvas,sx,sy,sw,sh,rect) {
            const ctx=canvas.getContext('2d');
            const scale=Math.min((canvas.width-12)/sw,(canvas.height-12)/sh);
            const x=(canvas.width-sw*scale)/2,y=(canvas.height-sh*scale)/2;
            ctx.clearRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(img,sx,sy,sw,sh,x,y,sw*scale,sh*scale);
            if(rect) {
                const [left,top,width,height]=rect;
                const unitX=scale*sw/(rect[4]||sw), unitY=scale*sh/(rect[5]||sh);
                ctx.strokeStyle=getComputedStyle(wrap).getPropertyValue('--accent');
                ctx.lineWidth=3;
                ctx.strokeRect(x+left*unitX,y+top*unitY,width*unitX,height*unitY);
            }
        }
        function valid(v) {
            const [x,y,w,h,W=img?.naturalWidth,H=img?.naturalHeight]=v;
            return v.every(Number.isFinite)&&x>=0&&y>=0&&w>0&&h>0&&
                (v.length===4||W>0&&H>0)&&(!W||x+w<=W)&&(!H||y+h<=H);
        }
        function show(v) {
            const ok=valid(v);
            const W=img?.naturalWidth,H=img?.naturalHeight;
            note.classList.toggle('problem',!ok);
            preview.hidden=!W;
            fit.disabled=!W;
            if(!ok) {note.textContent='请填写有效的宽高，裁剪范围不能超出原图';return}
            if(!W) {note.textContent='暂无图片预览，请检查工程内的图片路径';return}
            const [x,y,w,h,bw=W,bh=H]=v;
            draw(source,0,0,W,H,v);
            draw(result,x*W/bw,y*H/bh,w*W/bw,h*H/bh);
            const mismatch=W!==bw||H!==bh;
            note.classList.toggle('problem',mismatch);
            note.textContent=mismatch?'原图实际尺寸为 '+W+' × '+H+'，请核对原图宽高':'原图 '+W+' × '+H+'   →   裁剪 '+w+' × '+h;
        }
        function load() {
            img=null;
            show(f.value);
            const path=get('weapon-image');
            if(typeof path!=='string'||!path.startsWith('project/')) return;
            const url=new URL(path,location.href);
            if(!url.href.startsWith(new URL('project/',location.href).href)) return;
            const image=img=new Image();
            image.onload=()=>{if(image===img) show(f.value)};
            image.src=url.href;
        }
        function sync() {
            inputs.forEach((el,i)=>el.value=f.value[i]);
            reset.disabled=core.same(initial,f.value);
            show(f.value);
        }
        function commit(v) {
            if(!valid(v)) feedback('裁剪范围无效，已保留原值',true);
            else save({[f.key]:v});
            sync();
        }
        const read=()=>inputs.map(el=>el.valueAsNumber);
        initial.forEach((_,i)=>{
            const label=node(fields,'label','',labels[i]);
            const el=node(label,'input');
            inputs.push(el);
            el.type='number';
            el.step='any';
            el.min=i<2?0:1;
            el.oninput=()=>show(read());
            el.onchange=()=>commit(read());
            el.onkeydown=e=>{
                if(e.isComposing) return;
                if(e.key==='Escape') sync();
                if(e.key==='Enter'||e.key==='Escape') {e.preventDefault();el.blur()}
            };
        });
        $('tw-weapon-image')?.addEventListener('change',load);
        load();
        sync();
    }

    function render(parent,f) {
        const v=f.value;
        if(f.type==='popCheckboxSet') {
            const options=f.meta._checkboxSet;
            if(!Array.isArray(options?.key)||!Array.isArray(options.prefix)||options.key.length>20||
                !options.key.every(id=>typeof id==='string')||v!=null&&!Array.isArray(v)) return false;
            choices(parent,f);
        }
        else if(f.type!=='textarea') return false;
        else if(f.key==='weapon-shape'&&Array.isArray(v)&&v.length&&Array.isArray(v[0])&&v[0].length&&
            v.every(row=>Array.isArray(row)&&row.length===v[0].length&&row.every(n=>n===0||n===1)))
            matrix(parent,f);
        else if(f.key==='weapon-imageCrop'&&Array.isArray(v)&&[4,6].includes(v.length)&&v.every(Number.isFinite))
            crop(parent,f);
        else return false;
        return true;
    }
    return {render,expand};
}
