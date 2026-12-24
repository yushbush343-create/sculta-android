import test from 'node:test';import assert from 'node:assert/strict';
import {stereoRequest,stereoGroupRequest} from '../app/src/main/assets/js/ai-reconstruct.mjs';
const opts={stereo:{left:'l',right:'r',fx:120,fy:120,cx:48,cy:32,baseline:.1,minDisparity:2,maxDisparity:18},files:{l:'a'.repeat(64),r:'b'.repeat(64)},project:'p',idempotencyKey:'k',consent:true};
test('calibrated stereo uses explicit metric inputs and exact reference hashes',()=>{
 const req=stereoRequest(opts);assert.equal(req.provider,'local-calibrated-stereo');assert.equal(req.operation,'multiview-to-3d');assert.deepEqual(req.input.stereo,opts.stereo);
 assert.throws(()=>stereoRequest({...opts,consent:false}),/consent/i);
 assert.throws(()=>stereoRequest({...opts,stereo:{...opts.stereo,baseline:0}}),/baseline/i);
 assert.throws(()=>stereoRequest({...opts,stereo:{...opts.stereo,right:'l'}}),/two distinct/i);
});

test('multiple calibrated baselines and vertical registration are projected into the request',()=>{
 const stereo={...opts.stereo,autoVerticalRegistration:true,partners:[{right:'r2',baseline:.15,minDisparity:2,maxDisparity:24}]};
 const result=stereoRequest({...opts,stereo,files:{...opts.files,r2:'c'.repeat(64)}});
 assert.deepEqual(result.input.stereo,stereo);assert.equal(Object.keys(result.files).length,3);
 assert.throws(()=>stereoRequest({...opts,stereo:{...stereo,partners:[{right:'r',baseline:.15}]}}),/distinct/i);
});

test('stereo group fusion binds explicit extrinsics and file hashes',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{...opts.stereo,right:'r2'},cameraToWorld:{...t,translation:[.1,0,0]}}];
 const result=stereoGroupRequest({...opts,groups,voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64)}});
 assert.equal(result.input.groups.length,2);assert.equal(Object.keys(result.files).length,3);
 assert.throws(()=>stereoGroupRequest({...opts,groups,voxelSize:0}),/voxel/i);
 assert.throws(()=>stereoGroupRequest({...opts,groups:[...groups,{...groups[0],cameraToWorld:{...t,rotation:[1,0,0,0,-1,0,0,0,1]}}],voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64)}}),/right-handed/i);
});
