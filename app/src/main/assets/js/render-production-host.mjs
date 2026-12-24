import {createTiledHDR} from './production-render-formats.mjs';
import {runPathTraceRequest} from './pathtrace-worker.mjs';
import {snapshotTraceScene} from './pathtrace-scene.mjs';
import {PathTraceSession} from './pathtrace-core.mjs';
import {Vector2} from '../vendor/three/build/three.module.js';
const check=(ok,message)=>{if(!ok)throw Error(message);};
const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
export function renderCapabilities(view){return {cpu:true,raster:true,compute:false,detail:'CPU Monte Carlo offline; WebGL raster preview; no assumed hardware ray tracing. GPU compute not implemented.'};}
export function snapshotProduction(view,settings){
 check(view?.modelRoot,'Build or open a scene first.');check(!view.sculptStroke&&!view.weights&&!view.paint&&!view.retopo,'Finish active edits first.');
 const packet=snapshotTraceScene(view.scene,view.camera,{root:view.modelRoot,includeFloor:view.studio.floor,transparentBackground:!!view.studio.options.alpha});
 const focus=view.camera.position.distanceTo(view.controls.target)*(view.studio.options.focus??100)/100;
 packet.camera.focusDistance=settings.focusDistance??focus;packet.camera.apertureRadius=settings.aperture??(view.studio.options.blur??0)*.002*focus;packet.camera.apertureBlades=settings.apertureBlades??0;
 if(settings.volumeDensity>0){const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(const t of packet.triangles)for(let i=0;i<9;i++) {const k=i%3;lo[k]=Math.min(lo[k],t.positions[i]);hi[k]=Math.max(hi[k],t.positions[i]);}if(lo.every(Number.isFinite))packet.volume={min:lo.map(x=>x-.1),max:hi.map(x=>x+.1),extinction:settings.volumeDensity,albedo:[.85,.85,.85],g:settings.volumeAnisotropy??0};}
 return packet;
}
export async function renderPacket(packet,settings,{signal,onProgress}={}){
 const {width,height,samples,bounces,seed}=settings;
 check(width*height<=1024*1024,'CPU render memory budget: at most one megapixel.');const packets=Array.isArray(packet)?packet:null;check(width*height*samples*(packets?.length??1)<=64*1024*1024,'CPU render work budget exceeded.');
 if(typeof Worker==='function'){
  check(!signal?.aborted,'Render cancelled.');
  const result=await new Promise((resolve,reject)=>{const worker=new Worker(new URL('./pathtrace-worker.mjs',import.meta.url),{type:'module'}),id=1;
   const cleanup=()=>{worker.terminate();signal?.removeEventListener('abort',abort);},abort=()=>{cleanup();reject(Error('Render cancelled.'));};signal?.addEventListener('abort',abort,{once:true});
   worker.onmessage=({data})=>{if(data.id!==id)return;if(data.type==='progress')onProgress?.({fraction:data.completed/data.total,message:'CPU path tracing '+Math.round(data.completed/data.total*100)+'%'});else if(data.type==='result'){cleanup();resolve(data.result);}else if(data.type==='error'||data.type==='cancelled'){cleanup();reject(Error(data.message));}};
   worker.onerror=event=>{cleanup();reject(Error(event.message||'Trace worker failed.'));};worker.postMessage({id,...(packets?{packets}:{packet}),options:{width,height,samples,maxDepth:bounces,seed,tileSize:32,adaptive:settings.adaptive??null,aoSamples:settings.aoSamples??0,aoDistance:settings.aoDistance??1,memoryBudget:128*1024*1024}});
  });const {beauty,depth,normals,albedo,emission,objectIds,sampleCounts,variance,ao}=result;return {width,height,passes:{beauty,depth,normals,albedo,emission,objectIds,...(sampleCounts?{sampleCounts}:{}),...(variance?{variance}:{}),...(ao?{ao}:{})},metadata:{backend:'CPU Monte Carlo worker',samples:result.meanSamples??samples,seed,shutterPackets:result.shutterPackets??1,warnings:(packets??[packet]).flatMap(p=>p.warnings??[])}};
 }
 if(packets||settings.adaptive||settings.aoSamples){const r=await runPathTraceRequest({id:1,...(packets?{packets}:{packet}),options:{width,height,samples,maxDepth:bounces,seed,adaptive:settings.adaptive,aoSamples:settings.aoSamples??0,aoDistance:settings.aoDistance??1,memoryBudget:128*1024*1024}},m=>onProgress?.({fraction:m.completed/m.total}),{signal});return {width,height,passes:{beauty:r.beauty,depth:r.depth,normals:r.normals,albedo:r.albedo,emission:r.emission,objectIds:r.objectIds,variance:r.variance,sampleCounts:r.sampleCounts,...(r.ao?{ao:r.ao}:{})},metadata:{backend:'CPU Monte Carlo',samples:r.meanSamples??samples,warnings:(packets??[packet]).flatMap(p=>p.warnings??[])}};}
 const session=new PathTraceSession(packet,{width,height,seed,maxDepth:bounces});
 let processed=0;for(let y=0;y<height;y+=8){for(let x=0;x<width;x+=32){if(signal?.aborted)throw Error('Render cancelled.');const w=Math.min(32,width-x),h=Math.min(8,height-y);
 session.renderPass({samples,tile:{x,y,width:w,height:h},signal});processed+=w*h;onProgress?.({fraction:processed/(width*height),message:'CPU path tracing '+Math.round(100*processed/(width*height))+'%'});await new Promise(r=>setTimeout(r,0));}}
 const {beauty,depth,normals,albedo,emission,objectIds}=session.result();
 return {width,height,passes:{beauty,depth,normals,albedo,emission,objectIds},metadata:{backend:'CPU Monte Carlo',samples,seed,warnings:packet.warnings??[]}};
}
export async function rasterProduction(view,settings,{signal}={}){
 check(view?.modelRoot&&view.renderer,'No raster scene.');check(!signal?.aborted,'Render cancelled.');
 const {renderer,scene,camera,studio,modelRoot}=view,{width,height}=settings;
 const old=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio(),hidden=[],oldBackground=scene.background,oldAlpha=renderer.getClearAlpha();const lens=camera.clone();
 const hide=o=>{if(o.visible){o.visible=false;hidden.push(o);}};
 try{view.renderingFilm=true;for(const child of scene.children)if(child!==modelRoot&&!child.isLight&&child!==studio.floor)hide(child);modelRoot.traverse(o=>{if(o.userData.componentOverlay)hide(o);});
 lens.aspect=width/height;lens.updateProjectionMatrix();renderer.setDrawingBufferSize(width,height,1);if(studio.options.alpha){hide(studio.floor);scene.background=null;renderer.setClearAlpha(0);}
 studio.reflect(()=>renderer.render(scene,lens));check(!renderer.getContext().isContextLost(),'Raster graphics context lost.');
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(renderer.domElement,0,0);
 const rgba=ctx.getImageData(0,0,width,height).data,beauty=new Float32Array(rgba.length);for(let i=0;i<rgba.length;i++)beauty[i]=i%4===3?rgba[i]/255:linear(rgba[i]/255);
 return {width,height,passes:{beauty},metadata:{backend:'Raster preview (display-referred, not path tracing)',warnings:['No physical HDR/AOVs in raster mode.']}};
 }finally{view.renderingFilm=false;renderer.setDrawingBufferSize(old.x,old.y,ratio);renderer.setClearAlpha(oldAlpha);scene.background=oldBackground;for(const o of hidden)o.visible=true;}
}
export async function renderProduction(view,settings,options={}){if(settings.backend==='raster')return rasterProduction(view,settings,options);return renderPacket(snapshotProduction(view,settings),settings,options);}

