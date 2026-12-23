import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {captureShutterPackets} from '../app/src/main/assets/js/pathtrace-motion.mjs';
function fixture(){const root=new T.Group(),obj=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial());obj.position.x=12;obj.morphTargetInfluences=[.3];root.add(obj);const view={modelRoot:root,describeAnimation:()=>({duration:2,currentTime:.8,playing:false}),riggedMeshes:new Map(),applyAnimationPose(t){obj.position.x=t*2;obj.morphTargetInfluences=[t/2];}};return {root,obj,view};}
test('shutter samples real poses, endpoints clamp and exact editor pose restores',()=>{
 const {view,obj}=fixture();const p=captureShutterPackets(view,1,{shutterSeconds:1,steps:5,snapshot:()=>({x:obj.position.x,morph:obj.morphTargetInfluences[0]})});
 p.map(x=>x.x).forEach((v,i)=>assert.ok(Math.abs(v-[1.2,1.6,2,2.4,2.8][i])<1e-9));assert.equal(obj.position.x,12);assert.deepEqual(obj.morphTargetInfluences,[.3]);
 const start=captureShutterPackets(view,0,{shutterSeconds:1,steps:5,snapshot:()=>obj.position.x});start.forEach((v,i)=>assert.ok(Math.abs(v-[0,0,0,.4,.8][i])<1e-9));
});
test('failed snapshot restores state; active simulation rejected explicitly',()=>{
 const {view,obj}=fixture();assert.throws(()=>captureShutterPackets(view,1,{shutterSeconds:1,steps:5,snapshot:()=>{throw Error('snapshot error')}}),/snapshot error/);assert.equal(obj.position.x,12);
 view.animationPlaying=true;assert.throws(()=>captureShutterPackets(view,1,{shutterSeconds:1,steps:5,snapshot:()=>0}),/paused/);
 view.animationPlaying=false;view.riggedMeshes.set(obj,{springs:{}});assert.throws(()=>captureShutterPackets(view,1,{shutterSeconds:1,steps:5,snapshot:()=>0}),/stateful/);
});
test('shutter captures actual moving geometry and worker averages visible displacement',async()=>{
 const {snapshotTraceScene}=await import('../app/src/main/assets/js/pathtrace-scene.mjs'),{runPathTraceRequest}=await import('../app/src/main/assets/js/pathtrace-worker.mjs');
 const {view,obj,root}=fixture();obj.material=new T.MeshBasicMaterial({color:0xffffff});obj.position.x=0;
 view.applyAnimationPose=t=>{obj.position.x=(t-1)*4;};
 const scene=new T.Scene();scene.add(root);const camera=new T.PerspectiveCamera(40,1,.1,50);camera.position.z=5;
 const packets=captureShutterPackets(view,1,{shutterSeconds:1,steps:5,snapshot:()=>snapshotTraceScene(scene,camera)});
 assert.equal(packets.length,5);assert.equal(obj.position.x,0);assert.ok(packets[0].triangles[0].positions[0]<packets.at(-1).triangles[0].positions[0]);
 const opt={width:24,height:24,samples:4,maxDepth:1,tileSize:24};
 const crisp=await runPathTraceRequest({id:1,packet:packets[2],options:opt},()=>{},{yieldControl:async()=>{}});
 const blurred=await runPathTraceRequest({id:2,packets,options:opt},()=>{},{yieldControl:async()=>{}});
 assert.equal(blurred.shutterPackets,5);const lit=o=>Array.from(o.beauty).filter((v,i)=>i%4===0&&v>.01).length;
 assert.ok(lit(blurred)>lit(crisp)*1.5);assert.equal(blurred.objectIds.length,crisp.objectIds.length);
 assert.throws(()=>captureShutterPackets(view,1,{shutterSeconds:1,steps:4,snapshot:()=>0}),/sampling/);
});
