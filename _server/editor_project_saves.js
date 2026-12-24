// 用本页真正加载的内容做比较起点。若到第一次保存才读磁盘，另一页已经写入的
// 修改就会被错当成本页原有内容。这里不发出写入请求，也不再执行项目脚本。
function workshopProjectVersions(editor, core, globals) {
    'use strict';
    const baselines = new Map(), file = editor.file;
    // 原样板把脚本和插件的函数原文单独保存，JSON 中只留下随机标记。
    function source(json, bodies) {
        return json.replace(/"([^"\\]+)"/g, (token, id) =>
            Object.hasOwn(bodies, id) ? bodies[id] ?? 'null' : token);
    }
    const names = [
        'data_a1e2fb4a_e986_4524_b0da_9b7ba7c0874d',
        'enemys_fcae963b_31c9_42b4_b48c_bb48d09f3f80',
        'items_296f5d02_12fd_4166_a7c1_b5e830c9ee3a',
        'icons_4665ee12_3a1f_44a4_bea3_0fccba634dc1',
        'maps_90f36752_8815_4be8_b32b_d7fad1d0542e',
        'events_c12a15a8_c380_4b28_8144_256cba95f760',
        'functions_d6ad677b_427a_4623_b50f_a445a3b0ef8a',
        'plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1'
    ];
    const variables = Object.fromEntries(names.map(name => [name.split('_')[0], name]));
    function tableText(key) {
        const name = variables[key];
        let text;
        if (key === 'functions') text = source(file.functionsJSON, file.functionsMap);
        else if (key === 'plugins') text = source(JSON.stringify(file.pluginsObj), file.pluginsMap);
        else if (key === 'enemys' || key === 'items') {
            // 游戏加载时额外加的 id 不会被编辑器写进道具表或怪物表。
            const records = Object.entries(globals[name]).map(([id, record]) => {
                const copy = {...record};
                delete copy.id;
                return [id, copy];
            });
            text = JSON.stringify(Object.fromEntries(records));
        } else text = JSON.stringify(globals[name]);
        if (text) return 'var ' + name + ' = ' + text;
    }
    for (const key of Object.keys(variables)) {
        const text = tableText(key);
        if (text) baselines.set('project/' + key + '.js', text);
    }

    function rememberFloor(floor) {
        const id = floor.floorId;
        const json = JSON.stringify(floor, editor.game.replacerForSaving);
        baselines.set('project/floors/' + id + '.js', 'main.floors.' + id + ' = ' + json);
    }
    for (const id of core.floorIds) rememberFloor(core.floors[id]);
    return {baselines, rememberFloor, tableText, variables};
}

// 原版保存回调会直接清掉当前地图的未保存标记。等待文件锁或冲突选择时，
// 作者可能已经画了下一笔，甚至已在另一层编辑。只限制回调内的清除操作。
function preserveWorkshopFloorEdits(editor) {
    const ui = editor.uifunctions, file = editor.file;
    const mark = ui.highlightSaveFloorButton, clear = ui.unhighlightSaveFloorButton;
    const save = file.saveFloorFile;
    let revision = 0, completing;
    ui.highlightSaveFloorButton = function () {
        revision++;
        return mark.apply(this, arguments);
    };
    ui.unhighlightSaveFloorButton = function () {
        if (completing && (completing.floor !== editor.currentFloorId || completing.revision !== revision)) return;
        return clear.apply(this, arguments);
    };
    file.saveFloorFile = function (callback) {
        if (typeof callback !== 'function') return save.apply(this, arguments);
        const request = {floor:editor.currentFloorId, revision};
        return save.call(this, function () {
            const previous = completing;
            completing = request;
            try { return callback.apply(this, arguments); }
            finally { completing = previous; }
        });
    };
    // 失败提示本身不是一次绘图，不应阻止队列中下一次成功保存清除标记。
    return () => mark.call(ui);
}

