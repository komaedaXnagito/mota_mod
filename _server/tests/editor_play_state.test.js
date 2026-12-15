const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const read = path => fs.readFileSync(require.resolve(path), 'utf8');
const window = {};
vm.runInNewContext(read('../editor_play_state.js'), {window});
const play = window.workshopPlayState;

// 让游戏和调试器处在不同上下文，使用样板自己的属性、道具和毒衰咒实现。
const game = ['../../libs/control.js', '../../libs/items.js', '../../project/functions.js']
    .map(file => new vm.Script(read(file), {filename: file}));

function makeCore() {
    const frame = vm.createContext({main: {mode: 'play'}});
    game.forEach(script => script.runInContext(frame));
    const functions = frame[Object.keys(frame).find(k => k.startsWith('functions_'))];
    const hero = {
        hp: 300, atk: 40, def: 60, hpmax: -1, money: 0, exp: 0, statistics: {hp: 0},
        items: {tools: {}, constants: {}, equips: {}}, equipment: ['ring'], flags: {}
    };
    frame.core = Object.assign(Object.create(frame.control.prototype), frame.items.prototype, {
        status: {hero, played: true, floorId: 'MT1', thisMap: {ratio: 2}, heroStop: true},
        material: {items: {
            yellowKey: {cls: 'tools', name: '黄钥匙'}, book: {cls: 'constants'},
            ring: {cls: 'equips'}, potion: {cls: 'items', itemEffect: 'core.status.hero.hp += 10 * core.status.thisMap.ratio'},
            sword: {cls: 'items', itemEffect: 'core.setFlag("nowWeapon", "sword")'}
        }},
        values: {weakValue: 10}, controldata: functions.control,
        inArray: (list, id) => list.includes(id), playSound() {},
        refreshes: 0, updateStatusBar() { this.refreshes++; }
    });
    return frame.core;
}

test('移动、事件、动画或回放中禁止写入，结束后重新允许', () => {
    assert.equal(play.ready(null), false);
    for (const condition of [{played: false}, {gameOver: true}, {lockControl: true}, {event: {id: 'action'}},
        {heroMoving: 2}, {heroStop: false}, {replay: {animate: true}}, {replay: {replaying: true}}, {thisMap: null}]) {
        const core = makeCore();
        assert.equal(play.ready(core), true);
        Object.assign(core.status, condition);
        assert.equal(play.ready(core), false);
        assert.throws(() => play.setStat(core, 'atk', 50));
        assert.throws(() => play.setItem(core, 'yellowKey', 9));
        assert.throws(() => play.setFlag(core, '任务', true));
        assert.throws(() => play.setDebuff(core, 'poison', true));
        assert.equal(core.refreshes, 0);
    }
    const core = makeCore();
    core.hasAsync = () => true;
    assert.equal(play.ready(core), false);
    core.hasAsync = () => false;
    assert.equal(play.ready(core), true);
});

test('设置原始属性、区分增幅后数值并刷新状态栏，拒绝非法数值或结构改写', () => {
    const core = makeCore();
    core.setBuff('atk', 1.5);
    play.setStat(core, 'atk', '70');
    const attack = play.stats(core).find(x => x.id === 'atk');
    assert.equal(attack.value, 70);
    assert.equal(attack.effective, 105);
    assert.equal(attack.label, '攻击');
    for (const value of [0, -1, '', ' ', true, 0.5, NaN, Infinity, 2 ** 54, '1 + 2'])
        assert.throws(() => play.setStat(core, 'hp', value));
    for (const id of ['loc', 'flags', 'items', 'unknown', '__proto__'])
        assert.throws(() => play.setStat(core, id, 1));
    assert.equal(core.status.hero.hp, 300);
    assert.equal(core.refreshes, 1);
});

test('剧情产生无效数字时仍可查看和修正属性', () => {
    const core = makeCore();
    core.status.hero.exp = NaN;
    assert.ok(Number.isNaN(play.stats(core).find(x => x.id === 'exp').value));
    core.status.hero.exp = null;
    assert.equal(play.stats(core).find(x => x.id === 'exp').value,null);
    play.setStat(core, 'exp', '10');
    assert.equal(core.status.hero.exp, 10);
});

test('钥匙可增加或清空，永久道具限一件，修改背包不影响穿戴，拾取道具使用本层倍率', () => {
    const core = makeCore();
    const entry = id => play.items(core).find(item => item.id === id);
    play.setItem(core, 'yellowKey', '7');
    assert.equal(entry('yellowKey').count, 7);
    play.setItem(core, 'yellowKey', 0);
    assert.equal('yellowKey' in core.status.hero.items.tools, false);
    play.setItem(core, 'ring', 3);
    assert.equal(entry('ring').equipped, true);
    assert.equal(entry('ring').count, 3);
    play.setItem(core, 'book', 1);
    assert.equal(entry('book').count, 1);
    play.setItem(core, 'potion', 3);
    assert.equal(core.status.hero.hp, 360);
    assert.equal(core.status.hero.statistics.hp, 60);
    assert.equal(entry('potion').count, 0);
    play.setItem(core, 'sword', 1);
    assert.equal(entry('sword').equipped, true);
    for (const [id, count] of [['unknown', 1], ['constructor', 1], ['book', 2], ['ring', -1], ['potion', 101]])
        assert.throws(() => play.setItem(core, id, count));
    assert.equal(core.refreshes, 6);
});

test('衰弱按项目逻辑扣除与恢复固定数值或百分比，重复设置不累计', () => {
    const core = makeCore();
    for (const weak of [10, 0.25]) {
        core.values.weakValue = weak;
        play.setDebuff(core, 'weak', true);
        play.setDebuff(core, 'weak', true);
        assert.equal(core.getRealStatus('atk'), 30);
        assert.equal(core.getRealStatus('def'), weak === 10 ? 50 : 45);
        assert.equal(play.debuffs(core).find(x => x.id === 'weak').value, true);
        play.setDebuff(core, 'weak', false);
        assert.equal(core.getRealStatus('atk'), 40);
        assert.equal(core.getRealStatus('def'), 60);
    }
    assert.equal(core.refreshes, 4);
});

test('变量按字面值读写和删除，保护引擎内部数据、毒衰咒、复杂变量和原型', () => {
    const core = makeCore();
    core.status.hero.flags = {__visited__: {}, globalFlags: {}, nowWeapon: 'sword', 自定义列表: [1]};
    for (const id of ['weak', 'poison', 'curse', 'nowWeapon', 'globalFlags', '__visited__', '__seed__',
        '自定义列表', '__proto__', 'constructor', 'toString', 'prototype', 'MT1@0@0@A', 'flag:abc', 'a.b']) {
        assert.throws(() => play.setFlag(core, id, 1));
        assert.throws(() => play.removeFlag(core, id));
    }
    for (const value of [NaN, Infinity, null, {}, []]) assert.throws(() => play.setFlag(core, '任务', value));
    for (const value of [false, 0, 'core.status.hero.hp = 0']) {
        play.setFlag(core, '1区购买hp', value);
        assert.equal(play.flags(core).length, 1);
        assert.equal(play.flags(core)[0].value, value);
        assert.equal(core.status.hero.hp, 300);
    }
    play.removeFlag(core, '1区购买hp');
    assert.equal(play.flags(core).length, 0);
    assert.equal(core.refreshes, 4);
});
