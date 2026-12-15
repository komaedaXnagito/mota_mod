const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const runtime = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../editor_play_runtime.js'), 'utf8'), runtime);

test('设置和存档各自独立，重开后清空，兼容引擎的回调式读写', async () => {
    const settings = runtime.workshopPlayStorage({Array});
    const saves = runtime.workshopPlayStorage({Array}, true);
    settings.setItem('save1', 0);
    assert.equal(settings.getItem('save1'), '0');
    await new Promise((resolve, reject) => saves.setItem('save1', 'hp', err => err ? reject(err) : resolve()));
    assert.equal(await saves.getItem('save1'), 'hp');
    await saves.setItem('autoSave', 'atk');
    assert.deepEqual(await saves.keys(), ['save1', 'autoSave']);
    const items = [];
    await saves.iterate((value, key, i) => { items.push([key, value, i]); });
    assert.deepEqual(items, [['save1', 'hp', 1], ['autoSave', 'atk', 2]]);
    assert.equal(await runtime.workshopPlayStorage({Array}, true).getItem('save1'), null);
    await saves.removeItem('autoSave');
    assert.equal(await saves.length(), 1);
    await saves.clear();
    assert.equal(await saves.getItem('save1'), null);
    assert.equal(settings.getItem('save1'), '0');
});

function mockGame() {
    const core = {
        floors: {MT0:{width:13, height:13}},
        firstData:{
            floorId:'MT1', hero:{loc:{x:6, y:11, direction:'down'}},
            startText:[{type:'setText', background:'winskin.png'}, '开场对白']
        },
        status:{holdingKeys:[37], ctrlDown:true},
        data:{flags:{startUsingCanvas:true}}, flags:{startUsingCanvas:true},
        events:{}, control:{}, dom:{startPanel:{style:{display:'block'}}},
        clone:structuredClone,
        showStartAnimate() { assert.fail('意外显示标题'); }
    };
    return Object.assign(new EventTarget(), {core, main:{levelChoose:[{name:'Easy'}]}});
}

test('快速试玩在地图同步后启动，略过片头并保留文字样式，开始后还原原始起点', () => {
    const game = mockGame(), {core} = game;
    const original = core.firstData;
    const order = [];
    core.events.startGame = (hard, seed, route, done) => {
        order.push('start');
        assert.equal(hard, 'Easy');
        assert.equal(core.flags.startUsingCanvas, false);
        assert.equal(core.data.flags.startUsingCanvas, false);
        assert.deepEqual(core.firstData.startText, [original.startText[0]]);
        assert.equal(core.firstData.floorId, 'MT0');
        assert.deepEqual(core.firstData.hero.loc, {x:0, y:12, direction:'up'});
        core.hideStartAnimate(done);
    };
    runtime.workshopPlayReady(game, {floorId:'MT0', x:0, y:12, direction:'up'},
        () => order.push('prepare'), () => order.push('ready'));
    assert.deepEqual(order, ['prepare','start','ready']);
    assert.equal(core.firstData, original);
    assert.equal(core.flags.startUsingCanvas, true);
    assert.equal(core.data.flags.startUsingCanvas, true);
    assert.equal(core.dom.startPanel.style.display, 'none');
    game.dispatchEvent(new Event('blur'));
    assert.deepEqual(core.status.holdingKeys, []);
    assert.equal(core.status.ctrlDown, false);
});

test('难度有交互事件时，换层前就能操作游戏，换层后只恢复一次', () => {
    const game = mockGame();
    game.main.levelChoose[0].action = [{type:'choices'}];
    let finish, calls = 0;
    game.core.events.startGame = (hard, seed, route, done) => { finish = done; };
    runtime.workshopPlayReady(game, {floorId:'MT0', x:1, y:2}, null, () => calls++);
    assert.equal(calls, 1);
    finish();
    assert.equal(calls, 1);
    assert.equal(game.core.firstData.floorId, 'MT1');
});

test('从头玩保留标题和开场事件，非法起点不会启动游戏', () => {
    const game = mockGame(), order = [];
    game.core.showStartAnimate = () => order.push('title');
    runtime.workshopPlayReady(game, null, () => order.push('prepare'), () => order.push('ready'));
    assert.deepEqual(order, ['prepare','title','ready']);
    assert.equal(game.core.firstData.startText[1], '开场对白');
    for (const start of [{floorId:'MT404', x:2, y:2}, {floorId:'MT0', x:13, y:0}]) {
        assert.throws(() => runtime.workshopPlayReady(game, start), /起点不在地图内/);
    }
});
