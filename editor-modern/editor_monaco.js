// 两个编辑区共用 Monaco，只有多行脚本需要 Tern 和 JSHint。
window.MonacoEnvironment = {
    getWorkerUrl: function () { return 'editor-modern/monaco/editor.worker.js'; }
};

var editor_monaco = (function () {
    var themeSelect = document.getElementById('editorTheme');
    function theme() {
        return themeSelect.value === 'editor_color_dark' ? 'vs-dark' : 'vs';
    }
    themeSelect.addEventListener('change', function () { monaco.editor.setTheme(theme()); });

    function create(id) {
        var uri = monaco.Uri.parse('inmemory://mota/' + id + '.js');
        var model = monaco.editor.createModel('', 'javascript', uri);
        model.updateOptions({ tabSize: 4, insertSpaces: false });
        return monaco.editor.create(document.getElementById(id), {
            model: model,
            ariaLabel: id === 'codeArea' ? '事件源码' : '多行文本编辑器',
            theme: theme(),
            automaticLayout: true,
            fontSize: 14,
            wordWrap: 'on',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            lineNumbersMinChars: 3,
            stickyScroll: { enabled: false },
            unicodeHighlight: { ambiguousCharacters: false },
            wordBasedSuggestions: 'off',
            quickSuggestions: false,
            suggestOnTriggerCharacters: false,
            parameterHints: { enabled: false }
        });
    }

    // addAction 将快捷键限制在当前编辑区，两个编辑区的 Ctrl+Q 含义不同。
    function bind(cm, key, label, run) {
        cm.addAction({
            id: 'mota.' + cm.getId() + '.' + key,
            label: label,
            keybindings: [monaco.KeyMod.CtrlCmd | key],
            run: run
        });
    }

    function lint(model, enabled) {
        var errors = [];
        if (enabled) {
            JSHINT(model.getValue(), {
                esversion: 11, indent: 1, asi: true, shadow: true, eqnull: true, maxerr: 1000
            });
            errors = JSHINT.errors.filter(Boolean);
        }
        monaco.editor.setModelMarkers(model, 'jshint', errors.map(function (error) {
            var pos = model.validatePosition({ lineNumber: error.line, column: error.character });
            var word = model.getWordAtPosition(pos);
            return {
                severity: error.code.startsWith('W') ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error,
                source: 'JSHint', code: error.code, message: error.reason,
                startLineNumber: pos.lineNumber, startColumn: pos.column,
                endLineNumber: pos.lineNumber, endColumn: Math.max(pos.column + 1, word ? word.endColumn : 0)
            };
        }));
        return errors.some(function (error) { return error.code.startsWith('E'); });
    }

    // Tern 的行、列从 0 开始，列数按 Unicode 码点计。Monaco 从 1 开始，使用 UTF-16。
    function ternPosition(model, pos) {
        var prefix = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
        return { line: pos.lineNumber - 1, ch: Array.from(prefix).length };
    }

    function monacoPosition(model, pos) {
        var line = model.getLineContent(pos.line + 1);
        return new monaco.Position(pos.line + 1, Array.from(line).slice(0, pos.ch).join('').length + 1);
    }

    function range(model, result) {
        return monaco.Range.fromPositions(monacoPosition(model, result.start), monacoPosition(model, result.end));
    }

    function documentation(info) {
        // 文档含用户写的注释，只显示文本和原有的文档链接。
        var text = (info.doc || '').replace(/<br\s*\/?>/gi, '\n')
            .replace(/([\\`*_\[\]<>])/g, '\\$1').replace(/\n/g, '  \n');
        if (/^https?:\/\//i.test(info.url)) text += '\n\n[文档](' + info.url + ')';
        return { value: text };
    }

    function completionKind(type) {
        var kind = monaco.languages.CompletionItemKind;
        if (/^fn\(/.test(type)) return kind.Function;
        if (type === 'string' || type === 'number' || type === 'bool') return kind.Value;
        return !type || type === '?' ? kind.Variable : kind.Field;
    }

    // 用原有 Acorn 分词，避免把字符串、注释或嵌套表达式里的逗号算作外层实参。
    function currentCall(model, pos) {
        var tokens = acorn.tokenizer(model.getValue(), { ecmaVersion: 10 });
        var end = model.getOffsetAt(pos), stack = [];
        try {
            while (true) {
                var token = tokens.getToken(), label = token.type.label;
                if (token.start >= end || label === 'eof') break;
                if (label === '(' || label === '[' || label === '{' || label === '${') {
                    stack.push({ label: label, offset: token.start, index: 0 });
                } else if (label === ')' || label === ']' || label === '}') {
                    stack.pop();
                } else if (label === ',' && stack.length) {
                    stack[stack.length - 1].index++;
                }
            }
        } catch (error) {
            // 输入中的字符串或正则可能未闭合，仍可使用已识别的调用位置。
        }
        for (var i = stack.length - 1; i >= 0; i--) {
            if (stack[i].label === '(') return stack[i];
        }
    }

    // fn(callback: fn(x: number, y: number), ...) 中的嵌套类型也可含逗号。
    function signature(info, index) {
        var label = (info.exprName || info.name || 'fn') + info.type.slice(2);
        var parameters = [], start = label.indexOf('(') + 1, depth = 0;
        for (var i = start; i < label.length; i++) {
            var ch = label[i];
            if (!depth && (ch === ',' || ch === ')')) {
                if (i > start) parameters.push({ label: [start, i] });
                if (ch === ')') break;
                start = i + 1;
                while (label[start] === ' ') start++;
            } else if ('([{'.includes(ch)) depth++;
            else if (')]}'.includes(ch)) depth--;
        }
        return {
            value: {
                signatures: [{ label: label, parameters: parameters, documentation: documentation(info) }],
                activeSignature: 0, activeParameter: index
            },
            dispose: function () {}
        };
    }

    function attach(cm, server) {
        var model = cm.getModel();
        var selector = { language: 'javascript', pattern: model.uri.path };
        var enabled = false, version, lintTimer, hintTimer;

        // 本地 Tern 同步执行。一次编辑只同步一次全文，之后移动光标复用同一份分析结果。
        function query(pos, type, options) {
            var result;
            var request = {
                query: Object.assign({
                    type: type, file: 'doc', end: ternPosition(model, pos), lineCharPositions: true
                }, options)
            };
            if (version !== model.getVersionId()) {
                request.files = [{ type: 'full', name: 'doc', text: model.getValue() }];
                version = model.getVersionId();
            }
            server.request(request, function (error, data) {
                if (!error) result = data;
            });
            return result;
        }

        var expandDocs = true;
        monaco.languages.registerCompletionItemProvider(selector, {
            triggerCharacters: ['.', '"', "'"],
            provideCompletionItems: function (_, pos) {
                if (!enabled) return;
                var data = query(pos, 'completions', { types: true, docs: true, urls: true, caseInsensitive: true });
                if (!data || data.start.line !== data.end.line) return;
                var replace = range(model, data);
                var line = model.getLineContent(pos.lineNumber);
                var before = line.slice(0, replace.startColumn - 1);
                var after = line.slice(replace.endColumn - 1);
                var suffix = '';
                // 输入 core.material.bgms["bg 时补齐引号和方括号，跳过 Monaco 自动插入的闭合符。
                var bracket = before.match(/\[(["'])$/);
                if (bracket && data.isProperty) {
                    if (after[0] !== bracket[1]) suffix = bracket[1] + (after[0] === ']' ? '' : ']');
                    else if (after[1] !== ']') {
                        replace = replace.setEndPosition(pos.lineNumber, replace.endColumn + 1);
                        suffix = bracket[1] + ']';
                    }
                }
                return {
                    suggestions: data.completions.map(function (item) {
                        return {
                            label: item.displayName || item.name,
                            filterText: item.name,
                            kind: completionKind(item.type),
                            detail: item.type,
                            documentation: documentation(item),
                            insertText: item.name + suffix,
                            range: replace
                        };
                    })
                };
            },
            resolveCompletionItem: function (item) {
                // 默认展开原有的候选说明，之后尊重用户对详情面板的开关。
                if (expandDocs && (item.detail || item.documentation.value)) {
                    expandDocs = false;
                    requestAnimationFrame(function () {
                        if (cm.hasTextFocus()) cm.trigger('mota', 'toggleSuggestionDetails');
                    });
                }
                return item;
            }
        });

        function getDocumentation(pos) {
            var data = query(pos, 'documentation');
            if (data && (data.doc || data.url || /^fn\(/.test(data.type))) return data;
        }

        monaco.languages.registerHoverProvider(selector, {
            provideHover: function (_, pos) {
                if (!enabled) return;
                var data = getDocumentation(pos);
                if (!data) return;
                var content = documentation(data);
                if (data.type) content.value = '```js\n' + data.type + '\n```\n' + content.value;
                return { contents: [content] };
            }
        });

        monaco.languages.registerSignatureHelpProvider(selector, {
            signatureHelpTriggerCharacters: ['(', ','],
            signatureHelpRetriggerCharacters: [')'],
            provideSignatureHelp: function (_, pos) {
                if (!enabled) return;
                var call = currentCall(model, pos);
                if (!call) return;
                var data = query(model.getPositionAt(call.offset), 'type', { preferFunction: true });
                if (data && /^fn\(/.test(data.type)) return signature(data, call.index);
            }
        });

        monaco.languages.registerDefinitionProvider(selector, {
            provideDefinition: function (_, pos) {
                var data = query(pos, 'definition');
                if (data && data.file === 'doc') return { uri: model.uri, range: range(model, data) };
            }
        });
        monaco.languages.registerRenameProvider(selector, {
            provideRenameEdits: function (_, pos, newName) {
                var data = query(pos, 'rename', { newName: newName, fullDocs: true });
                if (!data) return { edits: [], rejectReason: '当前不是可重命名的变量' };
                return {
                    edits: data.changes.map(function (change) {
                        return {
                            resource: model.uri, versionId: model.getVersionId(),
                            textEdit: { range: range(model, change), text: change.text }
                        };
                    })
                };
            }
        });

        cm.onDidChangeModelContent(function () {
            clearTimeout(lintTimer);
            if (enabled) lintTimer = setTimeout(function () { lint(model, true); }, 350);
        });
        cm.onDidChangeCursorPosition(function (event) {
            clearTimeout(hintTimer);
            if (!enabled) return;
            hintTimer = setTimeout(function () {
                if (!cm.hasTextFocus() || !cm.getSelection().isEmpty()) return;
                var pos = cm.getPosition();
                if (model.getWordAtPosition(pos) && getDocumentation(pos)) {
                    cm.trigger('mota', 'editor.action.showHover', { focus: 'noAutoFocus' });
                }
                // 键盘输入由 Monaco 触发参数提示，移动光标回到已有实参时也要提示。
                if (event.source !== 'keyboard' || event.reason === monaco.editor.CursorChangeReason.Explicit) {
                    cm.trigger('mota', 'editor.action.triggerParameterHints');
                }
            }, 300);
        });

        return {
            setEnabled: function (value) {
                enabled = value;
                clearTimeout(lintTimer);
                clearTimeout(hintTimer);
                cm.updateOptions({
                    quickSuggestions: value && { other: true, strings: true, comments: true },
                    suggestOnTriggerCharacters: value,
                    parameterHints: { enabled: value }
                });
                lint(model, value);
            },
            hasError: function () {
                clearTimeout(lintTimer);
                return enabled && lint(model, true);
            },
            jumpToDefinition: function () {
                var pos = cm.getPosition();
                var variable = null;
                if (!model.getWordAtPosition(pos) && !/[)\]]$/.test(model.getLineContent(pos.lineNumber).slice(0, pos.column - 1))) {
                    variable = prompt('跳转到变量');
                    if (!variable) return;
                }
                var data = query(pos, 'definition', { variable: variable });
                if (data && !data.file && data.url) return editor_multi.openUrl(data.url);
                if (variable && data && data.file === 'doc') {
                    var target = range(model, data);
                    cm.setSelection(target);
                    cm.revealRangeInCenterIfOutsideViewport(target);
                    return;
                }
                cm.trigger('mota', 'editor.action.revealDefinition');
            }
        };
    }

    return { create: create, bind: bind, attach: attach };
})();
