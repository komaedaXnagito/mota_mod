const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const context = vm.createContext({Blob, atob, btoa, console});
vm.runInContext(fs.readFileSync(require.resolve('../editor_local_fs.js'), 'utf8'), context);

// 内存中的文件句柄复现 Windows 的大小写规则，数据只在 close 后生效。
class FileHandle {
    kind = 'file';
    data = new Blob();
    async getFile() { return this.data; }
    async isSameEntry(other) { return this === other; }
    async createWritable() {
        let pending;
        return {
            write: async blob => {
                pending = blob;
                if (this.denied) throw new DOMException('测试拒绝写入', 'NotAllowedError');
            },
            close: async () => { this.data = pending; },
            abort: async () => { this.aborted = true; }
        };
    }
}

class Directory {
    kind = 'directory';
    entries = new Map();
    get(name, options, Type) {
        const key = name.toLowerCase();
        if (!this.entries.has(key) && options?.create)
            this.entries.set(key, Object.assign(new Type(), {name}));
        const entry = this.entries.get(key);
        if (!entry) throw new DOMException(name, 'NotFoundError');
        if (!(entry instanceof Type)) throw new DOMException(name, 'TypeMismatchError');
        return entry;
    }
    async getFileHandle(name, options) { return this.get(name, options, FileHandle); }
    async getDirectoryHandle(name, options) { return this.get(name, options, Directory); }
    async *values() { yield* this.entries.values(); }
    async removeEntry(name, options) {
        const key = name.toLowerCase();
        if (!options.recursive && this.entries.get(key)?.entries?.size) throw Error('目录非空');
        if (!this.entries.delete(key)) throw new DOMException(name, 'NotFoundError');
    }
}

function fixture(onChange) {
    const root = new Directory();
    const local = context.createEditorLocalFS(root, onChange);
    const call = (action, ...args) => new Promise((resolve, reject) => {
        local[action](...args, (err, result) => err ? reject(Error(err)) : resolve(result));
    });
    return {root, local, call};
}

test('递归建目录、只列文件、读取中文与大二进制、缺失存档返回空串', async () => {
    const {local, call} = fixture();
    await call('mkdir', './project/materials');
    const value = '原始样板 & 🎹';
    assert.equal(await call('writeFile', 'project/data.js', value, 'utf-8'), String(Buffer.byteLength(value)));
    assert.equal(await call('readFile', '.\\project\\data.js', 'utf-8'), value);
    assert.equal(await (await local.getFile('project/data.js')).text(), value);
    assert.deepEqual([...await call('readdir', './project/')], ['data.js']);
    const data = Buffer.alloc(200000, Buffer.from([255, 4, 0, 99])).toString('base64');
    const path = 'project/materials/怪物.png';
    await call('writeFile', path, data, 'base64');
    assert.equal(await call('readFile', path, 'base64'), data);
    assert.equal(await call('readFile', '_saves/missing', 'utf-8'), '');
    await assert.rejects(call('readFile', 'missing', 'utf-8'), /找不到/);
});

test('并发写入和随后读取按顺序完成，等待通知且失败不破坏前一个文件', async () => {
    const changes = [];
    const {root, call} = fixture(async (path, file) => {
        await new Promise(resolve => setImmediate(resolve));
        changes.push([path, await file.text()]);
    });
    const results = await Promise.all([
        call('writeFile', './a.js', 'one', 'utf-8'),
        call('writeFile', 'a.js', 'two', 'utf-8'),
        call('readFile', 'a.js', 'utf-8')
    ]);
    assert.deepEqual(results, ['3', '3', 'two']);
    assert.deepEqual(changes, [['a.js', 'one'], ['a.js', 'two']]);
    const file = await root.getFileHandle('a.js');
    file.denied = true;
    await assert.rejects(call('writeFile', 'a.js', 'failure', 'utf-8'), /a.js.*重新授权/);
    assert.equal(file.aborted, true);
    assert.equal(await call('readFile', 'a.js', 'utf-8'), 'two');
    assert.equal(changes.length, 2);
});

test('批量写入前校验全部路径和内容，拒绝根目录及越界', async () => {
    const {call, local} = fixture();
    for (const path of ['', '.', '/', '../x', 'a/../x', 'a\\..\\x', 'C:\\x', '/x', '\\\\host\\x']) {
        await assert.rejects(call('deleteFile', path), /路径/);
        await assert.rejects(local.getFile(path), /路径/);
    }
    await assert.rejects(call('writeMultiFiles', ['a.js', '../b.js'], ['eA==', 'eQ==']));
    await assert.rejects(call('writeMultiFiles', ['a.js', 'b.js'], ['eA==', '%']));
    await assert.rejects(call('writeMultiFiles', ['a.js'], []));
    assert.deepEqual([...await call('readdir', '.')], []);
    assert.equal(await call('writeMultiFiles', ['a.js', 'b.js'], ['eA==', 'eQ==']), '2');
    assert.equal(await call('readFile', 'a.js', 'utf8'), 'x');
    assert.equal(await call('readFile', 'b.js', 'utf8'), 'y');
});

test('同一文件移动不删除，目标写入失败保留源文件，成功后通知更新与删除', async () => {
    const changes = [];
    const {root, call} = fixture((path, file) => changes.push([path, file !== null]));
    await call('writeFile', 'a.js', 'abc', 'utf-8');
    await call('moveFile', './a.js', 'a.js');
    await call('moveFile', 'a.js', 'A.js');
    const target = await root.getFileHandle('b.js', {create: true});
    target.denied = true;
    await assert.rejects(call('moveFile', 'a.js', 'b.js'));
    assert.equal(await call('readFile', 'a.js', 'utf8'), 'abc');
    target.denied = false;
    await call('moveFile', 'a.js', 'b.js');
    assert.equal(await call('readFile', 'b.js', 'utf8'), 'abc');
    assert.deepEqual([...await call('readdir', '.')], ['b.js']);
    await call('deleteFile', 'b.js');
    assert.deepEqual(changes, [['a.js', true], ['b.js', true], ['a.js', false], ['b.js', false]]);
    assert.deepEqual([...await call('readdir', '.')], []);
});

test('存档扩展可以清空 _saves，其它非空目录不能递归删除', async () => {
    const {call} = fixture();
    await call('mkdir', '_saves');
    await call('writeFile', '_saves/.exported', '1', 'utf-8');
    await call('deleteFile', '_saves');
    await call('mkdir', '_saves');
    assert.deepEqual([...await call('readdir', '_saves')], []);
    await call('mkdir', 'project/floors');
    await assert.rejects(call('deleteFile', 'project'), /目录非空/);
    await call('writeFile', 'project/floors/MT0.js', 'data', 'utf-8');
});
