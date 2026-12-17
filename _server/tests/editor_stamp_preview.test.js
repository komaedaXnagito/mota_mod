const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const script = fs.readFileSync(require.resolve('../editor_asset_stamps.js'),'utf8');

// 用最小 DOM 记录实际创建和观察的缩略图数量，防止预览只用 CSS 隐藏多余卡片。
function setup(length,previewRows) {
    const items = Array.from({length},(_,x)=>({name:'组合'+x,images:'a',x,y:0,width:1,height:2}));
    const cards = [], observed = new Set(), picks = [];
    let created = 0;
    const context = vm.createContext({
        core:{material:{images:{tilesets:{a:{width:32*length,height:64}}}}},
        document:{
            getElementById:()=>({querySelector:()=>({})}),
            createElement() {
                created++;
                const buttons = Array.from({length:3},()=>({setAttribute(){},click(){this.onclick();}}));
                const canvas = {dataset:{}};
                return {
                    classList:{toggle(){}},
                    querySelectorAll:()=>buttons,
                    querySelector:sel=>sel==='canvas'?canvas:sel==='.stampPick'?buttons[0]:{},
                    remove() { cards.splice(cards.indexOf(this),1); }
                };
            }
        },
        IntersectionObserver:class {
            observe(node) { observed.add(node); }
            unobserve(node) { observed.delete(node); }
            disconnect() { observed.clear(); }
        }
    });
    vm.runInContext(script,context);
    const stamps = context.createWorkshopStamps({
        icon:()=>'', selected:()=>({}), choose:tile=>picks.push(tile)
    });
    stamps.index(items);
    const view = stamps.view({}, {style:{},append:card=>cards.push(card)}, items, previewRows);
    return {view, items, cards, observed, picks, get created() { return created; }};
}

test('全部只挂载两行组合，拖宽补齐卡片，缩窄释放多出的缩略图',()=>{
    const s = setup(10000,2), {view,items,cards,observed,picks} = s;
    assert.equal(view.layout(423),168);
    assert.equal(view.count,2);
    assert.equal(s.created,2);
    assert.ok(view.hasMore);
    const first = cards[0];
    assert.equal(view.layout(424),168);
    assert.equal(view.count,4);
    assert.equal(s.created,4);
    assert.equal(observed.size,4);
    assert.equal(cards[0],first);
    assert.equal(view.first(84,true),items[2]);
    assert.equal(view.offset(items[2]),84);
    view.layout(220);
    assert.equal(cards.length,2);
    assert.equal(cards[0],first);
    assert.equal(observed.size,2);
    assert.equal(view.first(168,true),undefined);
    assert.deepEqual(picks,[items[2]]);
    view.destroy();
    assert.equal(observed.size,0);
});

test('预览宽度足够时不显示更多，独立栏和浮窗保留所有组合',()=>{
    const {view} = setup(5,2);
    assert.equal(view.layout(640),168);
    assert.equal(view.count,5);
    assert.equal(view.hasMore,false);
    view.layout(424);
    assert.equal(view.count,4);
    assert.equal(view.hasMore,true);
    const full = setup(5);
    assert.equal(full.view.layout(220),420);
    assert.equal(full.view.count,5);
    assert.equal(full.view.hasMore,false);
    assert.equal(full.view.first(336),full.items[4]);
    assert.equal(full.view.layout(424),252);
    assert.equal(full.created,5);
});
