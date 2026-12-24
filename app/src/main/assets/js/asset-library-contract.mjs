// Immutable content-addressed asset manifests. No URLs, credentials, scripts or
// executable payload are evaluated by this module.
export const ASSET_LIMITS=Object.freeze({manifestBytes:1<<20,blobBytes:64<<20,blobs:256,dependencies:256,tags:32,quotaBytes:128<<20,maxQuotaBytes:2**31,metadataDepth:24});
const forbidden=new Set(['__proto__','prototype','constructor']);
const plain=o=>o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o));
export const isHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const isAssetId=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(x)&&!forbidden.has(x);
const own=(o,k)=>Object.hasOwn(o,k);
function ensure(condition,message){if(!condition)throw Error(message);}
function safeId(v,label){ensure(isAssetId(v),'Invalid '+label+'.');return v;}
function digest(v,label){ensure(isHash(v),'Invalid '+label+' hash.');return v;}
function string(v,label,max,required=false){ensure(typeof v==='string'&&v.length<=max&&(!required||v.trim().length)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v),'Invalid '+label+'.');return v.trim();}
function date(v){ensure(typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v)),'Invalid revision creation timestamp.');return new Date(v).toISOString();}
function json(v,depth=0,state={count:0,active:new Set()}){
 ensure(depth<=ASSET_LIMITS.metadataDepth,'Manifest metadata nesting limit exceeded.');
 state.count+=typeof v==='string'?v.length+2:8;ensure(state.count<=ASSET_LIMITS.manifestBytes,'Manifest metadata size exceeded.');
 if(v===null||typeof v==='string'||typeof v==='boolean'||Number.isFinite(v))return v;
 ensure(Array.isArray(v)||plain(v),'Manifest metadata must be plain JSON.');
 ensure(!state.active.has(v),'Cyclic manifest metadata.');state.active.add(v);
 let result;
 if(Array.isArray(v)){ensure(v.length<=ASSET_LIMITS.manifestBytes,'Manifest array limit exceeded.');result=v.map(x=>json(x,depth+1,state));}
 else result=Object.fromEntries(Object.keys(v).sort().map(k=>{ensure(!forbidden.has(k),'Unsafe manifest metadata key.');state.count+=k.length;return [k,json(v[k],depth+1,state)];}));
 state.active.delete(v);return result;
}
function tags(v){ensure(Array.isArray(v)&&v.length<=ASSET_LIMITS.tags,'Invalid tags.');return [...new Set(v.map(x=>string(x,'tag',48,true)))].sort();}
function mime(v){
 ensure(typeof v==='string'&&v.length<=100&&/^[a-z][a-z0-9.+-]*\/[a-z][a-z0-9.+-]*$/i.test(v),'Invalid MIME type.');
 ensure(!/^(text\/(html|javascript)|application\/(javascript|x-javascript|x-msdownload|x-sh|x-executable)|image\/svg\+xml)$/i.test(v),'Executable asset type is prohibited.');
 return v.toLowerCase();
}
function normalization(raw,includeHash=true){
 ensure(plain(raw)&&raw.version===1,'Unsupported asset manifest version.');
 const assetId=safeId(raw.assetId,'asset ID');
 const parentRevisionId=raw.parentRevisionId==null?null:digest(raw.parentRevisionId,'parent revision');
 ensure(Array.isArray(raw.blobs)&&raw.blobs.length<=ASSET_LIMITS.blobs,'Invalid asset blob list.');
 const roles=new Set(),hashSizes=new Map(),blobs=raw.blobs.map(b=>{
  ensure(plain(b),'Invalid asset blob.');
  const hash=digest(b.hash,'blob'),role=safeId(b.role,'blob role');
  ensure(Number.isSafeInteger(b.size)&&b.size>=0&&b.size<=ASSET_LIMITS.blobBytes,'Invalid asset blob size.');
  ensure(!roles.has(role),'Duplicate blob role.');roles.add(role);
  ensure(!hashSizes.has(hash)||hashSizes.get(hash)===b.size,'Inconsistent blob size.');hashSizes.set(hash,b.size);
  return {hash,size:b.size,mime:mime(b.mime),role};
 });
 ensure(Array.isArray(raw.dependencies??[])&&(raw.dependencies??[]).length<=ASSET_LIMITS.dependencies,'Invalid dependencies.');
 const links=new Set(),dependencies=(raw.dependencies??[]).map(d=>{
  ensure(plain(d),'Invalid dependency.');
  const entry={assetId:safeId(d.assetId,'dependency asset ID'),revisionId:digest(d.revisionId,'dependency revision'),role:safeId(d.role,'dependency role')};
  const key=entry.assetId+'@'+entry.revisionId+':'+entry.role;ensure(!links.has(key),'Duplicate dependency.');links.add(key);return entry;
 });
 ensure(plain(raw.metadata??{})&&plain(raw.provenance??{}),'Invalid metadata or provenance.');
 const out={version:1,assetId,parentRevisionId,name:string(raw.name,'asset name',120,true),kind:safeId(raw.kind,'asset kind'),description:string(raw.description??'','description',2000),tags:tags(raw.tags??[]),collection:string(raw.collection??'','collection',120),createdAt:date(raw.createdAt),blobs,dependencies,metadata:json(raw.metadata??{}),license:string(raw.license??'unknown','license',256,true),provenance:json(raw.provenance??{})};
 // Preserve future JSON fields without allowing them to overwrite known schema.
 for(const key of Object.keys(raw).sort())if(key!=='revisionId'&&!own(out,key)){ensure(!forbidden.has(key),'Unsafe manifest field.');out[key]=json(raw[key]);}
 if(includeHash)out.revisionId=digest(raw.revisionId,'revision');
 ensure(new TextEncoder().encode(JSON.stringify(out)).byteLength<=ASSET_LIMITS.manifestBytes,'Manifest size exceeds budget.');
 return out;
}
export function normalizeManifest(raw){return normalization(raw);}
export function canonicalManifest(raw){return JSON.stringify(normalization(raw,false));}
export function toBytes(data){
 if(data instanceof ArrayBuffer)return new Uint8Array(data);
 if(ArrayBuffer.isView(data))return new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
 throw Error('Asset bytes required.');
}
export async function hashBytes(data){
 const bytes=toBytes(data);ensure(bytes.byteLength<=ASSET_LIMITS.blobBytes,'Blob exceeds size budget.');
 ensure(globalThis.crypto?.subtle,'Secure SHA-256 is not available.');
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}
export async function createRevision(raw){
 const canon=normalization({...raw,version:1,createdAt:raw.createdAt??new Date().toISOString()},false);
 const revisionId=await hashBytes(new TextEncoder().encode(JSON.stringify(canon)));
 return normalizeManifest({...canon,revisionId});
}
export async function verifyRevision(raw){
 const manifest=normalizeManifest(raw),revisionId=await hashBytes(new TextEncoder().encode(canonicalManifest(manifest)));
 ensure(revisionId===manifest.revisionId,'Revision content hash mismatch.');
 return manifest;
}
export function createAssetId(){ensure(globalThis.crypto?.randomUUID,'Secure random ID unavailable.');return crypto.randomUUID();}
