import test from 'node:test';
import assert from 'node:assert/strict';
import {PlaneGeometry} from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as transfer from '../app/src/main/assets/js/region-transfer.mjs';

test('untextured quad cages can retain masks, RGBA paint and intact face-set panels',()=>{
 const g=new PlaneGeometry(2,2),positions=g.attributes.position.array;
 const mask=Float32Array.from({length:4},(_,i)=>(positions[3*i]+1)*.5);
 const colors=Float32Array.from({length:16},(_,i)=>i%4===3?.3+.3*mask[Math.floor(i/4)]:mask[Math.floor(i/4)]);
 const source={positions,indices:Uint32Array.from(g.index.array),mask,colors,faceIds:Uint8Array.of(2,3)};
 const target={positions:Float32Array.of(-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 const result=transfer.transferQuadCagePaint(source,target,.05);
 assert.deepEqual(result.indices,target.indices);
 assert.deepEqual(result.positions,target.positions);
 assert.equal(result.uv,undefined);
 assert.deepEqual(result.mask,Float32Array.of(.25,.75,.75,.25));
 assert.ok(result.colors.every((v,i)=>Math.abs(v-(i%4===3?.3+.3*result.mask[Math.floor(i/4)]:result.mask[Math.floor(i/4)]))<1e-6));
 assert.ok(result.faceIds[0]>0&&result.faceIds[0]===result.faceIds[1]);
 assert.throws(()=>transfer.transferQuadCagePaint({...source,indices:source.indices.slice(1)},target,.05),/invalid.*projection/i);
 assert.throws(()=>transfer.transferQuadCagePaint(source,{...target,positions:target.positions.map((v,i)=>i%3===2?.2:v)},.05),/too far/i);
});

test('projected cage worker prepares compact render indices, normals and bounds off the editor thread',async()=>{
 const {projectCageAttributes}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const plane=new PlaneGeometry(2,2),source={positions:plane.attributes.position.array,indices:Uint32Array.from(plane.index.array),
  colors:new Float32Array(12).fill(.5)};
 const target={positions:Float32Array.of(-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0),indices:Uint32Array.of(0,1,2,0,2,3)};
 const result=projectCageAttributes({source,target,maxDistance:.05,paintOnly:true});
 assert.ok(result.indices instanceof Uint16Array);
 assert.ok(target.indices instanceof Uint32Array);
 assert.deepEqual(result.normals,Float32Array.of(0,0,1,0,0,1,0,0,1,0,0,1));
 assert.deepEqual(result.renderBounds.min,[-.5,-.5,0]);
 assert.deepEqual(result.renderBounds.max,[.5,.5,0]);
 assert.equal(result.renderBounds.radius,Math.SQRT1_2);
});

test('fresh untextured cage panels can receive material slots without splitting their diagonals',async()=>{
 const g=new PlaneGeometry(2,1,2,1);
 const source={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),materialIds:Uint8Array.of(0,0,1,1)};
 const target={positions:Float32Array.of(-1,-.5,0,0,-.5,0,1,-.5,0,-1,.5,0,0,.5,0,1,.5,0),
  indices:Uint32Array.of(0,1,4,0,4,3,1,2,5,1,5,4)};
 const out=transfer.transferQuadCagePaint(source,target,.02);
 assert.deepEqual(out.materialIds,Uint8Array.of(0,0,1,1));
 assert.deepEqual(out.indices,target.indices);
 const partial={...target,indices:target.indices.slice(0,6)};
 assert.throws(()=>transfer.transferQuadCagePaint(source,partial,.02),/lost.*material/i);
 const {projectCageAttributes}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const grouped=projectCageAttributes({source:{...source,materialIds:Uint8Array.of(1,1,0,0),faceIds:Uint8Array.of(5,5,8,8)},
  target,maxDistance:.02,paintOnly:true});
 assert.deepEqual(grouped.materialIds,Uint8Array.of(0,0,1,1));
 assert.deepEqual(grouped.faceIds,Uint8Array.of(8,8,5,5));
 assert.deepEqual(Array.from(grouped.indices),[...target.indices.subarray(6),...target.indices.subarray(0,6)]);
});

test('textured material charts keep both UV sets and labels when grouped after panel projection',async()=>{
 const {projectCageAttributes}=await import('../app/src/main/assets/js/guided-quad-worker.mjs');
 const g=new PlaneGeometry(2,1,2,1),uv=g.attributes.uv.array;
 const source={positions:g.attributes.position.array,indices:Uint32Array.from(g.index.array),uv,
  uvAlt:Float32Array.from(uv,(x,i)=>i%2?x:.2+.6*x),materialIds:Uint8Array.of(1,1,0,0),
  faceIds:Uint8Array.of(3,3,7,7)};
 const target={positions:Float32Array.of(-1,-.5,0,0,-.5,0,1,-.5,0,-1,.5,0,0,.5,0,1,.5,0),
  indices:Uint32Array.of(0,1,4,0,4,3,1,2,5,1,5,4)};
 const result=projectCageAttributes({source,target,maxDistance:.02,paintOnly:false});
 assert.deepEqual(result.materialIds,Uint8Array.of(0,0,1,1));
 assert.deepEqual(result.faceIds,Uint8Array.of(7,7,3,3));
 assert.equal(result.positions.length/3,8,'Two independent chart edges at the material border.');
 assert.equal(result.uv.length,result.uvAlt.length);
 assert.ok(result.uvAlt.every((v,i)=>i%2||Math.abs(v-(.2+.6*result.uv[i]))<1e-6));
});
