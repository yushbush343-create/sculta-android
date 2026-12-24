// Explicit localhost developer reference only. Never bind a public interface,
// tunnel or forward this server. Optional private journal supports crash recovery; no cloud deployment.
import http from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {realpath,stat} from 'node:fs/promises';
import {resolve,dirname,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createSyncSession} from '../app/src/main/assets/js/gap16-sync.mjs';
import {readProjectBundle,sha256} from '../app/src/main/assets/js/gap16-storage.mjs';
import {openSyncJournal} from './gap16-journal.mjs';
const CHUNK=262144,MAX_BUNDLE=25*1024*1024,MAX_STORE=64*1024*1024,MAX_SESSIONS=4,MAX_UPLOADS=16;
const MAX_JSON=1024*1024,MAX_CONNECTIONS=32;
const MAX_AGE_MS=30*60*1000;
const tokenEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9._:-]{1,128}$/.test(v);
function fail(message){throw Error(message);}
async function jsonBody(req){
 let size=0,parts=[];
 for await(const chunk of req){size+=chunk.length;if(size>MAX_JSON)fail('Request exceeds size budget.');parts.push(chunk);}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{fail('Invalid JSON request.');}
}
function send(res,status,body){
 const data=JSON.stringify(body);res.writeHead(status,{'Content-Length':Buffer.byteLength(data),'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Connection':'close','X-Content-Type-Options':'nosniff'});
 res.end(data);
}
function decode(s){
 if(typeof s!=='string'||s.length>Math.ceil(CHUNK/3)*4||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s))fail('Invalid binary chunk.');
 const bytes=Buffer.from(s,'base64');if(!bytes.length||bytes.length>CHUNK||bytes.toString('base64')!==s)fail('Invalid binary chunk.');
 return bytes;
}
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.bin':'application/octet-stream','.txt':'text/plain','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.glb':'model/gltf-binary','.woff2':'font/woff2'};
export async function createDevSyncHost({port=0,assetDirectory=null,dataDirectory=null,now=()=>Date.now()}={}){
 const sessions=new Map();let used=0,active=0;
 const assetRoot=assetDirectory?await realpath(assetDirectory):null;
 const journal=dataDirectory?await openSyncJournal(dataDirectory,{assetRoot}):null;
 const adminToken=journal?.adminToken??randomUUID()+randomUUID();
 let replayTime=null,poisoned=false,mutationTail=Promise.resolve();
 const clock=()=>replayTime??now();
 function gc(){
  const t=clock();
  for(const session of sessions.values())for(const [id,row] of session.uploads)if(row.time+MAX_AGE_MS<t&&!row.finishing){used-=row.size;session.uploads.delete(id);}
 }
 function authorize(session,token,edit=false){
  session.server.snapshot(token);if(edit&&!session.editors.has(token))fail('Permission denied.');
 }
 async function action(token,input,replayed=null){
  if(input?.method==='host'){
   if(!tokenEqual(token,adminToken))fail('Permission denied.');
   if(sessions.size>=MAX_SESSIONS||!validId(input.projectId)||!Array.isArray(input.nodes)||input.nodes.length>500)fail('Invalid session or host session budget exhausted.');
   const {server,ownerToken}=createSyncSession(input.nodes,{requireGeometryPayload:true,ownerCapability:replayed?.token??crypto.randomUUID(),now:clock});
   const sessionId=replayed?.sessionId??randomUUID();
   sessions.set(sessionId,{server,ownerToken,projectId:input.projectId,editors:new Set([ownerToken]),uploads:new Map(),bundles:new Map()});
   return {sessionId,token:ownerToken,projectId:input.projectId,role:'owner'};
  }
  const session=sessions.get(input?.sessionId);if(!session)fail('Permission denied.');
  const {server,ownerToken,uploads,bundles}=session,{method,args=[]}=input;
  if(!Array.isArray(args)||args.length>4)fail('Invalid arguments.');
  authorize(session,token);
  if(method==='snapshot')return {...server.snapshot(token),projectId:session.projectId,role:token===ownerToken?'owner':session.editors.has(token)?'editor':'viewer'};
  if(method==='grant'){
   if(args.length!==2)fail('Invalid actor grant arguments.');
   const key=server.grant(token,args[0],args[1],replayed??crypto.randomUUID());if(args[1]==='editor')session.editors.add(key);return key;
  }
  if(method==='revoke'){
   server.revoke(token,...args);session.editors.delete(args[0]);
   for(const [id,row] of uploads)if(row.token===args[0]&&!row.finishing){used-=row.size;uploads.delete(id);}
   return true;
  }
  if(method==='apply'&&args[0]?.updates?.some(row=>Object.hasOwn(row.changes??{},'geometryHash')))fail('HTTP geometry uploads are unsupported; use verified project bundle transfer.');
  if(['apply','acquireMeshLease','releaseMeshLease','setPresence','listPresence'].includes(method))return server[method](token,...args);
  // Base64 JSON is used only for bounded chunks; positions have their own local transport.
  if(method==='listBundles')return [...bundles.values()].map(({hash,size,time})=>({hash,size,time}));
  if(method==='readBundleChunk'){
   const [hash,offset]=args,row=bundles.get(hash);
   if(!row||!Number.isSafeInteger(offset)||offset<0||offset>=row.size||offset%CHUNK)fail('Unknown bundle or invalid offset.');
   return {hash,offset,size:row.size,bytes:row.bytes.subarray(offset,Math.min(offset+CHUNK,row.size)).toString('base64')};
  }
  authorize(session,token,true);gc();
  if(method==='beginBundle'){
   const [{hash,size}={}]=args;
   if(!validHash(hash)||!Number.isSafeInteger(size)||size<40||size>MAX_BUNDLE)fail('Invalid bundle size or hash.');
   const already=bundles.get(hash);
   if(already){if(already.size!==size)fail('Bundle hash size conflict.');return {id:null,offset:size,published:true};}
   for(const [id,row] of uploads)if(row.token===token&&row.hash===hash){if(row.size!==size)fail('Transfer size conflict.');return {id,offset:row.offset};}
   if(uploads.size>=MAX_UPLOADS||bundles.size>=4||used+size>MAX_STORE)fail('Bundle storage budget exceeded.');
   const id=replayed?.id??randomUUID();uploads.set(id,{token,hash,size,time:clock(),bytes:Buffer.alloc(size),offset:0,finishing:false});used+=size;
   return {id,offset:0};
  }
  const [id]=args,row=uploads.get(id);
  if(!row||!tokenEqual(token,row.token))fail('Permission denied: unknown or expired transfer.');
  if(row.finishing)fail('Transfer finalization in progress.');
  row.time=clock();
  if(method==='bundleProgress')return {offset:row.offset,size:row.size,hash:row.hash};
  if(method==='cancelBundle'){uploads.delete(id);used-=row.size;return true;}
  if(method==='putBundleChunk'){
   const [,offset,encoded]=args,bytes=decode(encoded);
   if(!Number.isSafeInteger(offset)||offset<0||offset%CHUNK||offset+bytes.length>row.size||bytes.length!==Math.min(CHUNK,row.size-offset))fail('Invalid chunk offset or length.');
   if(offset<row.offset){if(offset+bytes.length>row.offset||!bytes.equals(row.bytes.subarray(offset,offset+bytes.length)))fail('Duplicate chunk mismatch.');return {offset:row.offset};}
   if(offset!==row.offset)fail('Out-of-order chunk; resume at server offset.');
   bytes.copy(row.bytes,offset);row.offset+=bytes.length;
   return {offset:row.offset};
  }
  if(method==='finishBundle'){
   if(row.offset!==row.size)fail('Incomplete bundle upload.');
   row.finishing=true;
   try{
    if(await sha256(row.bytes)!==row.hash)fail('Bundle checksum mismatch.');
    const bundle=await readProjectBundle(row.bytes,{limitBytes:MAX_BUNDLE});
    if(bundle.projectId!==session.projectId)fail('Bundle project ID mismatch.');
    authorize(session,token,true); // Recheck revoked grants after digest.
    if(!uploads.has(id))fail('Transfer canceled.');
    const prior=bundles.get(row.hash);
    if(prior)used-=row.size;
    else{if(bundles.size>=4)fail('Bundle version limit exceeded.');bundles.set(row.hash,{hash:row.hash,size:row.size,time:clock(),bytes:row.bytes});}
    uploads.delete(id);return {hash:row.hash,size:row.size};
   }catch(error){row.finishing=false;throw error;}
  }
  fail('Unknown synchronization method.');
 }
 const durableMethods=new Set(['host','grant','revoke','apply','beginBundle','putBundleChunk','finishBundle','cancelBundle','bundleProgress']);
 if(journal){
  try{
   for(const row of journal.rows){
    if(row?.type!=='operation'||!durableMethods.has(row.input?.method)||!Number.isSafeInteger(row.time))fail('Invalid durable sync journal operation.');
    replayTime=row.time;
    const result=await action(row.token,row.input,row.result);
    if(JSON.stringify(result)!==JSON.stringify(row.result))fail('Durable sync journal replay mismatch.');
   }
  }catch(error){await journal.close();throw error;}finally{replayTime=null;}
 }
 function dispatch(token,input){
  if(!journal)return action(token,input);
  // Preserve order and fsync before acknowledging every durable operation.
  // On disk write failure fail closed: no read may observe unacknowledged RAM state.
  const job=mutationTail.then(async()=>{
   if(poisoned)fail('Sync host requires restart after journal write failure.');
   const time=Math.floor(now());let result;replayTime=time;
   try{result=await action(token,input);}finally{replayTime=null;}
   if(durableMethods.has(input?.method)){
    try{await journal.append({type:'operation',time,token,input,result});}
    catch(error){poisoned=true;throw error;}
   }
   return result;
  });
  mutationTail=job.catch(()=>{});return job;
 }
 const server=http.createServer(async(req,res)=>{
  if(active>=MAX_CONNECTIONS)return send(res,429,{ok:false,error:'Host busy.'});
  active++;
  try{
   const host='127.0.0.1:'+server.address().port,origin='http://'+host;
   if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')
    return send(res,403,{ok:false,error:'Cross-origin or host request denied.'});
   if(req.method==='GET'&&assetRoot&&req.url!=='/gap16-sync'){
    const u=new URL(req.url,origin),rel=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1));
    if(!rel||rel.includes('\\')||rel.split('/').some(p=>p==='..'||p.startsWith('.')))return send(res,404,{ok:false,error:'Not found.'});
    let path;try{path=await realpath(resolve(assetRoot,rel));if(!path.startsWith(assetRoot+sep)||!(await stat(path)).isFile())throw Error();}catch{return send(res,404,{ok:false,error:'Not found.'});}
    if(!mime[extname(path)])return send(res,404,{ok:false,error:'Unsupported asset.'});
    res.writeHead(200,{'Content-Type':mime[extname(path)],'Cache-Control':'no-store','Connection':'close','X-Content-Type-Options':'nosniff'});
    createReadStream(path).on('error',()=>res.destroy()).pipe(res);return;
   }
   if(req.url!=='/gap16-sync'||req.method!=='POST'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return send(res,404,{ok:false,error:'Unknown endpoint.'});
   const m=/^Bearer ([A-Za-z0-9-]{1,128})$/.exec(req.headers.authorization??'');
   const body=await jsonBody(req),result=await dispatch(m?.[1],body);
   send(res,200,{ok:true,value:result??null});
  }catch(error){
   if(!res.headersSent)send(res,/permission/i.test(error.message)?403:400,{ok:false,error:String(error.message).slice(0,300)});
   else res.destroy();
  }finally{active--;}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=1000;server.maxHeadersCount=32;server.maxConnections=64;
 try{await new Promise((ok,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',ok);});}catch(error){await journal?.close();throw error;}
 return {url:'http://127.0.0.1:'+server.address().port,adminToken,async close(){try{await new Promise((ok,reject)=>{server.close(err=>err?reject(err):ok());server.closeAllConnections();});await mutationTail;}finally{await journal?.close();}}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const h=await createDevSyncHost({port:Number(process.env.SCULTA_SYNC_PORT??8787),assetDirectory:resolve(dirname(fileURLToPath(import.meta.url)),'../app/src/main/assets'),dataDirectory:process.env.SCULTA_SYNC_DATA_DIR||null});
 console.log('LOCALHOST ONLY: '+h.url+'; administrator capability: '+h.adminToken);
 console.log('Open '+h.url+'/index.html?devSync=1 to enable the explicit development sync panel.');
 console.log('This host binds loopback only; optional SCULTA_SYNC_DATA_DIR enables private durable project storage. Never expose it publicly.');
}
