const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../editor_asset_sections.js'),'utf8');
const keys = ['star','stamps','地形','道具','怪物','角色','自动元件','额外素材'];

function setup() {
    const data = new Map();
    const element = () => ({
        children:[], setAttribute() {}, focus() {}, classList:{add(){}, toggle(){}},
        append(...parts) { this.children.push(...parts); }
    });
    const api = vm.createContext({
        document:{createElement:element},
        localStorage:{getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value)}
    });
    vm.runInContext(source,api);
    function open(storageKey) {
        let rows;
        const viewport = {
            parentNode:element(), querySelectorAll:()=>rows,
            getBoundingClientRect:()=>({top:0,bottom:600,height:600})
        };
        const sections = api.installWorkshopAssetSections({viewport,storageKey,icon:s=>s,refresh});
        function refresh() {
            rows = sections.keys(keys).map(key=>{
                const head = element();
                sections.controls(head,key,key,sections.folded(key),false);
                const [grip,toggle] = head.children;
                return {dataset:{group:key}, grip, toggle,
                    getBoundingClientRect:()=>({top:0,height:41}),
                    querySelector:sel=>sel==='.sectionGrip'?grip:toggle};
            });
        }
        refresh();
        return {keys:()=>Array.from(sections.keys(keys)), folded:sections.folded,
            row:key=>rows.find(r=>r.dataset.group===key)};
    }
    return {api,open};
}

test('升级后补进收藏和组合，忽略重复或已移除的栏目',()=>{
    const {api} = setup();
    assert.deepEqual(Array.from(api.workshopSectionOrder(keys,['道具','不存在','道具','怪物'])),
        ['道具','怪物','star','stamps','地形','角色','自动元件','额外素材']);
    assert.deepEqual(Array.from(api.workshopSectionOrder(keys,{})),keys);
});

test('收起与调序互相独立，按工程恢复，首尾移动不会循环',()=>{
    const {open} = setup();
    const group = open('project1');
    const move = (name,key)=>group.row(name).grip.onkeydown({key,preventDefault(){},stopPropagation(){}});
    group.row('怪物').toggle.onclick({});
    move('怪物','Home');
    move('怪物','ArrowUp');
    move('star','End');
    move('star','ArrowDown');
    move('stamps','ArrowDown');
    const again = open('project1');
    assert.deepEqual(again.keys(),['怪物','地形','stamps','道具','角色','自动元件','额外素材','star']);
    assert.equal(again.folded('怪物'),true);
    again.row('怪物').toggle.onclick({});
    assert.equal(open('project1').folded('怪物'),false);
    assert.deepEqual(open('project2').keys(),keys);
});
