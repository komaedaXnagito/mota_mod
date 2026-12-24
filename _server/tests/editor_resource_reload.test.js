const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync(require.resolve('../editor_resource_reload.js'), 'utf8');
const bytes = new Uint8Array([1, 2, 3]);

function fixture(local = true) {
    const changes = [], refreshed = [], cached = [], calls = [];
    function runtime(name) {
        class Image {
            constructor() { this.width = 32; this.height = 64; this.src = 'old'; }
            setAttribute(key, value) { this[key] = value; }
            async decode() { if (this.src.includes('bad')) throw Error('decode'); }
        }
        class Audio {
            set src(value) { queueMicrotask(() => this.onloadedmetadata()); }
            play() { assert.fail('不能播放音乐'); }
        }
        const hero = new Image(), track = {src:'original', paused:true, volume:0.37};
        const images = {items:new Image(), airwall:new Image(), hero, images:{'hero.png':hero,'cut.png':new Image()},
            tilesets:{'t.png':new Image()}, autotile:{a:new Image()}};
        const core = {
            images:['hero.png','cut.png'], icons:{icons:{}}, materials:['items'], tilesets:['t.png'], sounds:['step.ogg'],
            bgms:['theme.mp3'], animates:['hand'], animateFrame:{weather:{}}, status:{floorId:'MT0'},
            material:{images, icons:{autotile:{a:0}, hero:{}}, animates:{}, sounds:{}, bgms:{'theme.mp3':track}},
            statusBar:{icons:{name:'hero.png'}}, control:{updateHeroIcon:id=>calls.push(name+id)},
            loader:{_loadAnimate(text) { calls.push('parse');return {images:[],frames:JSON.parse(text).frames}; }},
            musicStatus:{cachedBgms:['other','theme.mp3'], audioContext:{async decodeAudioData(buffer) {
                const owned = structuredClone(buffer, {transfer:[buffer]});
                return {name,size:owned.byteLength};
            }}},
            splitImage:()=>[new Image(),new Image()], getMappedName:id=>id,
            generateGroundPattern:id=>calls.push(name+id), maps:{_makeAutotileEdges:()=>calls.push('edges')}
        };
        return {core, Image, Audio, main:{splitImages:[{name:'cut.png',width:32,height:32,prefix:'p_'}]},
            fs:{resourceChanged:path=>cached.push(name+path)}};
    }
    const win = runtime('e'), game = runtime('g');
    const editor = {
        fs:{readFile(path, type, cb) { assert.equal(type,'base64');cb(null,'AQID'); }},
        mode:{appendPic:{imageName:'items', index:2,selectPos:[1,2]}}, uivalues:{ratio:1},
        dom:{appendSprite:{width:32,height:96,style:{}},appendSpriteCtx:{
            getImageData:()=>42,drawImage(){},putImageData(data) { assert.equal(data,42);calls.push('draft'); }
        }},
        drawInitData() { calls.push('palette'); }
    };
    class FileReader {
        async readAsDataURL(blob) {this.result='test:'+await blob.text();this.onload();}
    }
    const document = {getElementById:()=>({replaceChildren(){}})};
    const create = vm.runInNewContext(script+'\ncreateWorkshopResourceReload',
        {window:win,core:win.core,editor,document,atob,Blob,TextDecoder,FileReader});
    const hooks = {local:local && {session:{changed:path=>cached.push('e'+path)}},
        play:{projectChanged:job=>changes.push(job)}, refresh:item=>refreshed.push(item), busy:()=>false};
    return {win,game,editor,calls,changes,cached,refreshed,create,hooks,reload:create(hooks)};
}

