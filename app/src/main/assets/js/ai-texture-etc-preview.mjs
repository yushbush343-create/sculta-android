// Isolated ETC visual verification, never replace authored maps.
export function validateETCPreview(levels,size){
 if(![128,256].includes(size)||!Array.isArray(levels)||levels.length!==Math.log2(size)+1)throw Error('Invalid ETC preview chain.');
 let n=size,total=0;
 for(const m of levels){if(m.width!==n||m.height!==n||!(m.data instanceof Uint8Array)||m.data.length!==8*Math.ceil(n/4)**2)throw Error('Invalid ETC preview block level.');total+=m.data.length;n>>=1;}
 return total;
}
export function compareRgb(a,b){
 if(!(a instanceof Uint8Array||a instanceof Uint8ClampedArray)||!(b instanceof Uint8Array||b instanceof Uint8ClampedArray)||a.length!==b.length||a.length<4||a.length>256*256*4||a.length%4)throw Error('Matching RGBA buffers required.');
 let abs=0,max=0,square=0;
 for(let j=0;j<a.length;j+=4)for(let k=0;k<3;k++){const d=Math.abs(a[j+k]-b[j+k]);abs+=d;square+=d*d;max=Math.max(max,d);}
 const n=a.length/4*3;return {meanAbsolute:abs/n,maxAbsolute:max,rmse:Math.sqrt(square/n),pixels:a.length/4};
}
// Two offscreen renders in the same WebGL context with identical sampling and
// no tone mapping. Native-compressed bytes must match top-left RGBA source.
export async function compareETCPreview(T,set,{rendererFactory=options=>new T.WebGLRenderer(options)}={}){
 const size=set.size,levels=set.etcPreview,bytes=validateETCPreview(levels,size),source=set.maps?.map;
 if(!(source instanceof Uint8Array)&&!(source instanceof Uint8ClampedArray)||source.length!==size*size*4||source.some((v,i)=>i%4===3&&v!==255))throw Error('Invalid opaque ETC source pixels.');
 const renderer=rendererFactory({antialias:false,preserveDrawingBuffer:false});
 let rt,raw,compressed,material,geo;
 try{
  if(!renderer.getContext().getExtension('WEBGL_compressed_texture_etc'))return {available:false,reason:'ETC GPU extension unavailable',bytes};
  renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.NoToneMapping;renderer.setSize(size,size,false);
  raw=new T.DataTexture(new Uint8Array(set.maps.map),size,size);raw.flipY=false;raw.colorSpace=T.SRGBColorSpace;raw.minFilter=raw.magFilter=T.NearestFilter;raw.needsUpdate=true;
  compressed=new T.CompressedTexture(levels,size,size,T.RGB_ETC2_Format);compressed.colorSpace=T.SRGBColorSpace;compressed.flipY=false;compressed.minFilter=compressed.magFilter=T.NearestFilter;compressed.needsUpdate=true;
  material=new T.MeshBasicMaterial({map:raw,toneMapped:false});geo=new T.PlaneGeometry(2,2);
  const scene=new T.Scene(),cam=new T.OrthographicCamera(-1,1,1,-1,.1,10);cam.position.z=1;scene.add(new T.Mesh(geo,material));
  rt=new T.WebGLRenderTarget(size,size,{depthBuffer:false,stencilBuffer:false});rt.texture.colorSpace=T.SRGBColorSpace;
  const render=map=>{material.map=map;material.needsUpdate=true;renderer.setRenderTarget(rt);renderer.render(scene,cam);const pixels=new Uint8Array(size*size*4);renderer.readRenderTargetPixels(rt,0,0,size,size,pixels);if(renderer.getContext().getError())throw Error('ETC preview GPU readback failed.');return pixels;};
  const a=render(raw),b=render(compressed),metrics=compareRgb(a,b);
  return {available:true,bytes,rawBytes:size*size*4,metrics,acceptable:metrics.meanAbsolute<=12&&metrics.rmse<=20,pixels:b};
 }finally{renderer.setRenderTarget(null);rt?.dispose();raw?.dispose();compressed?.dispose();material?.dispose();geo?.dispose();renderer.dispose();renderer.forceContextLoss?.();}
}
