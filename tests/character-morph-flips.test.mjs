import test from 'node:test';
import assert from 'node:assert/strict';
import {Float32BufferAttribute,BufferGeometry,BufferAttribute} from '../app/src/main/assets/vendor/three/build/three.module.js';
import {deltas,keepOrientation,labels} from '../app/src/main/assets/js/performance-face.mjs';
import {buildFixture,SETTINGS} from '../scripts/character-lid-crease.mjs';

const normal=(p,d,w,a,b,c)=>{
  const at=(v,k)=>p[3*v+k]+w*d[3*v+k],u=[0,1,2].map(k=>at(b,k)-at(a,k)),v=[0,1,2].map(k=>at(c,k)-at(a,k));
  return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
};
// Triangles that invert or keep under 10% of their rest area.
function flips(positions,indices,target){
  let count=0;
  for(let i=0;i<indices.length;i+=3){
    const [a,b,c]=[indices[i],indices[i+1],indices[i+2]],n0=normal(positions,target,0,a,b,c);
    const rest=n0.reduce((s,x)=>s+x*x,0);
    for(const w of [.5,1]){
      const n=normal(positions,target,w,a,b,c);
      if(n0.reduce((s,x,j)=>s+x*n[j],0)<.1*rest)count++;
    }
  }
  return count;
}

test('brow and mouth targets never invert a triangle at half or full weight',()=>{
  for(const setting of SETTINGS){
    const {positions,indices,geometry,character}=buildFixture('average',setting);
    const targets=deltas(geometry,character.facePoints);
    for(let slot=2;slot<labels.length;slot++){
      assert.equal(flips(positions,indices,targets[slot].array),0,`${labels[slot]}, setting ${setting}`);
    }
  }
});

test('keepOrientation damps only what would invert and leaves safe motion alone',()=>{
  // Two triangles sharing an edge; vertex 3 moves across the shared edge.
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(new Float32Array([0,0,0, 1,0,0, 0,1,0, 1,1,0]),3));
  g.setIndex([0,1,2, 1,3,2]);
  const safe=new Float32BufferAttribute(new Float32Array([0,0,0, 0,0,0, 0,0,0, .1,.1,0]),3);
  const before=Array.from(safe.array);
  keepOrientation(g,safe);
  assert.deepEqual(Array.from(safe.array),before,'safe motion is unchanged');
  const bad=new Float32BufferAttribute(new Float32Array([0,0,0, 0,0,0, 0,0,0, -2,-2,0]),3);
  keepOrientation(g,bad);
  assert.ok(flips(g.attributes.position.array,g.index.array,bad.array)===0,'inverting motion is damped');
  assert.ok(bad.array[9]<0&&bad.array[9]>-2,'the vertex still moves, only less');
});
