// What leaves the camera sequence: a GLB camera animation and the soundtrack of a render.
import * as T from '../vendor/three/build/three.module.js';
import {GLTFExporter} from '../vendor/three/examples/jsm/exporters/GLTFExporter.js';
import {sample,withoutAudioData,SENSOR_HEIGHT} from './cinematic.mjs';
import {mix,timeline,toWav} from './audio-core.mjs';

// A cut is two keys this far apart: the old shot's last pose, then the new one.
export const CUT_GAP=.001;

// One baked camera node that follows the shots. Core glTF cannot animate field of view,
// so the camera keeps the first one and the per-key focal lengths go into the node's extras.
export function cameraScene(sequence,{fps=sequence.fps,aspect=1}={}){
  if(!sequence?.shots.length) throw Error('Add a camera first.');
  const cuts=sequence.shots.slice(1).flatMap(s=>[s.start-CUT_GAP,s.start]);
  const grid=Array.from({length:Math.floor(sequence.duration*fps)+1},(_,i)=>i/fps);
  const times=[...cuts,...[...grid,sequence.duration].filter(t=>cuts.every(c=>Math.abs(c-t)>2e-4))]
    .sort((a,b)=>a-b).filter((t,i,all)=>!i||t-all[i-1]>2e-4);
  const camera=new T.PerspectiveCamera(sample(sequence,0).fov,aspect,.01,10000);
  camera.name='ScultaShotCamera';
  const positions=[],rotations=[],focal=[],previous=new T.Quaternion();
  for(const time of times){
    const pose=sample(sequence,time);
    camera.position.fromArray(pose.position);
    camera.lookAt(...pose.target);
    const q=camera.quaternion;
    if(rotations.length&&q.dot(previous)<0) q.set(-q.x,-q.y,-q.z,-q.w);
    previous.copy(q);
    positions.push(...pose.position);rotations.push(q.x,q.y,q.z,q.w);focal.push(pose.focal);
  }
  const zoom=focal.some(f=>Math.abs(f-focal[0])>1e-6);
  camera.position.fromArray(positions);camera.quaternion.fromArray(rotations);
  const audio=sequence.audio&&{name:sequence.audio.name,offset:sequence.audio.offset};
  camera.userData={sculta:{sensorHeight:SENSOR_HEIGHT,...(zoom?{times,focalLengthMm:focal}:{}),...(audio?{audio}:{})}};
  const scene=new T.Scene();
  scene.add(camera);
  const clip=new T.AnimationClip('Camera sequence',-1,[
    new T.VectorKeyframeTrack('ScultaShotCamera.position',times,positions),
    new T.QuaternionKeyframeTrack('ScultaShotCamera.quaternion',times,rotations)
  ]);
  return {scene,clip,zoom};
}
export async function cameraGlb(sequence,options){
  const {scene,clip,zoom}=cameraScene(sequence,options);
  const bytes=new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true,trs:true,animations:[clip]}));
  return {bytes,zoom};
}

export function cameraGlbInWorker(sequence,options,
  create=()=>new Worker(new URL('./cinematic-worker.mjs',import.meta.url),{type:'module'})){
  const worker=create();
  return new Promise((resolve,reject)=>{
    worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
    worker.onerror=event=>reject(Error(event.message||'Camera export failed.'));
    worker.postMessage({sequence:withoutAudioData(sequence),options});
  }).finally(()=>worker.terminate());
}

// 24 kHz stereo WAV exactly as long as `count` frames, with the audio placed at its offset.
export function soundtrack(sequence,pcm,count,fps){
  const rate=24000,assets=new Map([['a',pcm]]);
  const {left,right}=mix(timeline({tracks:[{id:'a',clips:[{id:'a',asset:'a',start:sequence.audio.offset}]}]},assets),
    assets,{rate,duration:count/fps});
  const length=count*rate/fps;
  return toWav(left.subarray(0,length),right.subarray(0,length),rate);
}
