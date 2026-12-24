const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const io = require('node:fs');
const script = io.readFileSync(require.resolve('../editor_floor_watch.js'), 'utf8');
const path = id => 'project/floors/' + id + '.js';
const tick = () => new Promise(resolve => setImmediate(resolve));

function project(options = {}) {
    const win = new EventTarget(), doc = new EventTarget(), timers = new Set();
    const p = {ids:['MT0'], current:'MT0', now:0, errors:[], changes:[], reads:[], win, doc, timers};
    const api = vm.createContext({
        window:win, document:doc, TextDecoder, atob, Date:{now:() => p.now},
        setTimeout, setInterval(cb) { timers.add(cb); return cb; }, clearInterval(cb) { timers.delete(cb); }
    });
    vm.runInContext(script, api);
    p.disk = new Map([[path('MT0'), '第一层\r\n']]);
    p.fs = {
        readFile(name, encoding, done) {
            assert.equal(encoding, 'base64');
            p.reads.push(name);
            if (!p.disk.has(name)) return done('文件不存在');
            done(null, Buffer.from(p.disk.get(name)).toString('base64'));
        }
    };
    p.watch = api.createWorkshopFloorWatcher({
        fs:p.fs, getFloorIds:() => p.ids, getCurrentId:() => p.current,
        onChange:(id, text) => { p.changes.push([id, text]); },
        onError:(id, error) => p.errors.push([id, error.message]),
        settle:0, ...options
    });
    return p;
}

test('服务模式首次交付磁盘正文，中文和换行不变，以后只报告变动', async () => {
    const p = project();
    await p.watch.scan();
    await p.watch.scan();
    p.disk.set(path('MT0'), '第二层');
    await p.watch.scan();
    assert.deepEqual(p.changes, [['MT0', '第一层\r\n'], ['MT0', '第二层']]);
    assert.deepEqual(p.errors, []);
});

test('本地模式优先比较时间和大小，定期复查同时间戳的等长改写', async () => {
    const p = project({local:{}});
    let stamp = 1, text = '一', reads = 0;
    p.fs.getFile = async name => {
        assert.equal(name, path('MT0'));
        const file = new File([text], name, {lastModified:stamp});
        return {lastModified:file.lastModified, size:file.size, arrayBuffer() { reads++; return file.arrayBuffer(); }};
    };
    await p.watch.scan();
    await p.watch.scan();
    assert.equal(reads, 1);
    text = '二';
    stamp++;
    await p.watch.scan();
    text = '三三';
    await p.watch.scan();
    text = '四四';
    p.now += 10001;
    await p.watch.scan();
    assert.deepEqual(p.changes.map(x => x[1]), ['一', '二', '三三', '四四']);
    assert.equal(p.reads.length, 0);
});

test('每轮优先检查编辑层和试玩层，限量轮转其余层，随楼层列表变动', async () => {
    const p = project({getPriorityIds:() => ['MT2','MT2','removed'], batchSize:2});
    p.ids = ['MT0','MT1','MT2','MT3','MT4','MT5'];
    p.current = 'MT4';
    for (const id of p.ids) p.disk.set(path(id), id);
    await p.watch.scan();
    await p.watch.scan();
    assert.deepEqual(p.reads, ['MT4','MT2','MT0','MT1','MT4','MT2','MT3','MT5'].map(path));
    assert.deepEqual(p.changes.map(x => x[0]), ['MT4','MT2','MT0','MT1','MT3','MT5']);
    p.ids = ['MT2'];
    await p.watch.scan();
    p.ids.push('MT4');
    await p.watch.scan();
    assert.deepEqual(p.changes.at(-1), ['MT4','MT4']);
    assert.equal(p.changes.length, 7);
});

test('等待异步回调，返回 false 重试，用户又撤回外部改动时照常通知', async () => {
    const seen = [];
    const p = project({onChange:async (id, text) => { await tick(); seen.push(text); return text !== 'B'; }});
    for (const text of ['A', 'B', 'B', 'A', 'A']) {
        p.disk.set(path('MT0'), text);
        await p.watch.scan();
    }
    assert.deepEqual(seen, ['A','B','B','A']);
});

