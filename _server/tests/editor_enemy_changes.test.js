const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({});
context.window = context;
for (const file of ['editor_item_changes', 'editor_enemy_changes']) {
    vm.runInContext(fs.readFileSync(require.resolve('../' + file + '.js'), 'utf8'), context);
}
const create = (enemies, schema = {}, statuses) => context.createEnemyChanges(enemies, schema, {}, statuses);

test('多朝向怪物按朝下图块调整一次，预览不改原表', () => {
    const source = {
        left: {atk: 5, faceIds: {down: 'down'}},
        down: {atk: 100, faceIds: {down: 'down'}},
        single: {atk: 20, faceIds: {down: 'missing'}}
    };
    const model = create(source);
    assert.deepEqual(Object.keys(model.items), ['down', 'single']);
    assert.deepEqual([...model.aliases.get('down')], ['left']);
    const [edit] = model.plan('down', model.items.down, 'atk', -10).changes;
    assert.equal(edit.after, 90);
    assert.equal(source.down.atk, 100);
    assert.equal(source.left.atk, 5);
});

test('特殊属性支持单个编号和数组，零与空数组算普通怪物', () => {
    const model = create({
        a: {special: 18}, b: {special: [18, 1]}, c: {special: 0}, d: {special: []}
    }, {special: {_checkboxSet: () => ({key: [18], prefix: ['领域']})}});
    const group = key => Object.keys(model.items).filter(id => model.matches(id, model.items[id], key));
    assert.deepEqual(group('normal'), ['c', 'd']);
    assert.deepEqual(group('special:18'), ['a', 'b']);
    assert.deepEqual(group('special:1'), ['b']);
    assert.equal(new Map(model.groups).get('special:18'), '领域');
});

test('只列出可编辑的数值字段，区分两种经验，跳过编号、开关、公式和缺失值', () => {
    const enemy = {hp: 15, exp: 5, experience: 9, special: 18, enabled: 1, extraId: 4,
        ratio: 0.8, def: 'core.values.def', money: null, afterBattle: []};
    const model = create({slime: enemy}, {enabled: {_type: 'checkbox'}});
    const fields = new Map(model.fields(model.items, 'all'));
    assert.deepEqual([...fields.keys()], ['hp', 'exp', 'experience', 'ratio']);
    const plan = (key, delta) => model.plan('slime', enemy, key, delta).changes;
    assert.equal(plan('exp', 10)[0].after, 15);
    assert.equal(plan('experience', 10)[0].after, 19);
    assert.equal(plan('ratio', -0.1)[0].after, 0.7);
    for (const key of ['special', 'enabled', 'extraId', 'def', 'money', 'atk', 'afterBattle'])
        assert.equal(plan(key, 10).length, 0);
    for (const delta of [NaN, Infinity, 0, Number.MAX_SAFE_INTEGER])
        assert.equal(plan('hp', delta).length, 0);
});

test('背包乱斗按怪物攻速和命中率校验，其他工程遵循各自的字段定义', () => {
    const monster = {hitRate: 0.8, attackInterval: 1.6, cleanse: 1, burn: 2};
    const model = create({monster}, {}, {burn: {name: '烧伤'}});
    const fields = new Map(model.fields(model.items, 'all'));
    assert.equal(fields.get('attackInterval'), '攻速（次/秒）');
    assert.equal(fields.get('burn'), '烧伤');
    assert.equal(fields.has('cleanse'), false);
    assert.equal(model.plan('monster', monster, 'hitRate', 0.3).changes.length, 0);
    assert.equal(model.plan('monster', monster, 'attackInterval', -1.6).changes.length, 0);
    assert.equal(model.plan('monster', monster, 'attackInterval', 0.1).changes[0].after, 1.7);
    assert.equal(create({monster}).plan('monster', monster, 'hitRate', 10).changes[0].after, 10.8);
});
