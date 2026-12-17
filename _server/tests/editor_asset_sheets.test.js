const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const api = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../editor_asset_sheets.js'),'utf8'),api);
const {workshopSheets,workshopSheetRect,workshopSheetCell,workshopSheetSearch} = api;

function tiles(images,cols,rows,base) {
    return Array.from({length:cols*rows},(_,i)=>({images,x:i%cols,y:Math.floor(i/cols),idnum:base+i}));
}

test('按登记顺序分图，保留原列数，非整格边缘不占位，长图不截到 3000 格',()=>{
    const images = {wall:{width:256,height:1024}, high:{width:256,height:30000}, tiny:{width:103,height:132}};
    const items = [...tiles('wall',8,32,120000),...tiles('high',8,937,280000),...tiles('tiny',3,4,290000)];
    const list = workshopSheets(items,images);
    assert.deepEqual(Array.from(list,s=>[s.name,s.start,s.cols,s.rows]),
        [['wall',0,8,32],['high',256,8,937],['tiny',7752,3,4]]);
    assert.equal(items[list[1].start+936*8+7].idnum,287495);
    assert.equal(workshopSheets(items,images,true).length,1);
    assert.equal(workshopSheets(items.slice(0,1),images),null);
    assert.equal(workshopSheets(items.slice(1),images),null);
    assert.equal(workshopSheets([...items.slice(0,22),...items.slice(7752)],images),null);
});

test('同一原图拖宽、缩窄或滚动后仍可从任意方向框选 3×5 圆亭',()=>{
    const sheet = {cols:8,rows:32};
    for (const cell of [23,32,47.5,64]) {
        const box = {left:40.25,top:100-25*cell,width:8*cell,height:32*cell};
        const at = (x,y)=>workshopSheetCell(sheet,box,box.left+(x+.5)*cell,box.top+(y+.5)*cell);
        for (const [a,b] of [[at(0,27),at(2,31)],[at(2,31),at(0,27)],[at(2,27),at(0,31)],[at(0,31),at(2,27)]]) {
            assert.deepEqual({...workshopSheetRect(a,b)},{x:0,y:27,width:3,height:5});
        }
        assert.deepEqual({...workshopSheetRect(at(2,4),at(2,4))},{x:2,y:4,width:1,height:1});
        assert.deepEqual({...workshopSheetRect(at(-1,-1),at(16,34))},{x:0,y:0,width:8,height:32});
    }
});

test('按文件名搜索保留完整原图，无结果和全量结果不产生多余的命中导航',()=>{
    const first = tiles('a.png',8,32,120000), last = tiles('b.png',3,4,130000);
    const all = first.concat(last);
    for (const matches of [[],first,last,all]) {
        const {items,hits} = workshopSheetSearch(all,matches);
        assert.deepEqual(items,matches);
        assert.equal(hits,null);
    }
});

test('按编号或关键词搜索可在原图中框选邻格，跨文件的命中保持原顺序',()=>{
    const first = tiles('a',8,32,120000), middle = tiles('b',3,4,130000), last = tiles('c',8,937,280000);
    const all = first.concat(middle,last);
    const pavilion = workshopSheetSearch(all,[first[216]]);
    assert.deepEqual(pavilion.items,first);
    assert.deepEqual(pavilion.hits,[first[216]]);
    assert.equal(pavilion.items[216+4*8+2].idnum,120250);
    const matches = [first[216],first[220],last[7495]];
    const {items,hits} = workshopSheetSearch(all,matches);
    assert.deepEqual(items,first.concat(last));
    assert.deepEqual(hits,matches);
    const list = workshopSheets(items,{a:{width:256,height:1024},c:{width:256,height:30000}});
    assert.equal(items[list[1].start+hits[2].y*list[1].cols+hits[2].x],last[7495]);
});
