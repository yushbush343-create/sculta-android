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
 const invalid=original.slice();invalid[0]=NaN;
 assert.throws(()=>refineCharacterWeights(state,src.attributes.skinIndex.array,invalid,17),/skin/i);
});
