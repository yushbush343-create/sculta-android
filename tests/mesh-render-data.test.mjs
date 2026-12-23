import test from 'node:test';
import assert from 'node:assert/strict';
import {packMeshRenderIndices,prepareMeshRenderData,refitPackedGeometryBounds} from '../app/src/main/assets/js/mesh-render-data.mjs';

test('render packing preserves index 65535 and leaves larger meshes wide',()=>{
 const small=new Uint32Array([65533,65534,65535]),large=new Uint32Array([65534,65535,65536]);
 assert.deepEqual(packMeshRenderIndices(small,65536),new Uint16Array(small));
 assert.strictEqual(packMeshRenderIndices(large,65537),large);
});

test('render preparation shares precomputed seam normals and computes matching bounds',()=>{
 const positions=new Float32Array([0,0,0,2,0,0,0,2,0]),indices=new Uint32Array([0,1,2]);
 const data=prepareMeshRenderData({positions,indices});
 assert.deepEqual(data.normals,new Float32Array([0,0,1,0,0,1,0,0,1]));
 assert.deepEqual(data.min,[0,0,0]);assert.deepEqual(data.max,[2,2,0]);assert.deepEqual(data.center,[1,1,0]);
 assert.equal(data.radius,Math.SQRT2);
 const normals=new Float32Array([0,1,0,0,0,1,1,0,0]);
 assert.strictEqual(prepareMeshRenderData({positions,indices,normals}).normals,normals);
 assert.throws(()=>prepareMeshRenderData({positions,indices,normals:new Float32Array(6)}),/invalid.*normals/i);
});

test('packed bounds refit shrinks old extrema and keeps the exact Three.js center and radius',async()=>{
 const {BufferAttribute,BufferGeometry}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new BufferGeometry();
 const positions=new Float32Array([0,-10,.1,100,0,-.1,2,2,3,-1,-1,4,0,1,-5]);
 g.setAttribute('position',new BufferAttribute(positions,3));
 g.computeBoundingBox();g.computeBoundingSphere();
 const box=g.boundingBox,sphere=g.boundingSphere;
 positions[1]=-1;positions[3]=1;
 const expected=g.clone();
 expected.computeBoundingBox();expected.computeBoundingSphere();
 assert.equal(refitPackedGeometryBounds(g),true);
 assert.equal(g.boundingBox,box);assert.equal(g.boundingSphere,sphere);
 assert.deepEqual(g.boundingBox,expected.boundingBox);
 assert.deepEqual(g.boundingSphere,expected.boundingSphere);
 g.morphAttributes.position=[new BufferAttribute(new Float32Array(positions.length),3)];
 assert.equal(refitPackedGeometryBounds(g),false);
});

test('parallel render halves preserve face order and recover from malformed replies',async()=>{
 const {prepareParallelRender,normalRange}=await import('../app/src/main/assets/js/mesh-render-data.mjs');
 const mesh={positions:new Float32Array([0,0,0,2,0,0,0,2,0,0,0,1,4,4,4]),
  indices:new Uint32Array([0,1,2,1,3,2,0,3,1])};
 const expected=prepareMeshRenderData(mesh);
 for(const fault of ['none','nan','short','failure']){
  let closed=0;
  const result=await prepareParallelRender(mesh,(blocks,positions,{start})=>{
   const values=normalRange(positions,blocks[0].values,start,positions.length);
   if(fault==='nan')values[0]=NaN;
   return {promise:fault==='failure'?Promise.reject(Error('failed')):Promise.resolve([{values:fault==='short'?values.slice(3):values}]),close(){closed++;}};
  },0);
  assert.equal(closed,1);assert.equal(result.parallelNormals,fault==='none');
  assert.deepEqual(result.data,expected);
 }
});
