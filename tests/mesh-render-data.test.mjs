import test from 'node:test';
import assert from 'node:assert/strict';
import {packMeshRenderIndices,prepareMeshRenderData} from '../app/src/main/assets/js/mesh-render-data.mjs';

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
