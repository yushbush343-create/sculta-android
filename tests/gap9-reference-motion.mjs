// Real native animation track → geometry snapshots → traced shutter frames.
// node tests/gap9-reference-motion.mjs /tmp/gap9-motion 80 48 12 12
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createAnimationTrack,sampleAnimationTrack} from '../app/src/main/assets/js/animation-core.mjs';
import {captureShutterPackets} from '../app/src/main/assets/js/pathtrace-motion.mjs';
import {snapshotTraceScene} from '../app/src/main/assets/js/pathtrace-scene.mjs';
import {runPathTraceRequest} from '../app/src/main/assets/js/pathtrace-worker.mjs';
import {evaluateCompositor} from '../app/src/main/assets/js/render-compositor.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';import {join} from 'node:path';import {deflateSync} from 'node:zlib';import assert from 'node:assert/strict';
const out=process.argv[2]??'/tmp/gap9-motion',w=Number(process.argv[3]??80),h=Number(process.argv[4]??48),count=Number(process.argv[5]??12),fps=12,spp=Number(process.argv[6]??12);mkdirSync(out,{recursive:true});
const scene=new T.Scene(),root=new T.Group();scene.add(root);
const mat=(color,extra={})=>new T.MeshPhysicalMaterial({color,roughness:.65,...extra});
const floor=new T.Mesh(new T.BoxGeometry(10,.2,8),mat(0x989b9d));floor.position.y=-.1;root.add(floor);
const back=new T.Mesh(new T.BoxGeometry(10,5,.2),mat(0x555f71));back.position.set(0,2.5,-3);root.add(back);
const mover=new T.Mesh(new T.IcosahedronGeometry(.8,1),mat(0xb98432,{metalness:.94,roughness:.27}));mover.position.set(-1.75,.9,0);mover.name='Animated brass specimen';root.add(mover);
const box=new T.Mesh(new T.BoxGeometry(.65,.7,.65),mat(0x28667a));box.position.set(1.15,.35,-1.4);root.add(box);
const sky=new T.RectAreaLight(0xffeed5,8,2.6,2.2);sky.position.set(-2,3.8,2);sky.lookAt(0,1,0);scene.add(sky);
const fill=new T.DirectionalLight(0xb0d7ff,1.8);fill.position.set(3,4,1);scene.add(fill);
const camera=new T.PerspectiveCamera(38,w/h,.01,40);camera.position.set(0,1.75,6);camera.lookAt(0,.85,0);
const duration=(count-1)/fps;
const k=(p,t,angle)=>({time:t,transform:{position:p,quaternion:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),angle).toArray(),scale:[1,1,1]}});
const track=createAnimationTrack('specimen',[k([-1.75,.8,0],0,0),k([0,1.3,0],duration*.5,-1.6),k([1.75,.8,0],duration,-3.2)]);
const view={modelRoot:root,riggedMeshes:new Map(),describeAnimation:()=>({duration,currentTime:0,playing:false}),applyAnimationPose(t){const p=sampleAnimationTrack(track,t);mover.position.fromArray(p.position);mover.quaternion.fromArray(p.quaternion);mover.scale.fromArray(p.scale);}};
const graph={version:1,nodes:['beauty','depth','normal','albedo'].map(id=>({id,type:'pass',params:{pass:id},inputs:{}})).concat([{id:'denoise',type:'denoise',inputs:{image:'beauty',depth:'depth',normal:'normal',albedo:'albedo'},params:{radius:2,colorSigma:.3,depthSigma:.2,normalSigma:.15,albedoSigma:.15}}]),output:'denoise'};
function chunk(type,data){const name=Buffer.from(type),l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(data.length);let crc=0xffffffff;for(const byte of Buffer.concat([name,data])){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}c.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([l,name,data,c]);}
function png(path,result){const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=2;const raw=Buffer.alloc(h*(1+w*3));for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<3;c++){const a=Math.max(0,result[(y*w+x)*4+c]),tone=a/(1+a);raw[y*(w*3+1)+1+x*3+c]=Math.round((tone<=.0031308?12.92*tone:1.055*tone**(1/2.4)-.055)*255);}writeFileSync(path,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));}
const before=mover.position.toArray(),times=[],t0=performance.now();
for(let i=0;i<count;i++){
 const t=i/fps,ts=performance.now();const packets=captureShutterPackets(view,t,{duration,shutterSeconds:.75/fps,steps:3,snapshot:()=>{const p=snapshotTraceScene(scene,camera);p.environment=[.08,.095,.13];return p;}});
 const r=await runPathTraceRequest({id:i,packets,options:{width:w,height:h,samples:spp,maxDepth:3,tileSize:32,seed:30}},()=>{},{yieldControl:async()=>{}});
 const den=evaluateCompositor(graph,{width:w,height:h,passes:{beauty:r.beauty,depth:r.depth,normal:r.normals,albedo:r.albedo}});
 png(join(out,`frame-${String(i).padStart(3,'0')}.png`),den);
 assert.deepEqual(mover.position.toArray(),before);assert.equal(r.shutterPackets,3);assert.ok(den.every(Number.isFinite));times.push(Math.round(performance.now()-ts));console.log(i,times.at(-1));
}
writeFileSync(join(out,'metrics.json'),JSON.stringify({width:w,height:h,frameCount:count,fps,samplesPerShutter:spp,shutterPackets:3,timeMs:Math.round(performance.now()-t0),frameMilliseconds:times,peakRSS:process.resourceUsage().maxRSS*1024,renderer:'Sculta CPU tracer + native sampled object track + actual shutter snapshots + AOV denoise',notVerified:'Gap8 animated particles, smoke and physics are not merged; no physical Android; media encoding is a host QA step'},null,2));
