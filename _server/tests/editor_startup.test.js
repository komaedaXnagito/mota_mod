const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync(require.resolve('../editor_local.js'), 'utf8');
function detect(protocol, fetch, timers = {}) {
    const context = vm.createContext({
        location: {protocol}, fetch, AbortController, setTimeout, clearTimeout, ...timers
    });
    vm.runInContext(source, context);
    return context.hasWorkshopServer();
}

test('双击本地文件直接进入本地模式，不发起探测', async () => {
    let requested = false;
    assert.equal(await detect('file:', () => { requested = true; }), false);
    assert.equal(requested, false);
});

test('HTTP 和 HTTPS 通过只读的魔塔工程列表识别服务', async () => {
    for (const protocol of ['http:', 'https:']) {
        const requests = [];
        const server = await detect(protocol, async (path, options) => {
            requests.push([path, options.method, options.body]);
            return {ok: true, json: async () => ['maps.js', 'items.js', 'data.js']};
        });
        assert.deepEqual(requests, [['/listFile', 'POST', 'name=project']]);
        assert.equal(server, true);
    }
});

test('静态站点、接口错误和非魔塔目录均使用本地模式', async () => {
    for (const body of ['<html>OK</html>', 'null', '{"data.js":1,"maps.js":1}',
        '"data.js maps.js"', '[]', '["data.js"]', '["maps.js"]']) {
        assert.equal(await detect('https:', async () => ({ok: true, json: () => JSON.parse(body)})), false, body);
    }
    assert.equal(await detect('http:', async () => ({ok: false, json: () => ['maps.js', 'data.js']})), false);
    assert.equal(await detect('http:', async () => { throw Error('offline'); }), false);
});

test('两秒内未读完响应时终止请求并进入本地模式', async () => {
    let expire, delay;
    const pending = detect('http:', async (_, {signal}) => ({
        ok: true,
        json: () => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }), {setTimeout(fn, ms) { expire = fn; delay = ms; }});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(delay, 2000);
    expire();
    assert.equal(await pending, false);
});
