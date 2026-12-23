import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {GLTFLoader} from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {normalize,sample,bake,moveKey,moveShot,cameraPath,LIMITS} from '../app/src/main/assets/js/cinematic.mjs';
import {cameraScene,cameraGlb,soundtrack,CUT_GAP} from '../app/src/main/assets/js/cinematic-export.mjs';
import {cameraGizmo,disposeGizmo} from '../app/src/main/assets/js/cinematic-gizmo.mjs';
import {timeToX,xToTime} from '../app/src/main/assets/js/cinematic-strip.mjs';
import {runCinematicTool} from '../app/src/main/assets/js/cinematic-tools.mjs';
import {parseWav} from '../app/src/main/assets/js/audio-core.mjs';
import {createProject,serializeProject,parseProject} from '../app/src/main/assets/js/project-core.mjs';

globalThis.FileReader??=class {
  readAsArrayBuffer(blob){blob.arrayBuffer().then(b=>{this.result=b;this.onloadend?.();});}
  readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result='data:application/octet-stream;base64,'+Buffer.from(b).toString('base64');this.onloadend?.();});}
};
// Tolerances fixed before implementation: float32 GLB round trip 1e-5 units and 1e-6 quaternion, audio one sample.
const key=(time,x,extra={})=>({time,position:[x,1,5],target:[x,1,0],focal:35,focus:null,ease:'linear',...extra});
const seq=(extra={})=>({version:1,duration:4,fps:24,path:'linear',audio:null,
  cameras:[{id:'a',keys:[key(0,0),key(2,4)]},{id:'b',keys:[key(0,10,{position:[3,4,5],target:[0,1,0],focal:70})]}],
  shots:[{camera:'a',start:0},{camera:'b',start:2}],...extra});
const audio={name:'line.wav',offset:.5,duration:1,data:'UklGRg=='};

test('audio bytes are kept in the project and checked',()=>{
  const sequence=normalize(seq({audio}));
  assert.deepEqual(sequence.audio,audio);
  const project=createProject({name:'x',script:'x=1',cinematic:sequence});
  assert.equal(parseProject(serializeProject(project)).cinematic.audio.data,audio.data);
  for(const data of ['', 'not base64!', 'A'.repeat(LIMITS.audioChars+4), 5])
    assert.throws(()=>normalize(seq({audio:{...audio,data}})),/base64/);
});

test('MCP replies and bakes omit the audio bytes, and an echoed edit keeps them',async()=>{
  const view={modelRoot:{},cinematic:normalize(seq({audio}))};
  const read=await runCinematicTool(view,'sculta_cinematic_inspect',{});
  assert.equal(read.sequence.audio.data,undefined);
  assert.equal((await bake(view.cinematic)).audio.data,undefined);
  await runCinematicTool(view,'sculta_cinematic_set',{sequence:JSON.stringify({...read.sequence,duration:3})});
  assert.equal(view.cinematic.audio.data,audio.data);
  await runCinematicTool(view,'sculta_cinematic_set',{sequence:JSON.stringify({...read.sequence,audio:{...read.sequence.audio,name:'other.wav'}})});
  assert.equal(view.cinematic.audio.data,undefined);
});

test('the soundtrack starts at the offset and lasts exactly as long as the frames',()=>{
  const pcm={rate:48000,channels:[new Float32Array(48000).fill(.5),new Float32Array(48000).fill(-.5)]};
  for(const fps of [12,24,30,60]){
    const count=2*fps+1,wav=parseWav(soundtrack(seq({audio}),pcm,count,fps));
    assert.equal(wav.rate,24000);
    assert.equal(wav.channels[0].length,count*24000/fps);
    const onset=wav.channels[0].findIndex(v=>Math.abs(v)>.1);
    assert.ok(Math.abs(onset-12000)<=1,String(onset));
    assert.ok(wav.channels[0][12100]>.4&&wav.channels[1][12100]<-.4);
    assert.equal(wav.channels[0][37000],0);
  }
});

test('keys and cuts retime to frames without colliding or crossing',()=>{
  const s=normalize(seq());
  assert.deepEqual(moveKey(s,'a',2,1.01).cameras[0].keys.map(k=>k.time),[0,1]);
  assert.equal(moveKey(s,'a',2,99).cameras[0].keys[1].time,4);
  assert.throws(()=>moveKey(s,'a',2,-5),/share a time/);
  assert.throws(()=>moveKey(s,'a',1,1.5),/no key/);
  assert.equal(moveShot(s,1,3).shots[1].start,3);
  assert.equal(moveShot(s,1,-1).shots[1].start,1/24);
  assert.equal(moveShot(s,1,99).shots[1].start,4-1/24);
  assert.throws(()=>moveShot(s,0,1),/first shot/);
  assert.equal(s.shots[1].start,2);
  assert.equal(xToTime(timeToX(1.5,4),4),1.5);
  assert.equal(xToTime(-50,4),0);assert.equal(xToTime(5000,4),4);
});

test('the path passes through the keys and the gizmo frees its geometry',()=>{
  const s=normalize(seq({path:'smooth'}));
  const path=cameraPath(s,'a',4);
  assert.deepEqual([path[0].position,path[4].position],[[0,1,5],[4,1,5]]);
  assert.equal(cameraPath(s,'b').length,1);
  const group=cameraGizmo(s,'a'),scene=new T.Scene();
  scene.add(group);
  assert.equal(group.children[1].geometry.attributes.position.count,2);
  let freed=0;
  for(const o of group.children) o.geometry.addEventListener('dispose',()=>freed++);
  disposeGizmo(group);
  assert.equal(freed,3);assert.equal(scene.children.length,0);
  assert.equal(cameraGizmo(s,'zz'),null);
});

test('camera GLB plays back the sequence, including a hard cut',async()=>{
  // A cut between frames as well as one on a frame.
  for(const start of [2,2.01]){
    const s=normalize(seq({shots:[{camera:'a',start:0},{camera:'b',start}]}));
    const {bytes,zoom}=await cameraGlb(s,{aspect:1.5});
    assert.equal(zoom,true);
    const gltf=await new GLTFLoader().parseAsync(bytes.buffer,'');
    const camera=gltf.scene.getObjectByProperty('isPerspectiveCamera',true);
    assert.ok(Math.abs(camera.fov-sample(s,0).fov)<1e-4);
    assert.equal(camera.userData.sculta.focalLengthMm.length,camera.userData.sculta.times.length);
    const mixer=new T.AnimationMixer(gltf.scene),action=mixer.clipAction(gltf.animations[0]);
    action.setLoop(T.LoopOnce);action.clampWhenFinished=true;action.play();
    const expected=new T.PerspectiveCamera();
    // Float32 key times: probe just outside the 1 ms cut gap on each side.
    for(const time of [0,1,start-CUT_GAP-1e-5,start+1e-5,3,4]){
      mixer.setTime(time);
      gltf.scene.updateMatrixWorld(true);
      const pose=sample(s,time);
      expected.position.fromArray(pose.position);expected.lookAt(...pose.target);
      const got=camera.getWorldPosition(new T.Vector3());
      assert.ok(got.distanceTo(expected.position)<1e-5,start+' '+time+' '+got.toArray()+' '+pose.position);
      assert.ok(1-Math.abs(camera.getWorldQuaternion(new T.Quaternion()).dot(expected.quaternion))<1e-6,'rotation at '+time);
    }
  }
  const still=cameraScene(normalize(seq({shots:[{camera:'a',start:0}]})));
  assert.equal(still.zoom,false);
  assert.throws(()=>cameraScene({shots:[]}),/camera first/);
});
