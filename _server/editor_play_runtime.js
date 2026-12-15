// 每次内嵌试玩使用新的同源 iframe。入口、脚本、素材和插件都交给工程自己的游戏加载。
async function startWorkshopPlay(frame, {local, start, prepare, signal} = {}) {
    signal?.throwIfAborted();
    const game = frame.contentWindow;
    const doc = game.document;
    let resolve, fail;
    const ready = new Promise((ok, error) => { resolve = ok; fail = error; });
    doc.open();
    let html;
    if (local) {
        html = await local.session.previewPage(game, fail);
    } else {
        const response = await fetch('./index.html', {cache:'no-store', signal});
        if (!response.ok) throw Error('无法读取工程的 index.html');
        html = new DOMParser().parseFromString(await response.text(), 'text/html');
    }
    signal?.throwIfAborted();
    const mainScript = html.querySelector('script#mainScript') ||
        [...html.scripts].find(script => /\/main\.js([?#]|$)/.test(script.src));
    if (!mainScript) throw Error('工程入口缺少 main.js');
    mainScript.id = 'mainScript';
    if (start) {
        // 仍保留开场脚本引用的元素，但不让片头遮住已进入的楼层。
        const style = html.createElement('style');
        style.textContent = '#startImageBackgroundDiv { display:none !important }';
        html.head.append(style);
    }

    Object.defineProperty(game, 'localStorage', {value:workshopPlayStorage(game), configurable:true});
    const timeout = setTimeout(() => fail(Error('试玩加载超时，请检查工程脚本及素材')), 45000);
    const stop = () => fail(signal.reason);
    function onError(event) {
        if (event.message) fail(Error(event.message));
        const script = event.target;
        // 部分旧版启动服务不支持合并加载楼层，此处允许 main.js 自行回退。
        if (script.tagName === 'SCRIPT' && !script.src.includes('__all_floors__.js'))
            fail(Error('无法加载 ' + (script.src.split('#/')[1] || script.src)));
    }
    function onLoad({target}) {
        if (target.id !== 'mainScript') return;
        doc.removeEventListener('load', onLoad, true);
        const main = game.main;
        main.useCompress = false;
        main.version += '-play-' + Date.now();
        game.localforage = workshopPlayStorage(game, true);
        // 仅在这一个游戏中跳过 extensions/，避免 localSave 写入 _saves、
        // 动态地图编辑器写回工程，以及文件热重载刷新整个试玩窗口。
        const load = main.loadFloors;
        main.loadFloors = function (callback) {
            main.loadFloors = load;
            const core = game.core;
            core.extensions._load = done => {
                // 等引擎完成地图和插件的初始化，在标题或 startCanvas 执行之前接入。
                const show = core.showStartAnimate;
                core.showStartAnimate = () => {
                    core.showStartAnimate = show;
                    try {
                        signal?.throwIfAborted();
                        workshopPlayReady(game, start, prepare, () => resolve(game));
                    } catch (error) { fail(error); }
                };
                done();
            };
            return load.call(main, callback);
        };
    }
    signal?.addEventListener('abort', stop, {once:true});
    game.addEventListener('error', onError, true);
    doc.addEventListener('load', onLoad, true);
    try {
        doc.write('<!DOCTYPE html>\n' + html.documentElement.outerHTML);
        doc.close();
        return await ready;
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', stop);
        game.removeEventListener('error', onError, true);
        doc.removeEventListener('load', onLoad, true);
    }
}

function workshopPlayReady(game, start, prepare, ready) {
    const {main, core} = game;
    core.events._startGame_upload = () => {};
    core.events._gameOver_confirmUpload = core.events._gameOver_confirmDownload;
    core.control.syncSave = core.control.syncLoad = () => core.drawText('试玩存档仅保留在本次调试中。');
    game.addEventListener('blur', () => {
        // 按着方向键点击编辑器时，浏览器会把 keyup 发给编辑器。
        if (core.status.holdingKeys) core.status.holdingKeys.length = 0;
        core.status.ctrlDown = false;
    });
    prepare?.(game);
    if (!start) {
        core.showStartAnimate();
        ready();
        return;
    }
    const {floorId, x, y, direction} = start;
    const floor = core.floors[floorId];
    if (!floor || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= floor.width || y >= floor.height)
        throw Error('试玩起点不在地图内，请重新选择位置');

    // 临时指定起点，沿用原版难度、随机种子、resetGame、换层及到达事件。
    // resetGame 会从 data.flags 重建开关，故需同时跳过两处 startUsingCanvas。
    const original = core.firstData, canvas = core.data.flags.startUsingCanvas;
    const quick = core.firstData = core.clone(original);
    quick.floorId = floorId;
    Object.assign(quick.hero.loc, {x, y, direction:direction || quick.hero.loc.direction});
    quick.startText = Array.isArray(quick.startText) ?
        quick.startText.filter(action => action?.type === 'setText') : new game.Array();
    core.flags.startUsingCanvas = core.data.flags.startUsingCanvas = false;
    const hide = core.hideStartAnimate;
    core.hideStartAnimate = callback => {
        core.hideStartAnimate = hide;
        core.dom.startPanel.style.display = 'none';
        callback();
    };
    const hard = start.hard ?? main.levelChoose?.[0]?.name ?? '';
    // 难度事件可能需要玩家先点选选项，不能一直盖住游戏等待换层完成。
    const interactive = main.levelChoose?.some(choice => choice.name === hard && choice.action?.length);
    core.events.startGame(hard, null, null, () => {
        core.firstData = original;
        core.flags.startUsingCanvas = core.data.flags.startUsingCanvas = canvas;
        if (!interactive) ready();
    });
    if (interactive) ready();
}

// localStorage 和 localForage 各持有一份内存数据，读档、自动存档和清空均限于当前试玩。
function workshopPlayStorage(game, asynchronous = false) {
    const data = new Map();
    const storage = {
        getItem: key => data.get(String(key)) ?? null,
        setItem(key, value) {
            data.set(String(key), asynchronous ? value : String(value));
            if (asynchronous) return value;
        },
        removeItem(key) { data.delete(String(key)); },
        clear() { data.clear(); },
        key: index => game.Array.from(data.keys())[index] ?? null,
        get length() { return data.size; }
    };
    if (!asynchronous) return storage;
    const methods = {
        ...storage, length: () => data.size, keys: () => game.Array.from(data.keys()),
        iterate(iter) {
            let n = 0;
            for (const [key, value] of data) {
                const result = iter(value, key, ++n);
                if (result !== undefined) return result;
            }
        }
    };
    return Object.fromEntries(Object.entries(methods).map(([key, fn]) => [key, (...args) => {
        const callback = args.length > fn.length ? args.pop() : null;
        const result = Promise.resolve().then(() => fn(...args));
        if (callback) result.then(value => callback(null, value), callback);
        return result;
    }]));
}
