// 只更新编辑器持有的素材和图块索引，保留当前各图层、撤销记录和未保存的笔画。
function installLiveAssets(hooks) {
    'use strict';
    const {refreshAssets, status} = hooks;
    const el = id => document.getElementById(id);
    const {file, dom, uivalues: ui, config} = editor;
    const images = core.material.images;
    const add = el('newIdIdnum').children, change = el('changeId').children;
    const controls = [add[2], add[4], add[5], change[1], change[2], dom.iconExpandBtn];
    const save = (method, ...args) => new Promise((resolve, reject) => {
        file[method](...args, error => error ? reject(error) : resolve());
    });
    let running = 0;
    async function run(action) {
        running++;
        controls.forEach(button => button.disabled = true);
        try {
            const message = await action();
            if (message) status(message, 'done');
        } catch (error) {
            status('素材更新失败，' + (error.message || error), 'problem');
        } finally {
            running--;
            controls.forEach(button => button.disabled = false);
        }
    }
    function drawSheet() {
        // drawInitData 会追加图片并移除 airwallImg 引用，重复调用前先还原这两个状态。
        editor.airwallImg = images.airwall || editor.airwallImg;
        el('iconImages').replaceChildren();
        editor.drawInitData(core.icons.icons);
        dom.iconExpandBtn.textContent = ui.folded ? '展开素材区' : '折叠素材区';
    }
    function syncHints(oldId) {
        const defs = window.terndefs_f6783a0a_522d_417e_8407_94c67b692e50?.[2]?.core?.material;
        let changed = false;
        for (const [name, type, label] of [['items','item','道具'], ['enemys','enemy','怪物']]) {
            const hints = defs?.[name], data = core.material[name];
            if (!hints) continue;
            if (oldId && hints[oldId] && !data[oldId]) {
                delete hints[oldId];
                changed = true;
            }
            for (const id in data) {
                if (hints[id]) continue;
                hints[id] = {'!type':type, '!doc':data[id].name || label};
                changed = true;
            }
        }
        if (changed) window.editor_multi?.ternServer?.reset?.();
    }
    function rebuild({oldId, newId, autotile, external} = {}) {
        core.status.id2number = {};
        core.status.number2Block = {};
        core.icons.allIconIds = null;
        core.material.icons = core.icons.getIcons();
        for (const type of ['items', 'enemys']) {
            const source = core[type][type];
            for (const id in source) source[id].id = id;
        }
        core.material.items = core.items.getItems();
        core.material.enemys = core.enemys.getEnemys();
        if (autotile) core.maps._makeAutotileEdges();
        editor.game.idsInit(core.maps, core.icons.icons);

        // 注册前的图块只有所在图集与行号。已注册图块始终以数字编号为准，改名后也能找到。
        function resolve(info) {
            if (!info?.images || info.isTile) return info;
            if (info.idnum != null) {
                if (oldId && info.id === oldId && !newId) return 0;
                return editor.ids[editor.indexs[info.idnum]?.[0]] || info;
            }
            return editor.ids.find(v => v.images === info.images && v.y === info.y) || info;
        }
        for (const layer of dom.maps) {
            for (const row of editor[layer]) {
                for (let x = 0; x < row.length; x++) row[x] = resolve(row[x]);
            }
        }
        for (const stroke of [...ui.preMapData, ...ui.postMapData]) {
            for (const entry of stroke) {
                if (entry.loc) continue;
                entry.prev = resolve(entry.prev);
                entry.next = resolve(entry.next);
            }
        }
        for (const cell of ui.copyedInfo?.data || []) cell.map = resolve(cell.map);
        for (const key in ui.shortcut) ui.shortcut[key] = resolve(ui.shortcut[key]);
        const recent = ui.lastUsed.map(info => {
            const tile = resolve(info);
            return tile && {...info, ...tile};
        }).filter(Boolean);
        config.set('shortcut', ui.shortcut, false);
        config.set('lastUsed', recent, !external);
        editor.info = resolve(editor.info);
        editor.mode.info = resolve(editor.mode.info);
        drawSheet();
        refreshAssets({oldId, newId});
        editor.updateMap();
        syncHints(oldId);
        if (!external && !el('inspector').hidden && el('left3').classList.contains('shown')) {
            if (editor.info?.images) editor.mode.change('enemyitem');
            else el('closePanel').click();
        }
    }

    dom.iconExpandBtn.onclick = () => run(() => {
        if (!ui.folded) {
            const count = Number(prompt('折叠后每列显示多少个素材？', String(ui.foldPerCol)));
            if (!Number.isSafeInteger(count) || count < 1) return;
            config.set('foldPerCol', count, false);
        }
        config.set('folded', !ui.folded);
        drawSheet();
        if (selectBox.isSelected()) editor.setSelectBoxFromInfo(editor.info, true);
        return ui.folded ? '素材区已折叠' : '素材区已展开';
    });

    async function register(rename) {
        const info = editor.mode.info, input = rename ? change[0] : add[0];
        const id = input.value.trim();
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(id) || id in Object.prototype ||
            ['hero', 'this', 'none', 'airwall'].includes(id)) throw Error('请使用有效且未保留的图块 ID');
        if (Object.values(core.maps.blocksInfo).some(block => block.id === id) ||
            core.icons.getClsFromId(id) || core.items.items[id] || core.enemys.enemys[id]) throw Error('图块 ID 已存在');
        if (info.isTile || info.images === 'autotile') throw Error('额外素材和自动元件不能改名');
        if (!/^(terrains|animates|items|enemys|enemy48|npcs|npc48)$/.test(info.images))
            throw Error('请先选择需要注册的素材');
        if (core.statusBar.icons[id] != null) alert('此 ID 与状态栏图标同名，绘制图标时可能存在冲突。');
        if (rename) {
            if (!info.id) throw Error('请先注册此图块');
            await save('changeIdAndIdnum', id, null, info);
        } else {
            if (info.id) throw Error('此图块已注册');
            const number = Number(add[1].value);
            if (!Number.isInteger(number) || number <= 0 || number >= core.icons.tilesetStartOffset ||
                number === 17 || core.maps.blocksInfo[number]) throw Error('请输入有效且未占用的图块编号');
            // 旧版 changeIdAndIdnum 新增时会在实际写完前回调。分别等待原来的各项写入。
            const type = info.images, files = [
                save('saveSetting', 'maps', [['add', "['" + number + "']", {cls:type, id}]]),
                save('saveSetting', 'icons', [['add', "['" + type + "']['" + id + "']", info.y]])
            ];
            const table = type === 'items' ? 'items' : type.startsWith('enemy') ? 'enemys' : null;
            if (table) files.push(save('saveSetting', table, [['add', "['" + id + "']", file.comment._data[table + '_template']]]));
            const failed = (await Promise.allSettled(files)).find(result => result.status === 'rejected');
            if (failed) {
                // saveSetting 写入前会先修改内存。撤回新增项，允许用户修复后用原编号重试。
                delete core.maps.blocksInfo[number];
                delete core.icons.icons[type][id];
                if (table) delete core[table][table][id];
                throw Error('部分文件可能未写入，请重试。' + failed.reason);
            }
            add[1].value = '';
        }
        input.value = '';
        rebuild({oldId:info.id, newId:id});
        return '图块 ' + id + (rename ? ' 已改名' : ' 已注册');
    }
    add[2].onclick = () => run(() => register(false));
    change[1].onclick = () => run(() => register(true));
    add[4].onclick = () => run(async () => {
        await save('autoRegister', editor.mode.info);
        rebuild();
        return '已注册该列剩余素材';
    });

    async function loadImage(path) {
        const img = new Image();
        img.src = './project/' + path + '.png?v=' + Date.now();
        await img.decode();
        return img;
    }
    add[5].onclick = change[2].onclick = () => run(async () => {
        const info = editor.mode.info, type = info.images;
        if (info.isTile) throw Error('额外素材不可删除');
        if (dom.maps.some(name => editor[name].some(row => row.some(tile =>
            tile && tile.images === type && (info.id ? tile.id === info.id : tile.y === info.y)))))
            throw Error('当前地图仍在使用此素材，请先替换相关图块');
        if (!confirm('确定删除此素材？此操作无法撤销，请确保其他楼层和事件不再使用它。')) return;
        await save('removeMaterial', info);
        const autotile = type === 'autotile';
        if (autotile) delete images.autotile[info.id];
        else {
            images[type] = await loadImage('materials/' + type);
            if (dom.selectAppend.value === type) dom.selectAppend.onchange();
        }
        if (editor.info === info) {
            editor.info = 0;
            editor.mode.info = {};
            selectBox.isSelected(false);
        }
        rebuild({oldId:info.id, newId:null, autotile});
        return '素材已删除';
    });

    // 原版普通和快速追加在内部异步写入，完成时只通过 tip 通知，没有公开的完成回调。
    const tip = el('tip');
    new MutationObserver(() => {
        const msg = tip.textContent.trim();
        const match = /^自动元件(autotile\d+)注册成功/.exec(msg);
        if (!match && !/^(快速)?追加素材(并自动注册)?成功/.test(msg)) return;
        if (tip.firstElementChild) tip.firstElementChild.textContent = '正在更新素材库';
        status('正在更新素材库');
        if (match) run(async () => {
            images.autotile[match[1]] = await loadImage('autotiles/' + match[1]);
            rebuild({autotile:true});
            return '自动元件 ' + match[1] + ' 已注册';
        });
        else run(async () => {
            const img = images[editor.mode.appendPic.imageName];
            if (img?.decode) await img.decode();
            if (msg.includes('自动注册')) rebuild();
            else drawSheet();
            return msg.split('！')[0];
        });
    }).observe(tip, {childList:true});
    return {rebuild, get busy() { return running > 0; }};
}
