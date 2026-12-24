// Bake existing authored UV material into portable map pixels; no source mutation.
import {normalizeTextureRequest} from './ai-texture-core.mjs';
import {bakeColors} from './atlas.mjs';
const fail=m=>{throw Error(m);};
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const srgb=x=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
const channels=['map','roughnessMap','metalnessMap','normalMap','aoMap'];
function sourcePixels(t,size){
 const im=t.image;if(!im?.width||!im?.height||im.width>4096||im.height>4096||t.isCompressedTexture||t.isVideoTexture||t.isRenderTargetTexture||t.channel!==0||t.rotation!==0||t.offset.x!==0||t.offset.y!==0||t.repeat.x!==1||t.repeat.y!==1||t.center.x!==0||t.center.y!==0||t.matrixAutoUpdate===false||t.premultiplyAlpha)fail('Bake supports untransformed UV0 source maps only.');
 let data;
 if(im.data){
  if(!(im.data instanceof Uint8Array||im.data instanceof Uint8ClampedArray)||im.data.length!==im.width*im.height*4)fail('Bake requires RGBA byte source maps.');
  data=new Uint8ClampedArray(im.data);
 }else{
  const canvas=document.createElement('canvas');canvas.width=im.width;canvas.height=im.height;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(im,0,0);data=ctx.getImageData(0,0,im.width,im.height).data;
 }
 if(t.flipY){const flipped=data.slice();for(let y=0;y<im.height;y++)flipped.set(data.subarray(y*im.width*4,(y+1)*im.width*4),(im.height-1-y)*im.width*4);data=flipped;}
 return {width:im.width,height:im.height,data};
}
export function bakeSelectedMaterial(mesh,mat,input,{read=sourcePixels}={}){
 const request=normalizeTextureRequest(input),size=request.size,g=mesh?.geometry,p=g?.attributes?.position,uv=g?.attributes?.uv,index=g?.index;
 if(![256,512].includes(size)||!p||!uv||!index||index.count>90000||p.count>90000||uv.count!==p.count||Array.isArray(mesh.material)||mesh.material!==mat||mat.transparent||mat.opacity!==1||mat.alphaTest||mat.alphaMap||mat.displacementMap||mat.emissiveMap||mat.emissive?.getHex()||mat.isMeshPhysicalMaterial||mat.lightMap||mat.bumpMap)fail('Bake requires a bounded single opaque standard UV material; unsupported channels must be preserved separately.');
 if(Array.from({length:uv.count},(_,i)=>[uv.getX(i),uv.getY(i)]).some(v=>v.some(x=>!Number.isFinite(x)||x<0||x>1)))fail('Bake requires UVs in [0,1].');
 const maps={},source={},tint=mat.color.toArray();
 for(const key of channels)if(mat[key]){
  if(key==='map'&&mat[key].colorSpace!=='srgb'||key!=='map'&&mat[key].colorSpace!=='')fail('Incorrect texture color space; preserve original.');
  if(!mat[key].image||mat[key].image.width*mat[key].image.height>4194304)fail('Source texture exceeds bake budget.');
  source[key]=read(mat[key],size);if(source[key].data.some((v,i)=>i%4===3&&v!==255))fail('Source transparency cannot be baked into opaque PBR maps.');
 }
 for(const key of channels.concat('height'))maps[key]=new Uint8ClampedArray(size*size*4);
 if(mat.vertexColors){
  const corner=Float32Array.from({length:index.count*2},(_,i)=>i%2?uv.getY(index.getX(i>>1)):uv.getX(index.getX(i>>1)));
  maps.map=bakeColors([{mesh,uv:corner,old:source.map}],size);
 }
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const i=(y*size+x)*4;
  const sample=(key,k,fallback)=>{const r=source[key];if(!r)return fallback;return r.data[(Math.min(r.height-1,Math.floor((y+.5)/size*r.height))*r.width+Math.min(r.width-1,Math.floor((x+.5)/size*r.width)))*4+k];};
  if(!mat.vertexColors){for(let k=0;k<3;k++){const v=sample('map',k,255)/255,linear=v<=.04045?v/12.92:((v+.055)/1.055)**2.4;maps.map[i+k]=255*clamp(srgb(linear*tint[k]));}maps.map[i+3]=255;}
  const rough=255*clamp(mat.roughness*sample('roughnessMap',1,255)/255),metal=255*clamp(mat.metalness*sample('metalnessMap',2,255)/255),ao=255*clamp(1+(sample('aoMap',0,255)/255-1)*mat.aoMapIntensity);
  maps.roughnessMap.set([rough,rough,rough,255],i);maps.metalnessMap.set([metal,metal,metal,255],i);maps.aoMap.set([ao,ao,ao,255],i);
  const n=[(sample('normalMap',0,127.5)/127.5-1)*mat.normalScale.x,(sample('normalMap',1,127.5)/127.5-1)*mat.normalScale.y,sample('normalMap',2,255)/127.5-1],l=Math.hypot(...n)||1;
  maps.normalMap.set([...n.map(v=>127.5*(1+v/l)),255],i);
  maps.height.set([0,0,0,255],i);
 }
 return {request,size,maps,method:'existing-material-bake',warnings:['Existing UV material baked into standalone PBR maps; no height data recovered. Resampling uses nearest source texels. Original material and geometry unchanged.']};
}
