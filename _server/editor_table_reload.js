// 数据表的外部修改和工坊保存共用三方比较。只修改实际发生变化的字段，
// 保留引擎持有的对象引用，以及内存中的临时属性和工坊的未提交输入。
function createWorkshopTableReload(options) {
    'use strict';
    const {saves, play, refresh, hasDraft} = options;
    const parser = window.workshopAcorn;
    let helpers;
    const record = value => value && typeof value === 'object' && !Array.isArray(value);
    const keys = (a,b) => new Set([...Object.keys(a),...Object.keys(b)]);
    const changed = (a,b) => [...keys(a,b)].filter(key => !core.same(a[key],b[key]));
    const stable = (a,b) => record(a) && record(b) &&
        [...keys(a,b)].every(key => Object.hasOwn(a,key) && Object.hasOwn(b,key));
    function patch(target, a, b) {
        for (const key of changed(a,b)) {
            if (!Object.hasOwn(b,key)) delete target[key];
            else if (record(target[key]) && record(a[key]) && record(b[key])) patch(target[key], a[key], b[key]);
            else target[key] = core.clone(b[key]);
        }
    }
    const flags = new Set(['enableNegativeDamage','enableMoveDirectly','enableGentleClick','enableRouteFolding',
        'canGoDeadZone','enableAddPoint','betweenAttackMax','flyNearStair','flyRecordPosition',
        'ignoreChangeFloor','itemFirstText','disableShopOnDamage','enableEnemyPoint','useLoop']);
    // 在一次 data.js 改动中，数值可先同步，楼层顺序等结构仍用旧基线参与以后的保存。
    function settings(result, target, variable) {
        const {base, disk, before, after} = result;
        const accepted = core.clone(base), rejected = [];
        const old = {}, next = {};
        for (const key of changed(base,disk)) {
            if (!['values','flags','firstData'].includes(key) || !record(disk[key]) ||
                !record(base[key]) || !record(before[key]) || !record(after[key])) {
                rejected.push(key);
                continue;
            }
            for (const name of changed(base[key],disk[key])) {
                const value = disk[key][name];
                const safe = key === 'values' ? name !== 'statusCanvasRowsOnMobile' && Number.isFinite(value) &&
                    typeof base[key][name] === 'number' && (!['moveSpeed','animateSpeed'].includes(name) || value > 0) :
                    key === 'flags' ? flags.has(name) && typeof value === 'boolean' :
                    ['title','version'].includes(name) && typeof value === 'string';
                if (!safe) { rejected.push(key + '.' + name); continue; }
                accepted[key][name] = value;
                if (core.same(before[key][name], after[key][name])) continue;
                (old[key] ??= {})[name] = before[key][name];
                (next[key] ??= {})[name] = after[key][name];
            }
        }
        for (const key of Object.keys(next)) {
            Object.assign(target[key], next[key]);
            Object.assign(core.data[key], next[key]);
            Object.assign(core[key], next[key]);
        }
        if (Object.keys(next).length) play.projectChanged({table:'data',before:old,after:next});
        if (Object.keys(next).length) refresh('data');
        if (rejected.length) result.baseline = 'var ' + variable + ' = ' + JSON.stringify(accepted);
        return rejected.length ? rejected.slice(0,3).join('、') + ' 需要重新初始化，已保留当前配置' : '';
    }

    function check(table, before, after) {
        if (table === 'events') {
            if (!record(after.commonEvent) || changed(before,after).some(k => k !== 'commonEvent'))
                throw Error('公共事件表结构变化');
            for (const name of changed(before.commonEvent,after.commonEvent)) {
                if (!Object.hasOwn(after.commonEvent,name)) {
                    if (hasDraft('commonevent', name)) throw Error(name + ' 已在外部删除，本页草稿仍保留');
                } else if (!Array.isArray(after.commonEvent[name]) ||
                    after.commonEvent[name].some(step => typeof step !== 'string' && typeof step?.type !== 'string'))
                    throw Error('公共事件 ' + name + ' 格式无效');
            }
            return;
        }
        if (!stable(before,after)) throw Error('图块、图标或道具 ID 列表变化');
        for (const id of changed(before,after)) {
            const a = before[id], b = after[id];
            if (!record(a) || !record(b)) throw Error(id + ' 的数据格式变化');
            if (table === 'icons') {
                if (!stable(a,b) || id === 'hero' || id === 'autotile') throw Error(id + ' 的图标布局变化');
                const sheet = core.material.images[id], height = id.endsWith('48') ? 48 : 32;
                for (const key of changed(a,b))
                    if (!sheet || !Number.isSafeInteger(b[key]) || b[key] < 0 || (b[key]+1)*height > sheet.height)
                        throw Error(key + ' 的图标行号无效');
                continue;
            }
            for (const key of changed(a,b)) {
                if (['id','cls','equip','faceIds','bigImage'].includes(key))
                    throw Error(id + ' 的 ' + key + ' 改变了图块或装备结构');
                if (table === 'enemys' && ['hp','atk','def','money','experience','exp','point'].includes(key) &&
                    !Number.isFinite(b[key]) && (['hp','atk','def'].includes(key) || b[key] != null))
                    throw Error(id + ' 的 ' + key + ' 不是有效数值');
                if (table === 'items' && /^(?:itemEffect|useItemEffect|canUseItemEffect)$/.test(key) && b[key] != null) {
                    if (typeof b[key] !== 'string') throw Error(id + ' 的 ' + key + ' 格式无效');
                    parser.parse(b[key], {ecmaVersion:'latest'});
                }
            }
        }
    }

    return function reload(table, path, text) {
        const variable = saves.variables[table], target = window[variable];
        const base = saves.baselines.get(path), local = saves.tableText(table);
        if (!base || !local || !target) throw Error('缺少工程表的初始版本');
        if (base === text && table !== 'plugins') return;
        const result = mergeWorkshopFile(path, base, local, text, parser, {previewTable:true});
        if (result.conflicts.length) throw Error(result.conflicts[0] + ' 同时被修改，保留本页内容，保存时可对比');
        for (const [name, source] of result.helpers) {
            if (typeof window[name] !== 'function' || String(window[name]).replace(/\r\n?/g,'\n') !== source)
                throw Error('插件辅助函数 ' + name + ' 已变化');
        }
        if (table === 'plugins') {
            if (helpers && [...helpers].some(name => !result.helpers.has(name)))
                throw Error('独立插件辅助函数被删除');
            helpers = new Set(result.helpers.keys());
        }
        if (!result.external) return;
        const {before,after} = result;
        let reason;
        if (table === 'data') reason = settings(result, target, variable);
        else if (!core.same(before,after)) {
            if (table === 'plugins' || table === 'functions') {
                const scripts = prepareWorkshopScripts(table, variable, before, after, parser);
                scripts.commit();
                play.projectChanged({path,apply:scripts.apply});
            } else {
                check(table,before,after);
                patch(target,before,after);
                if (table === 'enemys') core.material.enemys = core.enemys.getEnemys();
                if (table === 'items') core.material.items = core.items.getItems();
                play.projectChanged({table,before,after});
            }
            refresh(table,before,after);
        }
        saves.baselines.set(path,result.baseline);
        return {reason, changed:!core.same(before,after)};
    };
}
