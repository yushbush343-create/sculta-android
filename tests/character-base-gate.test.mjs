import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {FEATURES} from '../app/src/main/assets/js/facial.mjs';
import {auditCharacterSkin} from '../app/src/main/assets/js/character-skin-audit.mjs';

test('base skins have only the three authored openings and one consistently wound surface',()=>{
 for(const bodyType of Object.keys(BODY_TYPES)){
  for(const value of [-1,0,1]){
   const face=Object.fromEntries(Object.keys(FEATURES).map(key=>[key,value]));
   const c=createCharacter({bodyType,face,detailHands:true,hair:{strands:1}});
   const {loopSizes,euler}=auditCharacterSkin(c.meshes[0],c.facePoints);
   assert.deepEqual(loopSizes,[22,22,26],bodyType);
   assert.equal(euler,-1,bodyType);
  }
 }
});
test('skin audit distinguishes a missing face, disconnected shells and reversed winding',()=>{
 const c=createCharacter({hair:{strands:1}});
 const {positions,indices}=c.meshes[0];
 assert.throws(()=>auditCharacterSkin({positions,indices:indices.slice(3)},c.facePoints),/opening|boundary/i);
 const reversed=indices.slice();
 [reversed[0],reversed[1]]=[reversed[1],reversed[0]];
 assert.throws(()=>auditCharacterSkin({positions,indices:reversed},c.facePoints),/winding/i);
 const split=Float32Array.from([...positions,0,4,0,1,4,0,0,4,1]);
 const isolated=Uint32Array.from([...indices,positions.length/3,positions.length/3+1,positions.length/3+2]);
 assert.throws(()=>auditCharacterSkin({positions:split,indices:isolated},c.facePoints),/connected/i);
});
