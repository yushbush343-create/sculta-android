import * as T from '../vendor/three/build/three.module.js';
import {AI_MATERIAL_KINDS,generateTextureSet,blendTextureRegion,textureMetrics} from './ai-texture-core.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {sceneMetadataFor} from './gap16-scene.mjs';
import {paintings} from './uv.mjs';
import {pairedSeamMetrics,periodicRegionMask} from './ai-texture-seams.mjs';
import {openAssetLibrary} from './asset-library-store.mjs';
import {saveMaterialAsset,listMaterialAssets,loadMaterialAsset} from './ai-texture-library.mjs';
const slots=['map','roughnessMap','metalnessMap','normalMap','aoMap'];
const fail=message=>{throw Error(message);};
export function textureTarget(host,expectedMesh){
 const v=host.view(),mesh=v?.selectedObject;
 if(expectedMesh&&expectedMesh!==mesh)fail('Selection changed; regenerate or reselect the original mesh.');
 if(!mesh?.isMesh||v.componentMode!=='object'||!v.modelRoot||!visibleInScene(mesh)||v.modelRoot.getObjectById(mesh.id)!==mesh||
  host.busy?.()||v.paint||v.sculptMode||v.weights||v.retopo||v.animationPlaying||v.cinematicPlaying||v.renderingFilm)
  fail('Select an editable visible mesh in Object mode and finish active tools.');
 for(let o=mesh;o;o=o.parent)if(organization.get(o)?.locked||sceneMetadataFor(o)?.locked)fail('Unlock the object or its parent first.');
 if(mesh.isInstancedMesh||Array.isArray(mesh.material)||!mesh.material?.isMeshStandardMaterial)fail('Choose a single PBR material mesh.');
 const uv=mesh.geometry?.attributes?.uv;
 if(!uv||uv.count!==mesh.geometry.attributes.position.count)fail('Unwrap the selected mesh before adding UV textures.');
 if(paintings.has(mesh.material.map))fail('This material already has painted layers. Export or duplicate it first to preserve those layers.');
 if(mesh.material.alphaMap||mesh.material.transparent||mesh.material.displacementMap)fail('Preserve the existing transparent or displaced material; duplicate it before regenerating.');
 return {v,mesh};
}
export function mapCanvas(data,size){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d');if(!ctx)fail('Canvas unavailable.');
 ctx.putImageData(new ImageData(data,size,size),0,0);return canvas;
}
const defaultFactory=(data,size)=>new T.CanvasTexture(mapCanvas(data,size));
export function applyTextureSet(host,set,{granted=()=>{},expectedMesh,expectedMaterial,textureFactory=defaultFactory}={}){
 const {v,mesh}=textureTarget(host,expectedMesh);
 if(expectedMaterial&&mesh.material!==expectedMaterial)fail('Material changed during generation. Regenerate before applying.');
 if(![128,256,512].includes(set?.size)||!slots.every(key=>set.maps[key]?.length===set.size**2*4))fail('Invalid PBR maps.');
 const original=mesh.material,material=original.clone(),created=[];
 let installed=false;
 try{
  for(const key of slots){
   const texture=textureFactory(set.maps[key],set.size);
   created.push(texture);
   texture.colorSpace=key==='map'?T.SRGBColorSpace:T.NoColorSpace;
   texture.flipY=false;texture.wrapS=texture.wrapT=T.RepeatWrapping;
   texture.name='AI recipe '+set.request.kind+' '+key;
   texture.needsUpdate=true;material[key]=texture;
  }
  material.color.set(0xffffff);material.roughness=1;material.metalness=1;
  material.aoMapIntensity=1;material.normalScale.set(1,1);material.vertexColors=false;
  material.userData.scultaMaterialRecipe={...set.request,method:set.method,warnings:set.warnings,...(set.provenance?{provenance:set.provenance}:{})};
  material.needsUpdate=true;
  granted();
  textureTarget(host,mesh);
  if(mesh.material!==original)fail('Material changed before applying.');
  v.swapSurfaces([{mesh,geometry:mesh.geometry,material}]);
  installed=true;
  host.checkpoint?.();
  return {meshId:mesh.uuid,maps:slots,recipe:set.request,method:set.method,metrics:textureMetrics(set),warnings:set.warnings};
 }finally{
  if(!installed&&mesh.material!==material){for(const texture of created)texture.dispose();material.dispose();}
 }
}
export async function decodeTextureImage(file,max=1024){
 if(!file||file.size<1||file.size>12*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))fail('Choose a PNG/JPEG/WebP reference under 12 MiB.');
 const bmp=await createImageBitmap(file);
 try{
  if(bmp.width*bmp.height>16*1024*1024||Math.max(bmp.width,bmp.height)>8192)fail('Reference exceeds image budget.');
  const factor=Math.min(1,max/Math.max(bmp.width,bmp.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.floor(bmp.width*factor));canvas.height=Math.max(1,Math.floor(bmp.height*factor));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bmp,0,0,canvas.width,canvas.height);
  return ctx.getImageData(0,0,canvas.width,canvas.height);
 }finally{bmp.close();}
}
export async function workerMaterialPreview(host,input,{consent=false,signal,onStatus,onJob}={}){
 if(consent!==true)fail('Explicit consent is required to send this material prompt to the configured worker.');
 const jobs=host.jobs;if(!jobs)fail('Configure an AI worker first.');
 const providers=await jobs.providers(),provider=providers.find(p=>p.id==='sdxl-material'&&p.operations.includes('texture'));
 if(!provider?.available)fail(provider?.reason??'SDXL material worker unavailable.');
 const {prompt,seed=0}=input;
 const materialPrompt=String(input.materialPrompt??prompt);
 // Validate a local physical-channel recipe before sending the neural request.
 const {normalizeTextureRequest}=await import('./ai-texture-core.mjs');
 const recipe=normalizeTextureRequest({prompt:materialPrompt,seed,size:512});
 signal?.throwIfAborted();
 const initial=await jobs.submit({provider:provider.id,operation:'texture',input:{prompt,size:512,steps:25},files:{},seed,
  project:host.project(),idempotencyKey:crypto.randomUUID(),consent:true});
 onJob?.(initial.id);const status=await jobs.wait(initial.id,{signal,onStatus});
 if(status.state!=='succeeded')fail(status.error??('Worker job '+status.state));
 const bytes=await jobs.download(status.id,'basecolor.png',{signal});
 const ref=await decodeTextureImage(new Blob([bytes],{type:'image/png'}),512);
 signal?.throwIfAborted();
 const set=generateTextureSet(recipe,{reference:ref});
 return {...set,method:'sdxl-diffuse-procedural-pbr',provenance:status.manifest.provenance,
  warnings:[...set.warnings,...status.manifest.warnings,'The neural candidate was tiled using mirrored reference sampling. Noncolor maps are procedural estimates.']};
}
const requestFields={prompt:{type:'string',maxLength:1000},seed:{type:'integer',minimum:0,maximum:2147483647},size:{type:'integer',enum:[128,256,512]},scale:{type:'integer',minimum:2,maximum:32},colorHex:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}};
export const tools=[
 {name:'ai_texture_plan',description:'Preview deterministic procedural PBR recipe and bounded map metrics. Does not infer arbitrary materials.',properties:requestFields,required:['prompt'],read:true,run(host,args){const set=generateTextureSet(args);return {recipe:set.request,metrics:textureMetrics(set),warnings:set.warnings};}},
 {name:'ai_texture_apply',description:'Apply editable UV PBR color/roughness/metallic/normal/AO maps to one selected mesh in one undoable change. Uses local procedural recipes, not neural inference.',properties:requestFields,required:['prompt'],read:false,run(host,args,granted){return applyTextureSet(host,generateTextureSet(args),{granted});}},
];
function element(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
const pngBytes=async canvas=>new Uint8Array(await (await new Promise((ok,bad)=>canvas.toBlob(blob=>blob?ok(blob):bad(Error('Image encoding failed.')),'image/png'))).arrayBuffer());
export function mount(root,host){
 const desc=element('p','Offline material recipes: '+AI_MATERIAL_KINDS.join(', ')+'. Optional reference image and grayscale UV mask. Physical channels are estimated; not neural inference.');
 const prompt=element('input');prompt.type='text';prompt.maxLength=1000;prompt.value='weathered brushed copper';prompt.setAttribute('aria-label','Material prompt');
 const size=element('select');for(const n of [128,256,512])size.append(new Option(n+' × '+n,n));size.value='256';size.setAttribute('aria-label','Map resolution');
 const seed=element('input');seed.type='number';seed.value=7;seed.min=0;seed.max=2147483647;seed.setAttribute('aria-label','Material seed');
 const reference=element('input');reference.type='file';reference.accept='image/png,image/jpeg,image/webp';reference.setAttribute('aria-label','Optional material reference image');
 const mask=element('input');mask.type='file';mask.accept='image/png,image/jpeg,image/webp';mask.setAttribute('aria-label','Optional UV regeneration mask');
 const safeTile=element('input');safeTile.type='checkbox';safeTile.checked=true;safeTile.setAttribute('aria-label','Preserve tile boundaries');const tileLabel=element('label',' Preserve tile boundaries during regional regeneration');tileLabel.prepend(safeTile);
 const seamButton=element('button','Measure paired UV seams');seamButton.type='button';seamButton.disabled=true;const seamReport=element('pre');
 const librarySelect=element('select'),libraryRefresh=element('button','Refresh saved materials'),libraryLoad=element('button','Preview saved material'),libraryPrev=element('button','Previous materials'),libraryNext=element('button','More materials');
 librarySelect.setAttribute('aria-label','Saved standalone PBR materials');
 for(const b of [libraryRefresh,libraryLoad,libraryPrev,libraryNext])b.type='button';
 libraryLoad.disabled=libraryPrev.disabled=libraryNext.disabled=true;
 let catalogue=[],catalogueOffset=0,catalogueNext=null;
 const preview=element('div'),status=element('p');status.setAttribute('role','status');
 const generate=element('button','Preview PBR'),remote=element('button','Worker neural diffuse preview'),cancel=element('button','Cancel texture job'),region=element('button','Regenerate UV region'),apply=element('button','Apply to selected mesh'),save=element('button','Save standalone PBR maps'),height=element('button','Export height PNG');
 for(const b of [generate,remote,cancel,region,apply,save,height])b.type='button';
 region.disabled=apply.disabled=save.disabled=height.disabled=cancel.disabled=true;
 let prepared=null,target=null,before=null,installed=null,working=false,remoteController=null,jobId=null;
 const show=set=>{
  preview.replaceChildren();
  for(const k of ['map','roughnessMap','metalnessMap','normalMap','aoMap','height']){
   const map=mapCanvas(set.maps[k],set.size),cell=element('details'),label=element('summary',k==='map'?'Base color':k);
   map.setAttribute('aria-label',label.textContent);cell.append(label,map);preview.append(cell);
  }
  preview.firstElementChild.open=true;const m=textureMetrics(set);
  status.textContent=set.method+' · '+m.size+' px · '+(m.bytes/1048576).toFixed(2)+' MiB · edge delta '+m.maxEdgeDelta+'. '+set.warnings.join(' ');
  apply.disabled=height.disabled=region.disabled=save.disabled=seamButton.disabled=false;seamReport.textContent='';
 };
 const failUI=e=>{status.textContent=e.message;host.notify?.(e.message,true);};
 const produce=async regional=>{
   if(working)return;
   working=true;generate.disabled=remote.disabled=region.disabled=apply.disabled=true;
   try{
    const selected=textureTarget(host),original=selected.mesh.material;
    const ref=reference.files[0]?await decodeTextureImage(reference.files[0]):undefined;
    let next=generateTextureSet({prompt:prompt.value,size:+size.value,seed:+seed.value},{reference:ref});
    if(regional){
      if(!prepared||target!==selected.mesh||prepared.size!==next.size)fail('Preview a material at matching resolution first.');
      const im=await decodeTextureImage(mask.files[0],next.size);
      const c=document.createElement('canvas');c.width=c.height=next.size;const ctx=c.getContext('2d');
      const src=document.createElement('canvas');src.width=im.width;src.height=im.height;src.getContext('2d').putImageData(im,0,0);
      ctx.drawImage(src,0,0,next.size,next.size);
      const pixels=ctx.getImageData(0,0,next.size,next.size).data;
      let weights=Uint8ClampedArray.from({length:next.size**2},(_,i)=>pixels[i*4]*pixels[i*4+3]/255);
      if(safeTile.checked)weights=periodicRegionMask(weights,next.size);
      next=blendTextureRegion(prepared,next,weights);
    }
    textureTarget(host,selected.mesh);if(selected.mesh.material!==original)fail('Material changed. Preview again.');
    prepared=next;target=selected.mesh;before=original;installed=null;show(next);
   }catch(e){failUI(e);}finally{working=false;generate.disabled=remote.disabled=false;region.disabled=apply.disabled=!prepared;}
 };
 generate.onclick=()=>produce(false);region.onclick=()=>produce(true);
 seamButton.onclick=()=>{try{const {mesh}=textureTarget(host,target);seamReport.textContent=JSON.stringify(pairedSeamMetrics(mesh.geometry,prepared),null,2);}catch(e){failUI(e);}};
 remote.onclick=async()=>{
  if(working)return;
  try{
   const selected=textureTarget(host),original=selected.mesh.material,request={prompt:prompt.value,seed:+seed.value};
   if(!globalThis.confirm?.('Send this material prompt to the configured AI worker? No local images will be uploaded.'))return;
   working=true;remoteController=new AbortController();jobId=null;generate.disabled=remote.disabled=region.disabled=apply.disabled=true;cancel.disabled=false;
   const next=await workerMaterialPreview(host,request,{consent:true,signal:remoteController.signal,onStatus:s=>{status.textContent=s.state+' · '+Math.round(s.progress*100)+'% · '+s.message;},onJob:id=>jobId=id});
   textureTarget(host,selected.mesh);if(selected.mesh.material!==original)fail('Material changed while worker ran. Preview again.');
   prepared=next;target=selected.mesh;before=original;installed=null;show(next);
  }catch(e){failUI(e);}finally{working=false;remoteController=null;jobId=null;cancel.disabled=true;generate.disabled=remote.disabled=false;region.disabled=apply.disabled=!prepared;}
 };
 cancel.onclick=async()=>{const id=jobId;remoteController?.abort();if(id)try{await host.jobs.cancel(id);}catch(e){failUI(e);}};

 apply.onclick=()=>{try{applyTextureSet(host,prepared,{expectedMesh:target,expectedMaterial:before});installed=target.material;status.textContent='PBR applied; Undo restores previous material.';apply.disabled=true;save.disabled=false;}catch(e){failUI(e);}};
 async function useLibrary(fn){const store=await openAssetLibrary();try{return await fn(store);}finally{store.close();}}
 const refresh=async(offset=0)=>{
  const page=await useLibrary(store=>listMaterialAssets(store,{offset,limit:100}));
  catalogue=page.items;catalogueOffset=offset;catalogueNext=page.next;
  librarySelect.replaceChildren(...catalogue.map((row,i)=>new Option(row.name+' · '+row.assetId.slice(0,8),i)));
  libraryLoad.disabled=!catalogue.length;libraryPrev.disabled=!offset;libraryNext.disabled=catalogueNext==null;
  status.textContent=catalogue.length+' standalone materials on this page.';
 };
 libraryRefresh.onclick=async()=>{try{await refresh();}catch(e){failUI(e);}};
 libraryPrev.onclick=async()=>{try{await refresh(Math.max(0,catalogueOffset-100));}catch(e){failUI(e);}};
 libraryNext.onclick=async()=>{try{if(catalogueNext!=null)await refresh(catalogueNext);}catch(e){failUI(e);}};
 libraryLoad.onclick=async()=>{
  if(working)return;
  try{
   const selected=textureTarget(host),original=selected.mesh.material,row=catalogue[+librarySelect.value];if(!row)fail('Select a saved material.');
   working=true;libraryLoad.disabled=apply.disabled=generate.disabled=remote.disabled=region.disabled=true;
   const next=await useLibrary(store=>loadMaterialAsset(store,row));
   textureTarget(host,selected.mesh);if(selected.mesh.material!==original)fail('Material changed during loading.');
   prepared=next;target=selected.mesh;before=original;installed=null;show(next);
  }catch(e){failUI(e);}finally{working=false;libraryLoad.disabled=!catalogue.length;apply.disabled=region.disabled=!prepared;generate.disabled=remote.disabled=false;}
 };
 save.onclick=async()=>{
  if(!prepared||working)return;const value=prepared;
  save.disabled=true;
  try{const asset=await useLibrary(store=>saveMaterialAsset(store,value));await refresh();status.textContent='Standalone PBR material saved: '+asset.name+' · six map blobs.';}
  catch(e){failUI(e);}finally{save.disabled=!prepared;}
 };

 height.onclick=async()=>{try{await host.exportFile('ai-height.png','image/png',await pngBytes(mapCanvas(prepared.maps.height,prepared.size)));}catch(e){failUI(e);}};
 root.append(desc,prompt,size,seed,element('p','Reference (optional)'),reference,element('p','Region mask (optional)'),mask,tileLabel,generate,remote,cancel,region,seamButton,seamReport,apply,save,height,element('p','Saved standalone PBR materials'),libraryRefresh,librarySelect,libraryPrev,libraryNext,libraryLoad,status,preview);
}
