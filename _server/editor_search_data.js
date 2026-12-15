// 每次打开搜索时从编辑器的活动数据取值，不读磁盘，也不打开表格或执行事件。
function collectWorkshopData(add, tileName) {
    'use strict';
    const schema = editor.file.comment._data;
    const floors = schema.floors._data;
    const layers = new Set(['map', 'bgmap', 'fgmap', 'bg2map', 'fg2map', ...editor.dom.maps]);
    const ancestors = new Set();

    // field 是表单可定位的行，path 继续指向事件内部的具体文本或条件。
    // 如 autoEvent-0 定位到第 0 页，autoEvent[0].data[2].text 指出内容所在。
    function visit(base, value, meta, field, path) {
        if (value == null || meta?._hide === true) return;
        if (typeof value !== 'object') {
            // 保留文本、脚本及全塔数值，略过地图坐标、怪物数值等大量数字。
            if (typeof value !== 'string' && typeof value !== 'function' && base.group !== 'tower') return;
            const text = String(value);
            if (text.trim()) add({...base, field, path, text});
            return;
        }
        if (ancestors.has(value)) return;
        ancestors.add(value);
        const hasRows = meta?._type === 'object' && !meta._leaf;
        const dictionary = !Array.isArray(value) && (field === 'main-nameMap' ||
            field === 'firstData-hero-flags' || path.endsWith('.keys'));
        for (const key of Object.keys(value)) {
            const next = path + (Array.isArray(value) ? '[' + key + ']' : '.' + key);
            // 别名、初始变量、门所需的钥匙等，字段名本身也是用户设置的数据。
            if (dictionary && typeof value[key] !== 'object') {
                add({...base, field, path: next, text: key + ' = ' + String(value[key])});
                continue;
            }
            if (dictionary) add({...base, field, path: next, text: key});
            if (hasRows) indexField(base, value[key], meta._data?.[key], field + '-' + key, next);
            else visit(base, value[key], null, field, next);
        }
        ancestors.delete(value);
    }

    function indexField(base, value, meta, field, key = field) {
        const label = meta?._docs || (typeof meta?._data === 'string' && meta._data.length <= 18 && meta._data);
        const source = base.floorId || base.tileId;
        const path = [source, label, key].filter(Boolean).join(' · ');
        // 同一字段下的多个事件共享一个位置。搜“首次”时每层只列一次已设置的首次到达事件。
        visit({...base,setting:{label:[label,field].filter(Boolean).join(' ')}},value,meta,field,path);
    }

    const kinds = {enemys:'怪物', enemy48:'怪物', items:'道具', npcs:'NPC', npc48:'NPC', autotile:'自动元件'};
    const categories = {items:'即捡即用', tools:'消耗道具', constants:'永久道具', equips:'装备'};
    // 复用工程中怪物表格的特殊属性名称，兼容自定义编号和名称。
    const specials = new Map();
    try {
        const def = schema.enemys._data.special?._checkboxSet;
        const options = typeof def === 'function' ? def() : def;
        options?.key?.forEach((key,i) => specials.set(key,options.prefix[i]));
    } catch (err) {
        console.warn('无法读取怪物特殊属性名称',err);
    }
    const seen = new Set();
    for (const info of editor.ids) {
        if (!info?.id || info.idnum === 17 || seen.has(info.id)) continue;
        const block = core.maps.blocksInfo[info.idnum];
        // 不为一整张扩展素材集中的数万张无属性切片创建记录。
        if (info.isTile && !block) continue;
        seen.add(info.id);
        const {id:tileId, idnum, images} = info;
        const kind = kinds[images] || (info.isTile ? '额外素材' : '地形');
        const table = images === 'items' ? 'items' : ['enemy48', 'enemys'].includes(images) ? 'enemys' : 'maps';
        const data = table === 'maps' ? block : core[table][table][tileId];
        const name = data?.name || block?.name || tileName?.(info) || tileId;
        const base = {group:'tile', mode:'enemyitem', title:kind + ' · ' + name, tileId, idnum};
        const category = table === 'items' ? categories[data?.cls] : null;
        add({...base, entity:true, path:[tileId, '#' + idnum, category].filter(Boolean).join(' · '), text:name, field:'name'});
        if (table === 'enemys' && data?.special) {
            const names = [data.special].flat().map(id=>specials.get(id)).filter(Boolean);
            if (names.length) add({...base,field:'special',path:tileId + ' · 特殊属性 · special',text:names.join('、')});
        }
        for (const [key, value] of Object.entries(data || {})) {
            if (['id', 'idnum', 'name', 'cls'].includes(key)) continue;
            indexField(base, value, schema[table]?._data?.[key], key);
        }
    }

    for (const floorId of core.floorIds) {
        const floor = floorId === editor.currentFloorId ? editor.currentFloorData : core.floors[floorId];
        if (!floor) continue;
        const title = floor.title || floorId;
        const base = {group:'floor', mode:'floor', floorId, title};
        add({...base, entity:true, path:floorId, text:title, field:'title'});
        for (const key of Object.keys(floor)) {
            if (layers.has(key) || key === 'title' || key === 'floorId') continue;
            if (key === 'name' && floor.name === title) continue;
            const location = floors.loc._data[key];
            if (!location) {
                indexField(base, floor[key], floors.floor._data[key], key);
                continue;
            }
            for (const [xy, data] of Object.entries(floor[key] || {})) {
                if (!/^\d+,\d+$/.test(xy)) continue;
                const [x, y] = xy.split(',').map(Number);
                const point = {...base, mode:'loc', x, y, title:title + ' · (' + xy + ')'};
                if (key === 'autoEvent') {
                    for (const [page, event] of Object.entries(data || {}))
                        visit({...point,setting:{label:'自动事件 autoEvent'}}, event, null, 'autoEvent-' + page,
                            floorId + ' · 自动事件 · autoEvent[' + page + ']');
                } else indexField(point, data, location, key);
            }
        }
    }

    const config = data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d;
    for (const [section, meta] of Object.entries(editor.file.dataComment._data)) {
        for (const [key, value] of Object.entries(config[section] || {})) {
            // 楼层 ID 已有可直接跳转的记录。
            if (section === 'main' && key === 'floorIds') continue;
            indexField({group:'tower', mode:'tower', title:'全塔属性'}, value, meta._data[key],
                section + '-' + key, section + '.' + key);
        }
    }
}
