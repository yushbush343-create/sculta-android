// Exact decoded RGBA8 page texture persistence. No external fetch, arbitrary
// formats, user code or compressed/GPU render resources. Canvas readback of
// decoded image sources is bounded and transparent pixel colors follow browser
// image decode semantics. Raw DataTexture paths retain every input byte.
const MAX_PIXELS=1024*1024,MAX_MAPS=64;
const restoredPixels=new WeakMap();
export const pageTexturePixels=t=>restoredPixels.get(t)??t?.image?.data;
const isArchivedCanvas=t=>restoredPixels.has(t)&&!!t.image?.getContext;
export const pageTextureSlots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];
const finite=a=>a.every(Number.isFinite);
const imageSize=i=>[i?.width??0,i?.height??0];
export function checkPageTexture(T,t){const [w,h]=imageSize(t?.image);
 if(!t?.isTexture||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX_PIXELS||t.isCompressedTexture||t.isVideoTexture||t.isCubeTexture||t.isRenderTargetTexture||t.isArrayTexture||t.format!==T.RGBAFormat||t.type!==T.UnsignedByteType||t.mapping!==T.UVMapping||t.mipmaps.length||t.internalFormat!==null||t.isCanvasTexture||t.image?.getContext&&!isArchivedCanvas(t)||t.image?.videoWidth||typeof t.premultiplyAlpha!=='boolean'||!finite([...t.offset.toArray(),...t.repeat.toArray(),...t.center.toArray(),...t.matrix.toArray(),t.rotation,t.anisotropy]))throw Error('Unsupported archive texture; use decoded static RGBA8 image maps up to 1 megapixel each.');
 if(t.isDataTexture&&(!(t.image.data instanceof Uint8Array)||t.image.data.length!==w*h*4))throw Error('Invalid RGBA8 page data texture.');
 validateSampler(T,t);return {w,h};}
