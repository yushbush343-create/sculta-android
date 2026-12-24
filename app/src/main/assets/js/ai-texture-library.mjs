// Standalone authored PBR asset, stored through the existing immutable library.
// Six separately content-addressed PNG blobs; no mesh or unrelated scene data.
import {createRevision,createAssetId,hashBytes} from './asset-library-contract.mjs';
import {verifiedBlob} from './asset-library-revisions.mjs';
import {splitETC} from './surface-cache.mjs';
import {normalizeTextureRequest} from './ai-texture-core.mjs';
export const PBR_ROLES=Object.freeze({map:'pbr-base',roughnessMap:'pbr-roughness',metalnessMap:'pbr-metallic',normalMap:'pbr-normal',aoMap:'pbr-ao',height:'pbr-height'});
const entries=Object.entries(PBR_ROLES),limit=4*1024*1024;
const fail=message=>{throw Error(message);};
function packETC(levels,size){
 if(![128,256].includes(size)||!Array.isArray(levels)||levels.length!==Math.log2(size)+1)fail('Invalid ETC preview levels.');
 let n=size,bytes=0;for(const m of levels){if(m.width!==n||m.height!==n||!(m.data instanceof Uint8Array)||m.data.length!==8*Math.ceil(n/4)**2)fail('Invalid ETC preview level.');bytes+=m.data.length;n/=2;}
 const out=new Uint8Array(bytes);let offset=0;for(const {data} of levels){out.set(data,offset);offset+=data.length;}return out;
}
const methods=['procedural','procedural-reference','regional-blend','sdxl-diffuse-procedural-pbr','sdxl-surface-diffuse-procedural-pbr','orthographic-photo-projection','calibrated-photo-projection','existing-material-bake','surface-procedural','surface-procedural-reference','surface-regional-blend','masked-photo-projection'];
function setMeta(set){
 if(![128,256,512].includes(set?.size)||!methods.includes(set.method))fail('Invalid material metadata.');
 const request=normalizeTextureRequest({...set.request,size:set.size});
 const warnings=Array.isArray(set.warnings)?set.warnings.filter(x=>typeof x==='string').slice(0,16).map(s=>s.slice(0,300)):[];
 return {version:1,size:set.size,request,method:set.method,warnings};
}
export function pngHeader(bytes,size){
 if(!(bytes instanceof Uint8Array)||bytes.length<24||bytes.length>limit||![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((x,i)=>bytes[i]===x))fail('Invalid material PNG signature or size.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(16)!==size||view.getUint32(20)!==size)fail('Material PNG dimensions mismatch.');
 return bytes;
}
async function encodePNG(data,size){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d');ctx.putImageData(new ImageData(data,size,size),0,0);
 const blob=await new Promise((ok,bad)=>canvas.toBlob(x=>x?ok(x):bad(Error('Material PNG encoding failed.')),'image/png'));
 return new Uint8Array(await blob.arrayBuffer());
}
async function decodePNG(bytes,size){
 const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
 try{
  if(bitmap.width!==size||bitmap.height!==size)fail('Decoded material map dimensions mismatch.');
  const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);
  return ctx.getImageData(0,0,size,size).data;
 }finally{bitmap.close();}
}
export async function saveMaterialAsset(store,set,{encode=encodePNG}={}){
 const metadata=setMeta(set),blobs=new Map(),specs=[];
 for(const [key,role] of entries){
  const data=set.maps?.[key];
  if(!(data instanceof Uint8ClampedArray)||data.length!==set.size**2*4)fail('Invalid map pixels for '+key);
  const bytes=pngHeader(await encode(data,set.size),set.size),hash=await hashBytes(bytes);
  blobs.set(hash,bytes);specs.push({role,mime:'image/png',hash,size:bytes.length});
 }
 if(set.etcPreview){
  const bytes=packETC(set.etcPreview,set.size),hash=await hashBytes(bytes);blobs.set(hash,bytes);
  specs.push({role:'pbr-base-etc',mime:'application/octet-stream',hash,size:bytes.length});
  metadata.etcPreview={format:'ETC1-RGB',colorSpace:'sRGB',orientation:'top-left',size:set.size,bytes:bytes.length,baseHash:specs.find(b=>b.role==='pbr-base').hash};
 }
 const manifest=await createRevision({assetId:createAssetId(),kind:'material',name:('PBR '+metadata.request.prompt).slice(0,120),collection:'AI materials',
  description:'Standalone editable texture maps; no scene payload.',license:set.provenance?.license??(set.method==='procedural'?'GPL-3.0 (recipe code); map rights follow source':'User-supplied source rights'),
  provenance:{source:'Sculta Gap 14 PBR authoring',method:set.method,...(set.provenance?{model:set.provenance}:{})},
  blobs:specs,metadata:{scultaPbr:metadata}});
 const result=await store.saveRevision(manifest,blobs,{expectedHead:null});
 return result.asset;
}
export async function listMaterialAssets(store,{offset=0,limit=100}={}){
 const page=await store.list({kind:'material',offset,limit});
 return {...page,items:page.items.filter(a=>entries.every(([,role])=>a.payloadRoles?.includes(role)||a.pinnedPayloadRoles?.includes(role)))};
}
export async function loadMaterialAsset(store,item,{decode=decodePNG}={}){
 const rev=item.revisionId??item.pinnedRevisionId??item.headRevisionId,manifest=await store.getRevision(rev);
 if(!manifest||manifest.assetId!==item.assetId||manifest.kind!=='material'||!manifest.metadata?.scultaPbr||manifest.metadata.scultaPbr.version!==1)fail('Select a standalone PBR material asset.');
 const metadata=setMeta(manifest.metadata.scultaPbr),maps={};
 if(manifest.blobs.filter(b=>Object.values(PBR_ROLES).includes(b.role)).length!==entries.length)fail('Incomplete material manifest.');
 for(const [key,role] of entries){
  const spec=manifest.blobs.find(b=>b.role===role);
  if(!spec||spec.mime!=='image/png'||spec.size>limit)fail('Missing or invalid material map.');
  const bytes=await store.getBlob(spec.hash);
  if(!await verifiedBlob(spec,bytes))fail('Missing or corrupt material map: '+role);
  pngHeader(bytes,metadata.size);
  const pixels=await decode(bytes,metadata.size);
  if(!(pixels instanceof Uint8ClampedArray)||pixels.length!==metadata.size**2*4)fail('Decoded material map invalid.');
  maps[key]=pixels;
 }
 let etcPreview;
 const spec=manifest.blobs.find(b=>b.role==='pbr-base-etc'),info=manifest.metadata.scultaPbr.etcPreview;
 if(spec||info){
  if(!spec||!info||spec.mime!=='application/octet-stream'||info.format!=='ETC1-RGB'||info.orientation!=='top-left'||info.colorSpace!=='sRGB'||info.size!==metadata.size||info.bytes!==spec.size||spec.size>44000||(info.baseHash!==undefined&&info.baseHash!==manifest.blobs.find(b=>b.role==='pbr-base')?.hash))fail('Invalid compressed preview metadata.');
  const bytes=await store.getBlob(spec.hash);if(!await verifiedBlob(spec,bytes))fail('Missing or corrupt compressed preview.');
  etcPreview=splitETC(bytes,metadata.size);packETC(etcPreview,metadata.size);
 }
 return {...metadata,maps,...(etcPreview?{etcPreview}:{}),...(manifest.provenance?.model?{provenance:manifest.provenance.model}:{})};
}
