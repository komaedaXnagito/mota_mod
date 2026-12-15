// 浏览器离线打包。每个文件独立压缩，只需在内存中保留当前文件和已完成的 ZIP 分片。
async function createWorkshopZip(files, onProgress) {
    'use strict';
    const encoder = new TextEncoder();
    const records = [], directory = [];
    const maxSize = 0xffffffff;
    if (files.size > 0xffff) throw Error('文件数超出 ZIP32 限制');

    const crcTable = new Uint32Array(256);
    for (let i = 0; i < crcTable.length; i++) {
        let c = i;
        for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
        crcTable[i] = c;
    }
    function crc32(bytes) {
        let c = 0xffffffff;
        for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 255];
        return (c ^ 0xffffffff) >>> 0;
    }

    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    let canCompress = typeof CompressionStream === 'function' && typeof Response === 'function';
    let offset = 0, directorySize = 0, done = 0;
    for (const [path, bytes] of files) {
        if (typeof path !== 'string' || /[\\:\0]/.test(path) || path.split('/').some(p => !p || p === '.' || p === '..'))
            throw Error('无效的 ZIP 文件路径：' + path);
        if (!ArrayBuffer.isView(bytes) || bytes.BYTES_PER_ELEMENT !== 1)
            throw Error('ZIP 文件内容应为字节数组：' + path);
        const name = encoder.encode(path);
        if (name.length > 0xffff || bytes.length > maxSize) throw Error('文件超出 ZIP32 限制：' + path);

        let body = bytes;
        if (canCompress && bytes.length) {
            try {
                const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
                const packed = new Uint8Array(await new Response(stream).arrayBuffer());
                if (packed.length < bytes.length) body = packed;
            } catch {
                // 部分浏览器仅支持带 zlib 头的 deflate，ZIP 不能直接使用这种格式。
                canCompress = false;
            }
        }

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true);
        local.setUint16(6, 0x0800, true); // UTF-8 文件名
        local.setUint16(8, body === bytes ? 0 : 8, true);
        local.setUint16(10, time, true);
        local.setUint16(12, date, true);
        local.setUint32(14, crc32(bytes), true);
        local.setUint32(18, body.length, true);
        local.setUint32(22, bytes.length, true);
        local.setUint16(26, name.length, true);
        records.push(local, name, body);

        const entry = new DataView(new ArrayBuffer(46));
        entry.setUint32(0, 0x02014b50, true);
        entry.setUint16(4, 20, true);
        // 从解压所需版本到扩展字段长度，两种文件头的字段完全相同。
        new Uint8Array(entry.buffer, 6).set(new Uint8Array(local.buffer, 4));
        entry.setUint32(42, offset, true);
        directory.push(entry, name);
        offset += local.byteLength + name.length + body.length;
        directorySize += entry.byteLength + name.length;
        if (offset + directorySize + 22 > maxSize) throw Error('压缩包超出 ZIP32 限制');
        done++;
        onProgress?.(done, files.size);
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.size, true);
    end.setUint16(10, files.size, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...records, ...directory, end], {type: 'application/zip'});
}
