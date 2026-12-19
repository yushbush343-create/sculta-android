import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {buildSculptConnectivity} from '../app/src/main/assets/js/sculpt-connectivity.mjs';
import * as sparse from '../app/src/main/assets/js/sparse-remesh.mjs';

function box(){
 const g=new T.BoxGeometry(2,2,2);
 return {positions:g.attributes.position.array,indices:g.index.array};
}

test('sparse remesh welds exact box seams and preserves volume, masks, and face sets',()=>{
 const input=box();
 input.mask=Float32Array.from({length:24},(_,i)=>(input.positions[i*3]+1)/2);
 input.faceIds=Uint8Array.from({length:12},(_,i)=>1+Math.floor(i/2));
 const sourcePositions=input.positions.slice(),sourceIndices=input.indices.slice();
 const result=sparse.runSparseRemesh([input],16,20000,true);
 assert.equal(buildSculptConnectivity(result.positions,result.indices).boundaryCount,0);
 assert.ok(Math.abs(result.originalVolume-8)<1e-6&&Math.abs(result.volume-8)<1e-6);
 assert.equal(result.mask.length,result.positions.length/3);
 assert.ok(result.mask.every((m,i)=>Math.abs(m-(result.positions[i*3]+1)/2)<1e-4));
 assert.equal(result.faceIds.length,result.indices.length/3);
 assert.equal(new Set(result.faceIds).size,6);
 assert.deepEqual(input.positions,sourcePositions);assert.deepEqual(input.indices,sourceIndices);
});

test('sparse option refuses fusion, open meshes, and outputs over the requested count',()=>{
 const input=box();
 assert.throws(()=>sparse.runSparseRemesh([input,input],16,20000),/one closed mesh/i);
 assert.throws(()=>sparse.runSparseRemesh([{...input,indices:input.indices.slice(0,-3)}],16,20000),/closed.*mesh/i);
 assert.throws(()=>sparse.runSparseRemesh([input],16,1000),/triangle budget/i);
});

test('sparse remesh reprojects all four vertex color channels onto the new surface',()=>{
 const input=box(),n=input.positions.length/3;
 input.colors=Float32Array.from({length:4*n},(_,i)=>{
  const j=Math.floor(i/4)*3,k=i%4;
  return k===0?(input.positions[j]+1)/2:k===1?(input.positions[j+1]+1)/2:k===2?.25:.25+.25*(input.positions[j+2]+1);
 });
 input.mask=Float32Array.from({length:n},(_,i)=>(input.positions[i*3]+1)/2);
 const result=sparse.runSparseRemesh([input],16,20000);
 assert.equal(result.colors.length,4*result.positions.length/3);
 assert.equal(result.mask.length,result.positions.length/3);
 for(let i=0;i<result.positions.length/3;i++){
  const [x,y,z]=result.positions.subarray(i*3,i*3+3);
  const expected=[(x+1)/2,(y+1)/2,.25,.25+.25*(z+1)];
  for(let k=0;k<4;k++)assert.ok(Math.abs(result.colors[i*4+k]-expected[k])<1e-4);
 }
 assert.throws(()=>sparse.runSparseRemesh([{...input,colors:new Float32Array(3)}],16,20000),/vertex color/i);
});
