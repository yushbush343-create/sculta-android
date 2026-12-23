// Pinned editable assembly instances. A link is a provenance/reference marker,
// never an implicit fetch or mutable sharing operation.
import {captureAssembly,inspectAssembly} from './asset-assembly.mjs';
import {isHash,isAssetId,hashBytes} from './asset-library-contract.mjs';
import {recoverAssetBlobs,verifiedBlob} from './asset-library-revisions.mjs';
const key='scultaLinkedAsset',magic=0x46546c67;
function check(c,m){if(!c)throw Error(m);}
function read(bytes){const a=inspectAssembly(bytes),v=new DataView(a.scene.buffer,a.scene.byteOffset,a.scene.byteLength),n=v.getUint32(12,true),off=20+n;return{...a,bin:off<a.scene.length?a.scene.slice(off+8):new Uint8Array(0)};}
function encode(doc,bin){const json=new TextEncoder().encode(JSON.stringify(doc)),n=(json.length+3)&~3,b=(bin.length+3)&~3,size=20+n+(b?8+b:0);check(size<=25*1024*1024,'Linked assembly too large');const data=new Uint8Array(size),v=new DataView(data.buffer);v.setUint32(0,magic,true);v.setUint32(4,2,true);v.setUint32(8,size,true);v.setUint32(12,n,true);v.setUint32(16,0x4e4f534a,true);data.fill(32,20,20+n);data.set(json,20);if(b){v.setUint32(20+n,b,true);v.setUint32(24+n,0x004e4942,true);data.set(bin,28+n);}return data;}
function validateLink(l){check(l&&l.version===1&&isAssetId(l.assetId)&&isHash(l.revisionId)&&isHash(l.assemblyHash)&&typeof l.instanceId==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(l.instanceId),'Invalid linked asset reference');return{version:1,assetId:l.assetId,revisionId:l.revisionId,assemblyHash:l.assemblyHash,instanceId:l.instanceId};}
function refs(doc){const out=[],ids=new Set();for(const [idx,node] of (doc.nodes??[]).entries()){if(node.extras?.[key]===undefined)continue;const l=validateLink(node.extras[key]);check(!ids.has(l.instanceId),'Duplicate linked instance identity');ids.add(l.instanceId);out.push({idx,link:l});}return out;}
export function listLinkedAssemblies(bytes){return refs(read(bytes).document).map(r=>r.link);}
export async function resolveLinkedSource(store,link){
 const l=validateLink(link),m=await store.getRevision(l.revisionId);check(m&&m.assetId===l.assetId,'Pinned linked revision missing');
 const spec=m.blobs.find(b=>b.role==='assembly'&&b.hash===l.assemblyHash);check(spec,'Pinned assembly hash mismatch');
 const report=await recoverAssetBlobs(store,m);check(!report.missing.length&&!report.missingDependencies.length,'Pinned linked dependencies missing');
 const bytes=await store.getBlob(spec.hash);check(await verifiedBlob(spec,bytes),'Pinned linked assembly missing or corrupt');inspectAssembly(bytes);return{manifest:m,bytes};
}
export async function bindLinkedAssembly(store,manifest,{instanceId}={}){
 const spec=manifest.blobs.find(b=>b.role==='assembly');check(spec,'Linked instances require complete editable assembly payload');
 const link=validateLink({version:1,assetId:manifest.assetId,revisionId:manifest.revisionId,assemblyHash:spec.hash,instanceId});
 const resolved=await resolveLinkedSource(store,link),{project,document,bin}=read(resolved.bytes);
 check(!refs(document).length,'Nested linked asset requires make unique first');
 check(document.scenes?.length===1,'Linked instances require single scene');
 const scene=document.scenes[0];check(scene.nodes?.length,'Linked assembly has no scene roots');
 const idx=document.nodes.length;document.nodes.push({name:'Linked '+manifest.name,children:scene.nodes.slice(),extras:{[key]:link}});scene.nodes=[idx];
 return captureAssembly(project,encode(document,bin));
}
export function makeLinkedUnique(bytes,instanceId){
 const {project,document,bin}=read(bytes),found=refs(document).find(r=>r.link.instanceId===instanceId);check(found,'Linked instance not found');
 delete document.nodes[found.idx].extras[key];
 return captureAssembly(project,encode(document,bin));
}
export async function refreshStandaloneLink(store,bytes,instanceId,newRevisionId){
 const {document}=read(bytes),found=refs(document).find(r=>r.link.instanceId===instanceId);check(found,'Linked instance not found');
 check(document.scenes?.length===1&&document.scenes[0].nodes?.length===1&&document.scenes[0].nodes[0]===found.idx,'Linked refresh requires untouched standalone assembly');
 const current=await resolveLinkedSource(store,found.link),expected=await bindLinkedAssembly(store,current.manifest,{instanceId});
 check(await hashBytes(bytes)===await hashBytes(expected.bytes),'Linked assembly has local edits or a changed serialization; make unique or explicitly reopen another revision');
 const target=await store.getRevision(newRevisionId);check(target&&target.assetId===found.link.assetId,'Cannot refresh unrelated linked asset');
 return bindLinkedAssembly(store,target,{instanceId});
}
