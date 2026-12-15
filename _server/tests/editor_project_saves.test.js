const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const script = fs.readFileSync(require.resolve('../editor_project_saves.js'), 'utf8');

function setup() {
    let hooks;
    const queue = [], classes = new Set();
    const ui = {
        dirty:false,
        highlightSaveFloorButton() { this.dirty = true; },
        unhighlightSaveFloorButton() { this.dirty = false; }
    };
    const editor = {
        currentFloorId:'MT1', uifunctions:ui,
        file:{saveFloorFile(done) { queue.push(done); }}
    };
    const notice = {
        hidden:true, firstElementChild:{}, querySelector:() => ({}),
        classList:{contains:key => classes.has(key), toggle:(key,on) => on ? classes.add(key) : classes.delete(key)}
    };
    const api = vm.createContext({
        editor, core:{}, window:{addEventListener() {}}, setTimeout() {}, clearTimeout() {},
        document:{getElementById:id => id === 'fileSaveNotice' ? notice : {querySelectorAll:() => []}},
        installWorkshopWriteGuard(options) { hooks = options; return {busy:false}; }
    });
    vm.runInContext(script, api);
    api.workshopProjectVersions = () => ({baselines:new Map()});
    api.installWorkshopSaves();
    const save = () => editor.file.saveFloorFile(error => {
        if (error) throw Error(error);
        ui.unhighlightSaveFloorButton();
    });
    return {editor, ui, queue, hooks, notice, save};
}

test('旧保存回调不清除等待期间继续绘图留下的标记，最新回调照常清除', () => {
    const {ui, queue, save} = setup();
    ui.highlightSaveFloorButton();
    save();
    ui.highlightSaveFloorButton();
    save();
    queue.shift()(null);
    assert.equal(ui.dirty, true);
    queue.shift()(null);
    assert.equal(ui.dirty, false);
});

test('切换楼层后阻止旧回调清标，正常切层和手动清标仍生效', () => {
    const {editor, ui, queue, save} = setup();
    ui.highlightSaveFloorButton();
    save();
    editor.currentFloorId = 'MT2';
    queue.shift()(null);
    assert.equal(ui.dirty, true);
    ui.unhighlightSaveFloorButton();
    assert.equal(ui.dirty, false);
});

test('旧版失败回调抛错不影响后续保存，冲突本身不会变成额外一次绘图', () => {
    const {ui, queue, hooks, save} = setup();
    save();
    save();
    hooks.onConflict({path:'project/floors/MT1.js', message:'同一格已被修改'});
    assert.equal(ui.dirty, true);
    assert.throws(() => queue.shift()('保存失败'), /保存失败/);
    queue.shift()(null);
    assert.equal(ui.dirty, false);
});

test('其他文件的保存和合并成功都不能盖住失败提示，同一文件重试成功后关闭', () => {
    const {notice, hooks, ui} = setup();
    const file = 'project/items.js', other = 'project/enemys.js';
    hooks.onConflict({path:file, message:'道具表未保存'});
    hooks.onSaved(other);
    hooks.onMerged(other);
    assert.equal(ui.dirty, false);
    assert.equal(notice.hidden, false);
    assert.equal(notice.firstElementChild.textContent, '道具表未保存');
    hooks.onSaved(file);
    assert.equal(notice.hidden, true);
    hooks.onMerged(file);
    assert.match(notice.firstElementChild.textContent, /已合并/);
    assert.equal(notice.classList.contains('problem'), false);
});
