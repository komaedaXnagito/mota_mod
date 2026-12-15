const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const io = require('node:fs');
const parser = require('../thirdparty/acorn8.js');

const file = 'project/items.js', floor = 'project/floors/MT0.js';
const source = (a=0, b=0) => 'var items = ' + JSON.stringify({a,b});
const grid = (a, b) => 'main.floors.MT0 = ' + JSON.stringify({map:[[a,b]]});
const b64 = value => Buffer.from(value).toString('base64');
const text = value => Buffer.from(value, 'base64').toString();
const scripts = ['editor_merge.js','editor_write_guard.js'].map(name =>
    io.readFileSync(require.resolve('../' + name), 'utf8')).join('\n');

// 不同页面有独立的队列与基线，只有文件和同源 Web Locks 共享。
function project() {
    const disk = new Map([[file, source()], [floor, grid(0,0)]]);
    let tail = Promise.resolve();
    const locks = {
        held:false, calls:0,
        request(name, run) {
            this.calls++;
            const operation = tail.then(async () => {
                this.held = true;
                try { return await run(); }
                finally { this.held = false; }
            });
            tail = operation.catch(() => {});
            return operation;
        }
    };
    return {disk, locks, reads:0, writes:0};
}

function page(project, options={}) {
    const {disk, locks} = project;
    const baselines = new Map(disk), errors = [], events = [], raw = [];
    const fs = {
        readFile(path, encoding, done) {
            assert.equal(encoding, 'base64');
            project.reads++;
            project.beforeRead?.(project.reads);
            const value = disk.get(path);
            setImmediate(() => value == null ? done('文件不存在') : done(null, b64(value)));
        },
        readdir(dir, done) {
            done(null, [...disk.keys()].filter(key => key.startsWith(dir + '/')).map(key => key.slice(dir.length + 1)));
        },
        writeFile(path, data, encoding, done) {
            raw.push({path, data, encoding});
            setImmediate(() => {
                if (project.failure) return done(project.failure);
                disk.set(path, encoding === 'base64' ? text(data) : data);
                done(null, ++project.writes);
            });
        },
        writeMultiFiles(paths, data, done) {
            paths.forEach((path, i) => disk.set(path, text(data[i])));
            done(null, ++project.writes);
        },
        whenIdle() { events.push('idle'); return Promise.resolve(); }
    };
    const api = vm.createContext({navigator:{locks}, console, TextEncoder, TextDecoder, atob, btoa});
    vm.runInContext(scripts, api);
    const guard = api.installWorkshopWriteGuard({
        fs, baselines, parser, onConflict:info => errors.push(info),
        onSaved:path => events.push('saved:' + path),
        onMerged:(path, info) => events.push('merged:' + path + ':' + info.text),
        ...options
    });
    const put = (path, data) => new Promise(resolve => fs.writeFile(path, b64(data), 'base64', (error, result) => {
        events.push('callback');
        resolve({error, result});
    }));
    const batch = pairs => new Promise(resolve =>
        fs.writeMultiFiles(pairs.map(([key]) => key), pairs.map(([,v]) => b64(v)), resolve));
    return {fs, guard, baselines, events, errors, raw, put, batch};
}

test('两页同时写不同字段，后续保存只以前一次本页内容为基线', async () => {
    const p = project(), a = page(p), b = page(p);
    const writes = [a.put(file, source(1)), b.put('./' + file, source(0,2)), b.put(file, source(0,3))];
    assert.equal(b.guard.busy, true);
    assert.deepEqual((await Promise.all(writes)).map(r => r.result), [1,2,3]);
    assert.equal(p.disk.get(file), source(1,3));
    assert.equal(b.baselines.get(file), source(0,3));
    assert.deepEqual(b.events.slice(0,3), ['saved:' + file, 'merged:' + file + ':' + source(1,2), 'callback']);
    assert.equal(b.guard.busy, false);
    assert.equal(p.locks.calls, 3);
});

test('单文件合并结果与磁盘一致时只更新基线和通知，仍需先检查磁盘', async () => {
    const p = project(), b = page(p);
    assert.deepEqual(await b.put(file, source()), {error:null, result:'0'});
    p.disk.set(file, source(2,3));
    assert.deepEqual(await b.put(file, source(2)), {error:null, result:'0'});
    assert.equal(p.reads, 2);
    assert.equal(p.writes, 0);
    assert.deepEqual(b.events, ['saved:' + file, 'callback', 'saved:' + file, 'merged:' + file + ':' + source(2,3), 'callback']);
    assert.equal(b.baselines.get(file), source(2));
    assert.equal((await b.put(file, source(4))).error, null);
    assert.equal(p.disk.get(file), source(4,3));
    assert.equal(p.writes, 1);
});

test('没有跨页锁时，跳过相同内容写入前也要复查文件', async () => {
    const p = project();
    p.locks = null;
    p.beforeRead = n => { if (n === 2) p.disk.set(file, source(7)); };
    const b = page(p);
    assert.match((await b.put(file, source())).error, /又有变化/);
    assert.equal(p.reads, 2);
    assert.equal(p.writes, 0);
    assert.equal(b.baselines.get(file), source());
});

