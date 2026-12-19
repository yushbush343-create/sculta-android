import test from 'node:test';
import assert from 'node:assert/strict';
import {BufferAttribute} from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as uploads from '../app/src/main/assets/js/sculpt-upload-queue.mjs';

function fixture(){
 const attr=new BufferAttribute(new Float32Array(3*8000),3);
 const queue=new uploads.SculptUploadQueue();
 const edit=(...ids)=>{attr.needsUpdate=true;queue.mark(attr,new Set(ids));};
 const ready=()=>{edit(0);const finish=queue.begin();assert.equal(attr.updateRanges.length,0);attr.onUploadCallback();finish?.();};
 return {attr,queue,edit,ready};
}

test('a warm sculpt merges changed vertices across dabs and clears temporary upload ranges',()=>{
 const {attr,queue,edit,ready}=fixture();ready();
 edit(200,201);edit(202,300);
 assert.equal(attr.updateRanges.length,0);
 const finish=queue.begin();
 assert.deepEqual(attr.updateRanges,[{start:600,count:9},{start:900,count:3}]);
 attr.onUploadCallback();finish?.();
 assert.equal(attr.updateRanges.length,0);
});

test('a culled geometry or unrelated edit falls back to a whole-buffer upload',()=>{
 const {attr,queue,edit,ready}=fixture();ready();
 edit(500);const finish=queue.begin();assert.equal(attr.updateRanges.length,1);finish?.();
 // The renderer never uploaded the previous ranges.
 edit(900);const hidden=queue.begin();assert.equal(attr.updateRanges.length,0);
 attr.onUploadCallback();hidden?.();
 edit(1);attr.needsUpdate=true;edit(2);
 const unrelated=queue.begin();assert.equal(attr.updateRanges.length,0);
 attr.onUploadCallback();unrelated?.();
 edit(5);const again=queue.begin();assert.equal(attr.updateRanges.length,1);again?.();
});

test('fragmented edits avoid excess GPU calls and external update ranges are never removed',()=>{
 const {attr,queue,edit,ready}=fixture();ready();
 edit(...Array.from({length:60},(_,i)=>10*i));
 const fragmented=queue.begin();assert.equal(attr.updateRanges.length,0);fragmented?.();
 attr.onUploadCallback();
 attr.addUpdateRange(300,9);
 edit(7);const external=queue.begin();external?.();
 assert.deepEqual(attr.updateRanges,[{start:300,count:9}]);
});

test('mask upload offsets are scalar and use the same version safety checks',()=>{
 const attr=new BufferAttribute(new Float32Array(9000),1),queue=new uploads.SculptUploadQueue();
 const mark=(ids)=>{attr.needsUpdate=true;queue.mark(attr,new Set(ids));};
 mark([0]);queue.begin()?.();attr.onUploadCallback();
 mark([100,101,201]);
 const finish=queue.begin();
 assert.deepEqual(attr.updateRanges,[{start:100,count:2},{start:201,count:1}]);
 finish?.();assert.equal(attr.updateRanges.length,0);
});
