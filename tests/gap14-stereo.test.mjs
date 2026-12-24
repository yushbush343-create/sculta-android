import test from 'node:test';import assert from 'node:assert/strict';
import {stereoRequest,stereoGroupRequest,measuredDepthRequest} from '../app/src/main/assets/js/ai-reconstruct.mjs';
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

test('volume fusion validates bounded observed grid before uploads',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{...opts.stereo,right:'r2'},cameraToWorld:{...t,translation:[.1,0,0]}}];
 const volume={min:[-.65,-.4,-2.2],max:[.65,.4,-1.8],resolution:32,truncation:.08};
 const args={...opts,groups,volume,files:{...opts.files,r2:'c'.repeat(64)}};
 assert.deepEqual(stereoGroupRequest(args).input.volume,volume);
 assert.throws(()=>stereoGroupRequest({...args,volume:{...volume,resolution:64}}),/resolution/i);
 assert.throws(()=>stereoGroupRequest({...args,volume:{...volume,truncation:.001}}),/truncation/i);
});

test('calibrated groups accept metric landmark pairs as alternate extrinsics',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]},landmarks={cameraPoints:[[0,0,-1],[1,0,-1],[0,1,-1],[0,0,-2]],worldPoints:[[.1,0,-1],[1.1,0,-1],[.1,1,-1],[.1,0,-2]],threshold:.005};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{...opts.stereo,right:'r2'},landmarks}];
 const args={...opts,groups,voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64)}};
 assert.deepEqual(stereoGroupRequest(args).input.groups[1].landmarks,landmarks);
 assert.throws(()=>stereoGroupRequest({...args,groups:[groups[0],{...groups[1],cameraToWorld:t}]}),/not both/i);
 const repeated={...landmarks,cameraPoints:[landmarks.cameraPoints[0],...landmarks.cameraPoints.slice(0,3)]};
 assert.throws(()=>stereoGroupRequest({...args,groups:[groups[0],{...groups[1],landmarks:repeated}]}),/distinct/i);

});

test('calibrated pixel-to-world landmarks accept 8+ measured noncoplanar pairs',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const landmarks={imagePoints:Array.from({length:8},(_,i)=>[20+i,30+i]),worldPoints:Array.from({length:8},(_,i)=>[i%2,Math.floor(i/2)%2,-1-Math.floor(i/4)]),threshold:.5};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{...opts.stereo,right:'r2'},landmarks}];
 const args={...opts,groups,voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64)}};
 assert.deepEqual(stereoGroupRequest(args).input.groups[1].landmarks,landmarks);
 assert.throws(()=>stereoGroupRequest({...args,groups:[groups[0],{...groups[1],landmarks:{...landmarks,imagePoints:landmarks.imagePoints.slice(0,6)}}]}),/finite calibrated/i);
});

test('anchored registration references an uploaded calibration image',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const lm={referenceFile:'anchor',referencePoints:Array.from({length:8},(_,i)=>[20+i,30+i]),worldPoints:Array.from({length:8},(_,i)=>[i%2,Math.floor(i/2)%2,-1-Math.floor(i/4)]),radius:16,threshold:.5};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{...opts.stereo,right:'r2'},landmarks:lm}];
 const args={...opts,groups,voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64),anchor:'d'.repeat(64)}};
 assert.equal(stereoGroupRequest(args).files.anchor,'d'.repeat(64));
 assert.throws(()=>stereoGroupRequest({...args,groups:[groups[0],{...groups[1],landmarks:{...lm,referenceFile:'missing'}}]}),/missing/i);
});

test('metric target can estimate missing intrinsics rather than trusting placeholder optics',()=>{
 const t={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const landmarks={imagePoints:Array.from({length:10},(_,i)=>[20+i,30+i]),worldPoints:Array.from({length:10},(_,i)=>[i%2,Math.floor(i/2)%2,-1-Math.floor(i/4)]),threshold:.5,estimateIntrinsics:true};
 const groups=[{stereo:opts.stereo,cameraToWorld:t},{stereo:{left:'l',right:'r2',baseline:.1,minDisparity:2,maxDisparity:18},landmarks}];
 const args={...opts,groups,voxelSize:.01,files:{...opts.files,r2:'c'.repeat(64)}};
 assert.equal(stereoGroupRequest(args).input.groups[1].landmarks.estimateIntrinsics,true);
 assert.throws(()=>stereoGroupRequest({...args,groups:[groups[0],{...groups[1],landmarks:{...landmarks,imagePoints:landmarks.imagePoints.slice(0,8)}}]}),/finite calibrated/i);
});

test('measured depth views preserve metric scale and enforce unique image attachments',()=>{
 const volume={min:[-.65,-.65,-.65],max:[.65,.65,.65],resolution:32,truncation:.08,integration:'observed-free-space'};
 const pose={rotation:[1,0,0,0,1,0,0,0,1],translation:[0,0,0]};
 const view={depthFile:'l',depthScale:.0001,fx:120,fy:120,cx:48,cy:32,cameraToWorld:pose};
 const args={...opts,depthViews:[view],volume};
 assert.equal(measuredDepthRequest(args).input.depthViews[0].depthScale,.0001);
 assert.deepEqual(measuredDepthRequest(args).input.volume,volume);
 assert.throws(()=>measuredDepthRequest({...args,depthViews:[view,view]}),/repeated/i);
 assert.throws(()=>measuredDepthRequest({...args,depthViews:[{...view,depthScale:0}]}),/depthScale/i);
});
