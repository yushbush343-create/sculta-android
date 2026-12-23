import {open} from './gap8-browser-kit.mjs';
import assert from 'node:assert/strict';
const {page,errors,close}=await open();
try {
await page.waitForFunction(()=>document.querySelector('#engine-status')?.textContent.includes('ready'));
console.log('ready');const glWarnings=[];page.on('console',m=>{if(/INVALID_OPERATION/.test(m.text()))glWarnings.push(m.text());});const result=await page.evaluate(async()=>{
const THREE=await import('/vendor/three/build/three.module.js');
const {createRuntime}=await import('/js/vfx-runtime.mjs');
const {getPreset}=await import('/js/vfx-presets.mjs');
const W=120, renderer=new THREE.WebGLRenderer({antialias:false,alpha:false,preserveDrawingBuffer:true});renderer.setSize(W,W);renderer.setClearColor(0x161a20);renderer.toneMapping=THREE.ACESFilmicToneMapping;
const gl=renderer.getContext();
const data=()=>{let a=new Uint8Array(W*W*4);gl.readPixels(0,0,W,W,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const out=[];
for(const [id,stop,eye,target] of [['fireball',.42,[0,2.8,7],[0,1.6,0]],]){
const scene=new THREE.Scene();scene.background=new THREE.Color(0x11181b);const camera=new THREE.PerspectiveCamera(42,1,.1,250);camera.position.set(...eye);camera.lookAt(...target);camera.updateMatrixWorld();
const r=createRuntime({THREE,scene,camera,renderer,asset:getPreset(id),quality:'low'});
let n=0;
r.player.seek(.35);for(;n<50;n++){r.frame(0);await sleep(30)};renderer.render(scene,camera);gl.finish()
console.log('advanced',id,r.player.time,n);r.player.pause();await sleep(300);r.frame(0);renderer.render(scene,camera);
const d=data(), vis=scene.children.filter(o=>o.name.startsWith('volume:')).map(o=>o.visible);
let warm=0,changed=0;for(let i=0;i<d.length;i+=4){if(d[i]>100&&d[i]>1.4*d[i+2])warm++;if(Math.abs(d[i]-17)+Math.abs(d[i+1]-24)+Math.abs(d[i+2]-27)>45)changed++;}
const png=renderer.domElement.toDataURL();
let recovery=null;
if(id==='fireball'){
const ext=gl.getExtension('WEBGL_lose_context');let lost=false,restored=false;
renderer.domElement.addEventListener('webglcontextlost',()=>{lost=true},{once:true});
renderer.domElement.addEventListener('webglcontextrestored',()=>{restored=true},{once:true});
ext.loseContext();for(let i=0;!lost&&i<100;i++)await sleep(10);
let pauseErr=null;try{r.frame(0);renderer.render(scene,camera)}catch(e){pauseErr=e.message}
ext.restoreContext();for(let i=0;!restored&&i<100;i++)await sleep(20);
r.frame(0);renderer.render(scene,camera);const a=data();console.log('after restore GL',gl.getError());
let max=0,nonzero=0;for(let i=0;i<d.length;i++){const delta=Math.abs(a[i]-d[i]);max=Math.max(delta,max);if(delta)nonzero++}
recovery={lost,restored,pauseErr,max,nonzero};
}
out.push({id,time:r.player.time,n,vis,warm,changed,recovery,png});r.dispose();if(scene.children.length) throw Error('leaked scene children '+scene.children.map(o=>o.name));
}
renderer.dispose();return out;
});
for(const r of result){delete r.png;console.log(r);assert.ok(r.vis.some(Boolean));assert.ok(r.changed>30);assert.ok(r.recovery.lost&&r.recovery.restored);assert.equal(r.recovery.pauseErr,null);assert.equal(r.recovery.max,0);}
assert.deepEqual(glWarnings,[]);assert.deepEqual(errors.filter(e=>!e.includes('frame-ancestors')),[]);console.log('PASS actual combined volume context recovery');
}finally{await close()}
