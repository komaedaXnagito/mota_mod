const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync(require.resolve('../editor_asset_grid.js'), 'utf8');
const items = Array.from({length:16480}, (_, i) => ({id:'X' + (10000 + i), i}));

// 只模拟虚拟列表读写的 DOM 和滚动范围，无需浏览器依赖。
class Element {
    style = {};
    dataset = {};
    children = [];
    append(child) { this.insertBefore(child, null); }
    insertBefore(child, next) {
        child.remove();
        const at = next ? this.children.indexOf(next) : this.children.length;
        assert.ok(at >= 0);
        this.children.splice(at, 0, child);
        child.parent = this;
    }
    remove() {
        if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
    }
    replaceChildren(...children) { this.children = children; }
    querySelector() { return this.more; }
}

function header() {
    return Object.assign(new Element(), {more:{hidden:false}, offsetHeight:41});
}

function setup(width=284, height=520) {
    const viewport = new Element(), frames = new Map(), listeners = {};
    viewport.clientWidth = width;
    viewport.clientHeight = height;
    let allocated = 0, bound = 0, scrollTop = 0, resize;
    viewport.addEventListener = (key, fn) => listeners[key] = fn;
    viewport.removeEventListener = key => delete listeners[key];
    Object.defineProperty(viewport, 'scrollTop', {
        get: () => scrollTop,
        set(value) {
            const total = viewport.children.flatMap(s => s.children)
                .reduce((h, node) => h + (node.offsetHeight ?? parseInt(node.style.height)), 0);
            scrollTop = Math.max(0, Math.min(total - viewport.clientHeight, value));
        }
    });
    const context = vm.createContext({
        document: {createElement: () => new Element()},
        getComputedStyle: () => ({paddingLeft:'0',paddingRight:'0',paddingTop:'0'}),
        requestAnimationFrame(fn) { frames.set(0, fn); return 0; },
        cancelAnimationFrame(id) { frames.delete(id); },
        ResizeObserver:class {
            constructor(fn) { resize = fn; }
            observe() {}
            disconnect() { resize = null; }
        }
    });
    vm.runInContext(source, context);
    const grid = context.createWorkshopTileGrid({
        viewport,
        createTile() { allocated++; return new Element(); },
        bindTile(button, info) { bound++; button.info = info; }
    });
    return {
        viewport, grid, frames, listeners,
        get bound() { return bound; }, get allocated() { return allocated; },
        scroll(y) { viewport.scrollTop = y; listeners.scroll(); },
        flush() { for (const fn of frames.values()) fn(); frames.clear(); },
        resize(w) { viewport.clientWidth = w; resize(); },
        tiles(i=0) { return viewport.children[i].children.at(-1).children; }
    };
}

test('16480 格仅挂载可视行与缓冲行，滚动一行只重绘一行，快速跳转能到末尾', () => {
    const s = setup();
    s.grid.setSections([{name:'额外素材',items,header:header()}]);
    assert.equal(s.grid.firstVisible(),items[0]);
    assert.ok(s.allocated < 80);
    const pitch = parseInt(s.tiles()[0].style.height) + 6;
    s.scroll(pitch * 80);
    s.flush();
    const {bound, allocated} = s;
    const common = s.tiles().find(el => el.info.i === 422);
    s.scroll(pitch * 81);
    s.flush();
    assert.equal(s.grid.firstVisible().i,405);
    let chosen;
    for (const el of s.tiles()) el.click = () => chosen = el.info;
    s.grid.chooseFirst();
    assert.equal(chosen,items[405]);
    assert.equal(s.bound-bound,5);
    assert.equal(s.allocated,allocated);
    assert.equal(common,s.tiles().find(el => el.info.i === 422));
    s.scroll(43000);
    s.scroll(21000);
    s.scroll(Infinity);
    assert.equal(s.frames.size,1);
    s.flush();
    assert.equal(s.tiles().at(-1).info,items.at(-1));
    assert.equal(s.grid.bookmark(),items.at(-1));
    assert.ok(s.allocated < 100);
    s.scroll(0);
    s.flush();
    assert.equal(s.grid.bookmark(),items[0]);
    assert.ok(s.tiles().every((el,i) => el.info.i===i));
});

