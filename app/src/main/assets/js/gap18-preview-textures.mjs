// Adaptive preview-only image residency. Full authored maps stay authoritative
// for editing/export. Only standard opaque color maps are eligible; data maps,
// painted canvases, compressed chains and alpha/deformation textures stay full.
const bytes=(w,h,mips=true)=>{let n=w*h*4;if(mips)while(w>1||h>1){w=Math.max(1,w>>1);h=Math.max(1,h>>1);n+=w*h*4;}return n;};
const dims=t=>[t.image?.width??0,t.image?.height??0];
const isBitmap=image=>typeof ImageBitmap!=='undefined'&&image instanceof ImageBitmap;
function sourceStamp(t){return JSON.stringify([t.version,t.source.version,...dims(t),t.mapping,t.channel,t.wrapS,t.wrapT,t.magFilter,t.minFilter,t.anisotropy,t.format,t.internalFormat,t.type,t.colorSpace,t.flipY,t.premultiplyAlpha,t.unpackAlignment,t.generateMipmaps,t.matrixAutoUpdate,...t.offset.toArray(),...t.repeat.toArray(),...t.center.toArray(),t.rotation,...t.matrix.toArray()]);}
function validSource(T,t){const [w,h]=dims(t),i=t.image;return !!(t.isTexture&&i&&Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w<=16384&&h<=16384&&
  !i.data&&!i.getContext&&!i.videoWidth&&!t.isCanvasTexture&&!t.isDataTexture&&!t.isCompressedTexture&&!t.isRenderTargetTexture&&!t.isVideoTexture&&!t.isCubeTexture&&!t.isArrayTexture&&!t.mipmaps.length&&t.mapping===T.UVMapping&&t.format===T.RGBAFormat&&t.type===T.UnsignedByteType);}
