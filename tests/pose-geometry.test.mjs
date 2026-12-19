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
  floorDrop:0,collapsedFaces:0,stretchedEdges:0,compressedEdges:0,riskVertices:[]
 });
});

test('pose diagnostics count edges once and reject out-of-range geometry',async()=>{
 const {measurePoseGeometry}=await import('../app/src/main/assets/js/character.mjs');
 const rest=Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0),idx=Uint32Array.of(0,1,2,0,2,3);
 const stretch=rest.map(v=>v*3);
 assert.equal(measurePoseGeometry(rest,stretch,idx).stretchedEdges,5);
 assert.throws(()=>measurePoseGeometry(rest,rest,Uint32Array.of(0,1,4)),/triangle index/i);
});
