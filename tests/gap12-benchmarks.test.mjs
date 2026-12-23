import './human-base.mjs';
import {readWear} from './human-base.mjs';
import {loadWear} from '../app/src/main/assets/js/human.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {benchmarkAssets,materializeBenchmark} from '../app/src/main/assets/js/asset-library-benchmarks.mjs';
await loadWear(['tee','jeans','jacket','sweater','hair-crop','hair-bob','hair-messy'],readWear);
test('sixty distinct legally sourced editable benchmark recipes, ten per family',()=>{
 assert.equal(benchmarkAssets.length,60);assert.equal(new Set(benchmarkAssets.map(a=>a.id)).size,60);
 const types=new Map();for(const a of benchmarkAssets){types.set(a.category,(types.get(a.category)??0)+1);assert.ok(a.provenance&&a.recipe&&a.name);}
 assert.equal(types.size,6);assert.ok([...types.values()].every(n=>n===10));assert.equal(new Set(benchmarkAssets.map(a=>JSON.stringify(a.recipe))).size,60);
});
for(const category of ['character','animation','prop','environment','procedural','effects']){
 test('materialize all '+category+' benchmark assets with actual editable geometry',async()=>{
  for(const a of benchmarkAssets.filter(a=>a.category===category)){
   const v=await materializeBenchmark(a.id);assert.equal(v.descriptor.id,a.id);assert.ok(v.root?.isObject3D,a.name);
   let mesh=0,skins=0;const mats=new Set();
   v.root.traverse(o=>{if(o.isMesh){mesh++;assert.ok(o.geometry.attributes.position.count>2);assert.ok(o.geometry.attributes.position.array.every(Number.isFinite));for(const m of Array.isArray(o.material)?o.material:[o.material])mats.add(m.name);if(o.isSkinnedMesh){skins++;assert.ok(o.geometry.attributes.skinWeight);assert.ok(o.skeleton.bones.length);}}});
   assert.ok(mesh>0,a.name);
   if(category==='character'||category==='animation'){assert.ok(skins>0,a.name);assert.ok(v.clips.some(c=>c.duration>0&&c.tracks.length),a.name);}
   if(category==='animation')assert.ok(v.motion?.tracks.length,a.name);
   if(category==='prop'||category==='environment')assert.ok(mats.size>=2,a.name);
   if(category==='environment')assert.ok(v.root.children.some(c=>c.isGroup&&c.children.length),a.name);
   if(category==='effects')assert.ok(v.extras.effects?.target,a.name);
   if(category==='procedural')assert.ok(v.recipe.nodes?.length,a.name);
   v.root.traverse(o=>{o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m?.dispose();});
  }
 });
}
