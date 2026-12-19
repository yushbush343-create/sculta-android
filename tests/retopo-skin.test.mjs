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

test('imported rig clips remap only skeletal tracks and keep source clips immutable',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {retargetCageClips}=await import('../app/src/main/assets/js/retopo.mjs');
 const root=new T.Bone(),newRoot=new T.Bone(),head=new T.Object3D();
 const translation=new T.VectorKeyframeTrack(root.uuid+'.position',[0,.8],[0,1,2,3,4,5]);
 const face=new T.NumberKeyframeTrack(head.uuid+'.morphTargetInfluences',[0,.8],[0,1]);
 const initial=new T.AnimationClip('Walk',1.5,[translation,face]);
 const [result]=retargetCageClips([initial],new Map([[root.uuid,newRoot.uuid]]));
 assert.equal(result.name,'Walk · cage');assert.equal(result.duration,1.5);
 assert.equal(result.tracks.length,1);
 assert.equal(result.tracks[0].name,newRoot.uuid+'.position');
 assert.deepEqual(result.tracks[0].values,translation.values);
 assert.notEqual(result.tracks[0].values,translation.values);
 assert.equal(initial.tracks[0].name,root.uuid+'.position');
});

test('skin transfer prefers a nearby matching surface over a closer backface',async()=>{
 const {transferSkinWeights}=await import('../app/src/main/assets/js/region-transfer.mjs');
 const source={
  positions:Float32Array.of(0,0,.05,1,0,.05,0,1,.05,0,0,0,0,1,0,1,0,0),
  indices:Uint32Array.of(0,1,2,3,4,5),
  skinIndices:Uint16Array.of(0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0),
  skinWeights:Float32Array.of(1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0),
  boneCount:2
 };
 const target=Float32Array.of(.25,.25,.009);
 assert.equal(transferSkinWeights(source,target,.2).skinIndices[0],1,'Pure distance finds the wrong side.');
 assert.equal(transferSkinWeights(source,target,.2,{normals:Float32Array.of(0,0,1)}).skinIndices[0],0);
 assert.equal(transferSkinWeights(source,target,.045,{normals:Float32Array.of(0,0,1)}).skinIndices[0],1,'Do not snap to a distant patch.');
 assert.equal(transferSkinWeights(source,target,.2,{normals:Float32Array.of(0,0,0)}).skinIndices[0],1);
 assert.throws(()=>transferSkinWeights(source,target,.2,{normals:Float32Array.of(0,1)}),/normal/i);
});
