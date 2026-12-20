import test from 'node:test';
import assert from 'node:assert/strict';
import {startLevels,subdivide} from '../app/src/main/assets/js/multires.mjs';
import {refineCharacterWeights} from '../scripts/refine-character-weights.mjs';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

test('refined character carries normalized skin weights through two bounded levels',()=>{
 const c=animateCharacter(rigCharacter(createCharacter({detailHands:true,hair:{strands:1}})));
 const src=buildCharacterExport(c).root.getObjectByName('Body').geometry;
 const rest=src.clone(); rest.deleteAttribute('skinWeight');rest.deleteAttribute('skinIndex');
 const state=startLevels(rest,undefined,{characterRest:true});
 const original=src.attributes.skinWeight.array.slice();
 for(let i=0;i<2;i++)subdivide(state,'smooth');
 const out=refineCharacterWeights(state,src.attributes.skinIndex.array,src.attributes.skinWeight.array,c.rig.bones.length);
 assert.equal(out.weights.length,4*state.levels[2].geometry.attributes.position.count);
 assert.equal(out.joints.length,out.weights.length);
 for(let i=0;i<out.weights.length;i+=4){
  const ids=new Set();let total=0;
  for(let j=0;j<4;j++){
   const w=out.weights[i+j],id=out.joints[i+j];
   assert.ok(Number.isFinite(w)&&w>=0&&w<=1);
   if(w){assert.ok(id<17&&!ids.has(id));ids.add(id);}
   total+=w;
  }
  assert.ok(Math.abs(total-1)<1e-6);
 }
 assert.deepEqual(src.attributes.skinWeight.array,original);
 const eight=refineCharacterWeights(state,src.attributes.skinIndex.array,original,17,{slots:8});
 assert.equal(eight.weights.length,out.weights.length*2);
 let extended=0;
 for(let i=0;i<eight.weights.length;i+=8){
  assert.ok(Math.abs(eight.weights.subarray(i,i+8).reduce((a,b)=>a+b,0)-1)<1e-6);
  if(eight.weights[i+4]>0)extended++;
 }
 assert.ok(extended>0,'fixture must exercise more than four influences');
 const invalid=original.slice();invalid[0]=NaN;
 assert.throws(()=>refineCharacterWeights(state,src.attributes.skinIndex.array,invalid,17),/skin/i);
});
