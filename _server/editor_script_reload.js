// 脚本表仅替换仍指向原实现的方法。绝不执行文件顶层代码，也不重新运行插件初始化函数。
function prepareWorkshopScripts(table, variable, before, after, parser) {
    'use strict';
    const slots = {events:'eventdata', enemys:'enemydata', actions:'actionsdata', control:'controldata', ui:'uidata'};
    const normalize = value => typeof value === 'function' || typeof value === 'string'
        ? String(value).replace(/\r\n?/g, '\n') : value;
    const sameKeys = (a,b) => a && b && Object.keys(a).length === Object.keys(b).length &&
        Object.keys(a).every(name => Object.hasOwn(b,name));
    function expression(source) {
        if (typeof source !== 'string') throw Error('只支持替换已有的普通函数');
        const program = parser.parse('(' + source + '\n)', {ecmaVersion:'latest'});
        const fn = program.body[0]?.expression;
        if (program.body.length !== 1 || fn?.type !== 'FunctionExpression' || fn.async || fn.generator)
            throw Error('函数声明形式变化');
        return fn;
    }
    // 只接受形如 this.xxx = function () {...} 的独立方法集合。
    // 有局部变量、辅助调用、生命周期或监听器的插件都留给正常启动流程。
    function methods(source, name) {
        const fn = expression(source), methods = new Map();
        if (fn.params.length || fn.id || name === 'init') throw Error(name + ' 包含初始化逻辑');
        for (const statement of fn.body.body) {
            const e = statement.expression, left = e?.left, right = e?.right, key = left?.property?.name;
            if (statement.type !== 'ExpressionStatement' || e.type !== 'AssignmentExpression' || e.operator !== '=' ||
                left.type !== 'MemberExpression' || left.object.type !== 'ThisExpression' || left.computed ||
                !key || key.startsWith('_') || key in Object.prototype || methods.has(key) ||
                right.type !== 'FunctionExpression' || right.async || right.generator)
                throw Error(name + ' 含初始化、闭包或注册操作，不能重复运行');
            methods.set(key, {source:source.slice(right.start-1, right.end-1), count:right.params.length});
        }
        if (!methods.size) throw Error(name + ' 未提供可替换的方法');
        return methods;
    }

    const changes = [], replacements = [], touched = new Set();
    if (!sameKeys(before, after)) throw Error('脚本或插件列表已变化');
    for (const group of Object.keys(after)) {
        const a = before[group], b = after[group];
        if (JSON.stringify(a) === JSON.stringify(b)) continue;
        if (table === 'plugins') {
            const prev = methods(a, group), next = methods(b, group);
            if (prev.size !== next.size) throw Error(group + ' 导出的方法已变化');
            for (const [key, m] of next) {
                if (prev.get(key)?.count !== m.count || touched.has(key)) throw Error(group + ' 的方法接口已变化');
                touched.add(key);
                replacements.push({key, old:prev.get(key).source, text:m.source});
            }
            changes.push({group, old:a, text:b});
        } else {
            if (!Object.hasOwn(slots, group) || !sameKeys(a,b)) throw Error('脚本分组或函数列表已变化');
            for (const key of Object.keys(b)) {
                if (a[key] === b[key]) continue;
                expression(b[key]);
                changes.push({group, key, old:a[key], text:b[key]});
            }
        }
    }
    function prepare(win) {
        const writes = [];
        function replace(target, key, old, text) {
            const desc = target && Object.getOwnPropertyDescriptor(target, key);
            if (!desc?.writable || typeof desc.value !== 'function')
                throw Error(key + ' 不再是可替换的函数');
            const current = normalize(Function.prototype.toString.call(desc.value));
            if (current === text) return;
            if (current !== old) throw Error(key + ' 已被其他脚本改写');
            // 上面已验证整个表达式只有一个普通函数。仅创建函数对象，调用由原引擎负责。
            const value = win.Function('return (' + text + '\n)')();
            writes.push(() => { target[key] = value; });
        }
        for (const {group,key,old,text} of changes) {
            if (table === 'plugins') replace(win[variable], group, old, text);
            else {
                const owner = win[variable]?.[group];
                if (!owner || win.core[group]?.[slots[group]] !== owner) throw Error(group + ' 的脚本接口已被替换');
                replace(owner, key, old, text);
            }
        }
        for (const {key,old,text} of replacements) replace(win.core.plugin, key, old, text);
        return () => { for (const write of writes) write(); };
    }
    const tokens = table === 'functions' ? JSON.parse(editor.file.functionsJSON) : editor.file.pluginsObj;
    const bodies = table === 'functions' ? editor.file.functionsMap : editor.file.pluginsMap;
    for (const change of changes) {
        change.token = table === 'functions' ? tokens[change.group]?.[change.key] : tokens[change.group];
        if (!Object.hasOwn(bodies, change.token)) throw Error('脚本索引已变化');
    }
    const commit = prepare(window);
    return {
        commit() {
            commit();
            for (const {token,text} of changes) bodies[token] = text;
        },
        apply:prepare
    };
}