function eligible(T,o,m,selected){
 if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||o.userData?.componentOverlay||Object.values(o.geometry?.morphAttributes??{}).some(a=>a.length)||Array.isArray(o.material)||
  !m?.isMeshStandardMaterial||m.transparent||m.opacity!==1||m.alphaTest>0||m.alphaMap||m.transmission>0||m.displacementMap||m.clippingPlanes?.length||
  m.onBeforeCompile!==m.constructor.prototype.onBeforeCompile||o.onBeforeRender!==o.constructor.prototype.onBeforeRender||o.onAfterRender!==o.constructor.prototype.onAfterRender||o.customDepthMaterial||o.customDistanceMaterial)return false;
 for(let p=o;p;p=p.parent)if(p===selected)return false;
 return true;
}
function candidates(T,root,selected){
 const maps=new Set(),protectedMaps=new Set(),allSources=new Map();
 root?.traverse?.(o=>{if(!o.isMesh)return;for(const m of [o.material].flat())for(const [slot,t] of Object.entries(m??{}))if(t?.isTexture){
   const old=allSources.get(t.source);if(old&&old!==t){protectedMaps.add(old);protectedMaps.add(t);}else allSources.set(t.source,t);
   let visible=true;for(let p=o;p;p=p.parent)if(!p.visible){visible=false;break;}
   if(visible&&slot==='map'&&eligible(T,o,m,selected)&&validSource(T,t))maps.add(t);else protectedMaps.add(t);
 }});for(const t of protectedMaps)maps.delete(t);return maps;
}
async function resizeImage(t,w,h){
 if(typeof createImageBitmap!=='function')throw Error('Image resize unavailable.');
 // Color conversion and premultiplication must not be performed a second
 // time during resize. The new texture retains the source's upload settings.
 return createImageBitmap(t.image,{resizeWidth:w,resizeHeight:h,resizeQuality:'high',imageOrientation:!isBitmap(t.image)&&t.flipY?'flipY':'from-image',colorSpaceConversion:'none',premultiplyAlpha:!isBitmap(t.image)&&t.premultiplyAlpha?'premultiply':'none'});
}
function makeTexture(T,t,image){
 // Texture.clone/copy would briefly share and bump the author's Source.
 // Instead copy the sampler and matrix into an independent source explicitly.
 const copy=new T.Texture(image);
 for(const k of ['mapping','channel','wrapS','wrapT','magFilter','minFilter','anisotropy','format','internalFormat','type','colorSpace','flipY','premultiplyAlpha','unpackAlignment','generateMipmaps','matrixAutoUpdate'])copy[k]=t[k];
 for(const k of ['offset','repeat','center','matrix'])copy[k].copy(t[k]);copy.rotation=t.rotation;copy.name=t.name;copy.needsUpdate=true;return copy;
}
export class PreviewTextureCache{
 constructor(T,{resize=resizeImage,maxBytes=8*1024*1024}={}){
  if(!Number.isSafeInteger(maxBytes)||maxBytes<=0||typeof resize!=='function')throw RangeError('Invalid preview texture budget.');
  this.T=T;this.resize=resize;this.maxBytes=maxBytes;this.entries=new Map();this.denied=new Map();this.pending=null;this.generation=0;this.bytes=0;this.savedBytes=0;this.evictedBytes=0;this.closed=false;
 }
 stats(){return {entries:this.entries.size,bytes:this.bytes,active:Number(!!this.pending),savedBytes:this.savedBytes,evictedBytes:this.evictedBytes};}
 drop(t){const e=this.entries.get(t);if(!e)return;this.entries.delete(t);this.bytes-=e.bytes;e.texture.dispose();e.texture.image?.close?.();}
 prune(root,selected){const used=candidates(this.T,root,selected);for(const [t,e] of this.entries)if(!used.has(t)||sourceStamp(t)!==e.stamp||t.image!==e.sourceImage||t.source!==e.source)this.drop(t);
  for(const [t,e] of this.denied)if(!used.has(t)||sourceStamp(t)!==e.stamp||t.image!==e.sourceImage||t.source!==e.source)this.denied.delete(t);return used;}
 async schedule(root,selected,{maxDimension=512}={}){
  if(this.closed||!Number.isSafeInteger(maxDimension)||maxDimension<32||maxDimension>2048)return;
  const used=this.prune(root,selected);if(this.pending){if(this.pending.root!==root||this.pending.selected!==selected||this.pending.maxDimension!==maxDimension)this.generation++;return;}
  // One potentially expensive resize in flight. Reserve cache space before
  // asynchronous decode; never exceed the declared derivative-image budget.
  for(const [t,e] of this.entries)if(Math.max(e.width,e.height)>maxDimension)this.drop(t);
  for(const t of [...used].sort((a,b)=>Math.max(...dims(b))-Math.max(...dims(a)))){
   const [width,height]=dims(t),factor=Math.min(1,maxDimension/Math.max(width,height));if(factor>=1||this.entries.has(t)||this.denied.has(t))continue;
   const w=Math.max(1,Math.floor(width*factor)),h=Math.max(1,Math.floor(height*factor)),size=bytes(w,h,t.generateMipmaps);
   if(this.bytes+size>this.maxBytes)continue;
   const stamp=sourceStamp(t),sourceImage=t.image,source=t.source,generation=this.generation,job={root,selected,maxDimension};this.pending=job;let image;
   try{
    image=await this.resize(t,w,h);
    if(this.closed||this.generation!==generation||!candidates(this.T,root,selected).has(t)||sourceStamp(t)!==stamp||t.image!==sourceImage||t.source!==source||image?.width!==w||image?.height!==h||this.bytes+size>this.maxBytes)continue;
    const texture=makeTexture(this.T,t,image);image=null;
    this.entries.set(t,{texture,width:w,height:h,bytes:size,stamp,sourceImage,source});this.bytes+=size;
   }catch{if(!this.closed&&this.generation===generation)this.denied.set(t,{stamp,sourceImage,source});/* Unsupported resize: full quality fallback until source changes. */}
   finally{image?.close?.();if(this.pending===job)this.pending=null;}
   // Yield one image per scheduling sample rather than a burst of decodes.
   break;
  }
 }
 render(root,selected,draw,{evictSource=false}={}){
  this.savedBytes=0;this.evictedBytes=0;
  const used=candidates(this.T,root,selected),swaps=[],swapped=new Set();
  try{
   root?.traverseVisible?.(o=>{if(!o.isMesh||Array.isArray(o.material)||!eligible(this.T,o,o.material,selected))return;const m=o.material,t=m.map,e=this.entries.get(t);
    if(!used.has(t)||!e||sourceStamp(t)!==e.stamp||t.image!==e.sourceImage||t.source!==e.source||swapped.has(m))return;
    swaps.push([m,t]);swapped.add(m);m.map=e.texture;
   });
   const sources=new Set(swaps.map(([,t])=>t));for(const t of sources){const e=this.entries.get(t),[w,h]=dims(t);this.savedBytes+=Math.max(0,bytes(w,h,t.generateMipmaps)-e.bytes);}
   // Existing authored texture JS/image ownership is retained. Eviction only
   // releases renderer allocations through Three's normal dispose event; the
   // original source is re-uploadable on the next full-quality draw.
   if(evictSource)for(const t of sources){const e=this.entries.get(t);if(!e.evicted){t.dispose();e.evicted=true;const [w,h]=dims(t);this.evictedBytes+=bytes(w,h,t.generateMipmaps);}}
   return draw();
  }finally{for(const [m,t] of swaps)m.map=t;}
 }
 resetEviction(){for(const e of this.entries.values())e.evicted=false;this.savedBytes=0;this.evictedBytes=0;}
 clear(){this.generation++;for(const t of this.entries.keys())this.drop(t);this.denied.clear();this.savedBytes=this.evictedBytes=0;}
 dispose(){this.closed=true;this.clear();}
}
