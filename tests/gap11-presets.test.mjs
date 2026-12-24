import test from 'node:test';
import assert from 'node:assert/strict';
import {presets} from '../app/src/main/assets/js/pg-presets.mjs';
import {registry} from '../app/src/main/assets/js/pg-registry.mjs';
import {normalizeGraph,evaluateGraphAsync} from '../app/src/main/assets/js/pg-runtime.mjs';
test('benchmark library contains 41 distinct editable recipes',()=>{
 assert.equal(presets.length,41);assert.equal(new Set(presets.map(p=>p.name)).size,41);
 assert.deepEqual(Object.fromEntries([...new Set(presets.map(p=>p.category))].map(c=>[c,presets.filter(p=>p.category===c).length])),{'Geometry':8,'Architecture':8,'Roads and cities':6,'Terrain':8,'Foliage':6,'Ecosystem':5});
});
for(const preset of presets)test('regenerate '+preset.name,async()=>{
 const graph=normalizeGraph(preset.graph,registry);
 const result=await evaluateGraphAsync(graph,registry);
 if(result.parts){assert.ok(result.parts.length>0);assert.ok(result.parts.some(p=>p.indices.length>=3));}
 else {assert.ok(result.groups.length>0);assert.ok(result.placed>0);}
 const reopened=JSON.parse(JSON.stringify(graph));
 assert.deepEqual(await evaluateGraphAsync(reopened,registry),result);
});
test('seed-driven generators change geometry across seeds, while explicitly static shapes remain deterministic',async()=>{
 for(const name of ['Machined cylinder','Sculpted sphere','Ripple surface','Urban district','Mountain valley','Broad oak','Mixed forest']){
  const g=presets.find(p=>p.name===name).graph;
  const a=await evaluateGraphAsync(g,registry),b=await evaluateGraphAsync({...g,seed:g.seed+1},registry);
  assert.notDeepEqual(a,b,name);
 }
});
