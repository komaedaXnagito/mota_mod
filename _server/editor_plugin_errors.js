// 仅由工坊加载，在 editor.init() 之前安装。游戏和原版编辑器沿用各自的错误处理。
window.installEditorPluginErrors = function (report, afterPlugins) {
    'use strict';
    const file = 'project/plugins.js';
    const registry = () => window.plugins_bb40132b_638b_4a9f_b028_d3fe47acc8d1;
    const sourcePath = /(?:^|\/)project\/plugins\.js(?:[?#].*)?$/;
    const seen = new WeakSet();
    let sourceIndex;

    // 使用浏览器已加载的函数原文，避免重新执行插件，也兼容样板自带解析器不认识的新语法。
    async function readSource(url) {
        const entries = Object.entries(registry() || {}).filter(([, fn]) => typeof fn === 'function');
        const response = await fetch(url, {cache: 'force-cache'});
        if (!response.ok) throw Error('无法读取 ' + file);
        const source = (await response.text()).replace(/\r\n?/g, '\n');
        const lines = source.split('\n'), offsets = [], ranges = [];
        let offset = 0;
        for (const line of lines) {
            offsets.push(offset);
            offset += line.length + 1;
        }
        // 按声明顺序匹配，区分有相同函数体的多个插件。
        let cursor = 0, firstLine = 1;
        for (const [name, fn] of entries) {
            const body = Function.prototype.toString.call(fn).replace(/\r\n?/g, '\n');
            let start = source.indexOf(body, cursor);
            if (start < 0) {
                start = source.indexOf(body);
                firstLine = 1;
            }
            if (start < 0) continue;
            while (offsets[firstLine] <= start) firstLine++;
            const end = start + body.length;
            ranges.push({name, start, end, firstLine});
            cursor = end;
        }
        return {lines, offsets, ranges};
    }

    function prepareSource(url) {
        if (!sourceIndex) sourceIndex = readSource(url).catch(() => null);
        return sourceIndex;
    }

    // 异常也可能抛自引擎内部，此时用堆栈中最近的插件调用点定位。
    function capture(error, context = {}) {
        const stack = error?.stack || '';
        const frame = /(?:^|\/)project\/plugins\.js(?:[?#][^\s)]*)?:(\d+):(\d+)/m.exec(stack);
        const direct = sourcePath.test(context.file);
        if (!direct && !frame && !context.plugin) return false;
        if (error && typeof error === 'object') {
            if (seen.has(error)) return true;
            seen.add(error);
        }
        const line = (direct && context.line) || Number(frame?.[1]) || null;
        const column = (direct && context.column) || Number(frame?.[2]) || null;
        const message = error instanceof Error ? error.toString() : String(error?.message ?? error);
        prepareSource(direct ? context.file : file).then(index => {
            const source = index?.lines[line - 1] ?? '';
            const offset = index?.offsets[line - 1];
            const first = offset + (column ? column - 1 : 0);
            const last = column ? first : offset + source.length;
            const range = index?.ranges.find(r => last >= r.start && first < r.end);
            report({
                file, line, column, message, stack, source,
                plugin: range?.name || context.plugin || '',
                pluginLine: range ? line - range.firstLine + 1 : null
            });
        });
        return true;
    }

    // 动画等回调的异常由引擎自行捕获。新旧样板分别通过 console.error 和 main.log
    // 记录，只观察引擎的调用入口，保留原来的日志及自动注销失败回调的行为。
    function observeCallbacks(engine) {
        const main = window.main, log = main?.log, invoke = engine.doFunc;
        if (typeof log === 'function') {
            main.log = function (value) {
                if (value?.stack) capture(value);
                return log.apply(this, arguments);
            };
        }
        if (typeof invoke === 'function') {
            engine.doFunc = function () {
                try {
                    return invoke.apply(this, arguments);
                } catch (error) {
                    capture(error);
                    throw error;
                }
            };
        }
    }

    // 不同版本的引擎会自行捕获插件初始化异常，再写 main.log 或 console.error。
    // 只在同步初始化期间保护插件入口。调用前即恢复原函数，以免插件面板读到包装代码。
    function invokePlugin(fn, receiver, params, name) {
        const onError = error => {
            if (!capture(error, {plugin: name})) throw error;
        };
        try {
            const result = fn.apply(receiver, params);
            return result instanceof Promise ? result.catch(onError) : result;
        } catch (error) {
            onError(error);
        }
    }

    function hookInit(engine) {
        const init = engine._init_plugins;
        engine._init_plugins = function (...args) {
            delete engine._init_plugins;
            const plugins = registry(), restore = [];
            let resourcesOwner;
            for (const [name, fn] of Object.entries(plugins || {})) {
                if (typeof fn !== 'function') continue;
                function run(...params) {
                    plugins[name] = fn;
                    const previous = this._afterLoadResources;
                    try {
                        return invokePlugin(fn, this, params, name);
                    } finally {
                        if (previous !== this._afterLoadResources) resourcesOwner = name;
                    }
                }
                plugins[name] = run;
                restore.push(() => { if (plugins[name] === run) plugins[name] = fn; });
            }
            try {
                init.apply(this, args);
            } finally {
                restore.forEach(reset => reset());
            }
            // 此回调在资源就绪后同步执行，异常会使引擎跳过编辑器的启动回调。
            const plugin = engine.plugin, ready = plugin._afterLoadResources;
            if (typeof ready === 'function') {
                plugin._afterLoadResources = function (...params) {
                    plugin._afterLoadResources = ready;
                    return invokePlugin(ready, this, params, resourcesOwner);
                };
            }
            if (afterPlugins) afterPlugins(engine);
        };
    }

    // main.js 的加载回调会推进初始化。捕获阶段早于其 script.onload。
    function onLoad(event) {
        const script = event.target;
        if (script.tagName !== 'SCRIPT') return;
        if (sourcePath.test(script.src)) prepareSource(script.src);
        if (/\/libs\/core\.js(?:[?#]|$)/.test(script.src)) {
            document.removeEventListener('load', onLoad, true);
            observeCallbacks(window.core);
            hookInit(window.core);
        }
    }
    document.addEventListener('load', onLoad, true);

    const fallback = window.onerror;
    window.onerror = function (message, file, line, column, error) {
        if (capture(error ?? message, {file, line, column})) return true;
        return fallback?.apply(this, arguments);
    };
    window.addEventListener('unhandledrejection', event => {
        if (capture(event.reason)) event.preventDefault();
    });
    return capture;
};
