// 组合仅记录原图文件名和选区，随工程保存，不依赖可能重排的图块编号。
function createWorkshopStampStore(fs) {
    'use strict';
    const file = 'workshop_stamps.json', path = '_server/' + file;
    const decoder = new TextDecoder('utf-8', {fatal:true});
    let pending = Promise.resolve(), locks;
    try { locks = globalThis.navigator?.locks; } catch { /* 本地页面可能不支持 Web Locks */ }

    function record(stamp) {
        const {name, images, x, y, width, height} = stamp || {};
        if (typeof name !== 'string' || !name.trim()) throw Error('请输入组合素材名称');
        if (typeof images !== 'string' || !images.trim() ||
            ![x,y,width,height,x+width,y+height].every(Number.isSafeInteger) ||
            x < 0 || y < 0 || width < 1 || height < 1) throw Error('组合素材的原图或选区无效');
        return {name:name.trim(), images, x, y, width, height};
    }
    const area = s => JSON.stringify([s.images,s.x,s.y,s.width,s.height]);
    function unique(list) {
        const names = new Set(), areas = new Set();
        for (const s of list) {
            const key = area(s);
            if (names.has(s.name)) throw Error('组合素材名称已存在，请换一个名称');
            if (areas.has(key)) throw Error('这块区域已经保存为组合素材');
            names.add(s.name);
            areas.add(key);
        }
    }
    function parse(raw) {
        if (raw === null) return [];
        try {
            const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(raw) :
                Uint8Array.from(atob(raw), c => c.charCodeAt(0));
            const list = JSON.parse(decoder.decode(bytes));
            if (!Array.isArray(list)) throw Error();
            for (const item of list) {
                if (record(item).name !== item.name || Object.keys(item).length !== 6) throw Error();
            }
            unique(list);
            return list;
        } catch {
            throw Error(path + ' 格式错误或包含重复记录，请检查文件后重试');
        }
    }
    function encode(list) {
        const bytes = new TextEncoder().encode(JSON.stringify(list,null,2) + '\n');
        if (bytes.toBase64) return bytes.toBase64();
        let binary = '';
        for (let i=0; i<bytes.length; i+=32768)
            binary += String.fromCharCode(...bytes.subarray(i,i+32768));
        return btoa(binary);
    }
    const request = (method, ...args) => new Promise((resolve,reject) =>
        method.call(fs,...args,(err,value) => err ? reject(Error((method===fs.writeFile ? '写入' : '读取') +
            '组合素材失败，' + (err.message || err))) : resolve(value)));
    async function snapshot() {
        const names = await request(fs.readdir,'_server');
        if (!Array.isArray(names) || names.some(n=>typeof n !== 'string'))
            throw Error('无法读取工程的 _server 目录');
        if (!names.includes(file)) {
            if (names.some(n=>n.toLowerCase()===file)) throw Error('请检查 ' + path + ' 的文件名大小写');
            return null;
        }
        const raw = await request(fs.readFile,path,'base64');
        if (!raw || typeof raw !== 'string') throw Error(path + ' 为空或读取失败');
        return raw;
    }
    function enqueue(operation) {
        const result = pending.then(operation);
        pending = result.catch(()=>{});
        return result;
    }
    async function exclusive(commit) {
        if (locks?.request) {
            let entered = false;
            try {
                return await locks.request('mota-workshop:project-write', () => {
                    entered = true;
                    return commit(false);
                });
            } catch (err) {
                if (entered || !['SecurityError','NotSupportedError'].includes(err.name)) throw err;
                locks = null;
            }
        }
        return commit(true);
    }
    function change(next,previous) {
        return enqueue(()=>exclusive(async verify => {
            // 锁内重读，只改动一条。另一页若已删除或改过这一条，保留磁盘版本。
            const raw = await snapshot(), list = parse(raw);
            if (previous) {
                const index = list.findIndex(s=>s.name===previous.name && area(s)===area(previous));
                if (index<0) throw Error('该组合素材已被修改或删除，请重新加载后再试');
                if (!next) list.splice(index,1);
                else list[index] = next;
            } else list.unshift(next);
            unique(list);
            const data = encode(list);
            if (verify && await snapshot() !== raw) throw Error('组合素材文件刚被修改，请重试');
            if (data !== raw) await request(fs.writeFile,path,data,'base64');
            return list;
        }));
    }
    return {
        read: () => enqueue(async()=>parse(await snapshot())),
        async save(stamp,previous) { return change(record(stamp),previous==null ? null : record(previous)); },
        async remove(previous) { return change(null,record(previous)); }
    };
}
