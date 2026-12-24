// Adaptive preview-only image residency. Full authored maps stay authoritative
// for editing/export. Only standard opaque RGB/color and scalar/normal texture
// slots are eligible; mutable canvases, alpha/deformation and aliases stay full.
import {requestETC} from './surface-cache.mjs';
const colorSlots=new Set(['map','emissiveMap']);
const dataSlots=new Set(['normalMap','roughnessMap','metalnessMap','aoMap']);
const slots=new Set([...colorSlots,...dataSlots]);
const MIN_TIER=32;
const bytes=(w,h,mips=true)=>{let n=w*h*4;if(mips)while(w>1||h>1){w=Math.max(1,w>>1);h=Math.max(1,h>>1);n+=w*h*4;}return n;};
const etcBytes=n=>{let total=0;for(;n;n>>=1)total+=8*Math.ceil(n/4)**2;return total;};
const dims=t=>[t.image?.width??0,t.image?.height??0];
const isBitmap=image=>typeof ImageBitmap!=='undefined'&&image instanceof ImageBitmap;
function sourceStamp(t){return JSON.stringify([t.version,t.source.version,...dims(t),t.mapping,t.channel,t.wrapS,t.wrapT,t.magFilter,t.minFilter,t.anisotropy,t.format,t.internalFormat,t.type,t.colorSpace,t.flipY,t.premultiplyAlpha,t.unpackAlignment,t.generateMipmaps,t.matrixAutoUpdate,...t.offset.toArray(),...t.repeat.toArray(),...t.center.toArray(),t.rotation,...t.matrix.toArray()]);}
function validSource(T,t){const [w,h]=dims(t),i=t.image;return !!(t.isTexture&&i&&Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w<=16384&&h<=16384&&
  !i.data&&!i.getContext&&!i.videoWidth&&!t.isCanvasTexture&&!t.isDataTexture&&!t.isCompressedTexture&&!t.isRenderTargetTexture&&!t.isVideoTexture&&!t.isCubeTexture&&!t.isArrayTexture&&!t.mipmaps.length&&t.mapping===T.UVMapping&&t.format===T.RGBAFormat&&t.type===T.UnsignedByteType&&t.internalFormat===null);}
