// Bounded binary envelope: fixed magic, UTF-8 manifest table, raw content-hash
// blobs. No filenames, compressed entries, URLs or executable archive paths.
import {verifiedBlob} from './asset-library-revisions.mjs';
import {verifyRevision} from './asset-library-contract.mjs';
const MAGIC=0x31414c53,MAX=64*1024*1024,MAX_HEADER=4*1024*1024;
const allowedRoles=new Map([
 ['assembly',new Set(['application/octet-stream'])],['assembly-legacy',new Set(['model/gltf-binary'])],
 ['mesh',new Set(['model/gltf-binary','application/octet-stream'])],['scene',new Set(['model/gltf-binary','application/octet-stream'])],
 ['thumbnail',new Set(['image/png'])],['texture',new Set(['image/png','image/jpeg','image/webp'])],
 ['animation',new Set(['application/json','application/octet-stream','model/gltf-binary'])],
 ['metadata',new Set(['application/json'])],...['pbr-base','pbr-roughness','pbr-metallic','pbr-normal','pbr-ao','pbr-height'].map(role=>[role,new Set(['image/png'])]),['pbr-base-etc',new Set(['application/octet-stream'])],['audio',new Set(['audio/wav','audio/ogg','audio/mpeg'])]
]);
function checkSpec(spec){if(!allowedRoles.get(spec.role)?.has(spec.mime))throw Error('Unsupported package role or MIME: '+spec.role+' '+spec.mime);}
const exact=(obj,keys)=>obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
async function closure(getRevision,root){
 const list=[],done=new Set(),active=new Set();let edgeCount=0,headerBytes=0;
 async function visit(m,depth){
  if(depth>64||done.size+active.size>=1024)throw Error('Package revision closure exceeds budget');
  if(active.has(m.revisionId))throw Error('Package dependency cycle');
  if(done.has(m.revisionId))return;
  active.add(m.revisionId);headerBytes+=encoder.encode(JSON.stringify(m)).length;if(headerBytes>MAX_HEADER)throw Error('Package revision table exceeds budget');
  const deps=[...(m.dependencies??[])];if(m.parentRevisionId)deps.push({assetId:m.assetId,revisionId:m.parentRevisionId});
  for(const d of deps){if(++edgeCount>20000)throw Error('Package dependency edge budget exceeded');const child=await getRevision(d.revisionId);if(!child||child.assetId!==d.assetId)throw Error('Missing pinned revision '+d.revisionId);await visit(child,depth+1);}
  active.delete(m.revisionId);done.add(m.revisionId);list.push(m);
 }
 await visit(root,0);return list;
}
function uniqueSpecs(manifests){
 const map=new Map();for(const m of manifests)for(const spec of m.blobs??[]){checkSpec(spec);const prior=map.get(spec.hash);if(prior&&prior.size!==spec.size)throw Error('Inconsistent content hash size');map.set(spec.hash,spec);}
 return map;
}
export async function exportAssetPackage(store,assetId,revisionId){
 const root=await store.getRevision(revisionId);if(!root||root.assetId!==assetId)throw Error('Asset revision not found');
 const manifests=await closure(id=>store.getRevision(id),root);
 for(const m of manifests)if(await verifyRevision(m)===false)throw Error('Invalid revision hash');
 const specs=uniqueSpecs(manifests),blobs=[],sizes=[];
 let payloadSize=0;if(specs.size>20000)throw Error('Package blob count exceeds budget');for(const [hash,spec] of specs){payloadSize+=spec.size;if(payloadSize>MAX)throw Error('Package exceeds size budget');const bytes=await store.getBlob(hash);if(!await verifiedBlob(spec,bytes))throw Error('Missing or corrupt content hash '+hash);blobs.push(bytes);sizes.push({hash,size:bytes.length});}
 const header=encoder.encode(JSON.stringify({version:1,root:{assetId,revisionId},manifests,blobs:sizes}));
 const length=8+header.length+blobs.reduce((n,b)=>n+b.length,0);
 if(length>MAX||header.length>MAX_HEADER)throw Error('Package exceeds size budget');
 const out=new Uint8Array(length),view=new DataView(out.buffer);view.setUint32(0,MAGIC,true);view.setUint32(4,header.length,true);out.set(header,8);let at=8+header.length;
 for(const bytes of blobs){out.set(bytes,at);at+=bytes.length;}return out;
}
export async function parseAssetPackage(input){
 if(!(input instanceof Uint8Array)||input.length<8||input.length>MAX)throw Error('Invalid package length');
 const view=new DataView(input.buffer,input.byteOffset,input.byteLength),size=view.getUint32(4,true);
 if(view.getUint32(0,true)!==MAGIC||size>MAX_HEADER||8+size>input.length)throw Error('Invalid package header');
 let header;try{header=JSON.parse(decoder.decode(input.subarray(8,8+size)));}catch{throw Error('Invalid package JSON');}
 if(!exact(header,['version','root','manifests','blobs'])||!exact(header.root,['assetId','revisionId'])||header?.version!==1||!Array.isArray(header.manifests)||header.manifests.length>1024||!Array.isArray(header.blobs)||header.blobs.length>20000)throw Error('Invalid package table');
 const map=new Map();for(const m of header.manifests){if(await verifyRevision(m)===false||map.has(m.revisionId))throw Error('Invalid or duplicate revision hash');map.set(m.revisionId,m);}
 const root=map.get(header.root?.revisionId);if(!root||root.assetId!==header.root.assetId)throw Error('Invalid package root');
 const manifests=await closure(id=>map.get(id),root);if(manifests.length!==map.size)throw Error('Unrelated package revision');
 const specs=uniqueSpecs(manifests),blobs=new Map();let at=8+size;
 for(const entry of header.blobs){if(!exact(entry,['hash','size']))throw Error('Invalid blob table');const spec=specs.get(entry.hash);if(!spec||blobs.has(entry.hash)||entry.size!==spec.size||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>input.length-at)throw Error('Invalid blob table');
  const bytes=input.slice(at,at+entry.size);at+=entry.size;if(!await verifiedBlob(spec,bytes))throw Error('Blob hash verification failed');blobs.set(entry.hash,bytes);
 }
 if(at!==input.length||blobs.size!==specs.size)throw Error('Missing or trailing package content');
 return{root:header.root,manifests,blobs};
}
export async function importAssetPackage(store,bytes,{granted}={}){
 const result=await parseAssetPackage(bytes),entries=[];
 for(const manifest of result.manifests){const blobs=new Map(manifest.blobs.map(spec=>[spec.hash,result.blobs.get(spec.hash)]));entries.push({manifest,blobs});}
 if(entries.length){if(typeof store.importRevisions!=='function')throw Error('Atomic import unavailable');await store.importRevisions(entries,{preserveHeads:true,repairBlobs:true,granted});}
 return result;
}
