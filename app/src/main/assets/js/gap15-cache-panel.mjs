import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {OrbitControls} from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import {CacheFrameStream,openStreamCache} from './gap15-stream-cache.mjs';
import {safeFilename} from './core.mjs';

function dispose(root){
 const geometries=new Set(),materials=new Set(),textures=new Set();
 root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);for(const m of [o.material??[]].flat()){materials.add(m);for(const x of Object.values(m))if(x?.isTexture)textures.add(x);}});
 root.removeFromParent();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of textures)t.dispose();
}
function element(tag,id,text){const e=document.createElement(tag);if(id)e.id=id;if(text)e.textContent=text;return e;}
function button(id,text){const e=element('button',id,text);e.type='button';e.style.minHeight='44px';return e;}
export function mountGap15CachePanel({container,requestImport,saveFrame}){
 const panel=element('details','gap15-cache-panel'),summary=element('summary',null,'Alembic cache playback');panel.append(summary);
 const status=element('output','gap15-cache-status','Open a converted .scultacache file. Frames are read-only samples.');status.setAttribute('role','status');
 const info=element('p',null,'Convert trusted ABC on desktop. Playback previews topology-changing samples in isolation; the editable project is unchanged. Export any displayed frame as a normal GLB.');
 const open=button('gap15-cache-open','Open cache'),close=button('gap15-cache-close','Close'),play=button('gap15-cache-play','Play'),pause=button('gap15-cache-pause','Pause'),save=button('gap15-cache-save-frame','Save current frame GLB');
 const file=element('input','gap15-cache-file');file.type='file';file.accept='.scultacache';file.hidden=true;
 const range=element('input','gap15-cache-seek');range.type='range';range.min='0';range.max='0';range.step='1';range.value='0';range.setAttribute('aria-label','Cache frame');range.style.width='100%';
 const canvas=element('canvas','gap15-cache-canvas');canvas.style.width='100%';canvas.style.height='240px';canvas.style.display='none';canvas.setAttribute('aria-label','Alembic sample preview');
 const controls=element('div');controls.style.display='flex';controls.style.flexWrap='wrap';controls.style.gap='6px';controls.append(open,close,play,pause,save);
 panel.append(info,controls,file,range,status,canvas);container.append(panel);
 let renderer,scene,camera,orbit,loader,stream,cache,current=-1,playing=false,timer=0,queue=null,busy=false,epoch=0,first=true;
 const say=text=>{status.textContent=text;};
 function refresh(){close.disabled=!cache;play.disabled=!cache||playing;pause.disabled=!cache||!playing;save.disabled=!cache||current<0||busy;range.disabled=!cache;}
 function stop(){playing=false;clearTimeout(timer);timer=0;refresh();}
 function init(){
   if(renderer)return;
   renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.setClearColor(0x19202b);
   scene=new T.Scene();camera=new T.PerspectiveCamera(45,1,.01,1000);camera.position.set(3,2,3);
   scene.add(new T.HemisphereLight(0xffffff,0x334055,2));const directional=new T.DirectionalLight(0xffffff,3);directional.position.set(3,6,4);scene.add(directional);
   orbit=new OrbitControls(camera,canvas);orbit.addEventListener('change',render);
   loader=new GLTFLoader(new T.LoadingManager().setURLModifier(url=>{if(url.startsWith('blob:')||url.startsWith('data:'))return url;throw Error('External cache resource denied.');}));
   stream=new CacheFrameStream({decode:async f=>(await loader.parseAsync(f.bytes.buffer,'')).scene,dispose,
     publish:(candidate,f)=>{stream.frame?.removeFromParent();scene.add(candidate);current=f.index;range.value=String(current);
       if(first){first=false;const box=new T.Box3().setFromObject(candidate),center=box.getCenter(new T.Vector3()),size=box.getSize(new T.Vector3()).length()||1;
         orbit.target.copy(center);camera.position.copy(center).add(new T.Vector3(1,.7,1).multiplyScalar(size));camera.near=Math.max(.001,size*.001);camera.far=Math.max(100,size*100);camera.updateProjectionMatrix();orbit.update();}
       say(`Frame ${cache.manifest.frames[current].frame} · ${cache.time(current).toFixed(3)}s · ${f.report.triangles} triangles · ${f.report.vertices} vertices`);render();}});
 }
 function render(){if(!renderer||!scene||!panel.open)return;const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();renderer.render(scene,camera);}
 async function drain(){
   if(busy||!cache)return;busy=true;refresh();const token=epoch,started=performance.now();
   try{while(queue!==null&&cache&&token===epoch){const i=queue;queue=null;await stream.seek(i);}}
   catch(error){if(token===epoch){stop();say(error.message);queue=null;}}
   finally{busy=false;refresh();if(queue!==null&&cache)void drain();else if(playing&&cache){const delay=Math.max(0,1000/cache.manifest.fps-(performance.now()-started));timer=setTimeout(()=>request((current+1)%cache.manifest.frames.length),delay);}}
 }
 function request(index){if(!cache)return;queue=index;if(busy)stream?.cancel();void drain();}
 function release(){epoch++;stop();queue=null;stream?.close();orbit?.dispose();renderer?.dispose();renderer=null;scene=null;camera=null;orbit=null;loader=null;stream=null;cache=null;current=-1;first=true;canvas.style.display='none';refresh();}
 async function openCache(source){
   const token=++epoch;stop();queue=null;stream?.cancel();const indexed=await openStreamCache(source),firstFrame=await indexed.read(0);if(token!==epoch)return false;
   let firstPending=firstFrame;const prepared={manifest:indexed.manifest,time:indexed.time,read:index=>{if(index===0&&firstPending){const result=firstPending;firstPending=null;return Promise.resolve(result);}return indexed.read(index);}};
   // Candidate manifest succeeded; leave active editor untouched. Old cache
   // preview is released before publishing the new index.
   init();stream.attach(prepared);cache=prepared;current=-1;first=true;panel.open=true;canvas.style.display='block';range.max=String(cache.manifest.frames.length-1);range.value='0';say(`${cache.manifest.frames.length} frames at ${cache.manifest.fps} fps · source ${cache.manifest.source.name}`);refresh();request(0);return true;
 }
 open.onclick=()=>{if(typeof requestImport==='function')requestImport();else file.click();};file.onchange=async()=>{try{if(file.files[0])await openCache(file.files[0]);}catch(e){say(e.message);}finally{file.value='';}};
 close.onclick=()=>{release();say('Cache closed. Editable scene unchanged.');};play.onclick=()=>{if(cache&&!playing){playing=true;refresh();request(current<0?0:(current+1)%cache.manifest.frames.length);}};
 pause.onclick=()=>{stop();queue=null;stream?.cancel();};range.oninput=()=>{stop();request(Number(range.value));};
 save.onclick=async()=>{const source=cache,index=current,token=epoch;try{if(!source||index<0)return;const f=await source.read(index);if(token!==epoch||source!==cache)return;const name=safeFilename(source.manifest.source.name.replace(/\.abc$/i,'')+`-frame-${source.manifest.frames[index].frame}.glb`,'cache-frame.glb');
   if(saveFrame)saveFrame(name,f.bytes);else{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([f.bytes],{type:'model/gltf-binary'}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}
   catch(e){say(e.message);}};
 panel.addEventListener('toggle',()=>{if(!panel.open){stop();queue=null;stream?.cancel();}else render();});
 globalThis.addEventListener('sculta-native-pause',()=>{stop();queue=null;stream?.cancel();});
 globalThis.addEventListener('resize',render);
 refresh();return {openCache,close:release};
}