function eligible(T,o,m,selected){
 if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||o.userData?.componentOverlay||Object.values(o.geometry?.morphAttributes??{}).some(a=>a.length)||Array.isArray(o.material)||
  !m?.isMeshStandardMaterial||m.transparent||m.opacity!==1||m.alphaTest>0||m.alphaMap||m.transmission>0||m.displacementMap||m.clippingPlanes?.length||
  m.onBeforeCompile!==m.constructor.prototype.onBeforeCompile||o.onBeforeRender!==o.constructor.prototype.onBeforeRender||o.onAfterRender!==o.constructor.prototype.onAfterRender||o.customDepthMaterial||o.customDistanceMaterial)return false;
 for(let p=o;p;p=p.parent)if(p===selected)return false;
 return true;
}
// A projected conservative bounding-sphere diameter, rounded to mip tiers.
// Uses world transforms; does not attempt to infer UV frequency or texel density.
export function projectedTextureTier(T,o,camera,viewportHeight,maximum){
 if(!camera?.isPerspectiveCamera&&!camera?.isOrthographicCamera)return maximum;
 if(!Number.isFinite(viewportHeight)||viewportHeight<=0)return maximum;
 const g=o.geometry;if(!g)return maximum;
 if(!g.boundingSphere)g.computeBoundingSphere();
 const bound=g.boundingSphere;if(!bound||!Number.isFinite(bound.radius)||bound.radius<=0)return maximum;
 const sphere=bound.clone().applyMatrix4(o.matrixWorld);let extent;
 if(camera.isOrthographicCamera)extent=2*sphere.radius*viewportHeight/(Math.abs(camera.top-camera.bottom)/camera.zoom);
 else{
  const distance=camera.getWorldPosition(new T.Vector3()).distanceTo(sphere.center);
  if(distance<=sphere.radius)return maximum;
  extent=sphere.radius*viewportHeight/(Math.tan(camera.getEffectiveFOV()*Math.PI/360)*Math.max(.001,distance-sphere.radius));
 }
 return Math.min(maximum,Math.max(MIN_TIER,2**Math.ceil(Math.log2(Math.max(1,extent)))));
}
function candidates(T,root,selected,{maxDimension=512,camera,viewportHeight,compression=false}={}){
 const maps=new Map(),protectedMaps=new Set(),allSources=new Map();
 root?.traverse?.(o=>{if(!o.material)return;
  let visible=true;for(let p=o;p;p=p.parent)if(!p.visible){visible=false;break;}
  let tier;
  for(const m of [o.material].flat())for(const [slot,t] of Object.entries(m??{}))if(t?.isTexture){
   const old=allSources.get(t.source);if(old&&old!==t){protectedMaps.add(old);protectedMaps.add(t);}else allSources.set(t.source,t);
   if(visible&&slots.has(slot)&&eligible(T,o,m,selected)&&validSource(T,t)&&
     ((colorSlots.has(slot)&&[T.SRGBColorSpace,T.NoColorSpace].includes(t.colorSpace))||(dataSlots.has(slot)&&t.colorSpace===T.NoColorSpace))){
    const value=maps.get(t)||{texture:t,maxDimension:0,importance:0,compress:compression};
    tier??=projectedTextureTier(T,o,camera,viewportHeight,maxDimension);
    value.maxDimension=Math.max(value.maxDimension,tier);value.importance=Math.max(value.importance,tier);
    // No lossy block encoding of normal/scalar or linear color maps.
    value.compress&&=colorSlots.has(slot)&&t.colorSpace===T.SRGBColorSpace&&t.generateMipmaps&&!t.premultiplyAlpha&&t.image.width===t.image.height&&!t.premultiplyAlpha;
    maps.set(t,value);
   }else protectedMaps.add(t);
  }
 });
 for(const t of protectedMaps)maps.delete(t);return maps;
}
function planItem({texture:t,maxDimension,compress=false,importance},tier=maxDimension){
 const [width,height]=dims(t);
 const max=Math.max(width,height);if(max<=MIN_TIER)return null;
 if(compress&&max>=128&&tier>=MIN_TIER){
  // Native Android ETC1 (ETC2-compatible) supports square 128/256 chains.
  // A resident suffix may use smaller levels, copied into compact buffers.
  const base=Math.min(256,2**Math.floor(Math.log2(Math.min(max,tier))));
  if(base>=MIN_TIER)return {texture:t,width:base,height:base,maxDimension:base,bytes:etcBytes(base),compress:true,importance};
 }
 const factor=Math.min(1,tier/max);
 if(factor>=1)return null;
 const w=Math.max(1,Math.floor(width*factor)),h=Math.max(1,Math.floor(height*factor));
 return {texture:t,width:w,height:h,maxDimension:tier,bytes:bytes(w,h,t.generateMipmaps),compress:false,importance};
}
// Uniformly reduce oversubscribed tiers before selecting residents rather than
// consuming the entire cache on the first few largest maps. The budget covers
// derivative texture payloads, not all CPU
// source pixels and not protected/unsupported full-quality maps.
export function planTextureResidency(input,maxBytes){
 const rows=[...input].filter(e=>e?.texture&&Number.isFinite(e.maxDimension)&&e.maxDimension>=MIN_TIER)
  .sort((a,b)=>b.importance-a.importance||Math.max(...dims(b.texture))-Math.max(...dims(a.texture)));
 const result=new Map();let total=0;
 // Uniformly tier down the target plans first, avoiding all-or-nothing
 // residency when the budget is smaller than the sum of desired mips.
 let reduction=1;const items=()=>rows.map(row=>planItem(row,Math.max(MIN_TIER,Math.floor(row.maxDimension/reduction)))).filter(Boolean);
 let wanted=items();
 for(let i=0;i<7&&wanted.reduce((n,p)=>n+p.bytes,0)>maxBytes&&wanted.some(p=>p.maxDimension>MIN_TIER);i++){
  reduction*=2;wanted=items();
 }
 for(const p of wanted){if(total+p.bytes>maxBytes)continue;result.set(p.texture,p);total+=p.bytes;}
 return result;
}
async function resizeImage(t,w,h){
 if(typeof createImageBitmap!=='function')throw Error('Image resize unavailable.');
 // Color conversion and premultiplication must not be performed a second
 // time during resize. The new texture retains the source's upload settings.
 return createImageBitmap(t.image,{resizeWidth:w,resizeHeight:h,resizeQuality:'high',imageOrientation:!isBitmap(t.image)&&t.flipY?'flipY':'from-image',colorSpaceConversion:'none',premultiplyAlpha:!isBitmap(t.image)&&t.premultiplyAlpha?'premultiply':'none'});
}
async function compressImage(t,bitmap,signal){
 if(!globalThis.NativeBridge?.compressSurface)return null;
 const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(bitmap.width,bitmap.height):document.createElement('canvas');
 canvas.width=bitmap.width;canvas.height=bitmap.height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});if(!ctx)return null;
 // Bitmap already has the orientation used by the GPU; do not flip twice.
 ctx.drawImage(bitmap,0,0);
 const image=ctx.getImageData(0,0,bitmap.width,bitmap.height);
 return requestETC(image,globalThis.NativeBridge,signal,{flipY:false});
}
function samplerCopy(copy,t){
 for(const k of ['mapping','channel','wrapS','wrapT','magFilter','minFilter','anisotropy','colorSpace','flipY','premultiplyAlpha','unpackAlignment','generateMipmaps','matrixAutoUpdate'])copy[k]=t[k];
 for(const k of ['offset','repeat','center','matrix'])copy[k].copy(t[k]);copy.rotation=t.rotation;copy.name=t.name;copy.needsUpdate=true;return copy;
}
function makeTexture(T,t,image){
 // Texture.clone/copy shares and bumps the author's Source. Copy explicitly.
 const copy=new T.Texture(image);for(const k of ['format','internalFormat','type'])copy[k]=t[k];
 return samplerCopy(copy,t);
}
function compressedSuffix(levels,width){
 if(!Array.isArray(levels)||!levels.length||levels.length>9)return null;
 let expected=levels[0]?.width;
 if(![128,256].includes(expected)&&![32,64].includes(expected))return null;
 if(levels.length!==Math.log2(expected)+1)return null;
 for(const m of levels){
  if(m.width!==expected||m.height!==expected||!(m.data instanceof Uint8Array)||m.data.byteLength!==8*Math.ceil(expected/4)**2)return null;
  expected>>=1;
 }
 const start=levels.findIndex(m=>m.width===width);if(start<0)return null;
 // Do NOT retain subarray backing storage of the discarded larger mip levels.
 const packed=new Uint8Array(etcBytes(width));let offset=0;
 return levels.slice(start).map(m=>{packed.set(m.data,offset);const data=packed.subarray(offset,offset+m.data.byteLength);offset+=m.data.byteLength;return {data,width:m.width,height:m.height};});
}
function compressedTexture(T,t,levels,width){
 const mips=compressedSuffix(levels,width);if(!mips)return null;
 const copy=samplerCopy(new T.CompressedTexture(mips,width,width,T.RGB_ETC2_Format),t);
 copy.flipY=false;copy.generateMipmaps=false;copy.premultiplyAlpha=false;return copy;
}
const same=(t,e)=>sourceStamp(t)===e.stamp&&t.image===e.sourceImage&&t.source===e.source;
export class PreviewTextureCache{
 constructor(T,{resize=resizeImage,compress=compressImage,maxBytes=8*1024*1024}={}){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<=0||typeof resize!=='function'||typeof compress!=='function')throw RangeError('Invalid preview texture budget.');
  this.T=T;this.resize=resize;this.compress=compress;this.maxBytes=maxBytes;this.entries=new Map();this.denied=new Map();this.fallbacks=new Map();this.pending=null;this.generation=0;this.bytes=0;this.savedBytes=0;this.evictedBytes=0;this.closed=false;this.suspensions=new Set();this.reservedBytes=0;this.peakBytes=0;
 }
 stats(){return {entries:this.entries.size,bytes:this.bytes,active:Number(!!this.pending),reservedBytes:this.reservedBytes,peakBytes:this.peakBytes,suspended:this.suspensions.size>0,savedBytes:this.savedBytes,evictedBytes:this.evictedBytes,compressed:[...this.entries.values()].filter(e=>e.texture.isCompressedTexture).length,streamed:[...this.entries.values()].filter(e=>e.width<=128&&e.height<=128).length};}
 reserve(size){
  if(size<0||this.bytes+size>this.maxBytes)return false;
  this.reservedBytes=size;this.peakBytes=Math.max(this.peakBytes,this.bytes+size);return true;
 }
 suspend(reason='context'){this.suspensions.add(reason);this.clear();}
 resume(reason='context'){this.suspensions.delete(reason);}

 drop(t){const e=this.entries.get(t);if(!e)return;this.entries.delete(t);this.bytes-=e.bytes;e.texture.dispose();e.texture.image?.close?.();}
 prune(root,selected,options={}){
  const used=candidates(this.T,root,selected,options);
  for(const map of [this.denied,this.fallbacks])for(const [t,e] of map)if(!used.has(t)||!same(t,e))map.delete(t);
  for(const [t,e] of this.entries)if(!used.has(t)||!same(t,e))this.drop(t);
  return used;
 }
 install(t,texture,plan,stamp,sourceImage,source){
  const size=texture.isCompressedTexture?etcBytes(plan.width):bytes(plan.width,plan.height,t.generateMipmaps),old=this.entries.get(t);
  if(this.bytes-(old?.bytes??0)+size>this.maxBytes){texture.dispose();texture.image?.close?.();return;}
  this.drop(t);
  this.entries.set(t,{texture,width:plan.width,height:plan.height,bytes:size,stamp,sourceImage,source,evicted:old?.evicted});this.bytes+=size;
 }
 async schedule(root,selected,{maxDimension=512,camera,viewportHeight,compression=false}={}){
  if(this.closed||this.suspensions.size||!Number.isSafeInteger(maxDimension)||maxDimension<MIN_TIER||maxDimension>2048)return;
  const options={maxDimension,camera,viewportHeight,compression};
  const used=this.prune(root,selected,options);
  const plan=planTextureResidency([...used.values()].filter(row=>!this.denied.has(row.texture)).map(row=>this.fallbacks.has(row.texture)?{...row,compress:false}:row),this.maxBytes);
  for(const [t,e] of this.entries)if(!plan.has(t))this.drop(t);
  if(this.pending){
   const p=this.pending,desired=plan.get(p.texture);
   if(p.root!==root||p.selected!==selected||!desired||desired.width!==p.width||desired.height!==p.height||desired.compress!==p.compress){this.generation++;p.controller.abort();}
   return;
  }
  // Shrinks first so promotions cannot temporarily exceed budget. A compressed
  // mip suffix is repacked immediately; other levels are asynchronously resized.
  const order=[...plan.values()].sort((a,b)=>(a.bytes-(this.entries.get(a.texture)?.bytes??0))-(b.bytes-(this.entries.get(b.texture)?.bytes??0)));
  for(const desired of order){
   const t=desired.texture,old=this.entries.get(t);
   if(old&&old.width===desired.width&&old.height===desired.height&&!!old.texture.isCompressedTexture===desired.compress)continue;
   const stamp=sourceStamp(t),sourceImage=t.image,source=t.source;
   if(old?.texture.isCompressedTexture&&desired.compress&&desired.width<old.width){
    // Retained blocks are copied to a new compact backing buffer. Count the
    // old+new payload overlap; when the budget is tight, first remove the
    // old GPU resource, and let the async path materialize a fresh suffix.
    if(this.reserve(desired.bytes)){
     const compact=compressedTexture(this.T,t,old.texture.mipmaps,desired.width);
     this.reservedBytes=0;
     if(compact){this.install(t,compact,desired,stamp,sourceImage,source);continue;}
    }
   }
   // Replacing a resident texture may allocate both old and new image/GPU
   // data. Drop the old derivative before starting a replacement when
   // reserving the new image would exceed the budget.
   const size=desired.compress?Math.max(128,desired.width):desired.width;
   const reservation=desired.compress?Math.max(3*bytes(size,size,false)+etcBytes(size)+etcBytes(desired.width),desired.bytes):desired.bytes;
   if(!this.reserve(reservation)){
    if(old)this.drop(t);
    if(!this.reserve(reservation)){
     if(desired.compress)this.fallbacks.set(t,{stamp,sourceImage,source});
     continue;
    }
   }
   const controller=new AbortController(),generation=this.generation,job={...desired,root,selected,controller};this.pending=job;
   let image,texture,ownedImage=false,actual=desired;
   try{
    // Native encode base may be larger than the current requested resident suffix.
    // 128 is the smallest accepted native request. Keep at most one bounded job.
    image=await this.resize(t,size,desired.compress?size:desired.height);ownedImage=true;
    if(controller.signal.aborted||image?.width!==size||image?.height!==(desired.compress?size:desired.height))continue;
    if(desired.compress){
     let levels=null;try{levels=await this.compress(t,image,controller.signal);}catch{/* Native decode/Canvas read failure: use RGBA. */}
     texture=compressedTexture(this.T,t,levels,desired.width);
     if(!texture){
      if(controller.signal.aborted||this.generation!==generation||!same(t,{stamp,sourceImage,source}))continue;
      // Record source-specific unavailable/alpha/malformed compression so
      // native retries do not monopolize the editor. Fall back to RGB data.
      this.fallbacks.set(t,{stamp,sourceImage,source});
      actual={...desired,compress:false,bytes:bytes(desired.width,desired.height,t.generateMipmaps)};
      if(!this.reserve(actual.bytes)){
       this.drop(t);
       if(!this.reserve(actual.bytes))continue;
      }
      if(image.width!==actual.width){image.close?.();image=await this.resize(t,actual.width,actual.height);}
     }
    }
    if(this.closed||controller.signal.aborted||this.generation!==generation||!candidates(this.T,root,selected,options).has(t)||!same(t,{stamp,sourceImage,source}))continue;
    if(!texture){
     if(image?.width!==actual.width||image?.height!==actual.height)continue;
     texture=makeTexture(this.T,t,image);ownedImage=false;
    }
    this.install(t,texture,actual,stamp,sourceImage,source);texture=null;
   }catch{
    if(!this.closed&&!controller.signal.aborted&&this.generation===generation)this.denied.set(t,{stamp,sourceImage,source});
   }finally{
    texture?.dispose();if(ownedImage)image?.close?.();
    if(this.pending===job){this.pending=null;this.reservedBytes=0;}
   }
   // Yield one image/encoding per scheduling sample rather than bursts.
   break;
  }
 }
 render(root,selected,draw,{evictSource=false}={}){
  this.savedBytes=0;this.evictedBytes=0;
  if(this.closed||this.suspensions.size)return draw();
  const used=candidates(this.T,root,selected),swaps=[],swapped=new Map();
  try{
   root?.traverseVisible?.(o=>{if(!o.isMesh||Array.isArray(o.material)||!eligible(this.T,o,o.material,selected))return;
    const m=o.material,done=swapped.get(m)||new Set();swapped.set(m,done);
    for(const slot of slots){
     const t=m[slot],e=this.entries.get(t);
     if(done.has(slot)||!used.has(t)||!e||!same(t,e))continue;
     swaps.push([m,slot,t]);done.add(slot);m[slot]=e.texture;
    }
   });
   const sources=new Set(swaps.map(([, ,t])=>t));for(const t of sources){const e=this.entries.get(t),[w,h]=dims(t);this.savedBytes+=Math.max(0,bytes(w,h,t.generateMipmaps)-e.bytes);}
   // If a cached source is not sampled through a derivative on this frame,
   // its original may be re-uploaded; evict again when protected state clears.
   for(const [t,e] of this.entries)if(!sources.has(t))e.evicted=false;
   if(evictSource)for(const t of sources){const e=this.entries.get(t);if(!e.evicted){t.dispose();e.evicted=true;const [w,h]=dims(t);this.evictedBytes+=bytes(w,h,t.generateMipmaps);}}
   return draw();
  }finally{for(const [m,slot,t] of swaps)m[slot]=t;}
 }
 resetEviction(){for(const e of this.entries.values())e.evicted=false;this.savedBytes=0;this.evictedBytes=0;}
 clear(){this.generation++;this.pending?.controller.abort();for(const t of this.entries.keys())this.drop(t);this.denied.clear();this.fallbacks.clear();this.savedBytes=this.evictedBytes=0;}
 dispose(){this.closed=true;this.clear();}
}
