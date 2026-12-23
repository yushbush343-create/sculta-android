// CPU subdivision and authored-layer buffers only. Excludes draw/upload and JS heap.
import assert from 'node:assert/strict';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {startLevels,subdivide} from '../app/src/main/assets/js/multires.mjs';
import {compose} from '../app/src/main/assets/js/sculpt-layers.mjs';
for(const method of ['linear','smooth']){
 const times=[];
 for(let run=-2;run<7;run++){
  const geometry=new PlaneGeometry(2,2,64,64),p=geometry.attributes.position.array;
  const layers={base:p.slice(),active:0,items:Array.from({length:8},(_,j)=>({
   opacity:j/8,delta:Float32Array.from(p,(_,i)=>i%3===2?.001*Math.sin(i+j):0)
  }))};
  p.set(compose(layers));
  const state=startLevels(geometry),start=performance.now();
  const next=subdivide(state,method,layers),elapsed=performance.now()-start;
  if(run>=0)times.push(elapsed);
  assert.deepEqual(compose(next),state.levels[1].geometry.attributes.position.array);
  assert.equal(next.base.length,16641*3);
  if(run===6)console.log({method,medianMs:times.sort((a,b)=>a-b)[3],layers:next.items.length,
   vertices:next.base.length/3,stackBytes:next.base.byteLength+next.items.reduce((n,item)=>n+item.delta.byteLength,0)});
 }
}
