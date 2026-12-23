import test from 'node:test';
import assert from 'node:assert/strict';

test('pose diagnostics distinguish collapsed faces from stretched edges and rest-floor drift',async()=>{
 const {measurePoseGeometry}=await import('../app/src/main/assets/js/character.mjs');
 const rest=Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0),idx=Uint32Array.of(0,1,2,0,2,3);
 const posed=Float32Array.of(0,-.25,0,3,-.25,0,1,-.25,0,0,1,0);
 const report=measurePoseGeometry(rest,posed,idx);
 assert.equal(report.floorDrop,.25);
 assert.equal(report.collapsedFaces,1);
 assert.ok(report.stretchedEdges>0);
 assert.ok(report.riskVertices.includes(0));
 assert.deepEqual(measurePoseGeometry(rest,rest,idx),{
  floorDrop:0,collapsedFaces:0,compressedFaces:0,stretchedEdges:0,compressedEdges:0,riskVertices:[]
 });
});

test('pose diagnostics count edges once and reject out-of-range geometry',async()=>{
 const {measurePoseGeometry}=await import('../app/src/main/assets/js/character.mjs');
 const rest=Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0),idx=Uint32Array.of(0,1,2,0,2,3);
 const stretch=rest.map(v=>v*3);
 assert.equal(measurePoseGeometry(rest,stretch,idx).stretchedEdges,5);
 assert.throws(()=>measurePoseGeometry(rest,rest,Uint32Array.of(0,1,4)),/triangle index/i);
});

test('prepared bind diagnostics can be reused across independent poses without rereading the original mesh',async()=>{
 const m=await import('../app/src/main/assets/js/character.mjs');
 const rest=Float64Array.of(0,0,0,1,0,0,1,1,0,0,1,0),indices=Uint32Array.of(0,1,2,0,2,3);
 const poses=[rest.slice(),Float64Array.of(0,0,0,3,0,0,3,.1,0,0,1,0),Float64Array.of(0,-1,0,1,-1,0,1,0,0,0,0,0)];
 const expected=poses.map(p=>m.measurePoseGeometry(rest,p,indices));
 const check=m.preparePoseGeometry(rest,indices);
 rest.fill(-4);indices.fill(0);
 assert.deepEqual(poses.map(check),expected);
 assert.deepEqual(check(poses[0]),expected[0]);
});

test('pose check reports severe face compression before a triangle collapses',async()=>{
 const {measurePoseGeometry}=await import('../app/src/main/assets/js/character.mjs');
 const rest=Float64Array.of(0,0,0,1,0,0,.5,1,0),index=Uint32Array.of(0,1,2);
 const pose=rest.slice();pose[7]=.33;
 const report=measurePoseGeometry(rest,pose,index);
 assert.equal(report.collapsedFaces,0);
 assert.equal(report.compressedEdges,0);
 assert.equal(report.stretchedEdges,0);
 assert.equal(report.compressedFaces,1);
 assert.deepEqual(report.riskVertices,[0,1,2]);
 pose[7]=.04;
 const collapsed=measurePoseGeometry(rest,pose,index);
 assert.equal(collapsed.collapsedFaces,1);
 assert.equal(collapsed.compressedFaces,0);
});