test('本地延迟应用时复用已确认的快照，重试前仍检查文件是否更新', async () => {
    const seen = [];
    const p = project({local:true, settle:1, onChange(id, value) { seen.push(value); return seen.length > 2; }});
    let reads = 0, stamp = 1;
    p.fs.getFile = async () => ({
        lastModified:stamp, size:1, arrayBuffer() { reads++; return Buffer.from(String(stamp)); }
    });
    await p.watch.scan();
    await p.watch.scan();
    assert.equal(reads, 2);
    stamp++;
    await p.watch.scan();
    assert.deepEqual(seen, ['1','1','2']);
});

test('文件删除、清空或编码错误只提示一次，恢复同内容也需重新交付', async () => {
    const p = project(), name = path('MT0'), initial = p.disk.get(name);
    await p.watch.scan();
    for (const invalid of [null, '', Buffer.from([255])]) {
        if (invalid === null) p.disk.delete(name);
        else p.disk.set(name, invalid);
        await p.watch.scan();
        await p.watch.scan();
        p.disk.set(name, initial);
        await p.watch.scan();
    }
    assert.equal(p.errors.length, 3);
    assert.equal(p.changes.length, 4);
    assert.ok(p.changes.every(x => x[1] === initial));
});

test('两次读取不一致不交付半次写入，等稳定后再同步', async () => {
    const p = project({settle:1});
    const first = p.watch.scan();
    await Promise.resolve();
    p.disk.set(path('MT0'), '完整内容');
    await first;
    assert.deepEqual(p.changes, []);
    await p.watch.scan();
    await p.watch.scan();
    assert.deepEqual(p.changes, [['MT0','完整内容']]);
    assert.equal(p.reads.length, 5);
});

test('先移走原文件再替换的短暂空档不误报删除', async () => {
    const p = project({settle:1});
    p.disk.clear();
    const first = p.watch.scan();
    await Promise.resolve();
    p.disk.set(path('MT0'), '新内容');
    await first;
    await p.watch.scan();
    assert.deepEqual(p.changes, [['MT0','新内容']]);
    assert.deepEqual(p.errors, []);
});

test('保存结束、移除楼层或停止监测时，忽略旧的在途读取，合并内容会重新检查', async () => {
    const p = project();
    await p.watch.scan();
    const read = p.fs.readFile;
    let finish;
    p.fs.readFile = (file, encoding, done) => { finish = () => done(null, Buffer.from('旧请求').toString('base64')); };
    for (const cancel of [() => p.watch.invalidate('MT0'), () => { p.ids = []; }, p.watch.stop]) {
        const task = p.watch.scan();
        await tick();
        cancel();
        finish();
        await task;
        p.ids = ['MT0'];
    }
    p.fs.readFile = read;
    await p.watch.start();
    p.watch.invalidate('MT0');
    await p.watch.scan();
    assert.deepEqual(p.changes.map(x => x[1]), Array(3).fill('第一层\r\n'));
});

test('隐藏时暂停，回到前台立即扫描，合并重复请求并在停止后解绑', async () => {
    const p = project();
    await p.watch.start();
    await p.watch.start();
    assert.equal(p.timers.size, 1);
    p.doc.hidden = true;
    for (const poll of p.timers) await poll();
    assert.equal(p.reads.length, 1);
    p.doc.hidden = false;
    p.doc.dispatchEvent(new Event('visibilitychange'));
    p.win.dispatchEvent(new Event('focus'));
    await tick();
    assert.equal(p.reads.length, 2);
    p.win.dispatchEvent(new Event('focus'));
    await tick();
    assert.equal(p.reads.length, 3);
    p.watch.stop();
    assert.equal(p.timers.size, 0);
    p.doc.dispatchEvent(new Event('visibilitychange'));
    p.win.dispatchEvent(new Event('focus'));
    await tick();
    assert.equal(p.reads.length, 3);
});
