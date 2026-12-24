const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const create = vm.runInNewContext(fs.readFileSync(require.resolve('../editor_play_project.js'), 'utf8')
    + '\ncreatePlayProjectSync', {AbortController});
function setup() {
    const reload = [], controller = new AbortController();
    const queue = create({signal:controller.signal, onReloadRequired:(...args) => reload.push(args)});
    const win = vm.runInNewContext(`var core = {
        data:{values:{redGem:1, blueGem:2, weakValue:10}, flags:{enableAddPoint:false}},
        values:{redGem:1, blueGem:7, weakValue:10}, flags:{enableAddPoint:false},
        status:{hero:{flags:{weak:true,globalFlags:{enableAddPoint:false}}},checkBlock:{cache:{damage:9}}}
    }; this;`);
    return {queue, win, game:win.core, controller, reload};
}

test('合并多次全塔数值通知，保留脚本覆盖，按原弱化值解除衰弱后才应用新值', () => {
    const {queue,win,game} = setup();
    const values = (before, after) => queue.enqueue({table:'data', before:{values:before}, after:{values:after}});
    values({redGem:1, weakValue:10}, {redGem:2, weakValue:12});
    values({redGem:2, blueGem:2}, {redGem:4, blueGem:3});
    queue.enqueue({table:'data', before:{flags:{enableAddPoint:false}}, after:{flags:{enableAddPoint:true}}});
    assert.equal(game.values.redGem, 1);
    assert.equal(queue.apply(win).refresh, true);
    assert.equal(queue.error, undefined);
    assert.equal(game.values.redGem, 4);
    assert.equal(game.data.values.blueGem, 3);
    assert.equal(game.values.blueGem, 7);
    assert.equal(game.data.flags.enableAddPoint, true);
    assert.equal(game.flags.enableAddPoint, false);
    assert.equal(game.status.checkBlock.cache.damage, undefined);
    assert.equal(game.values.weakValue, 10);
    assert.match(queue.waiting,/衰弱/);
    values({weakValue:12}, {weakValue:35});
    queue.apply(win);
    assert.equal(game.values.weakValue, 10);
    game.status.hero.flags.weak = false;
    queue.apply(win);
    assert.equal(game.values.weakValue, 35);
    assert.equal(queue.pending, false);
});

test('刷新标题和版本显示，保留本局的存档版本及角色数据', () => {
    const {queue,win,game} = setup();
    game.dom = {logoLabel:{},versionLabel:{}};
    const before = {title:'旧标题',version:'v1'}, after = {title:'新标题',version:'v2'};
    game.firstData = {...before,hero:{hp:54}};
    game.data.firstData = {...before};
    queue.enqueue({table:'data',before:{firstData:before},after:{firstData:after}});
    queue.enqueue({table:'data',before:{values:{redGem:1}},after:{values:{redGem:4}}});
    queue.apply(win);
    assert.equal(queue.error,undefined);
    assert.equal(game.dom.logoLabel.textContent, after.title);
    assert.equal(game.dom.versionLabel.textContent, after.version);
    assert.equal(game.data.firstData.version, after.version);
    assert.equal(game.firstData.version, before.version);
    assert.equal(game.firstData.hero.hp,54);
});

test('同文件函数依序应用，解码中素材被新版本替代，暂停期间只准备不提交', async () => {
    const {queue,win} = setup();
    const actions = [];
    for (const id of [1,2]) queue.enqueue({path:'project/functions.js', apply:() => actions.push(id)});
    const path = 'project/images/a.png';
    let decode, old;
    queue.enqueue({path, apply(w,signal) {
        assert.equal(w,win);
        old = signal;
        return new Promise(resolve => decode = resolve);
    }});
    assert.equal(queue.apply(win).redraw, true);
    assert.match(queue.waiting,/a\.png/);
    queue.enqueue({path, async apply() {return () => actions.push(4);}});
    decode(() => actions.push(3));
    assert.equal(old.aborted,true);
    queue.apply(win);
    await Promise.resolve();
    assert.deepEqual(actions,[1,2]);
    assert.equal(queue.apply(win).redraw, true);
    assert.deepEqual(actions,[1,2,4]);
    assert.equal(queue.pending, false);
});

test('失败的素材独立报告重开；修复后清除，结束试玩不会提交过期解码结果', async () => {
    const {queue,win,reload,controller} = setup();
    const path = 'project/images/a.png';
    queue.enqueue({path, async apply() {throw Error('解码失败');}});
    queue.apply(win);
    await Promise.resolve();
    assert.deepEqual(reload, [[path,'解码失败']]);
    assert.match(queue.error,/重开/);
    queue.enqueue({path,apply() {}});
    queue.apply(win);
    assert.equal(queue.error, undefined);
    let committed = false;
    queue.enqueue({path,async apply() {return () => committed = true;}});
    queue.apply(win);
    controller.abort();
    await Promise.resolve();
    assert.equal(queue.apply(win).redraw,false);
    assert.equal(committed,false);
});

test('新版本已删除或损坏时，立即取消解码中和待提交的旧素材，其他资源、表和脚本继续', async () => {
    const {queue,win,reload} = setup();
    const path = 'project/images/a.png', applied = [];
    let finish;
    queue.enqueue({path, apply:() => new Promise(resolve => finish = resolve)});
    queue.apply(win);
    assert.equal(queue.cancel(path),true);
    finish(() => applied.push('旧图'));
    await Promise.resolve();
    queue.enqueue({path, async apply(){return () => applied.push('待提交');}});
    queue.apply(win);
    await Promise.resolve();
    assert.equal(queue.cancel(path),true);
    queue.enqueue({path:'project/images/b.png',apply:() => applied.push('其他素材')});
    queue.enqueue({path:'project/functions.js',apply:() => applied.push('脚本')});
    queue.enqueue({table:'data',before:{values:{redGem:1}},after:{values:{redGem:3}}});
    assert.equal(queue.cancel('project/functions.js'),false);
    assert.equal(queue.cancel('project/data.js'),false);
    queue.apply(win);
    assert.deepEqual(applied,['其他素材','脚本']);
    assert.equal(win.core.values.redGem,3);
    assert.deepEqual(reload,[]);
});
