import test from 'node:test';
import assert from 'node:assert/strict';

const source={
  positions:new Float32Array([0,0,0, 1,0,0, 0,1,0]),
  indices:new Uint32Array([0,1,2]),
  skinIndices:new Uint16Array([0,0,0,0, 1,0,0,0, 2,0,0,0]),
  skinWeights:new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0]),
  boneCount:3
};

test('retopology copies normalized source surface weights using barycentrics',async()=>{
 const {transferSkinWeights}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const target=new Float32Array([.25,.25,0, 1,0,0]);
 const before=structuredClone(source);
 const result=transferSkinWeights(source,target,.1);
 assert.deepEqual(Array.from(result.skinIndices),[0,1,2,0,1,0,0,0]);
 assert.deepEqual(Array.from(result.skinWeights),[.5,.25,.25,0,1,0,0,0]);
 assert.deepEqual(source,before);
});

test('retopology skin transfer rejects distant points and malformed source influences',async()=>{
 const {transferSkinWeights}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const near=new Float32Array([.25,.25,0]);
 const distant=new Float32Array([.25,.25,2]);
 assert.throws(()=>transferSkinWeights(source,distant,.1),/too far/i);
 const skinIndices=source.skinIndices.slice();skinIndices[0]=3;
 assert.throws(()=>transferSkinWeights({...source,skinIndices},near,.1),/invalid.*skin/i);
 const skinWeights=source.skinWeights.slice();skinWeights[0]=0;
 assert.throws(()=>transferSkinWeights({...source,skinWeights},near,.1),/invalid.*skin/i);
});

test('barycentric weight transfers retain only the four greatest influences',async()=>{
 const {transferSkinWeights}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const packed={...source,boneCount:6,
  skinIndices:new Uint16Array([0,1,0,0,2,3,0,0,4,5,0,0]),
  skinWeights:new Float32Array([.9,.1,0,0,.8,.2,0,0,.6,.4,0,0])};
 const {skinIndices,skinWeights}=transferSkinWeights(packed,new Float32Array([.25,.25,0]),.1);
 assert.deepEqual([...skinIndices],[0,2,4,5]);
 assert.ok(Math.abs(skinWeights.reduce((a,b)=>a+b)-1)<1e-6);
 assert.ok(skinWeights.every((w,i)=>w>0&&(!i||w<=skinWeights[i-1])));
});
