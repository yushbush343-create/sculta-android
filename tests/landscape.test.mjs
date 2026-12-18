import test from 'node:test';
import assert from 'node:assert/strict';
import {generate,defaults,validate} from '../app/src/main/assets/js/landscape-core.mjs';

test('detect disconnected cycles, duplicate nodes, missing links and unbounded edits',()=>{
 for(const nodes of [[{id:'h',op:'noise',value:1},{id:'a',op:'scale',input:'a',value:1}],
 [defaults.nodes[0],defaults.nodes[0]],[{id:'x',op:'scale',value:1,input:'bad'}]])
   assert.throws(()=>validate({...defaults,nodes}));
 assert.throws(()=>validate({...defaults,trees:20000}));
 assert.throws(()=>validate({...defaults,brushes:[{x:0,y:0,radius:-1,height:1}]}));
});
test('seeded scatter obeys distance and matches terrain samples',()=>{
 const a=generate(defaults);
 assert.deepEqual(a,generate(JSON.parse(JSON.stringify(defaults))));
 assert.notDeepEqual(a,generate({...defaults,seed:42}));
 assert.ok(a.points.length>5);
 for(const [i,p] of a.points.entries()){
   assert.equal(p.y,a.heights[p.index]);
   for(const q of a.points.slice(0,i)) assert.ok(Math.hypot(q.x-p.x,q.z-p.z)>=defaults.spacing);
 }
});
test('graph ordering, brush locality and reference heights',()=>{
 const o={...defaults,nodes:[{id:'twice',op:'scale',input:'a',value:2},{id:'a',op:'reference'}],
 output:'twice',reference:Array(256).fill(.5),brushes:[{x:.5,y:.5,radius:.2,height:1}]};
 const {heights,width}=generate(o);
 assert.equal(heights[0],1);
 assert.equal(heights[(width*width-1)/2],2);
});
test('assistant can inspect and propose changes without replacing a landscape',async()=>{
 const {plan}=await import('../app/src/main/assets/js/landscape-core.mjs');
 const original=JSON.stringify(defaults);
 const result=plan(defaults,JSON.stringify({trees:100,spacing:10}));
 assert.ok(result.suggestions.length);
 assert.equal(JSON.stringify(defaults),original);
 assert.throws(()=>plan(defaults,'{"output":"unknown"}'),/Missing/);
});
