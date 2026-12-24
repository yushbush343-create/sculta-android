// Numerical sanity checks only; not semantic recognition or PBR recovery.
// Learned artifacts must come from the explicitly configured worker.
import {crc32} from './surface-stream.mjs';
export function inspectDiffuseArtifact(im){
 if(im?.width!==512||im?.height!==512||!(im.data instanceof Uint8Array||im.data instanceof Uint8ClampedArray)||im.data.length!==512*512*4)throw Error('Worker diffuse candidate has invalid dimensions or byte pixels.');
 const size=512,n=size*size,data=im.data;let sum=0,sq=0,edge=0,edgeMax=0,clip=0;
 for(let i=0;i<n;i++){
  const j=i*4;if(data[j+3]!==255)throw Error('Worker diffuse candidate must be opaque.');
  const l=.2126*data[j]+.7152*data[j+1]+.0722*data[j+2];sum+=l;sq+=l*l;if(l<1||l>254)clip++;
 }
 const mean=sum/n,luminanceStdDev=Math.sqrt(Math.max(0,sq/n-mean*mean));
 if(luminanceStdDev<.5)throw Error('Worker diffuse candidate has insufficient luminance variation; regenerate or use a local recipe.');
 for(let i=0;i<size;i++)for(let k=0;k<3;k++){
  const x=Math.abs(data[i*4+k]-data[((size-1)*size+i)*4+k]),y=Math.abs(data[i*size*4+k]-data[(i*size+size-1)*4+k]);edge+=x+y;edgeMax=Math.max(edgeMax,x,y);
 }
 return {width:size,height:size,luminanceMean:mean,luminanceStdDev,clippedFraction:clip/n,edgeMean:edge/(size*6),edgeMax,warnings:['Numerical diffuse sanity only; not semantic quality, physically measured material or seamlessness proof.']};
}

export const SDXL_ARTIFACT_MODEL='stabilityai/stable-diffusion-xl-base-1.0';
export const SDXL_ARTIFACT_REVISION='462165984030d82259a11f4367a4eed129e94a7b';
export const SDXL_ARTIFACT_LICENSE='CreativeML Open RAIL++-M (separate use restrictions)';
export function validateDiffuseManifest(manifest,seed,prompt){
 const p=manifest?.provenance,a=manifest?.assets?.find(v=>v.name==='basecolor.png');
 if(p?.provider!=='sdxl-material'||p.model!==SDXL_ARTIFACT_MODEL||p.revision!==SDXL_ARTIFACT_REVISION||p.seed!==seed||(prompt!==undefined&&p.prompt!==prompt))throw Error('Worker artifact provenance does not match the pinned material model and requested seed.');
 if(prompt!==undefined&&(p.license!==SDXL_ARTIFACT_LICENSE||p.settings?.prompt!==prompt.trim()||p.settings.negativePrompt!==''||p.settings.steps!==25||p.settings.seed!==seed))throw Error('Worker diffuse provenance settings or license do not match the configured SDXL request.');
 if(!a||a.kind!=='image'||a.mime!=='image/png'||!Number.isInteger(a.bytes)||a.bytes<=24||a.bytes>4*1024*1024||typeof a.sha256!=='string'||!/^([a-f0-9]{64})$/.test(a.sha256)||manifest.metrics?.width!==512||manifest.metrics?.height!==512)throw Error('Worker diffuse artifact is missing or violates declared image limits.');
 return a;
}
export function validateDiffusePng(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length<24||bytes.length>4*1024*1024||![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((v,i)=>bytes[i]===v))throw Error('Invalid worker diffuse PNG.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(16)!==512||view.getUint32(20)!==512)throw Error('Worker diffuse PNG must be 512 × 512 before decode.');
 // Validate bounded PNG chunk envelope and reject secondary IHDR, APNG
 // frame data, data after IEND, and non-RGB/unsupported bit depth.
 if(bytes.length<45||bytes[24]!==8||![2,6].includes(bytes[25])||bytes[26]!==0||bytes[27]!==0||bytes[28]!==0)throw Error('Worker diffuse PNG must be noninterlaced RGB/RGBA8.');
 let offset=8,count=0,idat=false,idatClosed=false,plte=false,ended=false;
 while(offset+12<=bytes.length){
  if(++count>4096)throw Error('Too many worker PNG chunks.');
  const n=view.getUint32(offset),type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
  if(n>bytes.length-offset-12)throw Error('Truncated worker PNG chunk.');
  if(offset!==8&&type==='IHDR'||['acTL','fcTL','fdAT'].includes(type))throw Error('Unexpected worker PNG frame/header chunk.');
  if(!/^[A-Za-z]{4}$/.test(type)||type[2]!==type[2].toUpperCase())throw Error('Invalid worker PNG chunk type.');
  if(type[0]===type[0].toUpperCase()&&!['IHDR','PLTE','IDAT','IEND'].includes(type))throw Error('Unknown critical worker PNG chunk.');
  if(view.getUint32(offset+8+n)!==crc32(bytes.subarray(offset+4,offset+8+n)))throw Error('Worker PNG chunk CRC mismatch.');
  if(type==='PLTE'){
   if(plte||idat||n<3||n>768||n%3!==0)throw Error('Invalid worker PNG palette order/size.');
   plte=true;
  }
  if(type==='IDAT'){
   if(idatClosed)throw Error('Worker PNG IDAT chunks must be consecutive.');
   idat=true;
  }else if(idat)idatClosed=true;
  offset+=n+12;
  if(type==='IEND'){if(n!==0||offset!==bytes.length||!idat)throw Error('Invalid worker PNG end.');ended=true;break;}
 }
 if(!ended)throw Error('Missing worker PNG end.');
 return bytes;
}
export async function verifyDiffuseArtifact(bytes,asset){
 validateDiffusePng(bytes);
 if(bytes.length!==asset.bytes)throw Error('Worker diffuse byte count changed.');
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(hash!==asset.sha256)throw Error('Worker diffuse artifact changed after manifest.');
 return bytes;
}
