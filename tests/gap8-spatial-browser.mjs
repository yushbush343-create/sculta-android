// Native browser integration: production VFX runtime, actual Three meshes/ray
// cast, native WebAudio nodes and AudioParams. Instrumentation observes the
// real graph; it never substitutes a fake audio implementation.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT??'playwright');
const assets=path.resolve(import.meta.dirname,'../app/src/main/assets');
const html='<!doctype html><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width,initial-scale=1"><button id="go">Run spatial QA</button><canvas></canvas><script type="module" src="host.mjs"></script>';
const host=`
import * as THREE from './vendor/three/build/three.module.js';
import {createRuntime} from './js/vfx-runtime.mjs';
import {createSfxAudio} from './js/vfx-sfx-audio.mjs';
import {normalizeAsset} from './js/vfx-contract.mjs';
document.querySelector('#go').onclick=async()=>{
 try {
 const audio=createSfxAudio(),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.1,100),renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas')});
 renderer.setSize(128,128,false);camera.position.set(0,0,0);camera.lookAt(0,0,-1);camera.updateMatrixWorld();
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(1,3,1),new THREE.MeshBasicMaterial());const root=new THREE.Group();root.add(mesh);scene.add(root);
 mesh.position.set(1,0,-2);root.updateMatrixWorld(true);
 const asset=normalizeAsset({id:'spatial-qa',loop:false,duration:8,emitters:[{id:'e',max:8,transform:{position:[2,0,-4]},spawn:{rate:0},init:{speed:[0,0]}}],
  audioEvents:{bindings:[{id:'a',event:'start',sound:'flame',emitter:'e',gain:.8,pitch:1,enabled:true}],spatial:{enabled:true,model:'inverse',ref:1,max:50,rolloff:1,doppler:true,occlusion:true,reverb:.8,zoneRadius:10,follow:true}}});
 const trace=[],states=[];
 const rt=createRuntime({THREE,scene,camera,renderer,asset,model:{modelRoot:root},backend:'cpu',
  onSfx:cue=>{trace.push(cue);audio.play(cue);},
  onSfxStop:()=>audio.stop(),
  onSfxSpatial:resolve=>audio.updateSpatial(v=>{const s=resolve(v);if(s)states.push({...s});return s;})});
 if(!await audio.unlock())throw Error('Audio unlock failed');
 const frame=n=>{for(let i=0;i<n;i++){rt.frame(1/60);renderer.render(scene,camera);}};
 frame(4);
 const first=states.at(-1);
 mesh.position.set(20,0,-2);root.updateMatrixWorld(true);
 rt.sim.emitters[0].setTransform([-2,0,-3],[0,0,0]);frame(4);
 const second=states.at(-1);
 camera.position.set(0,0,-.3);camera.updateMatrixWorld();frame(4);
 const third=states.at(-1);
 rt.player.pause();
 const before=window.spatialTrace.starts;
 for(let i=0;i<16;i++)audio.play({sound:'flame',enabled:true,priority:5});
 const low=audio.play({sound:'flame',enabled:true,priority:1});const high=audio.play({sound:'flame',enabled:true,priority:6});
 const priority={before,after:window.spatialTrace.starts,low,high};
 audio.stop();rt.dispose();audio.dispose();mesh.geometry.dispose();mesh.material.dispose();renderer.dispose();
 window.result={first,second,third,trace,priority,audio:window.spatialTrace};
 }catch(e){window.failure=e.stack??String(e);}
};`;
const server=createServer(async(q,r)=>{try{const f=q.url.slice(1);const body=f===''?html:f==='host.mjs'?host:await readFile(path.join(assets,path.normalize('/'+f)));
 r.writeHead(200,{'content-type':{'.mjs':'text/javascript','.js':'text/javascript'}[path.extname(f)]??'text/html'}).end(body);}catch{r.writeHead(404).end();}}).listen(0,'127.0.0.1');
await new Promise(r=>server.once('listening',r));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 await context.addInitScript(()=>{
   const trace=window.spatialTrace={starts:0,stops:0,live:0,nodes:{},targets:[],impulse:0};
   const Native=AudioContext.prototype, params=new WeakMap();
   for(const [method,key,names] of [['createGain','gain',['gain']],['createStereoPanner','pan',['pan']],['createBiquadFilter','filter',['frequency']],['createBufferSource','source',['playbackRate']],['createConvolver','room',[]]]){
     const prev=Native[method];Native[method]=function(...args){const node=prev.apply(this,args);trace.nodes[key]=(trace.nodes[key]??0)+1;for(const name of names)params.set(node[name],name);
       if(key==='source'){
         const start=node.start.bind(node),stop=node.stop.bind(node);let active=false;
         node.start=(...a)=>{const out=start(...a);trace.starts++;trace.live++;active=true;return out;};
         node.stop=(...a)=>{const out=stop(...a);trace.stops++;if(active){trace.live--;active=false;}return out;};
         node.addEventListener('ended',()=>{if(active){trace.live--;active=false;}});
       }
       if(key==='room'){const descriptor=Object.getOwnPropertyDescriptor(ConvolverNode.prototype,'buffer');
         Object.defineProperty(node,'buffer',{get:()=>descriptor.get.call(node),set:v=>{trace.impulse=v?.getChannelData(0).length??0;descriptor.set.call(node,v);}});}
       return node;
     };
   }
   const target=AudioParam.prototype.setTargetAtTime;AudioParam.prototype.setTargetAtTime=function(value,...args){trace.targets.push([params.get(this)??'unknown',value]);return target.call(this,value,...args);};
 });
 const page=await context.newPage();let errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.getByRole('button',{name:'Run spatial QA'}).tap();
 await page.waitForFunction(()=>window.result||window.failure,undefined,{timeout:60000});
 const failure=await page.evaluate(()=>window.failure);assert.equal(failure,undefined);
 const r=await page.evaluate(()=>window.result);console.log(JSON.stringify(r));
 assert.equal(r.trace.length,1);assert.equal(r.first.occlusion,1);assert.equal(r.second.occlusion,0);
 assert.ok(r.first.pan>0&&r.second.pan<0);assert.ok(r.first.reverb>0&&r.second.reverb>0);
 assert.ok(Math.abs(r.second.pitch-1)>.01||Math.abs(r.third.pitch-1)>.01);
 assert.ok(r.audio.targets.some(([n,v])=>n==='frequency'&&v===700)&&r.audio.targets.some(([n,v])=>n==='frequency'&&v===12000));
 assert.ok(r.audio.targets.some(([n,v])=>n==='pan'&&v<0));assert.ok(r.audio.targets.some(([n,v])=>n==='playbackRate'&&Math.abs(v-1)>.01));
 assert.ok(r.audio.impulse>1000);assert.equal(r.priority.low,false);assert.equal(r.priority.high,true);assert.equal(r.priority.after-r.priority.before,17);
 assert.equal(r.audio.live,0);assert.deepEqual(errors,[]);
 console.log('PASS native moving source/listener, Three mesh occlusion, reverb and voice priority; mobile-size Chromium, no physical claim.');
}finally{await browser.close();server.close();}