test('同一格冲突只在锁外等待用户，确认后保留另一页未冲突的格子', async () => {
    const p = project(), a = page(p);
    const b = page(p, {resolveConflict:async info => {
        assert.equal(p.locks.held, false);
        assert.equal(b.guard.busy, true);
        assert.equal(info.details[0].disk, '1');
        assert.equal(info.details[0].local, '3');
        assert.equal(info.conflicts[0], 'map[0,0]');
        return true;
    }});
    await a.put(floor, grid(1,2));
    assert.equal((await b.put(floor, grid(3,0))).error, null);
    assert.equal(p.locks.calls, 3);
    assert.equal(p.disk.get(floor), grid(3,2));
    assert.equal(b.baselines.get(floor), grid(3,0));
});

test('对比期间另一页又改了文件，先前的确认失效', async () => {
    const p = project(), a = page(p);
    const b = page(p, {resolveConflict:async () => {
        assert.equal(p.locks.held, false);
        await a.put(file, source(1,4));
        return true;
    }});
    await a.put(file, source(1));
    assert.match((await b.put(file, source(2))).error, /又有变化/);
    assert.equal(p.disk.get(file), source(1,4));
    assert.equal(b.baselines.get(file), source());
    assert.equal(b.errors[0].kind, 'conflict');
});

test('拒绝冲突不写入，旧版回调提示转义 HTML，对比保留原值', async () => {
    const p = project(), name = 'a<b>&', code = value => 'var x = ' + JSON.stringify({[name]:value});
    p.disk.set(file, code(0));
    const b = page(p, {resolveConflict:async () => false});
    p.disk.set(file, code(1));
    const {error} = await b.put(file, code(2));
    assert.doesNotMatch(error, /[<>&]/);
    assert.equal(b.errors[0].conflicts[0], name);
    assert.equal(b.errors[0].message, error);
    assert.equal(p.writes, 0);
});

test('无锁及浏览器禁止申请锁时，写前再次检查最新文本', async () => {
    for (const locks of [null, {request() { throw new DOMException('denied','SecurityError'); }}]) {
        const p = project();
        p.locks = locks;
        p.beforeRead = n => { if (n === 2) p.disk.set(file, source(7)); };
        const b = page(p);
        assert.match((await b.put(file, source(0,1))).error, /又有变化/);
        assert.equal(b.guard.hasLocks, false);
        assert.equal(p.writes, 0);
        assert.equal((await b.put(file, source(0,1))).error, null);
        assert.equal(p.disk.get(file), source(7,1));
    }
});

test('已知文件无法读取、解析或写入时不推进基线，后续重试正常', async () => {
    const p = project(), b = page(p);
    p.disk.delete(file);
    assert.match((await b.put(file, source(1))).error, /不存在/);
    p.disk.set(file, 'var x = {');
    assert.match((await b.put(file, source(1))).error, /无法安全合并/);
    p.disk.set(file, source());
    p.failure = '磁盘已满';
    assert.match((await b.put(file, source(1))).error, /磁盘已满/);
    assert.equal(b.baselines.get(file), source());
    assert.ok(b.errors.every(info => info.kind === 'error'));
    p.failure = '';
    assert.equal((await b.put(file, source(2))).result, 1);
    assert.equal(b.baselines.get(file), source(2));
});

test('批量建层锁内复核同名文件，冲突整批不写，单独创建也不能覆盖', async () => {
    const p = project(), a = page(p), b = page(p);
    const first = 'project/floors/MT1.js', last = 'project/floors/MT2.js';
    const one = grid(0,1).replace('MT0','MT1'), two = grid(0,2).replace('MT0','MT2');
    const created = a.put(last, two);
    const err = await b.batch([[first,one], [last.replace('MT2','mt2'),two]]);
    assert.equal((await created).error, null);
    assert.match(err, /同名/);
    assert.equal(p.disk.has(first), false);
    assert.match((await b.put(last, two)).error, /同名/);
    assert.equal(b.baselines.has(last), false);
    assert.equal(await b.batch([[first,one]]), null);
    assert.equal(b.baselines.get(first), one);
});

test('资源直通，whenIdle 等待回调触发的连续保存，中文和特殊字符保持完整', async () => {
    const p = project(), b = page(p), config = '_server/config.json';
    b.fs.writeFile(config, '{}', 'utf-8', () => {});
    assert.deepEqual(b.raw[0], {path:config, data:'{}', encoding:'utf-8'});
    const title = '火焰&寒冰⚡';
    b.fs.writeFile(file, source(title), 'utf-8', () => b.put(file, source(title,2)));
    await b.fs.whenIdle();
    assert.equal(p.disk.get(file), source(title,2));
    assert.equal(b.events.at(-1), 'idle');
    assert.equal(b.guard.busy, false);
});
