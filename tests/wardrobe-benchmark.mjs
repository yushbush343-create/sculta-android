// Run with node --expose-gc tests/wardrobe-benchmark.mjs
import assert from 'node:assert/strict';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import {fit,advance,reset,defaults} from '../app/src/main/assets/js/wardrobe.mjs';
const mesh=baseMesh({kind:'human'});
const state=fit(mesh,{...defaults,hair:'curves',wind:90});
const arrays=state.parts.map(p=>p.mesh.geometry.attributes.position.array);
function cycle(){
  reset(mesh,state);
  for(let i=0;i<60;i++){
    mesh.rotation.y=.35*Math.sin(i*Math.PI/30);
    advance(mesh,state,1/60,true);
  }
  state.parts.forEach((p,i)=>{
    assert.equal(arrays[i],p.mesh.geometry.attributes.position.array);
    assert(arrays[i].every(Number.isFinite));
  });
}
for(let i=0;i<4;i++) cycle();
global.gc();
const before=process.memoryUsage(),start=performance.now();
for(let i=0;i<20;i++) cycle();
const ms=(performance.now()-start)/1200;
global.gc();
const after=process.memoryUsage();
console.log({ms,heapDelta:after.heapUsed-before.heapUsed,bufferDelta:after.arrayBuffers-before.arrayBuffers});
