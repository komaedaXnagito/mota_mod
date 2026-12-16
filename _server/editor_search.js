// 搜索只读当前工程。结果携带表单键或源码行，跳转由工作台已有的面板处理。
function installWorkshopSearch(options) {
    'use strict';
    const {icon,tileName,drawTile,tiles,meta,navigate}=options;
    const $=id=>document.getElementById(id);
    const dialog=$('workshopSearch'), input=$('projectQuery'), list=$('searchMatches');
    const scopes=$('searchScopes'), count=$('searchCount');
    const groups={
        all:['全部','search'], feature:['功能','tune'], plugins:['插件','puzzle'],
        functions:['脚本','code'], commonevent:['公共事件','bolt'],
        tile:['图块','box'], floor:['楼层','map'], tower:['全塔','tune']
    };
    const quick=[
        ['楼层属性','floor','楼层名称、默认地面、通行规则、到达事件和环境'],
        ['新建楼层','map','新建地图、批量创建楼层','newFileName'],
        ['全塔属性','tower','初始勇士、游戏设置、全局数值和开关'],
        ['图块属性','enemyitem','选择怪物、NPC、道具或地形，编辑对应属性'],
        ['批量修改道具属性',null,'批量改道具、物品属性、剑盾加成、增减攻击和防御','batchItems'],
        ['批量修改怪物属性',null,'批量改怪物、敌人属性、调整生命值、攻击力、防御力、金币、经验、加点','batchEnemies'],
        ['公共事件','commonevent','流程、积木与源码'],
        ['脚本编辑','functions','游戏流程、怪物与战斗、界面绘制'],
        ['插件编写','plugins','编辑工程插件'],
        ['地图选点','loc','设置当前位置的事件和通行方向'],
        ['楼层管理','map','创建、导入与导出地图，清除或删除楼层'],
        ['调整地图大小',null,'修改已有地图尺寸、宽度和高度，扩图、缩小、裁剪、调整楼层大小与偏移','resizeMap'],
        ['导入与导出地图','map','按图层导入、导出地图数据','transferLayer'],
        ['追加素材','appendpic','添加图片、注册图块','selectAppend'],
        ['怪物显伤',null,'显示伤害、战斗预览','showDamage'],
        ['实时试玩',null,'F6 边玩边改地图，调试勇士属性、道具、异常状态和变量，Alt 单击传送','playToggle'],
        ['显示网格',null,'地图网格','showGrid'],
        ['查看通行性',null,'通行方向、不可通行区域','passability']
    ];
    let scope='all', records=[], results=[], selected=-1, term='', pending, chooser;
    let session=0, files={};
    const lower=text=>text.toLowerCase();
    const labelOf=group=>groups[group][0];
    function add(record) {
        // 名称只索引一次。道具名命中时，不重复显示该道具的每个字段。
        record.key=lower(record.entity?[record.title,record.path,record.text].join('\n'):record.text);
        records.push(record);
    }
    function features() {
        quick.forEach(([title,mode,text,control],i)=>add({group:'feature',entity:true,title,mode,text,control,
            quick:i<9,path:control?'地图编辑':'工作台'}));
        const schema=editor.file.comment._data;
        function index(mode,section,root,type) {
            const tower=mode==='tower';
            const pages=tower?meta.groups:meta.sideGroups(mode,type);
            const categories=new Map();
            for(const [tab,,sections] of pages)
                for(const [name,keys] of sections)
                    for(const key of keys.split(' ')) categories.set(key,tab+' / '+name);
            function walk(obj,prefix='') {
                for(const [key,desc] of Object.entries(obj||{})) {
                    if(!desc||desc._hide===true) continue;
                    let field=prefix+key;
                    if(mode==='loc'&&key==='autoEvent') field='autoEvent-0';
                    else if(desc._type==='object'&&typeof desc._data==='object'&&!desc._leaf) {
                        walk(desc._data,field+'-');
                        continue;
                    }
                    if(desc._type==='disable'&&mode!=='floor') continue;
                    const help=typeof desc._data==='string'?desc._data:'';
                    const special=mode==='floor'?{name:'状态栏显示名称',floorId:'修改楼层 ID',
                        width:'修改楼层尺寸 · 宽度',height:'修改楼层尺寸 · 高度'}[key]:key==='autoEvent'?'自动事件':null;
                    const title=special||(tower?meta.labels:meta.sideLabels)[field]||desc._docs||help||key;
                    const path=[section,categories.get(field),field].filter(Boolean).join(' / ');
                    const options=desc._checkboxSet?.prefix;
                    const choices=Array.isArray(options)?options.join('、').replace(/<br\s*\/?>/gi,''):'';
                    const text=[...new Set([desc._docs,meta.explanations[field],help,choices])].filter(s=>s&&s!==title).join(' · ');
                    add({group:'feature',entity:true,mode,title,path,field,text,type});
                }
            }
            walk(root);
        }
        index('floor','楼层属性',schema.floors._data.floor._data);
        index('loc','地图选点',schema.floors._data.loc._data);
        index('tower','全塔属性',editor.file.dataComment._data);
        index('enemyitem','怪物属性',schema.enemys._data,'enemys');
        index('enemyitem','道具属性',schema.items._data,'items');
        index('enemyitem','NPC 与地形属性',schema.maps._data,'maps');
    }
    function libraries() {
        function entry(mode,value,desc,key,module) {
            const path=module?"['"+module+"']['"+key+"']":"['"+key+"']";
            const draft=meta.draft(mode,path);
            const text=(draft?.text??meta.entrySource(mode,{value})).replace(/\r\n?/g,'\n');
            const name=desc?._docs||desc?._data;
            const label=mode==='plugins'&&key==='init'?'插件初始化':name;
            const id=module?module+'.'+key:key;
            const title=label&&label!==key&&label!=='自定义插件'?label+' · '+id:id;
            const field=module?module+'-'+key:key;
            const file=mode==='commonevent'?'events':mode;
            const where=[meta.modules[module],'project/'+file+'.js',draft?'未保存草稿':''].filter(Boolean).join(' · ');
            const base={mode,group:mode,field,title,path:where};
            add({...base,entity:true,text:desc?._docs&&typeof desc._data==='string'&&desc._data!==label?desc._data:''});
            if(text) add({...base,code:true,text,draft:!!draft});
        }
        editor.file.editPlugins([],([obj,schema])=>{
            for(const [key,value] of Object.entries(obj)) {
                const desc=typeof schema._data==='function'?schema._data(key):schema._data[key];
                entry('plugins',value,desc,key);
            }
        });
        editor.file.editFunctions([],([obj,schema])=>{
            for(const [module,items] of Object.entries(obj))
                for(const [key,value] of Object.entries(items||{}))
                    entry('functions',value,schema._data[module]?._data?.[key],key,module);
        });
        editor.file.editCommonEvent([],([obj])=>{
            for(const [key,value] of Object.entries(obj)) entry('commonevent',value,null,key);
        });
    }
    // 只为能在工程源码中唯一匹配的完整函数提供文件行号。草稿始终使用当前编辑视图的行号。
    async function fileLines(mode,token) {
        try {
            const res=await fetch('./project/'+mode+'.js',{cache:'no-store'});
            if(!res.ok) return;
            const file=(await res.text()).replace(/\r\n?/g,'\n');
            if(token!==session||!dialog.open) return;
            const lines=files[mode]=new Map(), starts=[];
            for(const r of records) {
                if(!r.code||r.draft||r.mode!==mode) continue;
                const start=file.indexOf(r.text);
                if(start>=0&&file.indexOf(r.text,start+1)<0) starts.push([start,r.field]);
            }
            let offset=0, last=0;
            for(const [start,field] of starts.sort((a,b)=>a[0]-b[0])) {
                for(;last<start;last++) if(file[last]==='\n') offset++;
                lines.set(field,offset);
            }
            for(const row of list.querySelectorAll('[data-file-line]')) {
                const r=results[Number(row.dataset.fileLine)];
                if(r.mode===mode) row.textContent=locationText(r);
            }
        } catch { /* 可离线使用编辑器内行号。 */ }
    }
    function locationText(r) {
        if(!r.line) return r.path;
        const offset=files[r.mode]?.get(r.field);
        const file=offset==null?r.path:r.path+' 第 '+(offset+r.line)+' 行';
        return (r.mode==='plugins'?'插件内':r.mode==='functions'?'函数内':'事件源码')+'第 '+r.line+' 行 · '+file;
    }
    function matches(q) {
        const ranked=[[],[],[],[]];
        const settings=new Map();
        for(const r of records) {
            if(chooser) {
                if(!r.entity||r.group!=='tile') continue;
                const img=tiles.get(r.tileId)?.images;
                const type=['enemys','enemy48'].includes(img)?'enemys':img==='items'?'items':'maps';
                if(chooser.type&&chooser.type!==type) continue;
            }
            if(!q&&!chooser) {
                if(scope==='all'?r.quick:r.group===scope&&(r.entity||r.group==='tower')) ranked[0].push(r);
                continue;
            }
            if(!r.key.includes(q)) {
                if(r.setting&&!settings.has(r.setting)&&lower(r.setting.label).includes(q)) settings.set(r.setting,r);
                continue;
            }
            if(r.setting) settings.set(r.setting,null);
            if(r.code) {
                r.text.split('\n').forEach((text,i)=>{
                    const pos=lower(text).indexOf(q);
                    if(pos>=0) ranked[2].push({...r,text,line:i+1,column:pos+1});
                });
                continue;
            }
            const exact=[r.title,r.tileId,r.floorId,r.field,r.text].some(v=>v&&lower(v)===q);
            let rank=2;
            if(r.entity) {
                if(exact) rank=0;
                else rank=r.group!=='feature'||lower(r.title).includes(q)?1:3;
            }
            ranked[rank].push(r);
        }
        for(const entry of settings.values()) if(entry) ranked[3].push(entry);
        return ranked.flat();
    }
    function element(parent,tag,text) {
        const el=document.createElement(tag);
        if(text!=null) el.textContent=text;
        parent.append(el);
        return el;
    }
    // 注释、脚本、事件等项目内容只能作为文本节点显示。
    function highlight(el,value,clip=false) {
        if(!term) {el.textContent=value;return}
        const q=lower(term), raw=lower(value), first=raw.indexOf(q);
        if(first<0) {el.textContent=value;return}
        let from=clip?Math.max(0,first-19):0;
        const end=Math.min(value.length,first+q.length+110);
        if(from) el.append('…');
        let pos=first;
        while(pos>=0&&pos<end) {
            el.append(value.slice(from,pos));
            element(el,'mark',value.slice(pos,pos+term.length));
            from=pos+term.length;
            pos=raw.indexOf(q,from);
        }
        el.append(value.slice(from,end)+(value.length>end?'…':''));
    }
    function appendRows() {
        const first=list.querySelectorAll('[role=option]').length;
        const stop=Math.min(results.length,first+50);
        const fragment=document.createDocumentFragment();
        for(let i=first;i<stop;i++) {
            const r=results[i], row=element(fragment,'div');
            row.id='workshopMatch'+i;
            row.setAttribute('role','option');
            row.setAttribute('aria-selected','false');
            row.setAttribute('aria-posinset',i+1);
            row.setAttribute('aria-setsize',results.length);
            const glyph=element(row,'span');
            glyph.className='resultIcon';
            if(r.tileId&&tiles.has(r.tileId)) {
                const canvas=element(glyph,'canvas');
                canvas.width=canvas.height=32;
                drawTile(canvas,tiles.get(r.tileId));
            } else glyph.innerHTML=icon(groups[r.group][1]);
            const text=element(row,'div');
            highlight(element(text,'strong'),r.title);
            const path=element(text,'small');
            if(r.line) {
                path.dataset.fileLine=i;
                path.textContent=locationText(r);
            } else highlight(path,r.path);
            if(r.text&&(!r.entity||r.group==='feature'||r.text!==r.title&&!r.title.endsWith(' · '+r.text))) {
                const snippet=element(text,'p');
                if(r.code) snippet.className='sourceLine';
                highlight(snippet,r.text.trim().replace(/\s*\n\s*/g,' ⏎ '),true);
            }
            element(row,'span',labelOf(r.group)).className='resultKind';
            row.onpointermove=()=>select(i,false);
            row.onclick=()=>activate(r);
        }
        list.append(fragment);
    }
    function select(i,scroll=true) {
        if(!results.length||selected===i) return;
        $(input.getAttribute('aria-activedescendant'))?.setAttribute('aria-selected','false');
        selected=Math.min(results.length-1,Math.max(0,i));
        const id='workshopMatch'+selected;
        if(!$(id)) appendRows();
        const row=$(id);
        input.setAttribute('aria-activedescendant',id);
        row.setAttribute('aria-selected','true');
        if(scroll) row.scrollIntoView({block:'nearest'});
    }
    function cancelSearch() {
        clearTimeout(pending);
        pending=null;
    }
    function render() {
        cancelSearch();
        term=input.value.trim();
        $('searchClear').hidden=!input.value;
        count.classList.remove('problem');
        const all=matches(lower(term));
        results=scope==='all'?all:all.filter(r=>r.group===scope);
        const counts={all:all.length};
        for(const r of all) counts[r.group]=(counts[r.group]||0)+1;
        scopes.replaceChildren();
        if(chooser) {
            const back=element(scopes,'button','← 返回结果');
            back.onclick=backToResults;
            element(scopes,'span','选择图块  /  '+chooser.title);
        } else {
            for(const group of Object.keys(groups)) {
                const btn=element(scopes,'button',labelOf(group));
                btn.dataset.scope=group;
                btn.setAttribute('aria-pressed',scope===group);
                if(term) element(btn,'small',counts[group]||0);
                btn.onclick=()=>{
                    scope=group;
                    render();
                    scopes.querySelector('[aria-pressed=true]').scrollIntoView({block:'nearest',inline:'nearest'});
                    input.focus();
                };
            }
        }
        list.replaceChildren();
        input.removeAttribute('aria-activedescendant');
        selected=-1;
        if(!term&&!chooser&&scope==='all') element(list,'h3','常用入口');
        if(!results.length) element(list,'div','没有匹配结果，试试其他关键词或搜索范围').className='blank';
        appendRows();
        list.scrollTop=0;
        select(0,false);
        count.textContent=term||chooser?'共 '+results.length+' 条结果':'可搜索名称、ID、说明和代码';
    }
    function backToResults() {
        if(!chooser) return;
        input.value=chooser.query;
        scope=chooser.scope;
        chooser=null;
        render();
        input.focus();
    }
    function activate(r) {
        if(pending) return render();
        if(!r) return;
        if(r.mode==='enemyitem'&&!r.tileId) {
            chooser={...r,query:input.value,scope};
            scope='all';
            input.value='';
            render();
            input.focus();
            return;
        }
        const hit=chooser?{...r,field:chooser.field}:r;
        const error=navigate(hit,chooser?.query||term,dialog);
        if(error) {
            count.textContent=error;
            count.classList.add('problem');
        }
    }
    function open() {
        if(!dialog.open) {
            if(editor_multi.id||editor.uievent?.isOpen||document.querySelector('dialog[open]')) return;
            dialog.showModal();
            records=[];
            files={};
            features();
            libraries();
            collectWorkshopData(add,tileName);
            scope='all';
            render();
            session++;
            fileLines('plugins',session);
            fileLines('functions',session);
        }
        input.focus();
        input.select();
    }
    $('openSearch').onclick=$('panelFind').onclick=e=>{
        // 旧版快捷键要求焦点在 body 上。鼠标打开时勿让对话框在关闭后把焦点还给工具栏按钮。
        if(e.detail) e.currentTarget.blur();
        open();
    };
    $('searchClose').onclick=()=>dialog.close();
    $('searchClear').onclick=()=>{input.value='';render();input.focus()};
    function scheduleSearch(e) {
        cancelSearch();
        if(dialog.open&&!e.isComposing) pending=setTimeout(render,65);
    }
    // 中文输入法提交候选词时，最后一次 input 仍可能处于组词中。
    // 两种提交顺序共用同一个计时器，避免漏搜或刷新两次。
    input.addEventListener('compositionstart',cancelSearch);
    input.addEventListener('compositionend',scheduleSearch);
    input.addEventListener('input',scheduleSearch);
    list.onscroll=()=>{
        if(list.scrollTop+list.clientHeight>=list.scrollHeight-150&&results.length>list.querySelectorAll('[role=option]').length)
            appendRows();
    };
    dialog.onclose=()=>{
        if(dialog.open) return;
        cancelSearch();
        if(chooser) input.value=chooser.query;
        chooser=null;
        records=[];
        results=[];
        list.replaceChildren();
    };
    dialog.oncancel=e=>{if(chooser){e.preventDefault();backToResults()}};
    dialog.onclick=e=>{
        if(e.target!==dialog) return;
        const box=dialog.getBoundingClientRect();
        if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom) dialog.close();
    };
    window.addEventListener('keydown',e=>{
        if(!e.isComposing&&(e.ctrlKey||e.metaKey)&&e.shiftKey&&lower(e.key)==='f') {
            e.preventDefault();
            e.stopPropagation();
            open();
        }
    },true);
    dialog.addEventListener('keydown',e=>{
        e.stopPropagation();
        if(e.isComposing||e.keyCode===229||e.target!==input) return;
        if(!['ArrowDown','ArrowUp','Enter'].includes(e.key)) return;
        e.preventDefault();
        if(pending) render();
        if(e.key==='Enter') activate(results[selected]);
        else select(selected+(e.key==='ArrowDown'?1:-1));
    });
}
