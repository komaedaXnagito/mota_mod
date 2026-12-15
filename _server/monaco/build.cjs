// 仅在更新 Monaco 时运行。样板直接使用同目录下的离线构建产物。
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.dirname(require.resolve('monaco-editor/package.json'));
const options = {
    absWorkingDir: __dirname,
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2020',
    legalComments: 'inline'
};

// 只加载编辑器与 JavaScript 高亮，语言服务由样板的 Tern 和 JSHint 提供。
esbuild.buildSync({
    ...options,
    stdin: {
        resolveDir: root,
        contents: `
            import './esm/vs/basic-languages/javascript/javascript.contribution.js';
            export * from './esm/vs/editor/edcore.main.js';
        `
    },
    globalName: 'monaco',
    loader: { '.ttf': 'dataurl' },
    outfile: 'monaco.js'
});
esbuild.buildSync({
    ...options,
    entryPoints: [path.join(root, 'esm/vs/editor/editor.worker.js')],
    outfile: 'editor.worker.js'
});
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(__dirname, 'LICENSE.monaco'));
fs.copyFileSync(path.join(root, 'ThirdPartyNotices.txt'), path.join(__dirname, 'ThirdPartyNotices.txt'));