function validateSampler(T,t){
 if(![T.RepeatWrapping,T.ClampToEdgeWrapping,T.MirroredRepeatWrapping].includes(t.wrapS)||![T.RepeatWrapping,T.ClampToEdgeWrapping,T.MirroredRepeatWrapping].includes(t.wrapT)||![T.NearestFilter,T.LinearFilter].includes(t.magFilter)||![T.NearestFilter,T.LinearFilter,T.NearestMipmapNearestFilter,T.NearestMipmapLinearFilter,T.LinearMipmapNearestFilter,T.LinearMipmapLinearFilter].includes(t.minFilter)||!Number.isInteger(t.channel)||t.channel<0||t.channel>3||!Number.isFinite(t.anisotropy)||t.anisotropy<1||t.anisotropy>16||![1,2,4,8].includes(t.unpackAlignment)||![T.SRGBColorSpace,T.LinearSRGBColorSpace,T.NoColorSpace].includes(t.colorSpace)||!['flipY','premultiplyAlpha','generateMipmaps','matrixAutoUpdate'].every(k=>typeof t[k]==='boolean'))throw Error('Unsupported archive texture sampler.');
}
const scalarKeys=['mapping','channel','wrapS','wrapT','magFilter','minFilter','anisotropy','format','internalFormat','type','colorSpace','flipY','premultiplyAlpha','unpackAlignment','generateMipmaps','matrixAutoUpdate'];
export function textureStamp(t){return JSON.stringify([t.uuid,t.version,t.source.version,...imageSize(t.image),...scalarKeys.map(k=>t[k]),...t.offset.toArray(),...t.repeat.toArray(),...t.center.toArray(),t.rotation,...t.matrix.toArray()]);}
export async function capturePageTextures(T,objects,{signal,maxBytes=8*1024*1024}={}){
 const maps=new Map(),decodedSources=new Map();let bytes=0;for(const node of objects)node.traverse(o=>{if(!o.isMesh)return;for(const [slot,t] of Object.entries(o.material??{}))if(t?.isTexture){if(!pageTextureSlots.includes(slot))throw Error('Unsupported archive texture channel '+slot+'.');if(!maps.has(t)){const {w,h}=checkPageTexture(T,t);bytes+=w*h*4;if(bytes>maxBytes||maps.size>=MAX_MAPS)throw Error('Scene page exceeds byte budget.');maps.set(t,null);}}});
 const captured=new Map();for(const t of maps.keys()){
   if(signal?.aborted)throw new DOMException('Page texture capture cancelled.','AbortError');const stamp=textureStamp(t),source=t.image,{w,h}=checkPageTexture(T,t);let data=decodedSources.get(source);
   if(!data&&restoredPixels.has(t))data=restoredPixels.get(t);
   else if(!data&&t.isDataTexture)data=t.image.data.slice();
   else if(!data){
    if(typeof document==='undefined')throw Error('Decoded image texture capture requires browser.');
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});if(!ctx)throw Error('Unable to capture page image texture.');
    try{ctx.drawImage(source,0,0);data=new Uint8Array(ctx.getImageData(0,0,w,h).data);}finally{canvas.width=canvas.height=1;}
   }
   if(source!==t.image||stamp!==textureStamp(t))throw Error('Texture changed while capturing scene page.');if(data.some((v,i)=>i%4===3&&v!==255))throw Error('Unsupported archive texture alpha; use opaque RGBA8 maps.');decodedSources.set(source,data);
   const meta={width:w,height:h,dataTexture:t.isDataTexture===true,imageBitmap:typeof ImageBitmap!=='undefined'&&source instanceof ImageBitmap,props:Object.fromEntries(scalarKeys.map(k=>[k,t[k]])),offset:t.offset.toArray(),repeat:t.repeat.toArray(),center:t.center.toArray(),rotation:t.rotation,matrix:t.matrix.toArray(),name:t.name||''};
   captured.set(t,{data,meta});
 }
 return captured;
}
export function restorePageTexture(T,row,data){
 const {width:w,height:h,props}=row;if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX_PIXELS||!(data instanceof Uint8Array)||data.length!==4*w*h||data.some((v,i)=>i%4===3&&v!==255)||!props||Object.keys(props).some(k=>!scalarKeys.includes(k))||row.offset?.length!==2||row.repeat?.length!==2||row.center?.length!==2||row.matrix?.length!==9||!finite([...row.offset,...row.repeat,...row.center,...row.matrix,row.rotation])||typeof row.dataTexture!=='boolean'||typeof row.imageBitmap!=='boolean'||typeof row.name!=='string'||row.name.length>120)throw Error('Invalid archive texture descriptor.');
 // DataTexture has the exact bytes and renderer sampling semantics. GLTFExporter
 // supports raw RGBA8 DataTexture payloads through its canvas encoding path.
 // For ImageBitmap inputs, WebGL disregards flipY/premultiplyAlpha; normalize
 // those settings to the effective source behavior when changing backing type.
 let t;
 // Three's metallic/roughness exporter uses Canvas drawImage, not raw data
 // textures, when combining channels. Browser-loaded archive maps therefore
 // expose a real export-compatible canvas while retaining exact CPU bytes.
 if(typeof document!=='undefined'){
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d',{willReadFrequently:true,colorSpace:'srgb'});if(!ctx)throw Error('Archive image canvas unavailable.');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data),w,h),0,0);t=new T.Texture(canvas);restoredPixels.set(t,data);
 }else t=new T.DataTexture(data,w,h,T.RGBAFormat,T.UnsignedByteType);
 try{
  for(const k of scalarKeys){if(!Object.hasOwn(props,k))throw Error('Missing archive texture property.');t[k]=props[k];}
  if(row.imageBitmap){t.flipY=false;t.premultiplyAlpha=false;}
  t.offset.fromArray(row.offset);t.repeat.fromArray(row.repeat);t.center.fromArray(row.center);t.matrix.fromArray(row.matrix);t.rotation=row.rotation;t.name=row.name;checkPageTexture(T,t);t.needsUpdate=true;return t;
 }catch(e){t.dispose();throw e;}
}
