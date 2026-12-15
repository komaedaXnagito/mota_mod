const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const window = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../editor_item_changes.js'), 'utf8'), {window});
const {plan, matches} = window.workshopItemChanges;

function preview(item, delta, key='main', id='sword1') {
    const {changes} = plan(id, item, key, delta);
    return Object.fromEntries(changes.map(c => [c.path.join('.'), c.after]));
}

test('剑的拾取、装备按各自原值增减，保留附加脚本及其余属性', () => {
    const item = {
        cls:'items', itemEffect:"core.status.hero.atk += 50; core.setFlag('used', 50);",
        itemEffectTip:'攻击力增加50点', equip:{value:{atk:80,mdef:50}}
    };
    assert.deepEqual(preview(item,10), {
        itemEffect:"core.status.hero.atk += 60; core.setFlag('used', 50);",
        itemEffectTip:'攻击力增加60点','equip.value.atk':90
    });
    assert.equal(item.equip.value.atk,80);
    assert.deepEqual(preview(item,-10,'equip.value.atk'),{'equip.value.atk':70});
});

test('自定义 ID 的盾只改防御，识别无分号换行和负数提示', () => {
    const item = {
        name:'魔瞳盾',cls:'items',
        itemEffect:'core.status.hero.def += 5\ncore.status.hero.mdef += 500',
        itemEffectTip:'提升 5 点防御'
    };
    assert.ok(matches('I802',item,'shields'));
    assert.deepEqual(preview(item,-10,'main','I802'), {
        itemEffect:'core.status.hero.def -= 5\ncore.status.hero.mdef += 500',
        itemEffectTip:'降低 5 点防御'
    });
});

test('避开条件、动态公式、重复赋值与无关文本', () => {
    const inc='core.status.hero.atk += 10';
    for (const code of ['if (ok) '+inc, inc+' * ratio', inc+'\n + extra', inc+';'+inc, '// '+inc, '"'+inc+'"']) {
        assert.deepEqual(preview({cls:'items',itemEffect:code},10),{});
    }
    assert.equal(matches('I1',{name:'剑神凭证',cls:'tools'},'both'),false);
    assert.equal(matches('I2',{name:'铁剑',backpackWeaponId:'I2'},'both'),false);
});

test('同调背包上下限，检查上下限顺序与命中率范围', () => {
    const item = {weapon:{minAttack:2,maxAttack:3,hitRate:0.8}};
    assert.deepEqual(preview(item,10,'weapon.damage'),{'weapon.minAttack':12,'weapon.maxAttack':13});
    assert.deepEqual(preview(item,-10,'weapon.damage'),{});
    assert.deepEqual(preview(item,3,'weapon.minAttack'),{});
    assert.deepEqual(preview(item,-0.1,'weapon.hitRate'),{'weapon.hitRate':0.7});
    assert.deepEqual(preview(item,0.3,'weapon.hitRate'),{});
});
