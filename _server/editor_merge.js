// 工程文件是 JS 赋值语句。仅从语法树读取静态字段，函数体作为整段源码比较，
// 合并时只改磁盘版本中的相应区间，不执行任何工程代码。
function mergeWorkshopFile(path, baseText, localText, diskText, parser, options) {
    'use strict';
    const useLocal = options?.useLocal === true;
    const preview = options?.previewFloor === true;
    const table = options?.previewTable === true;
    const file = path.split(/[\\/]/).pop().toLowerCase();
    const eol = diskText.includes('\r\n') ? '\r\n' : '\n';
    const raw = node => node ? node.text.slice(node.start, node.end) : '已删除';
    const layer = /^(?:(?:bg|fg)\d*)?map$/;
    const invalid = reason => { throw Error(path + ' 无法安全合并，' + reason); };
    const staticKey = node => {
        if (!node.computed && node.property.type === 'Identifier') return node.property.name;
        if (node.computed && node.property.type === 'Literal') return node.property.value;
    };

    function read(text, diskTarget) {
        const helpers = new Map();
        let statements;
        try {
            statements = parser.parse(text, {ecmaVersion:'latest', sourceType:'script'}).body
                .filter(s => s.type !== 'EmptyStatement');
        } catch (err) { invalid(err.message); }
        // 部分工程在插件表前后声明了辅助函数。编辑器只序列化插件表，
        // 读磁盘和校验合并结果时用本页的变量名定位，保留辅助函数的源码区间。
        if (file === 'plugins.js' && diskTarget && statements.length > 1) {
            const names = new Set();
            statements = statements.filter(stmt => {
                if (stmt.kind !== 'var' || stmt.declarations.length !== 1)
                    invalid('插件表外只支持独立的 var 函数声明');
                const {id, init} = stmt.declarations[0];
                if (id.type !== 'Identifier' || names.has(id.name)) invalid('插件文件中的变量名不明确或重复');
                names.add(id.name);
                if (id.name === diskTarget) return true;
                if (init?.type !== 'FunctionExpression' || init.async || init.generator)
                    invalid('插件表外只支持普通辅助函数');
                helpers.set(id.name, text.slice(init.start, init.end).replace(/\r\n?/g, '\n'));
                return false;
            });
        }
        if (statements.length !== 1) invalid('需要唯一的数据声明或楼层赋值');
        const stmt = statements[0], decl = stmt.declarations?.[0], expr = stmt.expression;
        let target, data, floor = false;
        if (stmt.kind === 'var' && stmt.declarations.length === 1 && decl.id.type === 'Identifier') {
            target = decl.id.name;
            data = decl.init;
        } else if (expr?.type === 'AssignmentExpression' && expr.operator === '=' &&
            expr.left.type === 'MemberExpression' && expr.left.object.type === 'MemberExpression' &&
            expr.left.object.object.name === 'main' && staticKey(expr.left.object) === 'floors' &&
            typeof staticKey(expr.left) === 'string') {
            target = 'main.floors.' + staticKey(expr.left);
            data = expr.right;
            floor = true;
        }
        if (data?.type !== 'ObjectExpression') invalid('文件入口不是可识别的对象');

        function visit(node) {
            if (!node) invalid('数组中有空位');
            const result = {text, start:node.start, end:node.end};
            if (node.type === 'ObjectExpression') {
                result.fields = new Map();
                result.props = [];
                for (const p of node.properties) {
                    if (p.kind !== 'init' || p.shorthand || (p.computed && p.key.type !== 'Literal'))
                        invalid('对象包含动态属性、访问器或展开运算');
                    const key = String(p.key.name ?? p.key.value);
                    if (key === '__proto__') invalid('不支持原型设置');
                    const value = visit(p.value);
                    value.prop = {text, key, start:p.start, end:p.end, method:p.method};
                    // 简写方法的 async 和 * 位于函数节点之前，比较和替换都要包含它们。
                    if (p.method) {
                        value.start = p.start;
                        value.code = raw(value).replace(/\r\n?/g, '\n');
                    }
                    // 重复的静态字段和 JS 一致，最后一项生效。删除时需连同遮蔽的旧项删除。
                    result.fields.set(key, value);
                    result.props.push(value.prop);
                }
            } else if (node.type === 'ArrayExpression') {
                result.list = node.elements.map(visit);
            } else if (node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
                if (table && !['functions.js','plugins.js'].includes(file))
                    invalid('数据表内包含函数，需重载工程');
                result.code = raw(result).replace(/\r\n?/g, '\n');
            } else if (node.type === 'Literal' && !node.regex && node.bigint == null) {
                result.value = node.value;
            } else if (node.type === 'UnaryExpression' && ['+', '-'].includes(node.operator) &&
                node.argument.type === 'Literal' && typeof node.argument.value === 'number') {
                result.value = node.operator === '-' ? -node.argument.value : node.argument.value;
            } else if (node.type === 'TemplateLiteral' && !node.expressions.length) {
                result.value = node.quasis[0].value.cooked;
            } else invalid('不支持动态表达式 ' + node.type);
            return result;
        }
        const root = visit(data);
        if (table && (file === 'functions.js' || file === 'plugins.js')) {
            // 保留节点种类的区别，不能把看起来像函数的字符串当成要安装的方法。
            const groups = file === 'plugins.js' ? [root] : root.fields.values();
            for (const group of groups) {
                if (!group.fields) invalid('脚本分组不是对象');
                for (const fn of group.fields.values())
                    if (fn.code == null && fn.value !== null) invalid('脚本条目不是函数');
            }
        }
        if (floor) {
            for (const [key, value] of root.fields) {
                if (!layer.test(key)) continue;
                const rows = value.list;
                if (!rows || rows.some(row => !row.list || row.list.length !== rows[0].list.length ||
                    row.list.some(cell => !Number.isSafeInteger(cell.value) || cell.value < 0)))
                    invalid(key + ' 不是矩形数字地图');
                value.empty = rows.every(row => row.list.every(cell => cell.value === 0));
            }
            // 老楼层可能省略宽高；按主地图推断。前景、背景允许省略或写作 []。
            const map = root.fields.get('map')?.list;
            const width = root.fields.get('width')?.value ?? map?.[0]?.list.length;
            const height = root.fields.get('height')?.value ?? map?.length;
            root.dimensions = [width, height].join('×');
            for (const [key, value] of root.fields) {
                if (layer.test(key) && value.list.length &&
                    (value.list.length !== height || value.list[0].list.length !== width)) root.badSize = true;
                // 编辑器读取旧楼层时会自动补齐这些默认字段。
                if (['beforeBattle','cannotMoveIn'].includes(key) && value.fields?.size === 0) value.empty = true;
                // 编辑器选中格子时会把不存在的自动事件槽位 0、1 补为 null。
                if (key === 'autoEvent' && value.fields) {
                    for (const group of value.fields.values()) {
                        if (!group.fields) continue;
                        for (const slot of group.fields.values()) slot.empty = slot.value === null;
                        group.empty = [...group.fields.values()].every(slot => slot.empty);
                    }
                    value.empty = [...value.fields.values()].every(group => group.empty);
                }
                if (key === 'width' && value.value === map?.[0]?.list.length ||
                    key === 'height' && value.value === map?.length) value.empty = true;
            }
        }
        return {root, target, floor, helpers};
    }

    const base = read(baseText), local = localText === baseText ? base : read(localText);
    const disk = diskText === baseText ? base : diskText === localText ? local : read(diskText, base.target);
    if (base.target !== local.target || base.target !== disk.target) invalid('变量名或楼层 ID 已改变');
    const keys = (a, b) => new Set([...(a?.fields.keys() || []), ...b.fields.keys()]);
    function same(a, b) {
        if (a === b) return true;
        if (!a || !b) return !!(a || b).empty;
        if (a.fields || b.fields) {
            if (!a.fields || !b.fields || a.dimensions !== b.dimensions) return false;
            for (const key of keys(a, b))
                if (!same(a.fields.get(key), b.fields.get(key))) return false;
            return true;
        }
        if (a.list || b.list) {
            if (!a.list || !b.list) return false;
            if (a.empty && b.empty && (!a.list.length || !b.list.length)) return true;
            return a.list.length === b.list.length && a.list.every((v, i) => same(v, b.list[i]));
        }
        if (a.code != null || b.code != null) return a.code === b.code;
        return a.value === b.value;
    }

    // 热更新只读取通过上述检查的数据，不用 eval 或动态插入 script。和编辑器
    // 启动时的 replacerWithoutRecord 一致，楼层内的函数只保留源码字符串。
    function plain(node) {
        if (node.fields) return Object.fromEntries(Array.from(node.fields, ([k, v]) => [k, plain(v)]));
        if (node.list) return Array.from(node.list, plain);
        if (typeof node.value === 'number' && !Number.isFinite(node.value)) invalid('包含非有限数值');
        return node.code ?? node.value;
    }
    const external = !same(base.root, disk.root);
    const details = [], edits = [];
    let structuralConflict = false;
    const result = (text, canResolve = false) => ({
        text, conflicts:details.map(one => one.path), details, external, canResolve,
        ...(table ? {helpers:disk.helpers} : {})
    });
    // 预览时只推进已接收位置的基线。冲突处继续用上次共同版本，下次保存仍会弹出对比框。
    let nextBase;
    function finish(text, root) {
        const out = result(text);
        if (preview) {
            out.floor = plain(root);
            out.changed = !same(local.root, root);
            out.baseline = details.length ? base.target + ' = ' + JSON.stringify(nextBase) : diskText;
        } else if (table) {
            out.before = plain(local.root);
            out.after = plain(root);
            if (file === 'data.js') {
                out.base = plain(base.root);
                out.disk = plain(disk.root);
            }
            out.baseline = 'var ' + disk.target + ' = ' + raw(disk.root);
        }
        return out;
    }
    if (table && !external) return result(diskText);
    if (preview) {
        if (!disk.floor || disk.root.badSize || !disk.root.fields.get('map')?.list?.[0]?.list.length)
            invalid('楼层地图缺失或尺寸不匹配');
        if (!external) return result(diskText);
    }
    if (same(base.root, local.root) || same(local.root, disk.root)) return finish(diskText, disk.root);
    const resized = [base, local, disk].some(doc => doc.root.badSize || doc.root.dimensions !== base.root.dimensions);
    if (resized && external) {
        details.push({path:'地图尺寸', local:local.root.dimensions, disk:disk.root.dimensions});
        return result(diskText);
    }

    const patch = (start, end, text) => edits.push({start, end, text});
    const replace = (node, text) => patch(node.start, node.end, text.replace(/\r\n?|\n/g, eol));
    const label = (parent, key) => !parent ? key :
        /^\d+,\d+$/.test(key) ? parent + '[' + key + ']' : parent + '.' + key;

    // 已有图层沿用原行、列排版。磁盘图层若缩写成 []，缺失的每格均取 0。
    function mergeLayer(name, a, b, c) {
        const grid = [a,b,c].find(item => item?.list.length)?.list;
        if (!grid) return;
        const at = (item, y, x) => item?.list[y]?.list[x];
        const output = [];
        for (let y = 0; y < grid.length; y++) {
            const row = [];
            for (let x = 0; x < grid[y].list.length; x++) {
                const before = at(a,y,x)?.value ?? 0, ours = at(b,y,x), theirs = at(c,y,x);
                const left = ours?.value ?? 0, right = theirs?.value ?? 0;
                const changed = left !== before && left !== right;
                if (changed && right !== before && !useLocal) {
                    details.push({path:name + '[' + x + ',' + y + ']',
                        local:ours ? raw(ours) : '0', disk:theirs ? raw(theirs) : '0'});
                    if (preview) {
                        if (!nextBase[name]?.length) nextBase[name] = grid.map(row => row.list.map(() => 0));
                        nextBase[name][y][x] = before;
                    }
                }
                if (changed && theirs) replace(theirs, String(left));
                row.push(changed ? left : right);
            }
            output.push(row);
        }
        if (!c?.list.length) return output.some(row => row.some(Boolean)) ? JSON.stringify(output) : '[]';
    }

    // 只在属性间的空白/注释区间找分隔符，忽略注释里的逗号。
    function comma(prop, end) {
        const gap = diskText.slice(prop.end, end);
        for (const found of gap.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\r\n\u2028\u2029]*|,/g))
            if (found[0] === ',') return prop.end + found.index;
        return -1;
    }
    function changeKeys(obj, remove, add) {
        if (!remove.size && !add.length) return;
        const close = obj.end - 1, props = obj.props;
        let last, lastComma = -1, trailing = false;
        for (let i = 0; i < props.length; i++) {
            const prop = props[i], sep = comma(prop, props[i+1]?.start ?? close);
            if (i === props.length - 1) trailing = sep >= 0;
            if (remove.has(prop.key)) {
                replace(prop, '');
                if (sep >= 0) patch(sep, sep+1, '');
            } else { last = prop; lastComma = sep; }
        }
        if (!add.length) {
            if (!trailing && lastComma >= 0) patch(lastComma, lastComma+1, '');
            return;
        }
        if (last && lastComma < 0) patch(last.end, last.end, ',');
        const line = diskText.lastIndexOf('\n', close) + 1;
        const multi = line > obj.start && !diskText.slice(line, close).trim();
        const at = multi ? line : close;
        const indent = multi && props.length ? diskText.slice(diskText.lastIndexOf('\n', props[0].start)+1,
            props[0].start).match(/^[ \t]*/)[0] : diskText.slice(at, close) + '    ';
        const body = multi ? add.map(s => indent + s).join(',' + eol) : (last ? ' ' : '') + add.join(', ');
        patch(at, at, body.replace(/\r\n?|\n/g, eol) + (trailing ? ',' : '') + (multi ? eol : ''));
    }

    // loc 与 stair 是同一落点的两种写法，不能把两页分别设置的坐标和楼梯拼在一起。
    function differentLanding(a, b) {
        return ['loc','stair'].some(key => !same(a?.fields?.get(key), b?.fields?.get(key)));
    }
    function mergeObject(parent, a, b, c, baseline) {
        const remove = new Set(), add = [];
        for (const key of keys(a, b)) {
            const before = a?.fields.get(key), ours = b.fields.get(key), theirs = c.fields.get(key);
            if (!parent && resized && (key === 'width' || key === 'height') && ours && !theirs) {
                add.push(raw(ours.prop));
                continue;
            }
            if (same(before, ours) || same(ours, theirs)) continue;
            const name = label(parent, key);
            const atomic = file === 'plugins.js' && !parent || file === 'events.js' && parent === 'commonEvent' ||
                base.floor && parent === 'changeFloor' && differentLanding(before, ours) &&
                differentLanding(before, theirs) && differentLanding(ours, theirs);
            if (!atomic && (!before || before.fields) && ours?.fields && theirs?.fields) {
                mergeObject(name, before, ours, theirs, baseline?.[key]);
                continue;
            }
            if (!parent && base.floor && layer.test(key) && !resized &&
                (!same(before, theirs) || ours?.list.length && theirs?.list.length)) {
                const generated = mergeLayer(name, before, ours, theirs);
                if (generated && theirs) replace(theirs, generated);
                else if (generated && generated !== '[]') add.push(JSON.stringify(key) + ': ' + generated);
                continue;
            }
            // 楼层顺序参与 :before / :next 传送。整项覆盖列表会让另一页的楼层消失。
            const protectedList = file === 'data.js' && (name === 'main.floorIds' || name === 'main');
            if (!same(before, theirs) && (!useLocal || protectedList)) {
                structuralConflict ||= protectedList;
                details.push({path:name, local:raw(ours), disk:raw(theirs)});
                if (!preview) continue;
                if (before) baseline[key] = plain(before);
                else delete baseline[key];
            }
            if (!ours) remove.add(key);
            else if (!theirs) add.push(raw(ours.prop));
            else if (ours.prop.method || theirs.prop.method) replace(theirs.prop, raw(ours.prop));
            else replace(theirs, raw(ours));
        }
        changeKeys(c, remove, add);
    }

    if (preview) nextBase = plain(disk.root);
    mergeObject('', base.root, local.root, disk.root, nextBase);
    if (details.length && !preview) return result(diskText, !structuralConflict);
    let text = '', offset = 0;
    for (const edit of edits.sort((a,b) => a.start - b.start)) {
        if (edit.start < offset) invalid('修改范围重叠');
        text += diskText.slice(offset, edit.start) + edit.text;
        offset = edit.end;
    }
    text += diskText.slice(offset);
    const merged = edits.length ? read(text, base.target) : disk;
    return finish(text, merged.root);
}
