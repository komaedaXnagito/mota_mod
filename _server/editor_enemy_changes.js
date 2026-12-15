// 怪物表保存的是模板。预览读取原表，避免把楼层加成或运行时状态写回工程。
function createEnemyChanges(source,schema,labels,backpackStats) {
    'use strict';
    const items=Object.create(null), aliases=new Map(), specials=new Map();
    const names={
        hp:'生命值',atk:'攻击力',def:'防御力',money:'金币',exp:'经验（exp）',
        experience:'经验（experience）',point:'加点'
    };
    // 背包乱斗用同名字段分别表示武器间隔和怪物每秒出手次数。
    if(backpackStats) Object.assign(names,{
        attackInterval:'攻速（次/秒）',hitRate:'命中率（0～1）',ultimateGain:'奥义获取',dispel:'驱散数量'
    });
    const groups=[['all','全部怪物'],['normal','普通怪物'],['special','有特殊属性']];
    const used=new Set(), options=new Map();
    for(const [id,enemy] of Object.entries(source)) {
        if(!enemy) continue;
        // 与 getEnemys 的朝向映射一致。可按任意朝向搜索，只改一次主图块。
        const down=enemy.faceIds?.down;
        if(down&&down!==id&&Object.hasOwn(source,down)&&source[down]) {
            if(!aliases.has(down)) aliases.set(down,[]);
            aliases.get(down).push(id);
            continue;
        }
        items[id]={...enemy};
        const codes=[enemy.special].flat().filter(code=>code&&code!=='0').map(String);
        specials.set(id,codes);
        codes.forEach(code=>used.add(code));
    }
    try {
        const def=schema.special?._checkboxSet;
        const list=typeof def==='function'?def():def;
        list?.key?.forEach((key,i)=>options.set(String(key),list.prefix[i]));
    } catch(err) {
        console.warn('无法读取怪物特殊属性名称',err);
    }
    for(const code of [...used].sort((a,b)=>a-b))
        groups.push(['special:'+code,options.get(code)||'特殊属性 '+code]);

    function matches(id,enemy,group) {
        const codes=specials.get(id);
        if(group==='all') return true;
        if(group==='normal') return !codes.length;
        if(group==='special') return !!codes.length;
        return codes.includes(group.slice('special:'.length));
    }
    function numeric(enemy,key) {
        // 有些塔用数字表示特殊能力编号、开关和图块 ID，不能对这些编号做加减。
        if(backpackStats&&key==='cleanse') return false;
        if(!Object.hasOwn(enemy,key)||!Number.isFinite(enemy[key])||!/^[$_\p{L}][$_\p{L}\d]*$/u.test(key)||
            /^(?:id|type|idnum|special|name|description|displayIdInBook|constructor|prototype|__proto__)$|(?:Id|ID|_id)$/.test(key)) return false;
        const meta=schema[key];
        return !meta?._string&&!meta?._bool&&!meta?._lint&&(!meta?._type||['textarea','number'].includes(meta._type));
    }
    function label(key) {
        const meta=schema[key];
        const title=names[key]||labels[key]||meta?._docs||meta?._data||backpackStats?.[key]?.name;
        return typeof title==='string'&&title.length<=18&&!title.includes('\n')?title:key;
    }
    function fields(items,group) {
        const keys=new Set();
        for(const [id,enemy] of Object.entries(items)) {
            if(!matches(id,enemy,group)) continue;
            for(const key of Object.keys(enemy)) if(numeric(enemy,key)) keys.add(key);
        }
        const sorted=Object.keys(names).filter(key=>keys.delete(key));
        return sorted.concat([...keys]).map(key=>[key,label(key)]);
    }
    function plan(id,enemy,key,delta) {
        const skip=warning=>({changes:[],warning});
        if(!Number.isFinite(delta)||!delta) return skip('请输入非零调整值');
        if(!numeric(enemy,key)) return skip('没有对应的数值属性');
        const from=enemy[key], to=workshopItemChanges.add(from,delta);
        if(!Number.isFinite(to)||Math.abs(to)>Number.MAX_SAFE_INTEGER||to===from)
            return skip('调整结果超出有效数值范围');
        if(backpackStats) {
            if(key==='hitRate'&&(to<0||to>1)) return skip('命中率应在 0～1 之间');
            if(key==='attackInterval'&&to<=0) return skip('攻速必须大于 0');
        }
        return {changes:[{path:[key],label:label(key),before:from,after:to,from,to}]};
    }
    return {items,aliases,groups,matches,fields,plan};
}
