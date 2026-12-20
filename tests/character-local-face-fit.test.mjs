import test from 'node:test';
import assert from 'node:assert/strict';
import {buildBody,createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';

test('limiting a raised brow does not shorten an independently requested chin',()=>{
 const face={browHeight:1,chinLength:.6};
 const fitted=createCharacter({face}),raw=createCharacter({face,facialDetails:false});
 assert.equal(fitted.facePoints.gridAxis,'vertical');
 assert.ok(fitted.facePoints.gridInfluence<1);
 const {firstVertex,segments}=buildBody(raw.marks).head;
 for(let i=firstVertex;i<firstVertex+2*segments;i++){
  assert.equal(fitted.meshes[0].positions[3*i+1],raw.meshes[0].positions[3*i+1]);
 }
 assert.deepEqual(fitted.facePoints.eyeRims.map(r=>r.length),[22,22]);
});
