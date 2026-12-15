// 批量编辑只生成差异，不执行道具代码，也不直接写文件。weapon 是背包工程的关联配置。
window.workshopItemChanges = (function () {
    'use strict';
    const groups=[
        ['both','剑和盾'],['swords','剑'],['shields','盾'],['all','全部道具'],['equips','含装备属性'],
        ['items','即捡即用'],['tools','消耗道具'],['constants','永久道具'],
        ['backpack','背包武器'],['backpackSwords','背包 · 剑'],['backpackShields','背包 · 盾']
    ];
    const stats={atk:'攻击',def:'防御',hp:'生命',mdef:'魔防',money:'金币',exp:'经验',hpmax:'生命上限',mana:'魔力'};
    const weaponLabels={minAttack:'伤害下限',maxAttack:'伤害上限',hitRate:'命中率（0～1）',
        attackInterval:'攻击间隔',ultimateGain:'奥义获取',rarity:'稀有度（1～5）'};
    const own=(obj,key)=>obj!=null&&Object.prototype.hasOwnProperty.call(obj,key);
    const number=Number.isFinite;

    function mainStat(id,item) {
        // 装备孔编号由项目自行配置，不能假定所有 0 号孔都是剑。
        if(item.backpackWeaponId||item.weapon) return;
        if(/^sword\d*$/i.test(id)) return 'atk';
        if(/^shield\d*$/i.test(id)) return 'def';
        if(item.equip||item.cls==='items'&&item.itemEffect) {
            if(/剑$/.test(item.name)||item.equip?.type==='剑') return 'atk';
            if(/盾$/.test(item.name)||item.equip?.type==='盾') return 'def';
        }
    }
    function matches(id,item,group) {
        if(!item) return false;
        switch(group) {
            case 'all': return true;
            case 'both': return !!mainStat(id,item);
            case 'swords': return mainStat(id,item)==='atk';
            case 'shields': return mainStat(id,item)==='def';
            case 'equips': return !!item.equip||item.cls==='equips';
            case 'backpack': return !!item.weapon;
            case 'backpackSwords': case 'backpackShields':
                return Array.isArray(item.weapon?.weaponTypes)&&item.weapon.weaponTypes.includes(group==='backpackSwords'?'剑':'盾');
            default: return item.cls===group;
        }
    }

    // 只提供已有的数值。跳过标识、槽位和规则数组中的数字，避免创建隐含属性。
    function numericFields(item,emit) {
        function collect(obj,prefix,caption,labels) {
            for(const [key,value] of Object.entries(obj||{})) {
                if(!number(value)||!/^[$_\p{L}][$_\p{L}\d]*$/u.test(key)||
                    /^(?:id|type|idnum|constructor|prototype|__proto__)$|(?:Id|ID|_id)$/.test(key)||
                    prefix==='weapon.'&&key==='damage') continue;
                emit(prefix+key,caption+(own(labels,key)?labels[key]:key));
            }
        }
        collect(item,'custom.','道具 · ',stats);
        collect(item.equip?.value,'equip.value.','装备 · ',stats);
        collect(item.equip?.percentage,'equip.percentage.','装备百分比 · ',stats);
        if(number(item.weapon?.minAttack)&&number(item.weapon?.maxAttack))
            emit('weapon.damage','背包 · 伤害上下限');
        collect(item.weapon,'weapon.','背包 · ',weaponLabels);
    }
    function fields(items,group) {
        const options=new Map();
        const entries=Object.entries(items).filter(([id,item])=>matches(id,item,group));
        if(entries.some(([id,item])=>mainStat(id,item))) options.set('main','剑的攻击、盾的防御');
        for(const [key,name] of Object.entries(stats)) {
            const ref=new RegExp('\\bhero\\.'+key+'\\b');
            if(entries.some(([,item])=>number(item.equip?.value?.[key])||item.cls==='items'&&ref.test(item.itemEffect)))
                options.set(key,name+'（拾取与装备）');
        }
        if(entries.some(([,item])=>number(item.weapon?.minAttack)&&number(item.weapon?.maxAttack)))
            options.set('weapon.damage','背包 · 伤害上下限');
        for(const [,item] of entries) numericFields(item,(key,label)=>options.set(key,label));
        return [...options];
    }

    function add(a,b) {
        const sum=a+b;
        // 去掉 0.8 - 0.1 一类计算中出现的浮点尾数，整数不截位。
        const rounded=Number(sum.toPrecision(15));
        if(!Number.isInteger(sum)&&Math.abs(rounded-sum)<=Number.EPSILON*(Math.abs(a)+Math.abs(b))) return rounded;
        return sum;
    }
    const literal='(?:0|[1-9]\\d*)(?:\\.\\d+)?|\\.\\d+';
    // 只认从脚本起点连续出现的简单赋值，可保留后面的 setFlag 等脚本。
    // 不从分支、注释、字符串和公式内部搜数字，重复赋值也交给用户手动处理。
    function pickup(code,stat,delta) {
        // 兼容省略分号的连续赋值。下一行若以运算符开头，仍视为同一个表达式。
        const end='(\\s*(?:;|$)|[ \\t]*[\\r\\n]+(?=\\s*core\\.status\\.hero\\.\\w+\\s*[+-]=))';
        const stmt=new RegExp('(\\s*core\\.status\\.hero\\.(\\w+)\\s*)([+-])(=\\s*)([+-]?(?:'+literal+'))'+end,'y');
        const ref=new RegExp('\\bhero\\.'+stat+'\\b','g');
        if((code.match(ref)||[]).length!==1) return;
        let m;
        while((m=stmt.exec(code))) {
            if(m[2]!==stat) continue;
            const from=Number(m[5])*(m[3]==='-'?-1:1), to=add(from,delta);
            const next=m[1]+(to<0?'-':'+')+m[4]+Math.abs(to)+m[6];
            return {from,to,after:code.slice(0,m.index)+next+code.slice(stmt.lastIndex)};
        }
    }
    // 仅同步字面值、方向和属性都与原效果一致的提示，不改伤害倍率、动态模板等。
    function tip(text,stat,from,to) {
        if(!text||/\$\{/.test(text)) return text;
        const label=({atk:'攻击力?',def:'防御力?',mdef:'(?:魔防|护盾)',hp:'生命值?'})[stat]||stats[stat];
        const op='(增加|减少|提升|降低|提高|[+-])', amount='('+literal+')';
        const prefix=new RegExp('('+label+'\\s*)'+op+'(了?\\s*)'+amount+'(?=\\s*(?:点|$|[,，。！？、!；;]))','g');
        const suffix=new RegExp('()'+op+'(了?\\s*)'+amount+'(?=\\s*点?\\s*'+label+')','g');
        let count=0;
        function replace(all,start,verb,space,num) {
            const neg=['-','减少','降低'].includes(verb);
            if((neg?-1:1)*Number(num)!==from) return all;
            count++;
            const swap={'+':'-','-':'+',增加:'减少',减少:'增加',提升:'降低',提高:'降低',降低:'提升'};
            return start+(neg===(to<0)?verb:swap[verb])+space+Math.abs(to);
        }
        const next=text.replace(prefix,replace).replace(suffix,replace);
        return count===1?next:text;
    }
    function weaponError(weapon,key,value) {
        if(key==='rarity'&&(!Number.isInteger(value)||value<1||value>5)) return '稀有度应为 1～5 的整数';
        if(key==='hitRate'&&(value<0||value>1)) return '命中率应在 0～1 之间';
        if(key==='attackInterval'&&value<=0) return '攻击间隔必须大于 0';
        if(['damage','minAttack','maxAttack'].includes(key)) {
            if(value<0) return '伤害不能为负数';
            if(key==='minAttack'&&number(weapon.maxAttack)&&value>weapon.maxAttack||
               key==='maxAttack'&&number(weapon.minAttack)&&value<weapon.minAttack) return '伤害下限不能超过上限';
        }
    }
    function plan(id,item,key,delta) {
        const skip=warning=>({changes:[],warning});
        if(!number(delta)||!delta) return skip('请输入非零调整值');
        const changes=[];
        let warning;
        function change(path,label,before,after,from=before,to=after) {
            changes.push({path,label,before,after,from,to});
        }
        if(key==='main') key=mainStat(id,item);
        if(own(stats,key)) {
            const stat=stats[key], code=item.cls==='items'&&item.itemEffect;
            if(typeof code==='string'&&new RegExp('\\bhero\\.'+key+'\\b').test(code)) {
                const effect=pickup(code,key,delta);
                if(!effect) return skip('拾取效果包含表达式或复杂脚本，已跳过');
                const {from,to,after}=effect;
                change(['itemEffect'],'拾取'+stat,code,after,from,to);
                const text=item.itemEffectTip;
                if(typeof text==='string'&&text) {
                    const next=tip(text,key,from,to);
                    if(next!==text) change(['itemEffectTip'],'拾取提示',text,next,from,to);
                    else if(/\d/.test(text)) warning='拾取提示未同步，请检查原文';
                }
            }
            const value=item.equip?.value?.[key];
            if(number(value)) change(['equip','value',key],'装备'+stat,value,add(value,delta));
        } else {
            let label;
            numericFields(item,(k,name)=>{if(k===key) label=name});
            if(label) {
                const paths=key==='weapon.damage'?[['weapon','minAttack'],['weapon','maxAttack']]:
                    [key.startsWith('custom.')?[key.slice(7)]:key.split('.')];
                for(const path of paths) {
                    const before=path.reduce((obj,k)=>obj[k],item), after=add(before,delta);
                    if(path[0]==='weapon') {
                        const err=weaponError(item.weapon,key.slice(7),after);
                        if(err) return skip(err);
                    }
                    change(path,paths.length>1?weaponLabels[path[1]]:label,before,after);
                }
            }
        }
        if(!changes.length) return skip('没有对应的数值属性');
        if(changes.some(c=>!number(c.to)||Math.abs(c.to)>Number.MAX_SAFE_INTEGER||c.to===c.from))
            return skip('调整结果超出有效数值范围');
        return {changes,warning};
    }
    return {groups,fields,matches,plan,add};
})();
