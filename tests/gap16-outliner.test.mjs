import test from 'node:test';import assert from 'node:assert/strict';
import * as o from '../app/src/main/assets/js/outliner.mjs';
import {collectSceneItems} from '../app/src/main/assets/js/scene-tree.mjs';
test('ordinary outliner window bounds thousands of objects and clamps last page',()=>{
 const root={children:Array.from({length:2000},(_,i)=>({uuid:'m'+i,name:'Mesh '+i,isMesh:true,children:[]}))};
 const items=collectSceneItems(root),nodes=new Map(root.children.map(n=>[n.uuid,n]));
 const page=o.outlinerWindow(items,nodes,{offset:1984,limit:64});
 assert.equal(page.total,2000);assert.equal(page.offset,1984);assert.equal(page.items.length,16);assert.equal(page.items.at(-1).item.id,'m1999');
 const bounded=o.outlinerWindow(items,nodes,{offset:5000,limit:64});assert.equal(bounded.offset,1984);
});
test('ordinary hierarchy filters a collection or case-insensitive name across all pages, not just visible rows',()=>{
 const a={uuid:'a',name:'Upper',isMesh:true,children:[]},b={uuid:'b',name:'Lower',isMesh:true,children:[]};
 const nodes=new Map([['a',a],['b',b]]);o.organization.set(b,{group:'Furniture',locked:true});
 const items=collectSceneItems({children:[a,b]});
 assert.deepEqual(o.outlinerWindow(items,nodes,{query:'FURNITURE'}).items.map(e=>e.item.id),['b']);
 const selected=o.outlinerWindow(items,nodes,{revealId:'b',limit:1});assert.equal(selected.offset,1);
});
test('hierarchy collection is linear iterative for deep nested and skips mesh overlays',()=>{
 let root={children:[]},parent=root;for(let i=0;i<12000;i++){const child={uuid:'n'+i,name:'Group '+i,children:[]};parent.children.push(child);parent=child;}
 parent.children.push({name:'Part',uuid:'mesh',isMesh:true,children:[]});root.children.push({uuid:'helper',children:[{uuid:'overlay',isMesh:true,userData:{componentOverlay:true},children:[]}]});
 const items=collectSceneItems(root);assert.equal(items.length,12001);assert.equal(items.at(-1).depth,12000);assert.equal(items.at(-1).id,'mesh');
});
