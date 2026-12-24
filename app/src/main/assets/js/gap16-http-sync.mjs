// Browser-safe same-origin localhost reference transport. Never accepts arbitrary
// external host endpoints. Each call uses an explicit scoped bearer capability.
import {bytesToBase64,base64ToBytes} from './core.mjs';
import {sha256} from './gap16-storage.mjs';
const CHUNK=262144,MAX_BUNDLE=25*1024*1024;
export function connectDevSync(base,session={},fetcher=globalThis.fetch){
 const origin=new URL(base);
 if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||globalThis.location&&globalThis.location.origin!==origin.origin)
  throw Error('Use the explicit same-origin localhost development host only.');
 const {sessionId,token}=session;
 async function request(method,args=[],extra={},auth=token){
  const r=await fetcher(origin.origin+'/gap16-sync',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},body:JSON.stringify({method,args,sessionId,...extra}),credentials:'omit',cache:'no-store',redirect:'error'});
  const raw=await r.text();
  let reply;try{reply=JSON.parse(raw);}catch{throw Error('Invalid localhost synchronization response (HTTP '+r.status+', '+raw.length+' bytes). Reconnect or retry.');}
  if(!r.ok||reply?.ok!==true)throw Error(reply?.error??'Synchronization failed.');
  return reply.value;
 }
 const api={sessionId,token,
  host:(admin,projectId,nodes)=>request('host',[],{projectId,nodes},admin),
  ...Object.fromEntries(['snapshot','grant','revoke','apply','acquireMeshLease','releaseMeshLease','setPresence','listPresence','listBundles','beginBundle','bundleProgress','cancelBundle','finishBundle'].map(method=>[method,(...args)=>request(method,args)])),
  putBundleChunk(id,offset,bytes){if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>CHUNK)throw Error('Invalid upload chunk.');return request('putBundleChunk',[id,offset,bytesToBase64(bytes)]);},
  async uploadBundle(input,{onProgress=()=>{},signal}={}){
   if(!(input instanceof Uint8Array)||input.length<40||input.length>MAX_BUNDLE)throw Error('Invalid bundle size.');
   const bytes=input.slice(),hash=await sha256(bytes),upload=await api.beginBundle({hash,size:bytes.length});
   if(upload.published)return {hash,size:bytes.length};
   let offset=upload.offset;
   while(offset<bytes.length){
    if(signal?.aborted)throw Error('Upload paused; restart upload to resume from server offset.');
    const end=Math.min(offset+CHUNK,bytes.length),result=await api.putBundleChunk(upload.id,offset,bytes.subarray(offset,end));
    if(result.offset!==end)throw Error('Unexpected upload acknowledgement.');
    offset=end;onProgress(offset,bytes.length);
   }
   return api.finishBundle(upload.id);
  },
  async downloadBundle(hash,{onProgress=()=>{},signal}={}){
   if(typeof hash!=='string'||! /^[a-f0-9]{64}$/.test(hash))throw Error('Invalid bundle hash.');
   let offset=0,output;
   do{
    if(signal?.aborted)throw Error('Download canceled.');
    const chunk=await request('readBundleChunk',[hash,offset]);
    if(chunk.hash!==hash||chunk.offset!==offset||!Number.isSafeInteger(chunk.size)||chunk.size<40||chunk.size>MAX_BUNDLE||output&&output.length!==chunk.size)
      throw Error('Unexpected download metadata.');
    output??=new Uint8Array(chunk.size);
    if(typeof chunk.bytes!=='string'||chunk.bytes.length>Math.ceil(CHUNK/3)*4)throw Error('Invalid download chunk length.');
    const bytes=base64ToBytes(chunk.bytes),end=Math.min(offset+CHUNK,output.length);
    if(bytes.length!==end-offset)throw Error('Truncated bundle chunk.');
    output.set(bytes,offset);offset=end;onProgress(offset,output.length);
   }while(offset<output.length);
   if(await sha256(output)!==hash)throw Error('Downloaded bundle checksum mismatch.');
   return output;
  }
 };
 return api;
}
