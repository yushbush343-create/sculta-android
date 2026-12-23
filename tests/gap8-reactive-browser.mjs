import assert from 'node:assert/strict';
import {open} from './gap8-browser-kit.mjs';
const {page,errors,close}=await open();
try {
 await page.waitForFunction(()=>document.querySelector('#engine-status')?.textContent.includes('ready'));
 const result=await page.evaluate(async()=>{
  const THREE=await import('./vendor/three/build/three.module.js');
  const {createRuntime}=await import('./js/vfx-runtime.mjs');
  const {importAudioSample,encodeAudioWav}=await import('./js/vfx-audio-document.mjs');
  const {normalizeAsset}=await import('./js/vfx-contract.mjs');
  const audio=importAudioSample(encodeAudioWav(Float32Array.from({length:16000},(_,i)=>i<4000?0:.9*Math.sin(2*Math.PI*100*i/8000)),8000),'reactive.wav');
  const p={id:'alpha',type:'float',min:0,max:1,value:.2};
  const graph={version:1,nodes:[{id:'p',type:'parameter',params:{name:'alpha',type:'float',value:.2,min:0,max:1},x:0,y:0},{id:'alpha',type:'materialAlpha',params:{},x:0,y:0}],edges:[{from:['p','out'],to:['alpha','value']}],subgraphs:{}};
  const source=normalizeAsset({id:'qa',duration:2,loop:false,audio,audioEvents:{reactive:[{parameter:'alpha',band:'rms',min:0,max:1,sensitivity:1}]},parameters:[p],materials:[{id:'m',texture:{type:'glow'}}],emitters:[{id:'e',graph,max:4,render:{material:'m'},spawn:{rate:0,bursts:[{time:0,count:1}]},init:{lifetime:[4,4],speed:[0,0],size:[.5,.5]},forces:[],over:{alpha:[[0,1],[1,1]]}}]});
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.1,100),renderer=new THREE.WebGLRenderer({alpha:true,preserveDrawingBuffer:true});
  renderer.setSize(128,128);camera.position.set(0,0,3);camera.lookAt(0,0,0);
  const rt=createRuntime({THREE,scene,camera,renderer,asset:source,backend:'gpu'});
  const value=()=>rt.sim.emitters[0].plan.material(rt.player.time,1/60).alpha;
  const sample=t=>{rt.player.pause();rt.player.seek(t);rt.frame(0);renderer.render(scene,camera);const out=new Uint8Array(128*128*4),gl=renderer.getContext();gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,out);return {alpha:value(),rgba:out.reduce((a,b)=>a+b,0),err:gl.getError()};};
  const quiet=sample(.2),loud=sample(1),again=sample(.2),restored=sample(1);
  const kind=rt.stats().kind;rt.dispose();renderer.dispose();return {quiet,loud,again,restored,kind};
 });
 console.log(JSON.stringify(result));assert.ok(result.quiet.alpha<.01&&result.loud.alpha>.5);assert.deepEqual(result.again,result.quiet);assert.deepEqual(result.restored,result.loud);assert.ok(result.loud.rgba>result.quiet.rgba);assert.equal(result.kind,'cpu');
 assert.equal(result.quiet.err,0);assert.equal(result.loud.err,0);assert.deepEqual(errors.filter(e=>!e.includes('frame-ancestors')),[]);
}finally{await close()}