test('拖宽和缩回保留原素材，浮窗可跨列数定位，隐藏后恢复仍能选末尾', () => {
    const s = setup(), panel = setup(0);
    s.grid.setSections([{name:'额外素材',items,header:header()}]);
    assert.ok(s.grid.reveal({id:items[4445].id}));
    const at = s.grid.firstVisible();
    assert.equal(at.i,4445);
    for (const w of [334,425,632,900,330,284]) {
        s.resize(w);
        assert.ok(s.tiles().some(el => el.info===at && parseInt(el.style.top)===s.viewport.scrollTop));
    }
    assert.equal(s.grid.firstVisible(),at);
    panel.grid.setSections([{name:'浮窗',items}]);
    assert.equal(panel.grid.firstVisible(),null);
    panel.grid.reveal(at);
    panel.resize(486);
    assert.ok(panel.tiles().some(el => el.info===at));
    assert.equal(panel.grid.bookmark(),at);
    for (let i=0;i<5;i++) {
        s.grid.reveal(panel.grid.bookmark());
        panel.grid.reveal(s.grid.bookmark());
    }
    assert.equal(s.grid.firstVisible(),at);
    assert.ok(panel.grid.reveal(items.at(-1)));
    assert.equal(panel.tiles().at(-1).info,items.at(-1));
    panel.viewport.clientHeight = 0;
    panel.resize(0);
    assert.equal(panel.grid.bookmark(),items.at(-1));
    panel.scroll(0);
    panel.grid.destroy();
    assert.equal(panel.frames.size,0);
    assert.equal(panel.listeners.scroll,undefined);
    assert.equal(panel.grid.firstVisible(),null);
});

test('预览按列数决定更多入口，收起仅保留标题，切换搜索立即绑定新内容', () => {
    const s = setup(), extra = header();
    s.grid.setSections([
        {name:'道具', items:[], header:header()},
        {name:'额外素材',items:items.slice(0,14),header:extra,previewRows:2}
    ]);
    assert.equal(s.tiles().length,0);
    assert.equal(s.tiles(1).length,10);
    assert.equal(extra.more.hidden,false);
    assert.equal(s.grid.reveal(items[12]),false);
    s.resize(410);
    assert.equal(extra.more.hidden,true);
    assert.equal(s.tiles(1).length,14);
    s.grid.setSections([{name:'搜索',items}],true);
    s.grid.reveal(items[105]);
    const top = s.viewport.scrollTop, first = s.grid.firstVisible().i;
    const refreshed = items.map(item=>({...item}));
    s.grid.setSections([{name:'搜索',items:refreshed}],false);
    assert.equal(s.viewport.scrollTop,top);
    assert.equal(s.grid.firstVisible(),refreshed[first]);
    s.grid.setSections([{name:'搜索', items:[items[34]]}],true);
    assert.equal(s.viewport.scrollTop,0);
    assert.equal(s.tiles()[0].info,items[34]);
    s.grid.setSections([]);
    assert.equal(s.grid.firstVisible(),null);
    assert.equal(s.viewport.children.length,0);
});

test('快速收起时产生的滚动不会重置浏览位置，调整高度不会重绘重叠图块', () => {
    const s = setup();
    s.grid.setSections([{name:'额外素材',items}]);
    s.grid.reveal(items[9115]);
    const first = s.grid.firstVisible(), bound = s.bound;
    s.viewport.clientHeight = 0;
    s.scroll(0);
    s.flush();
    s.resize(0);
    assert.equal(s.grid.firstVisible(),first);
    s.viewport.clientHeight = 520;
    s.resize(284);
    assert.equal(s.grid.firstVisible(),first);
    s.viewport.clientHeight = 360;
    s.resize(284);
    assert.equal(s.bound,bound);
    assert.equal(s.grid.firstVisible(),first);
});
