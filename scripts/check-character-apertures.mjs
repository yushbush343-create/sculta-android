// Exhaust the corners of the original face control box at default height.
import assert from 'node:assert/strict';
import {FEATURES} from '../app/src/main/assets/js/facial.mjs';
import {createCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
const keys=Object.keys(FEATURES);
assert.equal(keys.length,10);
const start=performance.now(),timings=[],axes={vertical:0,horizontal:0,both:0};
let limited=0,minimum=1;
const neutral=createCharacter().facePoints.eyeRims;
for(let mask=0;mask<2**keys.length;mask++){
  const face=Object.fromEntries(keys.map((k,i)=>[k,mask>>i&1?1:-1]));
  const before=performance.now();
  try{
    const c=createCharacter({face,hair:{strands:1}});
    timings.push(performance.now()-before);
    assert.equal(c.spec.connectedLips,true);
    assert.deepEqual(c.facePoints.eyeRims,neutral);
    assert.deepEqual(c.spec.face,face);
    assert.ok(c.meshes[0].positions.every(Number.isFinite));
    if(c.facePoints.gridInfluence!==undefined){
      limited++;
      assert.ok(Object.hasOwn(axes,c.facePoints.gridAxis));
      axes[c.facePoints.gridAxis]++;
      minimum=Math.min(minimum,c.facePoints.gridInfluence);
    }
  }catch(error){
    console.error({mask,face});
    throw error;
  }
}
timings.sort((a,b)=>a-b);
console.log({samples:timings.length,limited,axes,minimum,elapsedMs:performance.now()-start,
  medianMs:timings[Math.floor(timings.length*.5)],p95Ms:timings[Math.floor(timings.length*.95)]});
