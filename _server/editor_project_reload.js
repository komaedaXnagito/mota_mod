// 重载提醒按路径合并，直到文件修正或重新打开。绝不在后台刷新页面或重置试玩。
function installWorkshopReloadNotices(inform) {
    'use strict';
    const issues = new Map(), $ = id => document.getElementById(id);
    const button = $('reloadCount'), dialog = $('reloadDialog'), list = $('reloadList');
    button.onclick = () => dialog.showModal();
    function update(path, reason) {
        if (issues.get(path) === reason) return;
        if (reason) issues.set(path, reason);
        else issues.delete(path);
        button.hidden = !issues.size;
        button.textContent = '需重载 ' + issues.size;
        list.replaceChildren(...Array.from(issues, ([file,message]) => {
            const row = document.createElement('li'), name = document.createElement('strong');
            name.textContent = file;
            row.append(name, document.createTextNode(message));
            return row;
        }));
        if (!issues.size) dialog.close();
        if (reason) inform(path, path + ' · ' + reason + '。请查看底栏「需重载」。', true);
    }
    // 试玩单独使用旧版本时，重开这一局即可清除提示，工程级提醒继续保留。
    const game = new Set();
    update.play = (path, reason) => {
        const key = path + '（试玩）';
        if (reason) game.add(key);
        else game.delete(key);
        update(key, reason ? '请重开试玩，' + reason : undefined);
    };
    update.stop = () => {
        for (const key of game) update(key);
        game.clear();
    };
    return update;
}

function installWorkshopProjectReload(options) {
    'use strict';
    const {local, saves, play, report, busy, refresh, hasDraft} = options;
    const fs = editor.fs, decoder = new TextDecoder('utf-8', {fatal:true});
    const mainTable = /^project\/(data|enemys|items|maps|icons|events|functions|plugins)\.js$/;
    const resources = /^project\/(?:materials|autotiles|tilesets|images|animates|sounds|bgms)\//;
    const reloadTable = createWorkshopTableReload({saves, play, refresh, hasDraft});
    const revisions = new Map(), updating = new Set();
    const blocked = path => !!(saves.busy || updating.has(path) || busy(path));
    const reloadResource = createWorkshopResourceReload({
        local, play, busy:blocked, refresh:item => refresh('resource', item)
    });
    const decode64 = data => Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) :
        Uint8Array.from(atob(data), char => char.charCodeAt(0));
    async function readText(path, info) {
        if (info.file) return decoder.decode(await info.file.arrayBuffer());
        if (info.bytes) return decoder.decode(info.bytes);
        const data = await new Promise((resolve, reject) => fs.readFile(path, 'base64',
            (error, value) => error ? reject(Error(error)) : resolve(value)));
        return decoder.decode(decode64(data));
    }
    async function onChange(path, kind, info = {}) {
        if (resources.test(path)) play.cancelProjectChange(path);
        if (blocked(path)) return false;
        if (kind === 'delete') {
            report(path, '文件已删除，继续使用当前版本');
            return;
        }
        const table = mainTable.exec(path)?.[1], revision = revisions.get(path);
        try {
            if (table) {
                const text = await readText(path, info);
                if (blocked(path) || revisions.get(path) !== revision) return false;
                const result = reloadTable(table, path, text);
                report(path, result?.reason || undefined);
                if (!result?.changed || result.reason) return;
            } else if (resources.test(path)) {
                if (!await reloadResource(path, {...info, kind, current:() => revisions.get(path) === revision})) return false;
                report(path);
            } else {
                const reason = path.startsWith('project/floors/') ? '楼层列表变化，请核对全塔属性后重新打开工程' :
                    path.endsWith('.js') ? '脚本需要重新初始化，已保留当前运行状态' :
                    '该文件需要随工程一起加载';
                report(path, reason);
                return;
            }
            saves.inform(path, path + ' 已更新。');
        } catch (error) {
            report(path, error.message || String(error));
        }
    }
    const watcher = createWorkshopProjectWatcher({
        fs, local, getFloorIds:() => core.floorIds, onChange,
        onError(path, error) {
            saves.inform(path, (path || '工程文件') + ' 暂时无法读取，' + error.message, true);
        }
    });
    saves.onProjectSaved((path, revision, merged) => {
        revisions.set(path, {});
        // 三方合并写出的版本可能还包含本页未看见的修改，下一轮必须重新读回。
        if (merged) watcher.invalidate(path);
        else {
            report(path);
            watcher.acknowledge(path, revision.text);
        }
    });
    // 素材操作无需经过工程表的保存保护。避免工坊自己追加、替换资源时再次触发解码。
    const write = fs.writeFile;
    fs.writeFile = function (path, data, encoding, done) {
        const name = path;
        path = String(path).replace(/\\/g,'/').replace(/^\.\//,'');
        if (!resources.test(path)) return write.apply(this, arguments);
        const token = {};
        play.cancelProjectChange(path);
        updating.add(path);
        revisions.set(path, token);
        const finish = (err, result) => {
            if (revisions.get(path) === token) {
                updating.delete(path);
                if (!err) watcher.acknowledge(path, encoding === 'base64' ? decode64(data) : data);
                else watcher.invalidate(path);
            }
            done?.(err,result);
        };
        try { return write.call(this,name,data,encoding,finish); }
        catch (error) { updating.delete(path); throw error; }
    };
    watcher.start();
    return watcher;
}
