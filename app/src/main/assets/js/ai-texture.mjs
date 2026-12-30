import * as T from '../vendor/three/build/three.module.js';
import {AI_MATERIAL_KINDS,generateTextureSet,blendTextureRegion,textureMetrics} from './ai-texture-core.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {sceneMetadataFor} from './gap16-scene.mjs';
import {paintings} from './uv.mjs';
import {PHOTO_AXES,projectPhotographs} from './ai-texture-projection.mjs';
import {pairedSeamMetrics,periodicRegionMask} from './ai-texture-seams.mjs';
import {inspectDiffuseArtifact,validateDiffuseManifest,verifyDiffuseArtifact} from './ai-texture-artifact.mjs';
import {generateSurfaceTexture,blendSurfaceRegion} from './ai-texture-surface.mjs';
import {bakeSelectedMaterial} from './ai-texture-bake.mjs';
import {compareETCPreview} from './ai-texture-etc-preview.mjs';
import {requestETC} from './surface-cache.mjs';
import {openAssetLibrary} from './asset-library-store.mjs';
import {saveMaterialAsset,listMaterialAssets,loadMaterialAsset} from './ai-texture-library.mjs';
const slots=['map','roughnessMap','metalnessMap','normalMap','aoMap'];
const fail=message=>{throw Error(message);};
export function textureTarget(host,expectedMesh,materialSlot){
 const v=host.view(),mesh=v?.selectedObject;
 if(expectedMesh&&expectedMesh!==mesh)fail('Selection changed; regenerate or reselect the original mesh.');
 if(!mesh?.isMesh||v.componentMode!=='object'||!v.modelRoot||!visibleInScene(mesh)||v.modelRoot.getObjectById(mesh.id)!==mesh||
  host.busy?.()||v.paint||v.sculptMode||v.weights||v.retopo||v.animationPlaying||v.cinematicPlaying||v.renderingFilm)
  fail('Select an editable visible mesh in Object mode and finish active tools.');
 for(let o=mesh;o;o=o.parent)if(organization.get(o)?.locked||sceneMetadataFor(o)?.locked)fail('Unlock the object or its parent first.');
 if(mesh.isInstancedMesh)fail('Choose an editable PBR material mesh.');
 const materials=mesh.material;
 if(Array.isArray(materials)&&(!Number.isInteger(materialSlot)||materialSlot<0||materialSlot>=materials.length||!mesh.geometry.groups.some(g=>g.materialIndex===materialSlot&&g.count>0)))fail('Choose an explicit used material slot.');
 if(!Array.isArray(materials)&&materialSlot!==undefined&&materialSlot!==0)fail('Single material meshes use slot zero.');
 const material=Array.isArray(materials)?materials[materialSlot]:materials;
 if(!material?.isMeshStandardMaterial)fail('Choose a PBR material slot.');
 const uv=mesh.geometry?.attributes?.uv;
 if(!uv||uv.count!==mesh.geometry.attributes.position.count)fail('Unwrap the selected mesh before adding UV textures.');
 if(paintings.has(material.map))fail('This material already has painted layers. Export or duplicate it first to preserve those layers.');
 if(material.alphaMap||material.transparent||material.displacementMap)fail('Preserve the existing transparent or displaced material; duplicate it before regenerating.');
 return {v,mesh,material};
}
export function mapCanvas(data,size){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d');if(!ctx)fail('Canvas unavailable.');
 ctx.putImageData(new ImageData(data,size,size),0,0);return canvas;
}
const defaultFactory=(data,size)=>new T.CanvasTexture(mapCanvas(data,size));
export function applyTextureSet(host,set,{granted=()=>{},expectedMesh,expectedMaterial,materialSlot,textureFactory=defaultFactory}={}){
 const {v,mesh,material:original}=textureTarget(host,expectedMesh,materialSlot);
 if(expectedMaterial&&mesh.material!==expectedMaterial)fail('Material changed during generation. Regenerate before applying.');
 if(![128,256,512].includes(set?.size)||!slots.every(key=>set.maps[key]?.length===set.size**2*4))fail('Invalid PBR maps.');
 const originalArray=mesh.material,material=original.clone(),created=[];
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
  textureTarget(host,mesh,materialSlot);
  if(mesh.material!==originalArray||(Array.isArray(originalArray)&&originalArray[materialSlot]!==original))fail('Material changed before applying.');
  const next=Array.isArray(originalArray)?originalArray.map((m,i)=>i===materialSlot?material:m):material;
  v.swapSurfaces([{mesh,geometry:mesh.geometry,material:next}]);
  installed=true;
  host.checkpoint?.();
  return {meshId:mesh.uuid,materialSlot:materialSlot??0,maps:slots,recipe:set.request,method:set.method,metrics:textureMetrics(set),warnings:set.warnings};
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
 const {prompt,seed=0,pbrFamily}=input;
 if(typeof prompt!=='string'||!prompt.trim()||prompt.length>1000)fail('Enter a material prompt up to 1000 characters.');
 if(pbrFamily!==undefined&&!AI_MATERIAL_KINDS.includes(pbrFamily))fail('Choose a supported estimated PBR family.');
 // When explicitly selected, the family is an independent local recipe,
 // not a restriction or extra prompt passed to the learned image provider.
 const materialPrompt=String(pbrFamily??input.materialPrompt??prompt);
 // Validate a local physical-channel recipe before sending the neural request.
 const {normalizeTextureRequest}=await import('./ai-texture-core.mjs');
 const recipe=normalizeTextureRequest({prompt:materialPrompt,seed,size:512});
 signal?.throwIfAborted();
 const initial=await jobs.submit({provider:provider.id,operation:'texture',input:{prompt,size:512,steps:25},files:{},seed,
  project:host.project(),idempotencyKey:crypto.randomUUID(),consent:true});
 // The initial POST deliberately finishes so a cancellation made while
 // its reply was pending can still reach the newly allocated worker job.
 if(signal?.aborted){await jobs.cancel(initial.id);signal.throwIfAborted();}
 onJob?.(initial.id);const status=await jobs.wait(initial.id,{signal,onStatus});
 if(status.state!=='succeeded')fail(status.error??('Worker job '+status.state));
 if(status.id!==initial.id)fail('Worker diffuse job changed.');
 const asset=validateDiffuseManifest(status.manifest,seed,prompt);
 const bytes=await verifyDiffuseArtifact(await jobs.download(status.id,'basecolor.png',{signal,expectedAsset:asset}),asset);
 const ref=await decodeTextureImage(new Blob([bytes],{type:'image/png'}),512);
 signal?.throwIfAborted();
 const quality=inspectDiffuseArtifact(ref),geometry=input.geometry;
 const set=geometry?generateSurfaceTexture(geometry,recipe,{reference:ref}):generateTextureSet(recipe,{reference:ref});
 return {...set,method:geometry?'sdxl-surface-diffuse-procedural-pbr':'sdxl-diffuse-procedural-pbr',artifactMetrics:quality,provenance:{...status.manifest.provenance,artifactMetrics:quality},
  warnings:[...set.warnings,...status.manifest.warnings,'The worker-reported diffuse candidate was tiled using mirrored reference sampling. Artifact metadata and quality checks do not independently prove inference. Noncolor maps are procedural estimates ('+recipe.kind+' family).']};
}
const requestFields={materialSlot:{type:'integer',minimum:0,maximum:255},prompt:{type:'string',maxLength:1000},seed:{type:'integer',minimum:0,maximum:2147483647},size:{type:'integer',enum:[128,256,512]},scale:{type:'integer',minimum:2,maximum:32},colorHex:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'}};
export const tools=[
 {name:'ai_texture_plan',description:'Preview deterministic procedural PBR recipe and bounded map metrics. Does not infer arbitrary materials.',properties:requestFields,required:['prompt'],read:true,run(host,args){const set=generateTextureSet(args);return {recipe:set.request,metrics:textureMetrics(set),warnings:set.warnings};}},
 {name:'ai_texture_apply',description:'Apply editable UV PBR color/roughness/metallic/normal/AO maps to one selected mesh in one undoable change. Uses local procedural recipes, not neural inference.',properties:requestFields,required:['prompt'],read:false,run(host,args,granted){return applyTextureSet(host,generateTextureSet(args),{granted,materialSlot:args.materialSlot});}},
];
function element(tag,text){const el=document.createElement(tag);if(text)el.textContent=text;return el;}
const pngBytes=async canvas=>new Uint8Array(await (await new Promise((ok,bad)=>canvas.toBlob(blob=>blob?ok(blob):bad(Error('Image encoding failed.')),'image/png'))).arrayBuffer());
export function mount(root,host){
 const desc=element('p','Offline material recipes: '+AI_MATERIAL_KINDS.join(', ')+'. Optional reference image and grayscale UV mask. Physical channels are estimated; not neural inference.');
 const slot=element('input');slot.type='number';slot.min=0;slot.max=255;slot.placeholder='Single material (default)';slot.setAttribute('aria-label','Optional material slot index');
 const slotValue=()=>slot.value===''?undefined:Number(slot.value);
 const prompt=element('input');prompt.type='text';prompt.maxLength=1000;prompt.value='weathered brushed copper';prompt.setAttribute('aria-label','Material prompt');
 const size=element('select');for(const n of [128,256,512])size.append(new Option(n+' × '+n,n));size.value='256';size.setAttribute('aria-label','Map resolution');
 const seed=element('input');seed.type='number';seed.value=7;seed.min=0;seed.max=2147483647;seed.setAttribute('aria-label','Material seed');
 const reference=element('input');reference.type='file';reference.accept='image/png,image/jpeg,image/webp';reference.setAttribute('aria-label','Optional material reference image');
 const relief=element('input');relief.type='range';relief.min=0;relief.max=1;relief.step=.1;relief.value=0;relief.setAttribute('aria-label','Artistic reference relief strength');const reliefLabel=element('label',' Artistic reference luminance relief (not measured depth)');reliefLabel.append(relief);
 const mask=element('input');mask.type='file';mask.accept='image/png,image/jpeg,image/webp';mask.setAttribute('aria-label','Optional UV regeneration mask');
 const safeTile=element('input');safeTile.type='checkbox';safeTile.checked=true;safeTile.setAttribute('aria-label','Preserve tile boundaries');const tileLabel=element('label',' Preserve tile boundaries during regional regeneration');tileLabel.prepend(safeTile);
 const seamButton=element('button','Measure paired UV seams');seamButton.type='button';seamButton.disabled=true;const seamReport=element('pre');
 const librarySelect=element('select'),libraryRefresh=element('button','Refresh saved materials'),libraryLoad=element('button','Preview saved material'),libraryPrev=element('button','Previous materials'),libraryNext=element('button','More materials');
 librarySelect.setAttribute('aria-label','Saved standalone PBR materials');
 for(const b of [libraryRefresh,libraryLoad,libraryPrev,libraryNext])b.type='button';
 libraryLoad.disabled=libraryPrev.disabled=libraryNext.disabled=true;
 let catalogue=[],catalogueOffset=0,catalogueNext=null;
 const photos=element('details');photos.append(element('summary','Orthographic photo projection'),element('p','Choose up to six mesh-local orthographic photos tightly cropped to the object. Match the indicated camera directions. Unseen and overlapping UV regions retain the procedural base; photo lighting is not removed.'));
 const photoInputs=PHOTO_AXES.map(axis=>{const row=element('label','Camera '+axis+' '),input=element('input');input.type='file';input.accept='image/png,image/jpeg,image/webp';input.setAttribute('aria-label','Photo '+axis);row.append(input);photos.append(row);return {axis,input};});
 const calibration=element('textarea');calibration.maxLength=12000;calibration.setAttribute('aria-label','Optional photo camera JSON');calibration.placeholder='{"+Z":{"position":[0,0,3],"right":[1,0,0],"up":[0,1,0],"forward":[0,0,-1],"fx":1,"fy":1,"cx":0.5,"cy":0.5}}' ;
 photos.append(element('p','Optional camera calibration JSON keyed by photo side. Use mesh-local camera position/basis and normalized pinhole intrinsics fx/fy/cx/cy; omit a side for orthographic projection.'),calibration);
 const equalize=element('input');equalize.type='checkbox';equalize.setAttribute('aria-label','Equalize visible smooth UV seams');const seamLabel=element('label',' Equalize mutually observed smooth UV seams');seamLabel.prepend(equalize);photos.append(seamLabel);
 const photoRegion=element('input');photoRegion.type='checkbox';photoRegion.setAttribute('aria-label','Preserve prepared PBR and project masked color only');const photoRegionLabel=element('label',' Preserve prepared PBR; project selected color region only');photoRegionLabel.prepend(photoRegion);photos.append(photoRegionLabel);
 const photoButton=element('button','Preview projected photos');photoButton.type='button';photos.append(photoButton);const photoReport=element('div');photoReport.setAttribute('role','group');photoReport.setAttribute('aria-label','Photo projection metrics');photos.append(photoReport);
 const etc=element('input');etc.type='checkbox';etc.setAttribute('aria-label','Save native ETC color preview');const etcLabel=element('label',' Save optional native ETC color preview (128/256 only; source PNGs always retained)');etcLabel.prepend(etc);
 const learnedSurface=element('input');learnedSurface.type='checkbox';learnedSurface.checked=true;learnedSurface.setAttribute('aria-label','Project worker diffuse into selected UV geometry');const learnedLabel=element('label',' Project worker diffuse into selected UV geometry');learnedLabel.prepend(learnedSurface);
 const pbrFamily=element('select');pbrFamily.setAttribute('aria-label','Estimated PBR family');pbrFamily.append(new Option('Match family from prompt (default)',''));for(const family of AI_MATERIAL_KINDS)pbrFamily.append(new Option(family,family));const familyLabel=element('label',' Estimate noncolor PBR maps from family (choose one for novel prompts)');familyLabel.append(pbrFamily);
 const learnedReport=element('div');learnedReport.setAttribute('role','group');learnedReport.setAttribute('aria-label','Worker diffuse artifact metrics');
 const compare=element('button','Compare ETC color fidelity');compare.type='button';compare.disabled=true;const compareReport=element('div');compareReport.setAttribute('role','group');compareReport.setAttribute('aria-label','ETC fidelity report');
 const preview=element('div'),status=element('p');status.setAttribute('role','status');
 const surface=element('button','Preview surface-space PBR');surface.type='button';const surfaceReport=element('div');surfaceReport.setAttribute('role','group');surfaceReport.setAttribute('aria-label','Surface bake metrics');
 const bake=element('button','Bake selected UV material');bake.type='button';
 const generate=element('button','Preview PBR'),remote=element('button','Worker neural diffuse preview'),cancel=element('button','Cancel texture job'),region=element('button','Regenerate UV region'),apply=element('button','Apply to selected mesh'),save=element('button','Save standalone PBR maps'),height=element('button','Export height PNG');
 for(const b of [generate,remote,cancel,region,apply,save,height])b.type='button';
 region.disabled=apply.disabled=save.disabled=height.disabled=cancel.disabled=true;
 let prepared=null,target=null,before=null,installed=null,working=false,remoteController=null,jobId=null,photoGeometry=null,preparedSlot;
 const geometryStamp=g=>[g,g.attributes.position,g.attributes.position.version,g.attributes.uv,g.attributes.uv.version,g.index,g.index?.version];
 const stampMatches=(g,stamp)=>geometryStamp(g).every((x,i)=>x===stamp[i]);
 const show=set=>{
  preview.replaceChildren();compare.disabled=!set.etcPreview;compareReport.replaceChildren();
  for(const k of ['map','roughnessMap','metalnessMap','normalMap','aoMap','height']){
   const map=mapCanvas(set.maps[k],set.size),cell=element('details'),label=element('summary',k==='map'?'Base color':k);
   map.setAttribute('aria-label',label.textContent);cell.append(label,map);preview.append(cell);
  }
  preview.firstElementChild.open=true;const m=textureMetrics(set);
  status.textContent=set.method+(set.etcPreview?' · stored ETC preview '+set.etcPreview.reduce((n,m)=>n+m.data.length,0)+' bytes':'')+' · '+m.size+' px · '+(m.bytes/1048576).toFixed(2)+' MiB · edge delta '+m.maxEdgeDelta+'. '+set.warnings.join(' ');
  apply.disabled=height.disabled=region.disabled=save.disabled=seamButton.disabled=false;seamReport.textContent='';
 };
 const failUI=e=>{status.textContent=e.message;host.notify?.(e.message,true);};
 const produce=async regional=>{
   if(working)return;
   working=true;generate.disabled=remote.disabled=region.disabled=apply.disabled=true;
   try{
    const chosen=slotValue(),selected=textureTarget(host,undefined,chosen),original=selected.mesh.material;
    const ref=reference.files[0]?await decodeTextureImage(reference.files[0]):undefined;
    const surfaceRegion=regional&&prepared?.method?.startsWith('surface-');
    const request={prompt:prompt.value,size:+size.value,seed:+seed.value,referenceRelief:+relief.value};
    let next=surfaceRegion?generateSurfaceTexture(selected.mesh.geometry,request,{reference:ref}):generateTextureSet(request,{reference:ref});
    if(regional){
      if(!prepared||target!==selected.mesh||preparedSlot!==slotValue()||prepared.size!==next.size)fail('Preview a material at matching resolution first.');
      if(photoGeometry&&!stampMatches(selected.mesh.geometry,photoGeometry))fail('UV geometry changed; project photos again.');
      const im=await decodeTextureImage(mask.files[0],next.size);
      const c=document.createElement('canvas');c.width=c.height=next.size;const ctx=c.getContext('2d');
      const src=document.createElement('canvas');src.width=im.width;src.height=im.height;src.getContext('2d').putImageData(im,0,0);
      ctx.drawImage(src,0,0,next.size,next.size);
      const pixels=ctx.getImageData(0,0,next.size,next.size).data;
      let weights=Uint8ClampedArray.from({length:next.size**2},(_,i)=>pixels[i*4]*pixels[i*4+3]/255);
      if(safeTile.checked)weights=periodicRegionMask(weights,next.size);
      next=surfaceRegion?blendSurfaceRegion(selected.mesh.geometry,prepared,next,weights):blendTextureRegion(prepared,next,weights);
    }
    textureTarget(host,selected.mesh,chosen);if(chosen!==slotValue()||selected.mesh.material!==original||((Array.isArray(original)?original[chosen]:original)!==selected.material))fail('Material changed. Preview again.');
    preparedSlot=chosen;prepared=next;target=selected.mesh;before=original;installed=null;if(!regional)photoGeometry=null;show(next);if(surfaceRegion)surfaceReport.textContent=JSON.stringify(next.surfaceMetrics);
   }catch(e){failUI(e);}finally{working=false;generate.disabled=remote.disabled=false;region.disabled=apply.disabled=!prepared;}
 };
 generate.onclick=()=>produce(false);region.onclick=()=>produce(true);
 surface.onclick=async()=>{
  if(working)return;working=true;surface.disabled=generate.disabled=apply.disabled=true;
  try{
   const chosen=slotValue(),{mesh}=textureTarget(host,undefined,chosen);if(Array.isArray(mesh.material))fail('Surface-space bake requires a single UV atlas.');
   const stamp=geometryStamp(mesh.geometry),original=mesh.material,ref=reference.files[0]?await decodeTextureImage(reference.files[0]):undefined;
   textureTarget(host,mesh,chosen);if(chosen!==slotValue()||mesh.material!==original||!stampMatches(mesh.geometry,stamp))fail('Mesh or UV geometry changed; preview again.');
   const next=generateSurfaceTexture(mesh.geometry,{prompt:prompt.value,size:+size.value,seed:+seed.value,referenceRelief:+relief.value},{reference:ref});
   preparedSlot=chosen;prepared=next;target=mesh;before=original;installed=null;photoGeometry=stamp;show(next);surfaceReport.textContent=JSON.stringify(next.surfaceMetrics);
  }catch(e){failUI(e);}finally{working=false;surface.disabled=generate.disabled=false;apply.disabled=!prepared;}
 };
 bake.onclick=()=>{
  if(working)return;
  try{
   const chosen=slotValue(),{mesh,material}=textureTarget(host,undefined,chosen);
   const next=bakeSelectedMaterial(mesh,material,{prompt:prompt.value,size:+size.value,seed:+seed.value});
   preparedSlot=chosen;prepared=next;target=mesh;before=mesh.material;installed=null;photoGeometry=geometryStamp(mesh.geometry);show(next);
  }catch(e){failUI(e);}
 };
 photoButton.onclick=async()=>{
  if(working)return;working=true;photoButton.disabled=generate.disabled=remote.disabled=region.disabled=apply.disabled=true;
  try{
   const chosen=slotValue(),{mesh}=textureTarget(host,undefined,chosen);if(Array.isArray(mesh.material))fail('Photo projection currently requires a single UV material atlas.');const original=mesh.material,stamp=geometryStamp(mesh.geometry),views=[];
   const cameras=calibration.value.trim()?JSON.parse(calibration.value):{};
   if(!cameras||typeof cameras!=='object'||Array.isArray(cameras)||Object.keys(cameras).some(k=>!PHOTO_AXES.includes(k)))fail('Invalid camera JSON; keys must be photo sides.');
   for(const {axis,input} of photoInputs)if(input.files[0])views.push({axis,image:await decodeTextureImage(input.files[0],512),calibration:cameras[axis]});
   textureTarget(host,mesh,chosen);if(chosen!==slotValue()||mesh.material!==original||!stampMatches(mesh.geometry,stamp))fail('Mesh or material changed. Preview again.');
   let base=generateTextureSet({prompt:prompt.value,size:+size.value,seed:+seed.value}),photoMask;
   if(photoRegion.checked){
    if(!prepared||target!==mesh||preparedSlot!==chosen||prepared.size!==+size.value||before!==original)fail('Preview or bake the selected PBR at matching size before masked photo projection.');
    if(photoGeometry&&!stampMatches(mesh.geometry,photoGeometry))fail('Prepared UV geometry changed; preview again.');
    base=prepared;
    const im=await decodeTextureImage(mask.files[0],base.size),c=document.createElement('canvas');c.width=c.height=base.size;const ctx=c.getContext('2d');
    const src=document.createElement('canvas');src.width=im.width;src.height=im.height;src.getContext('2d').putImageData(im,0,0);ctx.drawImage(src,0,0,base.size,base.size);
    const data=ctx.getImageData(0,0,base.size,base.size).data;photoMask=Uint8ClampedArray.from({length:base.size**2},(_,i)=>data[i*4]*data[i*4+3]/255);
    if(safeTile.checked)photoMask=periodicRegionMask(photoMask,base.size);
    textureTarget(host,mesh,chosen);if(chosen!==slotValue()||mesh.material!==original||!stampMatches(mesh.geometry,stamp)||prepared!==base)fail('Prepared PBR changed during photo mask loading.');
   }
   const projection=projectPhotographs(mesh.geometry,base.size,base.maps.map,views,{equalizeSeams:equalize.checked,mask:photoMask});
   if(!projection.metrics.projectedTexels)fail('No visible UV texels matched these photos.');
   const {etcPreview:discardedPreview,...sourceBase}=base;const next={...sourceBase,maps:{...base.maps,map:projection.data},method:photoMask?'masked-photo-projection':projection.metrics.calibratedViews?'calibrated-photo-projection':'orthographic-photo-projection',warnings:[...base.warnings,'Photo base color only; matching orthographic framing or calibrated pinhole inputs required. Lighting and material properties are not recovered. Unobserved and ambiguous UVs retain original or estimated color.',...(photoMask?['Masked color projection preserves all other PBR maps and source pixels outside the common chart mask.']:[])]};
   photoGeometry=stamp;preparedSlot=chosen;prepared=next;target=mesh;before=original;installed=null;show(next);
   photoReport.textContent=JSON.stringify({projection:projection.metrics,seamsBefore:pairedSeamMetrics(mesh.geometry,base).channels.map,seamsAfter:pairedSeamMetrics(mesh.geometry,next).channels.map},null,2);
  }catch(e){failUI(e);}finally{working=false;photoButton.disabled=generate.disabled=remote.disabled=false;region.disabled=apply.disabled=!prepared;}
 };
 seamButton.onclick=()=>{try{const {mesh}=textureTarget(host,target,preparedSlot);seamReport.textContent=JSON.stringify(pairedSeamMetrics(mesh.geometry,prepared),null,2);}catch(e){failUI(e);}};
 remote.onclick=async()=>{
  if(working)return;
  try{
   const chosen=slotValue(),selected=textureTarget(host,undefined,chosen),original=selected.mesh.material,stamp=geometryStamp(selected.mesh.geometry),request={prompt:prompt.value,seed:+seed.value,...(pbrFamily.value?{pbrFamily:pbrFamily.value}:{}),...(learnedSurface.checked?{geometry:selected.mesh.geometry}:{})};
   if(request.geometry&&Array.isArray(original))fail('Surface-space worker diffuse requires a single UV atlas.');
   if(!globalThis.confirm?.('Send this material prompt to the configured AI worker? No local images will be uploaded.'))return;
   working=true;remoteController=new AbortController();jobId=null;generate.disabled=remote.disabled=region.disabled=apply.disabled=true;cancel.disabled=false;
   const next=await workerMaterialPreview(host,request,{consent:true,signal:remoteController.signal,onStatus:s=>{status.textContent=s.state+' · '+Math.round(s.progress*100)+'% · '+s.message;},onJob:id=>jobId=id});
   textureTarget(host,selected.mesh,chosen);if(chosen!==slotValue()||selected.mesh.material!==original||((Array.isArray(original)?original[chosen]:original)!==selected.material)||request.geometry&&!stampMatches(selected.mesh.geometry,stamp))fail('Material or geometry changed while worker ran. Preview again.');
   preparedSlot=chosen;prepared=next;target=selected.mesh;before=original;installed=null;photoGeometry=request.geometry?stamp:null;show(next);learnedReport.textContent=JSON.stringify({diffuse:next.artifactMetrics,surface:next.surfaceMetrics??null});
  }catch(e){failUI(e);}finally{working=false;remoteController=null;jobId=null;cancel.disabled=true;generate.disabled=remote.disabled=false;region.disabled=apply.disabled=!prepared;}
 };
 cancel.onclick=async()=>{const id=jobId;remoteController?.abort();if(id)try{await host.jobs.cancel(id);}catch(e){failUI(e);}};

 apply.onclick=()=>{try{if(preparedSlot!==slotValue())fail('Material slot changed; preview again.');if(photoGeometry&&!stampMatches(target.geometry,photoGeometry))fail('UV geometry changed; project photos again.');applyTextureSet(host,prepared,{expectedMesh:target,expectedMaterial:before,materialSlot:preparedSlot});installed=target.material;status.textContent='PBR applied; Undo restores previous material.';apply.disabled=true;save.disabled=false;}catch(e){failUI(e);}};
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
   const chosen=slotValue(),selected=textureTarget(host,undefined,chosen),original=selected.mesh.material,row=catalogue[+librarySelect.value];if(!row)fail('Select a saved material.');
   working=true;libraryLoad.disabled=apply.disabled=generate.disabled=remote.disabled=region.disabled=true;
   const next=await useLibrary(store=>loadMaterialAsset(store,row));
   textureTarget(host,selected.mesh,chosen);if(chosen!==slotValue()||selected.mesh.material!==original||((Array.isArray(original)?original[chosen]:original)!==selected.material))fail('Material changed during loading.');
   preparedSlot=chosen;prepared=next;target=selected.mesh;before=original;installed=null;photoGeometry=null;show(next);
  }catch(e){failUI(e);}finally{working=false;libraryLoad.disabled=!catalogue.length;apply.disabled=region.disabled=!prepared;generate.disabled=remote.disabled=false;}
 };
 save.onclick=async()=>{
  if(!prepared||working)return;const value=prepared;
  save.disabled=true;
  try{
   let authored=value,note='';
   if(etc.checked&&!value.etcPreview){
    const levels=await requestETC({width:value.size,height:value.size,data:value.maps.map},globalThis.NativeBridge,undefined,{flipY:false});
    if(levels){authored={...value,etcPreview:levels};if(prepared===value){prepared=authored;compare.disabled=false;}note=' Native ETC color preview saved.';}
    else note=' Native ETC unavailable; original PNGs saved.';
   }
   const asset=await useLibrary(store=>saveMaterialAsset(store,authored));await refresh();status.textContent='Standalone PBR material saved: '+asset.name+' · six map blobs.'+note;
  }
  catch(e){failUI(e);}finally{save.disabled=!prepared;}
 };

 compare.onclick=async()=>{
  if(!prepared?.etcPreview||working)return;const value=prepared;
  compare.disabled=true;
  try{
   const result=await compareETCPreview(T,value);if(prepared!==value)return;
   compareReport.replaceChildren();
   if(!result.available){compareReport.textContent=result.reason;return;}
   const {pixels,...report}=result;compareReport.textContent=JSON.stringify(report);
   if(result.acceptable){const map=mapCanvas(new Uint8ClampedArray(pixels),value.size);map.setAttribute('aria-label','Measured ETC GPU color');compareReport.append(map);}
  }catch(e){failUI(e);}finally{compare.disabled=!prepared?.etcPreview;}
 };
 height.onclick=async()=>{try{await host.exportFile('ai-height.png','image/png',await pngBytes(mapCanvas(prepared.maps.height,prepared.size)));}catch(e){failUI(e);}};
 root.append(desc,prompt,size,seed,element('p','Explicit material slot (for multi-material meshes)'),slot,element('p','Reference (optional)'),reference,reliefLabel,element('p','Region mask (optional)'),mask,tileLabel,generate,surface,surfaceReport,bake,photos,learnedLabel,familyLabel,remote,learnedReport,cancel,region,seamButton,seamReport,apply,etcLabel,save,compare,compareReport,height,element('p','Saved standalone PBR materials'),libraryRefresh,librarySelect,libraryPrev,libraryNext,libraryLoad,status,preview);
}
