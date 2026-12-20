import test from 'node:test';
import assert from 'node:assert/strict';
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {deltas} from '../app/src/main/assets/js/performance-face.mjs';

test('generated eyelid closure eases depth into the two welded support rows',()=>{
 for(const face of [{},{eyeSize:1,eyeSpacing:-1,noseWidth:-1,noseLength:1,cheekFullness:1}]){
  const c=animateCharacter(rigCharacter(createCharacter({face,hair:{strands:1}})));
  const g=buildCharacterExport(c).root.getObjectByName('Body').geometry;
  const targets=deltas(g,c.facePoints);
  for(const [side,ring] of c.facePoints.eyeRims.entries()){
   const patch=c.facePoints.eyeSupports[side],shape=targets[side];
   let peak=0;
   for(const [i,id] of ring.entries()){
    const z=shape.getZ(id);peak=Math.max(peak,Math.abs(z));
    assert.ok(Math.abs(shape.getZ(patch[i][0])-.22*z)<1e-7);
    assert.ok(Math.abs(shape.getZ(patch[i][1])-.57*z)<1e-7);
   }
   // The closing curve follows the rest rim, so a neutral face moves the rim
   // by about 0.5 mm in depth; the ratios above are checked to 1e-7 m.
   assert.ok(peak>.0003,'the fixture must exercise nontrivial depth motion');
  }
 }
});
