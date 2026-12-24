// 解码、校验在现有素材之外完成。试玩使用自己的 Image 和音频上下文，提交由试玩队列安排。
function createWorkshopResourceReload(options) {
    'use strict';
    const {local, play, refresh, busy} = options;
    const sheets = new Set(['terrains','animates','enemys','enemy48','items','npcs','npc48']);
    const media = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp',
        avif:'image/avif', wav:'audio/wav', ogg:'audio/ogg', mp3:'audio/mpeg', m4a:'audio/mp4', flac:'audio/flac'};
    const reopen = reason => { throw Error(reason + '，请保存后重新打开工程或重开试玩'); };

    function resource(path) {
        const match = /^project\/(materials|autotiles|tilesets|images|sounds|bgms|animates)\/([^/\\]+)\.([a-z0-9]+)$/i.exec(path);
        if (!match) reopen('不支持此资源路径');
        const [, kind, stem, ext] = match, name = stem + '.' + ext;
        const type = media[ext.toLowerCase()];
        const audio = kind === 'sounds' || kind === 'bgms';
        if (kind === 'animates' ? ext !== 'animate' : !type?.startsWith(audio ? 'audio/' : 'image/'))
            reopen('文件格式不支持热更新');
        const list = kind === 'autotiles' ? Object.keys(core.material.icons.autotile) : core[kind];
        const key = kind === 'animates' || ext === 'png' && !list?.includes(name) ? stem : name;
        if (kind === 'materials') {
            if (ext !== 'png' || !(sheets.has(key) || ['icons','airwall','keyboard','cloud','sun','fog','ground'].includes(key)))
                reopen('该素材未加载');
        } else if (!list?.includes(key)) reopen('资源尚未注册');
        return {path, kind, key, type, audio};
    }

    async function read(path, info) {
        if (info.bytes) return new Uint8Array(info.bytes);
        if (info.file || local) return new Uint8Array(await (info.file || await editor.fs.getFile(path)).arrayBuffer());
        const data = await new Promise((resolve, reject) => editor.fs.readFile(path, 'base64',
            (err, value) => err ? reject(Error(err)) : resolve(value)));
        return Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0));
    }

    // 图集面板会把原图的 src 复制给子窗口，不能在解码后撤销临时 URL。
    function dataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    // 图标在引擎初始化后已由行号替换成单张图片，依据旧切片找到原行号。
    async function statusIcons(engine, previous, image) {
        const old = engine.splitImage(previous), pieces = engine.splitImage(image);
        const bar = engine.statusBar, mapping = [];
        for (const [name, icon] of Object.entries(bar.icons)) {
            if (!icon?.src) continue;
            const index = old[mapping.length]?.src === icon.src ? mapping.length :
                old.findIndex(piece => piece.src === icon.src);
            if (!pieces[index]) reopen('无法定位状态栏图标 ' + name);
            mapping.push([name, pieces[index]]);
        }
        await Promise.all(pieces.map(piece => piece.decode()));
        return () => {
            for (const [name, piece] of mapping) {
                bar.icons[name] = piece;
                if (bar.image[name]) bar.image[name].src = piece.src;
            }
        };
    }

    function refreshSheet(engine, key, image) {
        // selectAppend.onchange 会重置选框和待追加的帧，仅读取旧目标画布末尾的草稿。
        const draft = editor.mode.appendPic;
        if (sheets.has(key) && draft.imageName === key) {
            const {appendSprite: canvas, appendSpriteCtx: ctx} = editor.dom;
            const h = key.endsWith('48') ? 48 : 32;
            const tail = ctx.getImageData(0, canvas.height - h, canvas.width, h);
            canvas.height = image.height + h;
            canvas.style.height = canvas.height / editor.uivalues.ratio + 'px';
            ctx.drawImage(image, 0, 0);
            ctx.putImageData(tail, 0, image.height);
            draft.toImg = image;
        }
        editor.airwallImg = engine.material.images.airwall || editor.airwallImg;
        document.getElementById('iconImages').replaceChildren();
        editor.drawInitData(engine.icons.icons);
    }

    async function picture(win, item, source) {
        const {core: engine, main} = win, {kind, key, path} = item, images = engine.material.images;
        const builtin = kind === 'materials', weather = builtin && ['fog','cloud','sun'].includes(key);
        const palette = kind === 'tilesets' || kind === 'autotiles' || builtin && (sheets.has(key) || key === 'airwall');
        const target = weather ? engine.animateFrame.weather : builtin ? images :
            images[kind === 'autotiles' ? 'autotile' : kind];
        const old = target[key], oldSource = old?.src;
        if (builtin && key === 'airwall' && win !== window && !old) return () => {};
        const image = new win.Image();
        image.src = source;
        await image.decode();
        const {width, height} = image;
        if (!width || !height) throw Error('图片为空');
        image.setAttribute('_width', width);
        image.setAttribute('_height', height);
        const resized = old && (old.width !== width || old.height !== height);
        if (kind === 'tilesets' && (resized || width % 32 || height % 32))
            reopen('额外素材尺寸变化可能改变图块编号');
        if (kind === 'autotiles' && (width % 96 || height !== 128)) reopen('自动元件尺寸不符');
        if (builtin && sheets.has(key) && (!old || width !== old.width || height < old.height ||
            height % (key.endsWith('48') ? 48 : 32))) reopen('图集布局已变化');
        if (builtin && key === 'icons' && (!old || resized)) reopen('状态栏图标布局已变化');
        const icons = builtin && key === 'icons' && await statusIcons(engine, old, image);
        const pieces = new Map([[key, image]]);
        if (kind === 'images') {
            for (const split of main.splitImages || []) {
                if (engine.getMappedName(split.name) !== key || !key.endsWith('.png')) continue;
                if (resized) reopen('裁剪源图尺寸已变化');
                const frames = engine.splitImage(image, split.width, split.height);
                await Promise.all(frames.map(frame => frame.decode()));
                frames.forEach((frame, i) => pieces.set((split.prefix || '') + i + '.png', frame));
            }
        }
        return () => {
            if (target[key] !== old || old?.src !== oldSource) reopen('素材同时在别处修改');
            const hero = kind === 'images' && images.hero &&
                [...pieces].find(([name]) => images.hero === target[name]);
            if (hero && (hero[1].width % 4 || hero[1].height % 4)) reopen('勇士行走图无法按四行四列切分');
            for (const [name, part] of pieces) target[name] = part;
            if (icons) icons();
            if (hero) {
                images.hero = hero[1];
                engine.material.icons.hero.width = images.hero.width / 4;
                engine.material.icons.hero.height = images.hero.height / 4;
                engine.statusBar.icons.name = null;
                engine.control.updateHeroIcon(hero[0]);
            }
            if (kind === 'autotiles') engine.maps._makeAutotileEdges();
            if (palette && engine.status.floorId) engine.generateGroundPattern(engine.status.floorId);
            if (palette && win === window) refreshSheet(engine, key, image);
            const start = main.dom?.startBackground;
            if (start?.getAttribute('__src__') === path) start.src = source;
            if (builtin && key === 'ground') {
                for (const bar of [engine.dom.statusBar, engine.dom.toolBar])
                    if (bar?.style.backgroundImage.includes(path) || bar?.style.backgroundImage === 'url("' + oldSource + '")')
                        bar.style.backgroundImage = 'url("' + source + '")';
            }
        };
    }

    async function animation(win, key, text) {
        const data = JSON.parse(text);
        // 引擎会把 bitmaps 直接赋给 Image.src。仅允许内嵌位图，绝不请求文件中的网址。
        if (!Array.isArray(data.bitmaps) || data.bitmaps.some(src => src &&
            (typeof src !== 'string' || !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src))) ||
            !Array.isArray(data.frames) || !data.frames.length || data.frames.length !== data.frame_max ||
            !Number.isFinite(data.ratio) || data.ratio <= 0 ||
            data.frames.some(frame => !Array.isArray(frame) || frame.some(cell =>
                !Array.isArray(cell) || cell.length < 5 || !Number.isInteger(cell[0]) ||
                !data.bitmaps[cell[0]] || !cell.every(Number.isFinite)))) throw Error('动画数据或内嵌位图格式不正确');
        const parsed = win.core.loader._loadAnimate(text);
        if (!parsed) throw Error('动画解析失败');
        await Promise.all(parsed.images.map(image => image?.decode()));
        return () => { win.core.material.animates[key] = parsed; };
    }

    async function sound(engine, key, bytes) {
        const ctx = engine.musicStatus.audioContext;
        if (!ctx || ctx.state === 'closed') reopen('音效解码器不可用');
        // decodeAudioData 会接管输入缓冲区，不能把同一份内存交给试玩再次解码。
        const decoded = await ctx.decodeAudioData(bytes.slice().buffer);
        return () => { engine.material.sounds[key] = decoded; };
    }

    async function music(win, key, source) {
        if (win.main.bgmRemote) reopen('远程音乐不支持本地替换');
        const engine = win.core, track = engine.material.bgms[key];
        if (!track || track.autoplay || !track.paused) reopen('背景音乐正在使用，已保留原音轨');
        await new Promise((resolve, reject) => {
            const probe = new win.Audio();
            probe.preload = 'metadata';
            probe.onloadedmetadata = resolve;
            probe.onerror = () => reject(Error('背景音乐无法解码'));
            probe.src = source;
        });
        return () => {
            if (track !== engine.material.bgms[key] || track.autoplay || !track.paused)
                reopen('背景音乐正在使用，已保留原音轨');
            track.src = source;
            const state = engine.musicStatus;
            state.cachedBgms = state.cachedBgms.filter(name => name !== key);
        };
    }

    return async function reload(path, info = {}) {
        if (busy?.(path)) return false;
        if (info.kind === 'delete') reopen('资源已删除，暂时保留原素材');
        const item = resource(path), {kind, key, type} = item;
        const bytes = await read(path, info);
        if (!bytes.length) throw Error('资源文件为空');
        const blob = new Blob([bytes], {type:type || 'application/json'});
        let prepare;
        if (kind === 'animates') {
            const text = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
            prepare = win => animation(win, key, text);
        } else if (kind === 'sounds') {
            prepare = win => sound(win.core, key, bytes);
        } else {
            const src = await dataUrl(blob);
            prepare = win => kind === 'bgms' ? music(win, key, src) : picture(win, item, src);
        }
        const commit = await prepare(window);
        if (busy?.(path) || info.current?.() === false) return false;
        commit();
        if (local) local.session.changed(path, blob);
        play.projectChanged({path, redraw:!item.audio && kind !== 'animates', async apply(win, signal) {
            const publish = await prepare(win);
            return () => {
                if (signal?.aborted) return;
                publish();
                if (local) win.fs?.resourceChanged?.(path, blob);
            };
        }});
        if (!item.audio && kind !== 'animates') refresh(item);
        return true;
    };
}
