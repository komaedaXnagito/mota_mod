const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {inflateRawSync, crc32} = require('node:zlib');

const source = fs.readFileSync(require.resolve('../editor_zip.js'), 'utf8');
function builder(compressor) {
    const context = {Blob, Response, TextEncoder, CompressionStream: compressor};
    vm.runInNewContext(source, context);
    return context.createWorkshopZip;
}

const files = new Map([
    ['editor-modern.html', Buffer.from('<p>魔塔工坊</p>'.repeat(2000))],
    ['新版编辑器/安装说明.txt', Buffer.from('123456789')],
    ['assets/图标.bin', Uint8Array.of(100, 0, 128, 255, 4, 100).subarray(1, 5)],
    ['empty.js', new Uint8Array()]
]);

// 从 ZIP 尾部的目录定位每一项，校验两个文件头并用 Node 的 zlib 独立解压。
async function verify(blob, expected) {
    assert.equal(blob.type, 'application/zip');
    const zip = Buffer.from(await blob.arrayBuffer());
    const end = zip.length - 22;
    assert.equal(zip.readUInt32LE(end), 0x06054b50);
    assert.equal(zip.readUInt16LE(end + 8), expected.size);
    assert.equal(zip.readUInt16LE(end + 10), expected.size);
    let pos = zip.readUInt32LE(end + 16);
    assert.equal(pos + zip.readUInt32LE(end + 12), end);
    const methods = [];
    for (const [name, bytes] of expected) {
        assert.equal(zip.readUInt32LE(pos), 0x02014b50);
        assert.equal(zip.readUInt16LE(pos + 8), 0x0800);
        const local = zip.readUInt32LE(pos + 42);
        assert.equal(zip.readUInt32LE(local), 0x04034b50);
        assert.deepEqual(zip.subarray(local + 4, local + 30), zip.subarray(pos + 6, pos + 32));
        const method = zip.readUInt16LE(pos + 10);
        const nameLength = zip.readUInt16LE(pos + 28);
        const dataStart = local + 30 + nameLength;
        assert.equal(zip.toString('utf8', pos + 46, pos + 46 + nameLength), name);
        assert.equal(zip.toString('utf8', local + 30, dataStart), name);
        const packed = zip.subarray(dataStart, dataStart + zip.readUInt32LE(pos + 20));
        const plain = method === 8 ? inflateRawSync(packed) : packed;
        assert.equal(zip.readUInt32LE(pos + 24), plain.length);
        assert.equal(zip.readUInt32LE(pos + 16), crc32(plain));
        assert.deepEqual(plain, Buffer.from(bytes));
        methods.push(method);
        pos += 46 + nameLength;
    }
    assert.equal(pos, end);
    return methods;
}

test('ZIP 用原始 deflate 压缩文本，支持中文路径、二进制切片、空文件和打包进度', async () => {
    const progress = [];
    const blob = await builder(CompressionStream)(files, (done, total) => progress.push([done, total]));
    assert.deepEqual(await verify(blob, files), [8, 0, 0, 0]);
    assert.deepEqual(progress, [[1, 4], [2, 4], [3, 4], [4, 4]]);
});

test('浏览器没有压缩接口或不支持 deflate-raw 时仍可解压所有内容', async () => {
    class UnsupportedStream { constructor() { throw new TypeError('Unsupported format'); } }
    for (const compressor of [undefined, UnsupportedStream]) {
        const blob = await builder(compressor)(files);
        assert.deepEqual(await verify(blob, files), [0, 0, 0, 0]);
    }
});

test('空包可读，拒绝无效内容和越界或过长的路径', async () => {
    const createZip = builder();
    const empty = new Map();
    assert.deepEqual(await verify(await createZip(empty), empty), []);
    await assert.rejects(createZip(new Map([['x.txt', '中文']])), /字节数组/);
    for (const path of ['/root', '../escape', 'dir/../file', 'C:\\file', 'x\0y', '魔'.repeat(22000)])
        await assert.rejects(createZip(new Map([[path, new Uint8Array()]])), /ZIP/);
});
