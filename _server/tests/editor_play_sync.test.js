const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const api = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../editor_play.js'), 'utf8'), api);
const floor = 'project/floors/MT1.js';
function session() {
    return {
        game:{status:{played:true, floorId:'MT1', event:{}}, isMoving:()=>false},
        actions:[], pending:false, saving:new Map(), saveErrors:new Map()
    };
}

test('等待移动、事件、动画、调试队列或恢复自动同步期间保持待同步', () => {
    const s = session(), status = s.game.status;
    const view = (auto=true) => api.describePlaySync(s, auto);
    assert.equal(view()[0], 'ok');
    assert.equal(view(false)[0], 'ok');
    s.pending = true;
    assert.equal(view()[0], 'pending');
    assert.match(view(false)[2], /暂停/);
    status.event.id = 'action';
    assert.match(view()[2], /事件/);
    status.event.id = null;
    s.game.isMoving = () => true;
    assert.match(view()[2], /移动/);
    s.game.isMoving = () => false;
    s.game.hasAsync = () => true;
    assert.match(view()[2], /动画/);
    s.game.hasAsync = () => false;
    s.pending = false;
    s.actions.push({});
    assert.equal(view()[0], 'pending');
    assert.match(view()[2], /1 项调试操作/);
    s.actions.pop();
    assert.equal(view()[0], 'ok');
    s.syncError = '请重开试玩';
    assert.equal(view()[0], 'error');
});

test('从事件开始写入到地图应用完成，保存成功不能提前报已同步', () => {
    const s = session(), states = [];
    let finish;
    const adapter = {writeFile(path, data, encoding, done) { finish = done; }};
    api.watchPlayWrites(adapter, () => s, current => states.push(api.describePlaySync(current,true)));
    adapter.writeFile(floor, '', 'base64', (err,result) => {
        assert.equal(err,null);
        assert.equal(result, 123);
        s.pending = true;
    });
    assert.match(states[0][2],/保存/);
    finish(null,123);
    assert.equal(states[1][0], 'pending');
    s.pending = false;
    assert.equal(api.describePlaySync(s,true)[0], 'ok');
});

test('某层尺寸待重开时，其他层的修改仍显示等待原因和同步进度', () => {
    const s = session();
    s.resizeError = Error('MT2 的尺寸已变化，请重新开始试玩');
    assert.equal(api.describePlaySync(s,true)[0], 'error');
    s.pending = true;
    assert.match(api.describePlaySync(s,false)[2], /暂停/);
    s.game.status.event.id = 'action';
    assert.match(api.describePlaySync(s,true)[2], /事件/);
    s.pending = false;
    assert.match(api.describePlaySync(s,true)[2], /MT2/);
});

test('无关写入、过期回调和旧试玩会话不改变提示，保存失败需由同一文件重试', () => {
    let current = session();
    const callbacks = [];
    const adapter = {writeFile(path,data,encoding,done) {callbacks.push(done)}};
    const send = path => adapter.writeFile(path, '', 'base64', () => {});
    api.watchPlayWrites(adapter, () => current, () => {});
    const state = () => api.describePlaySync(current,true)[0];
    send('_server/config.json');
    assert.equal(state(),'ok');
    send(floor);
    send(floor);
    callbacks[1]('旧请求失败');
    assert.equal(state(),'pending');
    callbacks[2]('写入失败');
    assert.equal(state(),'error');
    send('project/enemys.js');
    callbacks[3](null);
    assert.equal(state(),'error');
    send(floor);
    assert.equal(state(),'pending');
    callbacks[4](null);
    assert.equal(state(),'ok');
    send(floor);
    current = session();
    callbacks[5]('旧会话');
    assert.equal(state(),'ok');
});
