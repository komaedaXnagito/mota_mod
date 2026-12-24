// 试玩只持有当前 iframe 的引擎。停止/重开时一并注销计时器、窗口监听和临时存档。
function installWorkshopPlay(hooks) {
    'use strict';
    const {local, tiles, drawTile, icon, changeFloor, dirty, getPanel} = hooks;
    const $ = id => document.getElementById(id);
    const state = window.workshopPlayState;
    const studio = $('studio'), dock = $('playDock'), view = $('playView'), toggle = $('playToggle');
    const loading = $('playLoading'), locate = $('playLocate'), fns = editor.uifunctions;
    const marker = document.createElement('div');
    marker.id = 'playMark';
    marker.hidden = true;
    $('mapEdit').append(marker);
    let session, tab = 'playHero', auto = true, feedback, lastMessage;
    const debug = createPlayInspector({state, tiles, drawTile, icon, modify});
    const badge = $('playSyncState');
    const symbols = {ok:icon('check'), error:icon('warning'), pending:icon('clock')};

    function toggleHint(detail) {
        const action = !session ? '从编辑楼层实时试玩 (F6)' : dock.hidden ? '继续试玩 (F6)' : '收起并保留试玩进度';
        const title = detail ? action + ' · ' + detail : action;
        if (toggle.title !== title) {
            toggle.title = title;
            toggle.setAttribute('aria-label', title);
        }
    }

    function show(visible) {
        dock.hidden = !visible;
        studio.classList.toggle('playing', visible);
        toggle.setAttribute('aria-expanded', visible);
        toggleHint(session && badge.title);
        if (!visible) marker.hidden = true;
    }

    function stop() {
        if (!session) return;
        session.controller.abort();
        hooks.onStop?.();
        clearInterval(session.timer);
        session.frame.remove();
        session = null;
        feedback = null;
        marker.hidden = true;
        toggle.classList.remove('running');
        delete toggle.dataset.sync;
        delete badge.dataset.sync;
        badge.title = '';
        badge.replaceChildren();
        show(false);
    }

    function message(text, error = false) {
        const box = $('playMessage');
        if (lastMessage === text && box.classList.contains('problem') === error) return;
        lastMessage = box.textContent = box.title = text;
        box.classList.toggle('problem', error);
    }
    function notify(text, error = false) {
        feedback = {text, error, until: Date.now() + (error ? 4600 : 1800)};
        if (session) renderSync(session);
    }

    // 同步标记独立于调试反馈。收起面板后仍要更新顶栏，不能让旧的成功提示盖住新修改。
    function renderSync(s) {
        const [kind, label, reason] = describePlaySync(s, auto);
        const detail = reason ? label + ' · ' + reason : label;
        if (badge.dataset.sync !== kind || badge.title !== detail) {
            badge.dataset.sync = toggle.dataset.sync = kind;
            badge.title = detail;
            badge.innerHTML = symbols[kind] || '';
            badge.append(label);
            toggleHint(detail);
        }
        const recent = feedback && feedback.until > Date.now();
        if (kind === 'ok' && recent) message(feedback.text, feedback.error);
        else message(reason, kind === 'error');
    }

    // 楼梯、门或怪物上选点时优先落在最近的空地，便于转身测试交互。
    function startPoint(point) {
        const {floorId, hero} = core.firstData, floor = editor.currentFloorData;
        if (!point && getPanel() === 'loc') point = editor.pos;
        if (!point && floorId === editor.currentFloorId) point = hero.loc;
        if (!point && Array.isArray(floor.downFloor)) point = {x:floor.downFloor[0], y:floor.downFloor[1]};
        const x = point?.x ?? Math.floor(floor.width / 2), y = point?.y ?? Math.floor(floor.height / 2);
        let best = Infinity, pos;
        for (let j = 0; j < floor.height; j++) {
            for (let i = 0; i < floor.width; i++) {
                const distance = Math.abs(i - x) + Math.abs(j - y);
                if (distance >= best || editor.map[j]?.[i] !== 0 || floor.events?.[i + ',' + j] ||
                    floor.changeFloor?.[i + ',' + j] || editor.bgmap[j]?.[i]?.idnum === 17) continue;
                best = distance;
                pos = {x:i, y:j};
            }
        }
        return {floorId:editor.currentFloorId, direction:hero.loc.direction, ...(pos || {x,y})};
    }

    function focusGame() {
        if (!session) return launch();
        if (dock.hidden) show(true);
        session.frame.focus({preventScroll:true});
    }
    $('pan').tabIndex = -1;
    function focusEditor() {
        if (innerWidth <= 805) show(false);
        $('pan').focus({preventScroll:true});
        // 原版快捷键只在 body 持有焦点时生效。
        $('pan').blur();
    }

    async function launch(start = startPoint()) {
        stop();
        const frame = document.createElement('iframe'), controller = new AbortController();
        frame.title = '魔塔实时试玩';
        const s = session = {frame, controller, floor:editor.currentFloorId, pending:false, all:false,
            project:createPlayProjectSync({signal:controller.signal, onReloadRequired:hooks.onReloadRequired,
                onRecovered:hooks.onRecovered}),
            actions:[], saving:new Map(), saveErrors:new Map()};
        show(true);
        toggle.classList.add('running');
        loading.hidden = false;
        loading.textContent = '正在载入游戏…';
        renderSync(s);
        $('playCancel').hidden = true;
        locate.disabled = true;
        locate.querySelector('span').textContent = '';
        $('playWaiting').hidden = false;
        for (const page of dock.querySelectorAll('.debugPage')) page.hidden = true;
        view.prepend(frame);
        try {
            const win = await startWorkshopPlay(frame, {
                local, start, signal:controller.signal,
                prepare(w) {
                    s.maps = createPlayMapSync(editor, core, w);
                    s.maps.prepare();
                }
            });
            if (s !== session) return;
            s.game = win.core;
            s.win = win;
            loading.hidden = true;
            win.addEventListener('keydown', e => {
                if (e.key !== 'F6') return;
                e.preventDefault();
                e.stopImmediatePropagation();
                focusEditor();
            }, {capture:true, signal:controller.signal});
            win.addEventListener('focus', tick, {signal:controller.signal});
            s.timer = setInterval(tick, 160);
            tick();
            if (!dock.hidden && !document.activeElement.matches('input,select,textarea,[contenteditable=true]')) focusGame();
        } catch (err) {
            if (s !== session) return;
            console.error(err);
            controller.abort();
            frame.remove();
            loading.textContent = '试玩加载失败，' + err.message;
            s.loadError = true;
            renderSync(s);
        }
    }

    // 选点、切换面板也会重绘。合并同一次操作内的多次通知，只在快照真的变化时亮灯。
    function checkChanges(s) {
        s.all ||= s.floor !== editor.currentFloorId;
        s.floor = editor.currentFloorId;
        if (s.checkQueued || !s.maps) return;
        s.checkQueued = true;
        queueMicrotask(() => {
            if (session !== s) return;
            s.checkQueued = false;
            try {
                s.pending = s.maps.hasChanges(s.all);
                if (!s.pending) {
                    s.all = false;
                    s.syncError = '';
                } else if (!feedback?.error) feedback = null;
            } catch (err) {
                s.syncError = err.message;
            }
            renderSync(s);
        });
    }
    const draw = editor.drawEventBlock;
    editor.drawEventBlock = function () {
        const result = draw.apply(this, arguments);
        if (session) checkChanges(session);
        return result;
    };
    // 积木保存先写文件，成功回调才刷新地图。在这段时间内就显示待同步。
    watchPlayWrites(editor.fs, () => session, (s, finished) => {
        if (finished) checkChanges(s);
        else renderSync(s);
    });
    function sync(s) {
        if (!auto || !(s.pending || s.project.pending) || !state.ready(s.game)) return;
        try {
            const update = s.project.apply(s.win);
            if (!s.pending && !update.redraw && !update.refresh) return;
            s.pending = false;
            s.maps.apply(s.all, update);
            s.resizeError = null;
        } catch (err) {
            if (!err.resized) {
                console.error(err);
                s.syncError = err.message;
                return;
            }
            // 只限制无法映射到本局坐标的楼层，仍可在其余楼层同步、定位和传送。
            s.resizeError = err;
        }
        s.all = false;
        s.syncError = '';
    }

    function tick() {
        const s = session;
        if (!s?.game) return;
        try {
            sync(s);
            const game = s.game, {played, floorId, hero, gameOver} = game.status;
            const playing = !!(played && floorId && hero && !gameOver);
            // 弹窗、走路、换层时先收下调试操作。读档、重开或进入回放后丢弃旧勇士的队列。
            if (s.actions.length) {
                if (!playing || s.actions[0].hero !== hero || game.status.replay?.replaying) s.actions.length = 0;
                else if (state.ready(game)) runAction(game, s.actions.shift());
            }
            renderSync(s);
            if (dock.hidden) return;
            $('playCancel').hidden = !s.actions.length;
            locate.disabled = !playing;
            if (playing) {
                const {x, y} = hero.loc;
                const text = floorId + '  (' + x + ', ' + y + ')';
                if (locate.lastElementChild.textContent !== text) locate.lastElementChild.textContent = text;
                marker.hidden = floorId !== editor.currentFloorId || !!s.syncError || !!s.resizeError?.resized.includes(floorId);
                marker.style.left = 'calc(' + x + ' * var(--cell))';
                marker.style.top = 'calc(' + y + ' * var(--cell))';
            } else {
                marker.hidden = true;
                if (locate.lastElementChild.textContent) locate.lastElementChild.textContent = '';
            }
            $('playWaiting').hidden = playing;
            for (const page of dock.querySelectorAll('.debugPage')) page.hidden = !playing || page.id !== tab;
            if (playing) debug.refresh(game, tab);
        } catch (err) {
            clearInterval(s.timer);
            console.error(err);
            s.runtimeError = err.message;
            renderSync(s);
        }
    }
    function runAction(game, {fn, success}) {
        try {
            fn(game);
            notify(success);
            return true;
        } catch (err) {
            notify(err.message, true);
            return false;
        }
    }
    function modify(fn, success, allowQueue = true) {
        const game = session?.game, status = game?.status;
        if (!status?.played || !status.floorId || status.gameOver || status.replay?.replaying) {
            notify('请在正常试玩时修改', true);
            return false;
        }
        const action = {fn, success, hero:status.hero};
        if (session.actions.length || !state.ready(game)) {
            if (!allowQueue) {
                notify('请先停下勇士或结束当前事件', true);
                return false;
            }
            session.actions.push(action);
            tick();
            return true;
        }
        const ok = runAction(game, action);
        tick();
        return ok;
    }
    $('playCancel').onclick = () => {
        session.actions.length = 0;
        notify('已取消排队的调试操作');
        tick();
    };

    function playAt(point) {
        const target = startPoint(point);
        if (!session) return launch(target);
        show(true);
        tick();
        if (!session.game || session.syncError || session.resizeError?.resized.includes(target.floorId)) return;
        const moved = modify(game => {
            const {x,y,floorId} = target;
            const map = game.status.maps[floorId];
            if (!map || map.deleted || x < 0 || y < 0 || x >= map.width || y >= map.height)
                throw Error('目标位置不可用，请先同步楼层');
            if (floorId === game.status.floorId) {
                game.clearMap('hero');
                game.setHeroLoc('x', x);
                game.setHeroLoc('y', y);
                game.drawHero();
                game.updateStatusBar();
            } else {
                const loc = game.clone(game.status.hero.loc);
                game.changeFloor(floorId, null, Object.assign(loc, {x,y}), 0);
            }
        }, '已传送至 ' + target.floorId + ' (' + target.x + ', ' + target.y + ')', false);
        if (moved) focusGame();
    }

    locate.onclick = () => {
        const {floorId, hero} = session.game.status;
        if (floorId !== editor.currentFloorId) {
            if (dirty()) return notify('请先保存编辑地图再切换楼层', true);
            changeFloor(floorId);
        }
        editor.centerMapAt(hero.loc.x, hero.loc.y);
        marker.animate([{background:'#62e0bfaa'},{background:'transparent'}], 600);
        focusEditor();
    };
    $('playMenu').addEventListener('beforetoggle', e => {
        if (e.newState === 'open') $('playMenu').style.right = Math.max(6, innerWidth - $('playActions').getBoundingClientRect().right) + 'px';
    });
    $('playMenu').addEventListener('click', () => $('playMenu').hidePopover());
    toggle.onclick = () => {
        if (!session) launch();
        else if (dock.hidden) focusGame();
        else show(false);
    };
    $('playFocus').onclick = focusGame;
    $('playHere').onclick = $('playRestart').onclick = () => launch();
    $('playTitle').onclick = () => launch(null);
    $('playStop').onclick = stop;
    $('playHide').onclick = () => show(false);
    $('playSync').onclick = () => {
        auto = !auto;
        $('playSync').setAttribute('aria-pressed', auto);
        feedback = null;
        tick();
    };
    for (const btn of $('playTabs').children) btn.onclick = () => {
        tab = btn.dataset.debug;
        for (const b of $('playTabs').children) b.setAttribute('aria-pressed', btn === b);
        tick();
    };
    $('playFilter').onchange = $('playQuery').oninput = tick;
    dock.addEventListener('keydown', e => e.stopPropagation());
    document.addEventListener('keydown', e => {
        if (e.key !== 'F6' || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || editor_multi.id ||
            editor_blockly.id || editor.uievent?.isOpen || document.querySelector('dialog[open]') ||
            getPanel() && !$('inspector').classList.contains('side')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) focusGame();
    }, true);

    const entry = document.createElement('div');
    entry.id = 'playFromCell';
    entry.className = 'menuitem';
    entry.innerHTML = '<div class="menuitem-content"></div>';
    $('chooseThis').after(entry);
    const menu = fns.showMidMenu;
    fns.showMidMenu = function (x,y) {
        entry.firstChild.textContent = session ? '传送试玩勇士到此处' : '从这里试玩';
        menu.call(this,x,y);
    };
    entry.onmouseup = () => {
        fns.hideMidMenu();
        playAt(editor.pos);
    };
    let jump;
    $('pan').addEventListener('mousedown', e => {
        jump = null;
        if (e.button !== 0 || !e.altKey || e.target !== $('eui')) return;
        e.preventDefault();
        e.stopPropagation();
        jump = fns.locToPos(fns.eToLoc(e), true);
    }, true);
    $('pan').addEventListener('mouseup', e => {
        if (!jump || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        playAt(jump);
        jump = null;
    }, true);
    const grip = $('playResize');
    let origin;
    grip.onpointerdown = e => {
        grip.setPointerCapture(e.pointerId);
        grip.classList.add('dragging');
        origin = dock.offsetWidth + e.clientX;
    };
    grip.onpointermove = e => {
        if (grip.hasPointerCapture(e.pointerId)) studio.style.setProperty('--playSize', origin - e.clientX + 'px');
    };
    grip.onlostpointercapture = () => grip.classList.remove('dragging');
    grip.ondblclick = () => studio.style.removeProperty('--playSize');
    return {
        getFloorId() {
            const status = session?.game?.status;
            if (status?.played && !status.gameOver) return status.floorId;
        },
        floorChanged(id) {
            // prepare() 首次装载时会读取所有楼层。此后即使未重绘当前编辑地图也要通知试玩。
            if (!session?.maps) return;
            session.maps.floorChanged(id);
            checkChanges(session);
        },
        projectChanged(change) {
            if (!session || session.loadError) return;
            session.project.enqueue(change);
            renderSync(session);
        },
        cancelProjectChange(path) {
            if (session?.project.cancel(path)) renderSync(session);
        }
    };
}

// 文件落盘、地图同步和调试操作各有自己的完成时机，只有全部完成才显示绿勾。
function describePlaySync(s, auto) {
    if (s.loadError) return ['error','加载失败','请检查工程后重开'];
    if (s.runtimeError) return ['error','调试中断',s.runtimeError];
    if (s.syncError) return ['error','同步失败',s.syncError];
    if (s.saveErrors.size) return ['error','保存失败',s.saveErrors.values().next().value];
    if (s.saving.size) return ['pending','待同步','正在保存' + (s.saving.size > 1 ? ' ' + s.saving.size + ' 个文件' : '修改') + '…'];
    if (!s.game) return ['idle','载入中',''];
    const status = s.game.status;
    const idle = !status.played || !status.floorId || status.gameOver;
    const pending = s.pending || s.project?.pending;
    if (pending || s.actions.length) {
        let reason = '';
        if (pending && !auto) reason = '自动同步已暂停';
        else if (idle) reason = '等待开始游戏';
        else if (status.replay?.replaying) reason = '等待回放结束';
        else if (status.preview?.enabled) reason = '等待预览结束';
        else if (status.event?.id || status.lockControl) reason = '等待事件结束';
        else if (s.game.isMoving()) reason = '等待移动结束';
        else if (status.replay?.animate || s.game.hasAsync?.()) reason = '等待动画结束';
        else reason = s.project?.waiting || '正在应用修改…';
        if (s.actions.length) reason += ' · ' + s.actions.length + ' 项调试操作';
        return ['pending','待同步',reason];
    }
    if (s.project?.error) return ['error','部分未同步',s.project.error];
    if (s.resizeError) return ['error','部分未同步',s.resizeError.message];
    if (idle) return ['idle',status.gameOver ? '本局已结束' : '等待开始游戏',''];
    return ['ok','已同步',auto ? '' : '自动同步已暂停'];
}

// 服务端和本地目录共用此接口。只观察支持同步的文件，旧请求不能清掉新请求的标记。
function watchPlayWrites(fs, current, changed) {
    const write = fs.writeFile;
    fs.writeFile = function (path, data, encoding, done) {
        const s = current();
        if (!s || !/^project\/(floors\/[^/]+|enemys|items)\.js$/.test(path))
            return write.apply(this, arguments);
        function finish(err) {
            if (s !== current() || s.saving.get(path) !== finish) return;
            s.saving.delete(path);
            if (err) s.saveErrors.set(path, path.split('/').pop() + '，请重新保存');
            changed(s, true);
        }
        s.saveErrors.delete(path);
        s.saving.set(path, finish);
        changed(s, false);
        try {
            return write.call(this, path, data, encoding, function (err) {
                try { return done?.apply(this, arguments); }
                finally { finish(err); }
            });
        } catch (err) {
            finish(err);
            throw err;
        }
    };
}

// 用游戏数据刷新未聚焦的输入框。输入期间保留草稿，Enter 或失焦提交，Esc 放弃。
function createPlayInspector({state, tiles, drawTile, icon, modify}) {
    const $ = id => document.getElementById(id);
    const stats = $('playStats'), effects = $('playDebuffs'), inventory = $('playInventory'), flags = $('playVariables');
    const name = $('playFlagName'), type = $('playFlagType'), value = $('playFlagValue'), bool = $('playFlagBool');
    const labels = {items:'即捡即用',tools:'消耗',constants:'永久',equips:'装备'};
    let statKey, itemKey, flagKey, fields;

    function element(tag, css, text) {
        const el = document.createElement(tag);
        if (css) el.className = css;
        if (text != null) el.textContent = text;
        return el;
    }
    function button(label, fn, glyph) {
        const btn = element('button', '', glyph ? null : label);
        btn.type = 'button';
        if (glyph) {
            btn.innerHTML = icon(glyph);
            btn.setAttribute('aria-label', label);
            btn.title = label;
        }
        btn.onclick = fn;
        return btn;
    }
    function numeric(label, min, commit) {
        const field = element('input');
        field.type = 'number';
        field.min = min;
        field.setAttribute('aria-label', label);
        field.onfocus = () => field.select();
        field.onkeydown = e => {
            if (e.isComposing) return;
            if (e.key === 'Escape') field.value = field.defaultValue;
            if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault();
                field.blur();
            }
        };
        field.onchange = () => {
            if (field.value !== field.defaultValue && !commit(field.value)) field.value = field.defaultValue;
        };
        return field;
    }
    function update(field, n) {
        if (document.activeElement === field) return;
        if (!Number.isFinite(n)) {
            field.placeholder = String(n);
            field.setAttribute('aria-invalid', 'true');
            field.defaultValue = field.value = '';
            return;
        }
        field.removeAttribute('aria-invalid');
        if (field.value !== String(n)) field.value = n;
        if (field.defaultValue !== String(n)) field.defaultValue = n;
    }
    function hero(game) {
        const list = state.stats(game), debuffs = state.debuffs(game);
        const key = list.concat(debuffs).map(entry => entry.id).join(',');
        if (key !== statKey) {
            statKey = key;
            stats.replaceChildren();
            $('playExtraStats').replaceChildren();
            fields = list.map(({id,label,min}) => {
                const row = element('label', '', label);
                const field = numeric(label, min, v => modify(g => state.setStat(g, id, v), label + '已更新'));
                field.dataset.stat = id;
                row.append(field);
                const main = ['hp','atk','def','mdef','money','exp'].includes(id);
                (main ? stats : $('playExtraStats')).append(row);
                return field;
            });
            $('playExtra').hidden = !$('playExtraStats').childElementCount;
            effects.replaceChildren(...debuffs.map(({id,label}) => button(label, () =>
                modify(g => state.setDebuff(g, id, !g.hasFlag(id)), '已切换' + label))));
        }
        list.forEach(({id,value,effective}, i) => {
            const input = fields[i];
            update(input, value);
            input.title = !Number.isFinite(value) ? '游戏返回了 ' + value + '，可在此输入数值修正' :
                value === effective ? id + ' · 回车或失焦生效' : id + ' · 实际值 ' + effective;
        });
        debuffs.forEach(({value}, i) => effects.children[i].setAttribute('aria-pressed', value));
    }

    function itemRow({id,name,cls}) {
        const row = element('div','playRow');
        row.dataset.item = id;
        const tile = tiles.get(id);
        if (tile) {
            const canvas = element('canvas');
            canvas.width = canvas.height = 32;
            drawTile(canvas,tile);
            row.append(canvas);
        }
        const caption = element('span','playCaption',name);
        caption.title = name + ' · ' + id;
        caption.append(element('small','',id));
        const badge = element('span','count',labels[cls]);
        row.append(caption, badge);
        const change = count => modify(g => state.setItem(g,id,count), name + '已更新');
        if (cls === 'items') {
            const take = button('拾取一次', () => change(1));
            take.className = 'pickup';
            row.append(take);
        } else {
            const step = n => modify(g => state.setItem(g,id,g.itemCount(id) + n), name + '已更新');
            const field = numeric(name + '数量', 0, change);
            if (cls === 'constants') field.max = 1;
            row.append(button('减少' + name, () => step(-1), 'minus'), field, button('增加' + name, () => step(1), 'plus'));
        }
        return row;
    }
    function items(game) {
        const q = $('playQuery').value.toLowerCase().trim(), filter = $('playFilter').value;
        const list = state.items(game).filter(item =>
            (!q || (item.name + ' ' + item.id).toLowerCase().includes(q)) &&
            (!filter || (filter === 'owned' ? item.count > 0 || item.equipped : item.cls === filter)));
        const key = list.map(item => item.id + ':' + item.cls + ':' + item.name).join(',');
        if (key !== itemKey) {
            itemKey = key;
            inventory.replaceChildren(...list.map(itemRow));
            if (!list.length) inventory.append(element('div','blank','没有符合条件的道具'));
        }
        list.forEach(({cls,count,equipped}, i) => {
            const row = inventory.children[i], field = row.querySelector('input');
            const badge = row.querySelector('.count'), label = equipped ? '已装备' : labels[cls];
            if (badge.textContent !== label) badge.textContent = label;
            if (!field) return;
            update(field, count);
            field.previousElementSibling.disabled = !count;
            field.nextElementSibling.disabled = cls === 'constants' && count >= 1;
        });
    }

    type.onchange = () => {
        bool.hidden = type.value !== 'boolean';
        value.hidden = !bool.hidden;
    };
    $('playSetFlag').onsubmit = e => {
        e.preventDefault();
        const id = name.value.trim();
        const v = type.value === 'boolean' ? bool.value === 'true' : type.value === 'number'
            ? (value.value.trim() ? Number(value.value) : NaN) : value.value;
        modify(g => state.setFlag(g,id,v), '已设置 ' + id);
    };
    function variables(game) {
        const list = state.flags(game), key = JSON.stringify(list);
        if (flagKey === key) return;
        flagKey = key;
        flags.replaceChildren(...list.map(({id, value:v}) => {
            const row = element('div','playRow');
            const caption = element('span','playCaption',id + ' = ' + JSON.stringify(v));
            caption.title = caption.textContent;
            const edit = button('编辑', () => {
                name.value = id;
                type.value = typeof v;
                type.onchange();
                if (typeof v === 'boolean') { bool.value = String(v); bool.focus(); }
                else { value.value = v; value.select(); }
            });
            const remove = button('删除变量 ' + id, () => modify(g => state.removeFlag(g,id), '已删除 ' + id), 'trash');
            remove.className = 'remove';
            row.append(caption, edit, remove);
            return row;
        }));
        if (!list.length) flags.append(element('div','blank','可在上方添加数字、文本或布尔变量'));
    }
    return {refresh(game,tab) {
        if (tab === 'playHero') hero(game);
        else if (tab === 'playItems') items(game);
        else variables(game);
    }};
}
