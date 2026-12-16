// 与 fs.js 的回调约定一致。所有路径都相对于用户亲自选定的工程目录。
function createEditorLocalFS(root, onChange, resolveFile) {
    'use strict';

    function normalize(path, allowRoot = false) {
        if (typeof path !== 'string' || /^[\\/]|[:\0]/.test(path)) throw Error('需要工程内的相对路径');
        const parts = path.split(/[\\/]/).filter(name => name && name !== '.');
        if ((!allowRoot && !parts.length) || parts.some(name => name.trimEnd() === '..'))
            throw Error('路径不能指向工程根目录或上级目录');
        const normalized = parts.join('/');
        return !allowRoot && resolveFile ? resolveFile(normalized) : normalized;
    }

    async function directory(path, create = false) {
        let dir = root;
        if (path) {
            for (const part of path.split('/')) dir = await dir.getDirectoryHandle(part, {create});
        }
        return dir;
    }

    async function parent(path) {
        const slash = path.lastIndexOf('/');
        if (slash < 0) return [root, path];
        return [await directory(path.slice(0, slash)), path.slice(slash + 1)];
    }

    async function handle(path, create = false) {
        const [dir, name] = await parent(path);
        return dir.getFileHandle(name, {create});
    }

    // 加载素材时可并行获取 File，不需要先转成 base64。
    async function getFile(path) {
        return (await handle(normalize(path))).getFile();
    }

    function content(data, encoding) {
        if (typeof data !== 'string') throw Error('写入内容必须是字符串');
        if (encoding === 'utf-8' || encoding === 'utf8') return new Blob([data]);
        if (encoding !== 'base64') throw Error('未知文件编码 ' + encoding);
        if (Uint8Array.fromBase64) return new Blob([Uint8Array.fromBase64(data)]);
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes]);
    }

    async function read(path, encoding) {
        let file;
        try {
            file = await getFile(path);
        } catch (error) {
            // localSave 扩展沿用启动服务的缺档约定。
            if (error.name === 'NotFoundError' && normalize(path).startsWith('_saves/')) return '';
            throw error;
        }
        if (encoding === 'utf-8' || encoding === 'utf8') return file.text();
        if (encoding !== 'base64') throw Error('未知文件编码 ' + encoding);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.toBase64) return bytes.toBase64();
        let binary = '';
        for (let i = 0; i < bytes.length; i += 32768)
            binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return btoa(binary);
    }

    async function write(path, blob, target) {
        const file = target || await handle(path, true);
        const stream = await file.createWritable();
        try {
            await stream.write(blob);
            await stream.close();
        } catch (error) {
            await stream.abort().catch(() => {});
            throw error;
        }
        if (onChange) await onChange(path, await file.getFile());
        return blob.size;
    }

    async function remove(path) {
        try {
            const [dir, name] = await parent(path);
            // 只有 localSave 清空存档时需要递归删除。
            await dir.removeEntry(name, {recursive: path === '_saves'});
        } catch (error) {
            if (error.name !== 'NotFoundError') throw error;
        }
        if (onChange) await onChange(path, null);
        return 'Success';
    }

    // 连续编辑、自动保存及紧跟保存的读取都按发起顺序执行，失败不影响后续请求。
    let pending = Promise.resolve();
    function request(path, operation, callback) {
        const result = pending.then(operation);
        pending = result.catch(() => {});
        result.then(value => callback?.(null, value), error => {
            const reason = error.name === 'NotAllowedError' ? '没有读写权限，请重新授权工程目录' :
                error.name === 'NotFoundError' ? '找不到文件或目录' : error.message || error;
            const message = path + '：' + reason;
            if (callback) callback(message, null);
            else console.error(message);
        });
    }

    return {
        getFile,
        resolveFile,
        whenIdle: () => pending,
        readFile(path, encoding, callback) {
            request(path, () => read(path, encoding), callback);
        },
        writeFile(path, data, encoding, callback) {
            request(path, async () => String(await write(normalize(path), content(data, encoding))), callback);
        },
        writeMultiFiles(paths, data, callback) {
            request('批量保存', async () => {
                if (!Array.isArray(paths) || !Array.isArray(data) || paths.length !== data.length)
                    throw Error('文件名与内容数量不一致');
                const entries = paths.map((path, i) => [normalize(path), content(data[i], 'base64')]);
                let size = 0;
                for (const [path, blob] of entries) {
                    try { size += await write(path, blob); }
                    catch (error) { throw Error(path + '：' + error.message); }
                }
                return String(size);
            }, callback);
        },
        readdir(path, callback) {
            request(path, async () => {
                const dir = await directory(normalize(path, true)), names = [];
                for await (const entry of dir.values()) if (entry.kind === 'file') names.push(entry.name);
                return names;
            }, callback);
        },
        mkdir(path, callback) {
            request(path, async () => {
                await directory(normalize(path, true), true);
                return 'Success';
            }, callback);
        },
        moveFile(src, dest, callback) {
            request(src + ' → ' + dest, async () => {
                const from = normalize(src), to = normalize(dest);
                const source = await handle(from);
                if (from === to) return 'Success';
                const file = await source.getFile(), target = await handle(to, true);
                // Windows 下不同大小写也可能指向同一文件。
                if (await source.isSameEntry(target)) return 'Success';
                await write(to, file, target);
                return remove(from);
            }, callback);
        },
        deleteFile(path, callback) {
            request(path, () => remove(normalize(path)), callback);
        }
    };
}
