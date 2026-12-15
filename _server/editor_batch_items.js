function installBatchItems(options) {
    'use strict';
    const {tiles,drawTile,status,refresh,labels}=options;
    const $=id=>document.getElementById(id);
    const dialog=$('batchDialog'), group=$('batchGroup'), field=$('batchField');
    const query=$('batchQuery'), delta=$('batchDelta'), rows=$('batchRows');
    const all=$('batchAll'), apply=$('batchApply'), undo=$('batchUndo'), message=$('batchMessage');
    const excluded=new Set(), history=new Map();
    let table,kind,unit,rules,items,entries=[],preview=[],pending=false,saved=false,anchor=null;
    // 背包工程由图块关联独立配置。普通工程始终只使用现有的道具表。
    const weapons=window.weaponDefinitions_9f2e6f5b_4b2c_4f8c_9a3d_7e1b6c0d5a44;
    const weaponMode=()=>table==='items'&&field.value.startsWith('weapon.');
    function load() {
        if(table==='enemys') {
            const stats=window.backpackBattleStatusDefinitions_7d94f05e_2f6d_4b8e_9c23_5a317ccab120?.definitions;
            rules=createEnemyChanges(core.enemys.enemys,editor.file.comment._data.enemys._data,labels,stats);
            items=rules.items;
            return;
        }
        rules=workshopItemChanges;
        items=Object.create(null);
        for(const [id,item] of Object.entries(core.items.items)) {
            if(!item) continue;
            const ref=item.backpackWeaponId;
            const weapon=ref&&weapons&&Object.hasOwn(weapons,ref)?weapons[ref]:null;
            items[id]={...item,weapon};
        }
    }
    function element(parent,tag,cls,text) {
        const node=document.createElement(tag);
        if(cls) node.className=cls;
        if(text!=null) node.textContent=text;
        parent.append(node);
        return node;
    }
    function note(text,error=false) {
        message.textContent=text;
        message.classList.toggle('warn',error);
    }
    function open(target) {
        if(pending||dialog.open) return;
        table=target;
        kind=table==='enemys'?'怪物':'道具';
        unit=table==='enemys'?' 只':' 件';
        $('batchTitle').textContent='批量修改'+kind+'属性';
        $('batchScope').textContent=kind+'范围';
        $('batchKind').textContent=kind;
        all.setAttribute('aria-label','全选可修改的'+kind);
        load();
        query.value='';
        delta.value='10';
        group.replaceChildren();
        for(const [key,title] of rules.groups) {
            const count=Object.entries(items).filter(([id,item])=>rules.matches(id,item,key)).length;
            if(count) group.add(new Option(title+' · '+count,key));
        }
        updateFields('');
        dialog.showModal();
        delta.select();
    }
    function updateFields(previous) {
        field.replaceChildren();
        const choices=rules.fields(items,group.value);
        choices.forEach(([key,title])=>field.add(new Option(title,key)));
        if(choices.some(([key])=>key===previous)) field.value=previous;
        if(!choices.length) field.add(new Option('没有可调整的数值',''));
        field.disabled=!choices.length;
        excluded.clear();
        render();
    }
    function selected() {return preview.filter(row=>row.box.checked)}
    function sync() {
        const checked=selected(), count=checked.length, ready=preview.length;
        const negative=checked.filter(r=>r.changes.some(c=>c.to<0)).length;
        all.disabled=!ready||saved;
        all.indeterminate=count>0&&count<ready;
        all.checked=!!ready&&count===ready;
        $('batchCount').textContent='已选 '+count+' / '+ready+(entries.length>ready?' · 跳过 '+(entries.length-ready)+unit:'');
        apply.disabled=!count;
        apply.textContent='应用并保存 '+count+unit;
        undo.hidden=!history.has(table);
        if(!Number.isFinite(delta.valueAsNumber)||!delta.valueAsNumber) note('请输入非零数值，用负数表示减少。',true);
        else if(!count) note((ready?'请勾选要修改的':'当前筛选下没有可批量修改的')+kind+'。');
        else if(negative) note('有 '+negative+unit+kind+'调整后包含负值，请检查预览。',true);
        else if(table==='enemys') note('修改全塔共用的怪物属性。'+(rules.aliases.size?'同一怪物的多个朝向只计算一次。':'仅保存已勾选的怪物。'));
        else note(weaponMode()?'修改对应的背包配置，关联同一配置的道具会一起生效。':
            field.value==='main'?'剑改攻击，盾改防御。拾取与装备加成按各自原值调整。':'只保存已勾选的道具，复杂脚本会跳过。');
    }
    function check(row,value) {
        row.box.checked=value;
        if(value) excluded.delete(row.id);
        else excluded.add(row.id);
    }
    function validate(changes) {
        for(const change of changes) {
            const meta=change.path.reduce((o,k)=>o?._data?.[k],editor.file.comment._data[table]);
            try {
                if(meta&&!editor.table.checkRange(meta,change.after)) return change.label+'超出工程允许的范围';
            } catch {return change.label+'无法通过工程的属性校验'}
        }
    }
    function render() {
        if(pending) return;
        entries=[];
        anchor=null;
        const normalize=text=>text.toLowerCase().replace(/史来姆/g,'史莱姆');
        const term=normalize(query.value.trim());
        const content=document.createDocumentFragment();
        const seen=new Set();
        for(const [id,item] of Object.entries(items)) {
            if(!rules.matches(id,item,group.value)) continue;
            const ref=table==='items'&&item.backpackWeaponId;
            const aliases=rules.aliases?.get(id)||[];
            const extra=table==='enemys'?aliases:[ref,item.weapon?.name];
            if(term&&!normalize([id,item.name,...extra].join(' ')).includes(term)) continue;
            if(weaponMode()&&item.weapon) {
                if(seen.has(ref)) continue;
                seen.add(ref);
            }
            const row=element(content,'label','batchRow');
            row.dataset.id=id;
            const box=element(row,'input');
            box.type='checkbox';
            box.setAttribute('aria-label',item.name||id);
            const title=element(row,'div','batchItem');
            const tile=tiles.get(id);
            if(tile&&(tile.images===table||table==='enemys'&&tile.images==='enemy48')) {
                const canvas=element(title,'canvas');
                canvas.width=canvas.height=32;
                drawTile(canvas,tile);
            }
            const name=element(title,'span','',item.name||id);
            const code=element(name,'small','',weaponMode()&&ref&&ref!==id?id+' · '+ref:id);
            if(aliases.length) {
                const match=term&&aliases.find(alias=>normalize(alias).includes(term));
                code.textContent+=match?' · '+match:' · '+(aliases.length+1)+' 个朝向';
                code.title='共用属性的图块 ID 为 '+[id,...aliases].join('、');
            }
            const result=element(row,'div','batchDiff');
            const record={id,ref,row,box,result};
            entries.push(record);
            box.onclick=e=>{
                const value=box.checked;
                if(e.shiftKey&&anchor&&preview.includes(anchor)) {
                    const a=preview.indexOf(anchor), b=preview.indexOf(record);
                    for(let i=Math.min(a,b);i<=Math.max(a,b);i++) check(preview[i],value);
                } else check(record,value);
                anchor=record;
                sync();
            };
        }
        if(!content.childElementCount) element(content,'p','batchEmpty','未找到匹配的'+kind);
        rows.replaceChildren(content);
        rows.scrollTop=0;
        updatePreview();
    }

    // 数值变化只刷新差异。换行或临时清空输入导致行高变化时，保持首个可见道具的位置。
    function updatePreview() {
        if(pending) return;
        const top=rows.scrollTop;
        const atEnd=top>0&&rows.scrollHeight-rows.clientHeight-top<1;
        const edge=rows.getBoundingClientRect().top;
        const first=top>0&&!atEnd&&entries.find(e=>e.row.getBoundingClientRect().bottom>edge);
        const offset=first&&first.row.getBoundingClientRect().top-edge;
        const amount=delta.valueAsNumber;
        saved=false;
        preview=[];
        for(const record of entries) {
            const {id,box,result}=record;
            const {changes,warning}=rules.plan(id,items[id],field.value,amount);
            const invalid=validate(changes);
            record.changes=changes;
            result.replaceChildren();
            box.disabled=!changes.length||!!invalid;
            box.checked=!box.disabled&&!excluded.has(id);
            if(box.disabled) {
                element(result,'small','',invalid||warning||'已跳过');
                continue;
            }
            preview.push(record);
            for(const c of changes) {
                if(c.path[0]==='itemEffectTip') {
                    const tip=element(result,'small','','提示同步为「'+c.after+'」');
                    tip.title=c.before+' → '+c.after;
                    continue;
                }
                const line=element(result,'span','',c.label+' ');
                element(line,'em','',c.from);
                line.append(' → ');
                element(line,'b',c.to<0?'negative':'',c.to);
                if(typeof c.before==='string') line.title=c.before+'\n→ '+c.after;
            }
            if(warning) element(result,'small','warn',warning);
        }
        sync();
        if(atEnd) rows.scrollTop=rows.scrollHeight;
        else if(first) {
            const next=first.row.getBoundingClientRect().top-rows.getBoundingClientRect().top;
            rows.scrollTop+=next-offset;
        }
    }
    function adjust() {
        if(saved&&!entries.length) render();
        else updatePreview();
    }

    function changesFor(records) {
        const file=weaponMode()?'weapons':table;
        const edits=[];
        for(const {id,ref,changes} of records) {
            for(const {path,before,after} of changes) {
                if((file==='weapons')!==(path[0]==='weapon')) throw Error('配置来源已变化，请重新预览。');
                edits.push({path:file==='weapons'?[ref,...path.slice(1)]:[id,...path],before,after});
            }
        }
        return {file,edits,count:records.length};
    }
    // 与单项编辑共用序列化和落盘方式。一批只有一个文件、一次写入，失败时还原该批次的内存修改。
    function write(batch,revert) {
        const root=batch.file==='weapons'?weapons:core[batch.file][batch.file];
        const changes=batch.edits.map(({path,before,after})=>{
            let obj=root;
            for(const k of path) {
                if(!obj||!Object.hasOwn(obj,k)||['__proto__','constructor','prototype'].includes(k))
                    throw Error('属性已变化，请重新预览。');
                obj=obj[k];
            }
            const from=revert?after:before, to=revert?before:after;
            if(obj!==from) throw Error('属性已经被其他操作修改，已停止写入。');
            return {target:path.slice(0,-1).reduce((o,k)=>o[k],root),key:path.at(-1),from,to,
                action:['change',path.map(k=>'['+JSON.stringify(k)+']').join(''),to]};
        });
        return new Promise((resolve,reject)=>{
            function done(err) {
                if(!err) return resolve();
                for(const c of changes) if(c.target[c.key]===c.to) c.target[c.key]=c.from;
                reject(err);
            }
            try {editor.file.saveSetting(batch.file,changes.map(c=>c.action),done)}
            catch(err) {done(err)}
        });
    }
    async function submit(revert) {
        if(pending) return;
        if(saved&&!revert) {adjust();return}
        const lastWrite=history.get(table);
        const checked=selected();
        if(revert?!lastWrite:!checked.length) return;
        if(revert&&!confirm('撤销上一次批量修改，恢复 '+lastWrite.count+unit+kind+'的原值？')) return;
        const controls=[...dialog.querySelectorAll('button:enabled,select:enabled,input:enabled')];
        pending=true;
        controls.forEach(el=>el.disabled=true);
        note('正在保存…');
        let batch;
        try {
            batch=revert?lastWrite:changesFor(checked);
            await write(batch,revert);
        } catch(err) {
            note('未能保存。'+(err.message||err),true);
            return;
        } finally {
            pending=false;
            controls.forEach(el=>el.disabled=false);
        }
        if(revert) history.delete(table);
        else history.set(table,batch);
        load();
        saved=true;
        all.disabled=true;
        preview.forEach(r=>r.box.disabled=true);
        undo.hidden=!history.has(table);
        apply.textContent='继续调整';
        const result=(revert?'已撤销':'已保存')+' '+batch.count+unit+kind+'的修改';
        if(revert) {
            entries=[];
            rows.replaceChildren();
            element(rows,'p','batchEmpty',result+'，原值已恢复。');
            $('batchCount').textContent='已恢复 '+batch.count+unit;
        } else $('batchCount').textContent='已保存 '+batch.count+unit;
        note(result+' · project/'+batch.file+'.js');
        refresh(table);
        status(result,'done');
    }
    $('batchItems').onclick=()=>open('items');
    $('batchEnemies').onclick=()=>open('enemys');
    $('batchClose').onclick=()=>dialog.close();
    dialog.oncancel=e=>{if(pending) e.preventDefault()};
    group.onchange=()=>updateFields(table==='enemys'?field.value:'');
    field.onchange=()=>{
        if(table==='enemys') return adjust();
        excluded.clear();
        render();
    };
    query.oninput=render;
    delta.oninput=adjust;
    dialog.querySelectorAll('[data-delta]').forEach(btn=>btn.onclick=()=>{
        delta.value=btn.dataset.delta;
        adjust();
    });
    all.onchange=()=>{preview.forEach(row=>check(row,all.checked));anchor=null;sync()};
    apply.onclick=()=>submit(false);
    undo.onclick=()=>submit(true);
}
