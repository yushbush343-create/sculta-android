import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {createAiJobClient} from '../app/src/main/assets/js/ai-jobs.mjs';
import {jobRequest,assetManifest,jobStatus} from '../app/src/main/assets/js/ai-contract.mjs';
const bytes=new TextEncoder().encode('asset bytes');
const sha=createHash('sha256').update(bytes).digest('hex');
const request={provider:'provider',operation:'text-to-3d',input:{prompt:'chair'},files:{},project:'p',idempotencyKey:'k',seed:1,consent:true};
const manifest={version:1,assets:[{kind:'mesh',name:'model.glb',mime:'model/gltf-binary',bytes:bytes.length,sha256:sha}],provenance:{provider:'provider',model:'model',revision:'1',license:'MIT',seed:1}};
const status={id:'id',state:'succeeded',progress:1,manifest};
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
test('strict scalar IDs and manifest validation reject missing provider and duplicate assets',()=>{
  assert.throws(()=>jobRequest({...request,provider:undefined}),/provider/);
  assert.throws(()=>jobRequest({...request,project:1}),/project/);
  assert.throws(()=>jobRequest({...request,input:{n:NaN}}),/input/);
  assert.throws(()=>assetManifest({...manifest,assets:[manifest.assets[0],manifest.assets[0]]}),/asset/);
  assert.throws(()=>jobStatus({id:'id',state:'succeeded',progress:1}),/manifest/);
});
test('browser endpoint is same-origin, credentials are never persisted, upload requires consent',async()=>{
  const calls=[];const store=storage();
  const client=createAiJobClient({project:()=> 'p',bridge:null,storage:store,crypto:webcrypto,fetchImpl:async(path,opts)=>{
    calls.push({path,opts});
    if(opts.method==='HEAD') return new Response(null,{headers:{'X-Received-Bytes':'0','X-Upload-Complete':'false'}});
    if(opts.method==='PUT')return Response.json({received:bytes.length},{status:201});
    return Response.json({version:1,providers:[]});
  }});
  assert.throws(()=>client.configure({url:'https://other.example',token:'z'.repeat(40)}),/same-origin/);
  client.configure({url:'/ai-worker',token:'z'.repeat(40)});
  await assert.rejects(client.upload(bytes),/consent/i); assert.equal(calls.length,0);
  await client.health();assert.equal(calls[0].path,'/ai-worker/v1/health');assert.equal(calls[0].opts.headers.Authorization,'Bearer '+'z'.repeat(40));
  const result=await client.upload(bytes,{consent:true}); assert.equal(result,sha);
  assert.equal(calls[2].opts.headers['Content-Range'],`bytes 0-${bytes.length-1}/${bytes.length}`);
  const fresh=createAiJobClient({project:()=> 'p',bridge:null,storage:store,crypto:webcrypto,fetchImpl:async()=>assert.fail('token persisted')});
  await assert.rejects(fresh.health(),/configured|token/i);
});
test('download checks bytes and digest, status scopes project, abort stops wait',async()=>{
  let downloadBytes=bytes;let calls=[];
  const client=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async(path,opts)=>{
    calls.push(path);
    if(path.includes('/files/'))return new Response(downloadBytes,{status:206,headers:{'Content-Range':`bytes 0-${bytes.length-1}/${bytes.length}`}});
    return Response.json(status);
  }});
  client.configure({url:'/ai-worker',token:'z'.repeat(40)});
  assert.deepEqual(await client.download('id','model.glb'),bytes);
  assert.ok(calls.every(path=>path.includes('?project=p')));
  downloadBytes=new Uint8Array(bytes.length);
  await assert.rejects(client.download('id','model.glb'),/hash/i);
  await assert.rejects(client.download('id','../bad'),/asset/i);
  const controller=new AbortController();controller.abort();
  await assert.rejects(client.wait('id',{signal:controller.signal}),{name:'AbortError'});
});
test('submit checks project and consent; stale connection response is rejected',async()=>{
  let resolve;const client=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:()=>new Promise(r=>resolve=r)});
  client.configure({url:'/ai-worker',token:'z'.repeat(40)});
  await assert.rejects(client.submit({...request,project:'other'}),/project/i);
  await assert.rejects(client.submit({...request,consent:false}),/remote processing/i);
  const pending=client.submit(request);await Promise.resolve();
  client.configure({url:'/ai-worker',token:'y'.repeat(40)});
  resolve(Response.json(status));
  await assert.rejects(pending,/changed/i);
});
test('native rejected requests fail promptly and invalid endpoints are blocked',async()=>{
  const bridge={aiConfigure:()=>true,aiRequest:()=>false};
  const c=createAiJobClient({project:()=> 'p',bridge,storage:storage(),crypto:webcrypto});
  for(const url of ['https://worker.example/api','http://localhost:8765','http://worker.example','https://user@worker.example','https://worker.example/?x=1'])assert.throws(()=>c.configure({url,token:'z'.repeat(40)}),/origin|endpoint/i);
  c.configure({url:'https://worker.example',token:'z'.repeat(40)});
  await assert.rejects(c.health(),/rejected/i);
});
test('upload blocks project and endpoint changes before any file bytes are sent',async()=>{
  let resolve,project='p',sent=0;
  const c=createAiJobClient({project:()=>project,bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async()=>{sent++;throw Error('Unexpected network');}});
  c.configure({url:'/ai-worker',token:'z'.repeat(40)});
  const file={arrayBuffer:()=>new Promise(r=>resolve=r)};
  const pending=c.upload(file,{consent:true});project='q';resolve(bytes.buffer);
  await assert.rejects(pending,/changed/i);assert.equal(sent,0);
  c.configure({url:'/ai-worker',token:'z'.repeat(40),consent:true});
  project='p';
  await assert.rejects(c.upload(bytes),/consent/i);assert.equal(sent,0);
});
test('native callbacks carry bounded transfer payloads and project-scoped authorization',async()=>{
 const events=[];
 const bridge={aiConfigure:()=>true,aiRequest(id,method,path,body,headers){
   events.push({id,method,path,body,headers:JSON.parse(headers)});
   const payload=method==='HEAD'?'':method==='PUT'?JSON.stringify({received:bytes.length}):JSON.stringify({version:1,providers:[]});
   queueMicrotask(()=>globalThis.onAiResponse(id,method==='PUT'?201:200,btoa(payload),JSON.stringify({'x-received-bytes':'0','x-upload-complete':'false'})));return true;
 }};
 const c=createAiJobClient({project:()=> 'p',bridge,storage:storage(),crypto:webcrypto});
 c.configure({url:'https://worker.example',token:'z'.repeat(40),consent:true});
 assert.equal(await c.upload(bytes),sha);
 assert.equal(events[0].path,'/v1/files/'+sha+'?project=p');
 assert.equal(events[1].headers['Content-Range'],`bytes 0-${bytes.length-1}/${bytes.length}`);
 assert.equal(events[1].headers.Authorization,'Bearer '+'z'.repeat(40));
 assert.deepEqual(new Uint8Array(Buffer.from(events[1].body,'base64')),bytes);
 await c.health();
});
test('browser transport rejects oversized streamed body without buffering entire response',async()=>{
 let pulls=0,cancelled=false;
 const c=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async()=>new Response(new ReadableStream({
   pull(controller){if(++pulls>10)controller.close();else controller.enqueue(new Uint8Array(1024*1024));},
   cancel(){cancelled=true;}
 }))});
 c.configure({url:'/ai-worker',token:'z'.repeat(40)});
 await assert.rejects(c.health(),/transfer limit/i);assert.ok(cancelled);assert.ok(pulls<10);
});
test('disconnect aborts browser polling and invalidates current worker configuration',async()=>{
 let signalSeen;
 const c=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async(_path,opts)=>new Promise((_,reject)=>{
  signalSeen=opts.signal;opts.signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
 })});
 c.configure({url:'/ai-worker',token:'z'.repeat(40),consent:true});
 const pending=c.health();await Promise.resolve();c.disconnect();
 assert.equal(c.configuration().configured,false);assert.equal(c.configuration().consent,false);
 assert.equal(signalSeen?.aborted,true);await assert.rejects(pending,{name:'AbortError'});
});
test('upload refuses oversized file before materializing or hashing',async()=>{
 let called=false;
 const c=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async()=>assert.fail('No network.')});
 c.configure({url:'/ai-worker',token:'z'.repeat(40)});
 await assert.rejects(c.upload({size:64*1024*1024+1,arrayBuffer(){called=true;return Promise.resolve(bytes.buffer);}},{consent:true}),/64 MiB/);
 assert.equal(called,false);
});
test('native disconnect invalidates pending callbacks and tells bridge to clear configured origin',async()=>{
 let pendingId='',disconnected=0;
 const bridge={aiConfigure:()=>true,aiDisconnect:()=>{disconnected++},aiRequest(id){pendingId=id;return true;}};
 const c=createAiJobClient({project:()=> 'p',bridge,storage:storage(),crypto:webcrypto});
 c.configure({url:'https://worker.example',token:'z'.repeat(40)});
 const pending=c.health(),rejected=assert.rejects(pending,{name:'AbortError'});c.disconnect();
 await rejected;assert.equal(disconnected,1);
 globalThis.onAiResponse(pendingId,200,btoa('{"version":1,"providers":[]}'),'{}');
 await assert.rejects(c.health(),/configured/);
});
test('manifest data is bounded, provenance is typed, and unknown warning structures are rejected',()=>{
 const base={version:1,assets:[{name:'a.glb',kind:'mesh',mime:'model/gltf-binary',sha256:sha,bytes:1}],provenance:{provider:'local',model:'example',revision:'1',license:'GPL',seed:0}};
 let deep={};for(let i=0;i<40;i++)deep={deep};
 for(const bad of [{...base,assets:[]},{...base,metrics:[]},{...base,warnings:'bad'},{...base,provenance:{...base.provenance,seed:-1}},{...base,provenance:{...base.provenance,model:''}},{...base,provenance:{...base.provenance,settings:deep}},{...base,metrics:{oversized:'x'.repeat(65536)}}])assert.throws(()=>assetManifest(bad),/manifest|provenance/i);
});
test('status, command and bound download reject a substituted job or asset before transfer', async()=>{
 let reply={...status,id:'other'},fileCalls=0;
 const client=createAiJobClient({project:()=> 'p',bridge:null,storage:storage(),crypto:webcrypto,fetchImpl:async path=>{
   if(path.includes('/files/')){fileCalls++;return new Response(bytes,{status:206,headers:{'Content-Range':`bytes 0-${bytes.length-1}/${bytes.length}`}});}
   return Response.json(reply);
 }});client.configure({url:'/ai-worker',token:'z'.repeat(40)});
 await assert.rejects(client.status('id'),/job identity/i);
 await assert.rejects(client.cancel('id'),/job identity/i);
 reply=status;
 await assert.rejects(client.download('id','model.glb',{expectedAsset:{...manifest.assets[0],sha256:'0'.repeat(64)}}),/asset manifest/i);
 assert.equal(fileCalls,0);
 assert.deepEqual(await client.download('id','model.glb',{expectedAsset:manifest.assets[0]}),bytes);
 assert.equal(fileCalls,1);
});
