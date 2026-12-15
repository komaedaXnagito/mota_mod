// 只在同一个步骤数组中选取，避免把分支和它的父事件处理两遍。
const createFlowSelection = (()=>{
    let clipboard;
    return function ({s,icon,feedback,refresh}) {
        let list=s.data, selected=new Set(), anchor=-1, insertAt, editing;
        const groups=new WeakMap(), opened=new WeakMap(), undo=[], redo=[];
        const bar=document.createElement('div');
        bar.className='flowSelection scroll';
        bar.setAttribute('role','toolbar');
        bar.setAttribute('aria-label','流程多选');
        const count=document.createElement('span');
        bar.append(count);
        s.flow.before(bar);
        const controls={};
        const indices=()=>[...selected].sort((a,b)=>a-b);
        const clone=value=>JSON.parse(JSON.stringify(value));
        for(const [id,title,img,tip] of [
            ['up','上移','up','Alt + ↑'],['down','下移','down','Alt + ↓'],
            ['copy','复制','copy','Ctrl + C'],['cut','剪切',null,'Ctrl + X'],
            ['paste','粘贴',null,'Ctrl + V'],['delete','删除','trash','Delete'],
            ['clear','取消','close','Esc'],['undo','撤销','undo','Ctrl + Z'],['redo','重做','redo','Ctrl + Y']
        ]) {
            const button=controls[id]=document.createElement('button');
            button.dataset.act=id;
            button.title=title+'（'+tip+'）';
            button.setAttribute('aria-label',title);
            if(img) button.innerHTML=icon(img);
            if(!['undo','redo','clear'].includes(id)) button.append(title);
            button.onclick=()=>act(id);
            bar.append(button);
        }
        function paint() {
            const n=selected.size;
            count.classList.toggle('hasSteps',!!n);
            count.textContent=n?'已选 '+n+' 步':'点击步骤标题选择 · Shift 连选 · Ctrl 增减';
            for(const [id,btn] of Object.entries(controls)) {
                btn.hidden=id==='paste'?!clipboard:!n&&!['undo','redo'].includes(id);
            }
            controls.up.disabled=selected.has(0);
            controls.down.disabled=selected.has(list.length-1);
            controls.undo.disabled=!undo.length;
            controls.redo.disabled=!redo.length;
            for(const row of s.flow.querySelectorAll('.eventStep')) {
                const ref=groups.get(row);
                if(!ref) continue;
                const chosen=list===ref.items&&selected.has(ref.index);
                row.classList.toggle('stepSelected',chosen);
                row.querySelector('.stepIcon').setAttribute('aria-pressed',chosen);
            }
        }
        function reset() {
            list=s.data;
            selected.clear();
            anchor=-1;
            insertAt=undefined;
        }
        function select(items,index,e) {
            const add=e.ctrlKey||e.metaKey;
            insertAt=undefined;
            if(items!==list) {
                reset();
                list=items;
            }
            if(e.shiftKey&&anchor>=0) {
                if(!add) selected.clear();
                for(let i=Math.min(anchor,index);i<=Math.max(anchor,index);i++) selected.add(i);
            } else {
                if(!add) selected.clear();
                if(selected.has(index)) selected.delete(index);
                else selected.add(index);
                anchor=index;
            }
            paint();
        }
        function bind(row,items,index) {
            groups.set(row,{items,index});
            const badge=row.querySelector('.stepIcon');
            badge.tabIndex=0;
            badge.setAttribute('role','button');
            badge.setAttribute('aria-label','选择第 '+(index+1)+' 步');
            badge.setAttribute('aria-pressed',items===list&&selected.has(index));
            row.classList.toggle('stepSelected',items===list&&selected.has(index));
            badge.title='选择步骤 · Shift 连选，Ctrl 增减';
            badge.onkeydown=e=>{
                if(e.key==='Enter'||e.key===' ') {e.preventDefault();select(items,index,e)}
            };
            row.addEventListener('mousedown',e=>{
                if(e.button!==0||e.target.closest('.eventStep')!==row||e.target.closest('button,details>summary')) return;
                const input=e.target.closest('input,select,textarea');
                if(input&&(input===document.activeElement||!e.ctrlKey&&!e.metaKey&&!e.shiftKey)) return;
                e.preventDefault();
                document.activeElement?.blur();
                select(items,index,e);
            });
        }
        function record(before) {
            const after=JSON.stringify(s.data);
            if(before!==after) {
                undo.push({before,after});
                if(undo.length>30) undo.shift();
                redo.length=0;
            }
        }
        // 编辑框聚焦时使用浏览器自身的文本撤销，离开后把该次编辑作为一个步骤。
        s.flow.addEventListener('focusin',e=>{
            if(e.target.matches('input,textarea,select')) editing=JSON.stringify(s.data);
        });
        s.flow.addEventListener('focusout',()=>{
            if(editing==null) return;
            record(editing);
            editing=null;
            paint();
        });
        function change(fn) {
            const before=JSON.stringify(s.data);
            fn();
            record(before);
            refresh();
        }
        function history(next) {
            const stack=next?redo:undo, step=stack.at(-1);
            if(!step) return;
            if(JSON.stringify(s.data)!==(next?step.before:step.after)) {
                feedback('步骤内容已编辑，为保留新内容，不能覆盖这次修改。',true);
                return;
            }
            stack.pop();
            (next?undo:redo).push(step);
            s.data=JSON.parse(next?step.after:step.before);
            reset();
            refresh();
        }
        function act(id) {
            if(id==='clear') {reset();paint();return}
            if(id==='undo'||id==='redo') return history(id==='redo');
            if(id==='paste') {
                if(!clipboard) return;
                const at=selected.size?indices().at(-1)+1:(insertAt??list.length);
                change(()=>{
                    list.splice(at,0,...clone(clipboard));
                    selected=new Set(clipboard.map((_,i)=>at+i));
                    anchor=at;
                    insertAt=undefined;
                });
                return;
            }
            if(!selected.size) return;
            const order=indices();
            if(id==='copy'||id==='cut') {
                clipboard=clone(order.map(i=>list[i]));
                if(id==='copy') {paint();feedback('已复制 '+order.length+' 步，可粘贴到所选步骤之后');return}
            }
            if(id==='delete'||id==='cut') {
                if(id==='delete'&&!confirm('删除选中的 '+order.length+' 个步骤及其分支？')) return;
                change(()=>{
                    insertAt=order[0];
                    for(const i of order.reverse()) list.splice(i,1);
                    anchor=-1;
                    selected.clear();
                });
                return;
            }
            const dy=id==='up'?-1:1;
            if(selected.has(dy<0?0:list.length-1)) return;
            change(()=>{
                if(dy>0) order.reverse();
                for(const i of order) [list[i],list[i+dy]]=[list[i+dy],list[i]];
                selected=new Set(order.map(i=>i+dy));
                anchor=order[0]+dy;
            });
        }
        function keydown(e) {
            if(e.target.closest('textarea,input,select,[contenteditable=true]')||e.isComposing) return false;
            const key=e.key.toLowerCase();
            const cmd=e.ctrlKey||e.metaKey?{c:'copy',x:'cut',v:'paste',z:e.shiftKey?'redo':'undo',y:'redo',a:'all'}[key]:
                e.altKey?{arrowup:'up',arrowdown:'down'}[key]:{delete:'delete',backspace:'delete',escape:'clear'}[key];
            if(!cmd||!selected.size&&!['paste','undo','redo','all'].includes(cmd)) return false;
            if(cmd==='paste'&&!clipboard) return false;
            e.preventDefault();e.stopPropagation();
            if(e.repeat&&['cut','delete','paste'].includes(cmd)) return true;
            if(cmd==='all') {anchor=0;selected=new Set(list.keys());paint()}
            else act(cmd);
            return true;
        }
        return {
            bind,paint,keydown,expanded:actions=>opened.get(actions),
            toggleBranch(actions,open) {
                if(!Array.isArray(actions)) return;
                opened.set(actions,open);
                if(!open&&list===actions) act('clear');
            },
            actionAt(items,index,name) {
                if(items!==list||!selected.has(index)) select(items,index,{});
                act(name);
            },
            append() {change(()=>{reset();s.data.push('')})}
        };
    };
})();