export async function renderTiledHDR(view,settings,{signal,onProgress}={}){
 const {width,height,samples,bounces,seed}=settings;check(settings.backend==='cpu','Tiled HDR requires CPU tracing.');check(width*height*samples<=64*1024*1024,'Tiled CPU work budget exceeded.');check(width*height*4+height*4+Math.ceil(width/128)*height*4<=25*1024*1024,'HDR output exceeds native budget.');
 const packet=snapshotProduction(view,settings),writer=createTiledHDR(width,height);const worker=typeof Worker==='function'?new Worker(new URL('./pathtrace-worker.mjs',import.meta.url),{type:'module'}):null;
 const abort=()=>worker?.terminate();signal?.addEventListener('abort',abort,{once:true});
 try{for(let y=0;y<height;y+=32){check(!signal?.aborted,'Render cancelled.');const region={x:0,y,width,height:Math.min(32,height-y)},req={id:y+1,packet,options:{width,height,region,samples,maxDepth:bounces,seed,tileSize:32,adaptive:settings.adaptive,memoryBudget:128*1024*1024}};
  const r=worker?await new Promise((resolve,reject)=>{const cancel=()=>reject(Error('Render cancelled.'));signal?.addEventListener('abort',cancel,{once:true});worker.onmessage=({data})=>{if(data.id!==req.id)return;if(data.type==='result'){signal?.removeEventListener('abort',cancel);resolve(data.result);}else if(data.type==='error'||data.type==='cancelled'){signal?.removeEventListener('abort',cancel);reject(Error(data.message));}};worker.onerror=e=>{signal?.removeEventListener('abort',cancel);reject(Error(e.message));};worker.postMessage(req);}):await runPathTraceRequest(req,()=>{},{signal});
  writer.append(r.beauty,y,region.height);onProgress?.({fraction:(y+region.height)/height,message:'HDR scanlines '+(y+region.height)+' / '+height});
 }return writer.finish();}finally{worker?.terminate();signal?.removeEventListener('abort',abort);}
}