function installWorkshopSaves() {
    'use strict';
    const $ = id => document.getElementById(id);
    const versions = workshopProjectVersions(editor, core, window);
    const {baselines} = versions;
    const markFailed = preserveWorkshopFloorEdits(editor);
    const dialog = $('saveConflict'), key = $('conflictKey'), notice = $('fileSaveNotice');
    let timer, noticePath, invalidate, projectSaved;
    function inform(path, message, error = false) {
        if (!error && !notice.hidden && noticePath !== path && notice.classList.contains('problem')) return;
        noticePath = path;
        clearTimeout(timer);
        notice.firstElementChild.textContent = message;
        notice.classList.toggle('problem', error);
        notice.hidden = false;
        timer = setTimeout(() => notice.hidden = true, error ? 9000 : 5200);
    }
    notice.querySelector('button').onclick = () => notice.hidden = true;

    // 高亮首个差异至最后一个差异，长函数直接滚到改动附近。文件文本绝不当 HTML 插入。
    function compare(a, b) {
        const disk = a.replace(/\r\n?/g, '\n'), local = b.replace(/\r\n?/g, '\n');
        const n = Math.min(disk.length, local.length);
        let start = 0, end = 0;
        while (start < n && disk[start] === local[start]) start++;
        while (end < n - start && disk.at(-1 - end) === local.at(-1 - end)) end++;
        for (const [id, text] of [['conflictDisk',disk], ['conflictLocal',local]]) {
            const pane = $(id), mark = document.createElement('mark');
            mark.textContent = text.slice(start, text.length - end);
            pane.replaceChildren(text.slice(0,start), mark, text.slice(text.length - end));
            pane.scrollTop = Math.max(0, mark.getBoundingClientRect().top - pane.getBoundingClientRect().top - 70);
        }
    }
    for (const button of dialog.querySelectorAll('[data-copy]')) {
        button.onclick = async () => {
            const text = $(button.dataset.copy).textContent;
            try {
                await navigator.clipboard.writeText(text);
                button.textContent = '已复制';
            } catch {
                const range = document.createRange();
                range.selectNodeContents($(button.dataset.copy));
                getSelection().removeAllRanges();
                getSelection().addRange(range);
                button.textContent = '按 Ctrl+C 复制';
            }
        };
    }
    function resolveConflict(info) {
        const {path, details} = info;
        if (!details.length || dialog.open) return false;
        if (noticePath === path) notice.hidden = true;
        $('conflictFile').textContent = path;
        $('conflictApply').textContent = details.length === 1 ? '使用本页内容并保存' :
            '用本页内容覆盖全部 ' + details.length + ' 处冲突';
        key.replaceChildren(...details.map(({path},i) => new Option((i+1) + '/' + details.length + '　' + path, i)));
        key.onchange = () => {
            for (const button of dialog.querySelectorAll('[data-copy]')) button.textContent = '复制';
            const {disk, local} = details[key.selectedIndex];
            compare(disk, local);
        };
        dialog.returnValue = '';
        dialog.showModal();
        key.onchange();
        return new Promise(resolve => {
            dialog.onclose = () => {
                key.onchange = dialog.onclose = null;
                for (const id of ['conflictDisk','conflictLocal']) $(id).replaceChildren();
                resolve(dialog.returnValue === 'apply');
            };
        });
    }
    $('conflictCancel').onclick = $('conflictClose').onclick = () => dialog.close('cancel');
    $('conflictApply').onclick = () => dialog.close('apply');
    window.addEventListener('keydown', e => {
        if (!dialog.open) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault();
        e.stopImmediatePropagation();
    }, true);

    const guard = installWorkshopWriteGuard({
        fs:editor.fs, baselines, parser:window.workshopAcorn, resolveConflict,
        onConflict(info) {
            // 地图事件在写盘前已更新内存，保留未保存标记，防止意外切层丢失修改。
            if (info.path === 'project/floors/' + editor.currentFloorId + '.js')
                markFailed();
            inform(info.path, info.message, true);
        },
        onSaved(path, revision, merged) {
            if (noticePath === path) notice.hidden = true;
            const floor = /^project\/floors\/([^/]+)\.js$/i.exec(path);
            if (floor) invalidate?.(floor[1]);
            else projectSaved?.(path, revision, merged);
        },
        onMerged(path) {
            inform(path, path + ' 已合并其他修改，正在检查更新。');
        }
    });
    window.addEventListener('beforeunload', e => {
        if (!guard.busy) return;
        e.preventDefault();
        e.returnValue = '';
    });
    return {...versions, inform, get busy() { return guard.busy; },
        onProjectSaved(listener) { projectSaved = listener; },
        onFloorSaved(listener) { invalidate = listener; }};
}