test('同名图集先解码再发布，追加草稿与本局试玩分离，两个窗口各自更新文件索引', async () => {
    const {win,game,editor,calls,changes,cached,refreshed,reload} = fixture();
    const path = 'project/materials/items.png';
    await reload(path, {file:new Blob(['changed'])});
    assert.equal(win.core.material.images.items.src,'test:changed');
    assert.equal(editor.mode.appendPic.index,2);
    assert.deepEqual(editor.mode.appendPic.selectPos,[1,2]);
    assert.equal(editor.mode.appendPic.toImg,win.core.material.images.items);
    assert.deepEqual(calls,['eMT0','draft','palette']);
    assert.equal(refreshed[0].key,'items');
    const commit = await changes[0].apply(game);
    assert.equal(game.core.material.images.items.src,'old');
    commit();
    assert.equal(game.core.material.images.items.src,'test:changed');
    assert.notEqual(win.core.material.images.items,game.core.material.images.items);
    assert.deepEqual(cached,['e'+path,'g'+path]);
    assert.equal(calls.at(-1),'gMT0');
});

test('服务读取和解码中途开始编辑时延后，坏文件、删除、图块编号变化不覆盖原素材', async () => {
    const {win,create,hooks,reload,changes,cached} = fixture(false);
    let checked = 0;
    const postponed = create({...hooks,busy:()=>++checked>1});
    const path = 'project/materials/items.png';
    assert.equal(await postponed(path),false);
    await assert.rejects(reload(path,{file:new Blob(['bad'])}),/decode/);
    await assert.rejects(reload(path,{kind:'delete'}),/保留原素材/);
    await assert.rejects(reload('project/images/new.png',{bytes}),/未注册/);
    win.core.material.images.tilesets['t.png'].width = 96;
    await assert.rejects(reload('project/tilesets/t.png',{bytes}),/图块编号/);
    assert.equal(win.core.material.images.items.src,'old');
    assert.equal(changes.length + cached.length,0);
    assert.equal(await reload(path),true);
});

test('更新勇士和切片引用，取消的试玩任务不得提交', async () => {
    const {win,game,reload,changes,calls} = fixture();
    await reload('project/images/hero.png',{bytes});
    const images = win.core.material.images;
    assert.equal(images.hero,images.images['hero.png']);
    assert.ok(calls.includes('ehero.png'));
    const commit = await changes[0].apply(game,{aborted:true});
    commit();
    assert.equal(game.core.material.images.hero.src,'old');
    await reload('project/images/cut.png',{bytes});
    assert.ok(images.images['p_0.png'] && images.images['p_1.png']);
});

test('动画禁止外链，坏帧不进入引擎，合法数据按原引擎格式解析', async () => {
    const {win,calls,reload} = fixture();
    const data = {ratio:2,frame_max:1,frames:[[[0,0,0,100,255]]],bitmaps:['https://example.invalid/file.png']};
    const load = () => reload('project/animates/hand.animate',{file:new Blob([JSON.stringify(data)])});
    await assert.rejects(load(),/格式/);
    assert.deepEqual(calls,[]);
    data.bitmaps[0] = 'data:image/png;base64,AA==';
    await load();
    assert.deepEqual(win.core.material.animates.hand.frames,data.frames);
    data.frames[0][0][0]=2;
    await assert.rejects(load(),/格式/);
    assert.deepEqual(calls,['parse']);
});

test('音效独立解码，音乐不播放、不改音量，使用中的音轨不替换', async () => {
    const {win,game,reload,changes} = fixture();
    await reload('project/sounds/step.ogg',{bytes});
    const commit = await changes[0].apply(game);
    commit();
    assert.deepEqual(win.core.material.sounds['step.ogg'],{name:'e',size:3});
    assert.deepEqual(game.core.material.sounds['step.ogg'],{name:'g',size:3});
    const path = 'project/bgms/theme.mp3', track = win.core.material.bgms['theme.mp3'];
    track.paused = false;
    await assert.rejects(reload(path,{bytes}),/原音轨/);
    assert.equal(track.src,'original');
    track.paused = true;
    await reload(path,{bytes});
    assert.equal(track.volume,0.37);
    assert.notEqual(track.src,'original');
    assert.deepEqual(win.core.musicStatus.cachedBgms,['other']);
    assert.equal(changes[1].redraw,false);
    const apply = await changes[1].apply(game);
    game.core.material.bgms['theme.mp3'].paused = false;
    assert.throws(apply,/原音轨/);
    assert.equal(game.core.material.bgms['theme.mp3'].src,'original');
    win.main.bgmRemote = true;
    await assert.rejects(reload(path,{bytes}),/远程/);
});
