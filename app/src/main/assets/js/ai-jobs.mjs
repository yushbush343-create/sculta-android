// Authenticated worker transport. Only configured native HTTPS endpoints or same-origin proxy.
import {jobRequest,jobStatus} from './ai-contract.mjs';
const CHUNK=1024*1024,MAX_FILE=64*CHUNK,KEY='sculta.aiWorker.url';
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const encoder=new TextEncoder(),decoder=new TextDecoder();
const bytesOf=async value=>value instanceof Uint8Array?value:value instanceof ArrayBuffer?new Uint8Array(value):value?.arrayBuffer?new Uint8Array(await value.arrayBuffer()):Promise.reject(Error('Invalid input file.'));
const abortError=()=>new DOMException('Aborted','AbortError');
const assertId=(x,label)=>{if(typeof x!=='string'||!ID.test(x))throw Error('Invalid '+label+'.');return x;};
const asBase64=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
const fromBase64=s=>{if(typeof s!=='string'||s.length>Math.ceil(2*CHUNK/3)*4)throw Error('Worker response exceeds transfer limit.');return Uint8Array.from(atob(s),c=>c.charCodeAt(0));};
async function boundedResponse(result){
 const limit=2*CHUNK;if(Number(result.headers.get('Content-Length'))>limit){await result.body?.cancel();throw Error('Worker response exceeds transfer limit.');}
 if(!result.body)return new Uint8Array();
 const reader=result.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit){await reader.cancel();throw Error('Worker response exceeds transfer limit.');}chunks.push(value);}}finally{reader.releaseLock();}
 const raw=new Uint8Array(n);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.byteLength;}return raw;
}
const hash=async (crypto,bytes)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
const header=(headers,key)=>headers?.get?headers.get(key):Object.entries(headers||{}).find(([k])=>k.toLowerCase()===key.toLowerCase())?.[1]??null;
const waitDelay=(ms,signal)=>new Promise((resolve,reject)=>{
  if(signal?.aborted)return reject(abortError());
  const cleanup=()=>signal?.removeEventListener('abort',cancel);
  const timer=setTimeout(()=>{cleanup();resolve();},ms),cancel=()=>{clearTimeout(timer);cleanup();reject(abortError());};
  signal?.addEventListener('abort',cancel,{once:true});
});

export function createAiJobClient({project=()=> 'default',bridge=globalThis.NativeBridge,fetchImpl=globalThis.fetch?.bind(globalThis),
  storage=globalThis.localStorage,crypto=globalThis.crypto,interval=500}={}){
  const native=!!bridge?.aiRequest;
  let url='',token='',consentProject=null,epoch=0,seq=0;
  try{url=storage?.getItem(KEY)||'';}catch{}
  const nativePending=new Map(),browserPending=new Set();
  function invalidate(){epoch++;for(const pending of nativePending.values()){clearTimeout(pending.timer);pending.reject(abortError());}nativePending.clear();for(const ctl of browserPending)ctl.abort();browserPending.clear();}
  if(native)globalThis.onAiResponse=(id,status,bodyBase64,headersJson)=>{
    const pending=nativePending.get(String(id));if(!pending)return;
    nativePending.delete(String(id));clearTimeout(pending.timer);
    try{
      if(!Number.isInteger(status))throw Error('Invalid worker response.');
      const bytes=fromBase64(bodyBase64);
      if(bytes.length>2*CHUNK)throw Error('Worker response exceeds transfer limit.');
      pending.resolve({status,bytes,headers:typeof headersJson==='string'?JSON.parse(headersJson||'{}'):headersJson});
    }catch(e){pending.reject(e);}
  };
  function configure({url:next=native?url:'/ai-worker',token:secret,consent:allowed=false}={}){
    if(typeof secret!=='string'||secret.length<32||secret.length>512||/[\r\n]/.test(secret))throw Error('Worker token must contain 32–512 characters.');
    if(native){
      const parsed=new URL(next);
      if(parsed.username||parsed.password||parsed.hash||parsed.search||parsed.pathname!=='/'||!(parsed.protocol==='https:'||(parsed.protocol==='http:'&&parsed.hostname==='127.0.0.1'))||parsed.hostname==='appassets.androidplatform.net'||! /^[A-Za-z0-9.-]+$/.test(parsed.hostname))throw Error('Use a trusted HTTPS worker origin (HTTP 127.0.0.1 only).');
      next=parsed.href.replace(/\/$/,'');
      if(typeof bridge.aiConfigure!=='function')throw Error('Native worker configuration is unavailable.');
      const result=bridge.aiConfigure(next);
      if(result===false||result==='false')throw Error('Native worker endpoint rejected.');
    }else if(next!=='/ai-worker')throw Error('Use the same-origin /ai-worker proxy in a browser.');
    invalidate();url=next;token=secret;consentProject=allowed===true?project():null;
    try{storage?.setItem(KEY,url);}catch{}
    return {url,configured:true,consent:consentProject===project()};
  }
  function disconnect(){invalidate();token='';consentProject=null;if(native)bridge.aiDisconnect?.();}
  function configuration(){return {url:url||(native?'':'/ai-worker'),configured:!!token,consent:consentProject===project()};}
  const scoped=(path,p=project())=>path+'?project='+encodeURIComponent(assertId(p,'project'));
  async function request(method,path,{json,bytes,headers={},signal}={}){
    if(!token)throw Error('Worker token not configured.');
    if(signal?.aborted)throw abortError();
    const before=epoch,beforeProject=project(),body=json===undefined?bytes:encoder.encode(JSON.stringify(json));
    headers={Authorization:'Bearer '+token,...headers};
    if(json!==undefined)headers['Content-Type']='application/json';
    let r;
    if(native){
      const id='ai-'+Date.now()+'-'+(++seq);
      r=await new Promise((resolve,reject)=>{
        const done=()=>signal?.removeEventListener('abort',onAbort);
        const onAbort=()=>{nativePending.delete(id);clearTimeout(timer);done();reject(abortError());};
        const timer=setTimeout(()=>{nativePending.delete(id);done();reject(Error('Worker request timed out.'));},45000);
        nativePending.set(id,{timer,resolve:value=>{done();resolve(value);},reject:e=>{done();reject(e);}});
        signal?.addEventListener('abort',onAbort,{once:true});
        try{const accepted=bridge.aiRequest(id,method,path,body?asBase64(body):'',JSON.stringify(headers));if(accepted===false||accepted==='false')throw Error('Native worker request rejected.');}
        catch(e){nativePending.delete(id);clearTimeout(timer);done();reject(e);}
      });
    }else{
      if(!fetchImpl)throw Error('Worker transport is unavailable.');
      const ctl=new AbortController(),cancel=()=>ctl.abort();browserPending.add(ctl);signal?.addEventListener('abort',cancel,{once:true});
      const timer=setTimeout(cancel,45000);
      try{const result=await fetchImpl('/ai-worker'+path,{method,headers,body,signal:ctl.signal,redirect:'error',cache:'no-store',credentials:'omit'});
      r={status:result.status,headers:result.headers,bytes:await boundedResponse(result)};}
      finally{clearTimeout(timer);browserPending.delete(ctl);signal?.removeEventListener('abort',cancel);}
    }
    if(before!==epoch||beforeProject!==project())throw Error('Worker connection or project changed during request.');
    if(signal?.aborted)throw abortError();
    if(r.status<200||r.status>=300){
      let err;try{err=JSON.parse(decoder.decode(r.bytes)).error;}catch{}
      throw Object.assign(Error(err?.message||'Worker request failed ('+r.status+').'),{code:err?.code||String(r.status),status:r.status});
    }
    return r;
  }
  const json=async(method,path,opts)=>JSON.parse(decoder.decode((await request(method,path,opts)).bytes));
  const health=async()=>{const x=await json('GET','/v1/health');if(x.version!==1||!Array.isArray(x.providers))throw Error('Unsupported worker API.');return x;};
  async function upload(file,{consent:allowed=false,signal}={}){
    const initialProject=project(),initialEpoch=epoch;
    if(consentProject!==initialProject&&!allowed)throw Error('Remote file processing requires explicit consent.');
    const unchanged=()=>{if(initialProject!==project()||initialEpoch!==epoch)throw Error('Worker connection or project changed during upload.');};
    if(Number(file?.size??file?.byteLength)>MAX_FILE)throw Error('File exceeds worker limit (64 MiB).');
    const bytes=await bytesOf(file);if(!bytes.length||bytes.length>MAX_FILE)throw Error('File exceeds worker limit (64 MiB).');
    if(!crypto?.subtle)throw Error('Secure digest is unavailable.');
    const sha=await hash(crypto,bytes),path=scoped('/v1/files/'+sha,initialProject);unchanged();
    const head=await request('HEAD',path,{signal});
    let offset=Number(header(head.headers,'X-Received-Bytes'));
    if(!Number.isInteger(offset)||offset<0||offset>bytes.length)throw Error('Invalid upload offset.');
    if(header(head.headers,'X-Upload-Complete')==='true'){
      if(offset!==bytes.length)throw Error('Worker upload size mismatch.');
      return sha;
    }
    if(offset===bytes.length)throw Error('Worker upload incomplete; retry.');
    while(offset<bytes.length){
      unchanged();const end=Math.min(offset+CHUNK,bytes.length);
      const r=await json('PUT',path,{bytes:bytes.subarray(offset,end),signal,headers:{'Content-Range':`bytes ${offset}-${end-1}/${bytes.length}`,'Content-Type':'application/octet-stream'}});
      if(r.received!==end)throw Error('Worker upload offset mismatch.');
      offset=end;
    }
    return sha;
  }
  async function submit(input){
    const x=jobRequest(input);if(x.project!==project())throw Error('Job project mismatch.');
    return jobStatus(await json('POST','/v1/jobs',{json:x}));
  }
  const matchingStatus=(raw,id)=>{const s=jobStatus(raw);if(s.id!==id)throw Error('Worker reply job identity mismatch.');return s;};
  const status=async(id,{signal}={})=>matchingStatus(await json('GET',scoped('/v1/jobs/'+assertId(id,'job id')),{signal}),id);
  const list=async()=>{const result=await json('GET',scoped('/v1/jobs'));if(!Array.isArray(result)||result.length>256)throw Error('Invalid job list.');return result.map(jobStatus);};
  const command=async(id,cmd)=>matchingStatus(await json('POST',scoped('/v1/jobs/'+assertId(id,'job id')+'/'+cmd),{json:{}}),id);
  const cancel=id=>command(id,'cancel'),resume=id=>command(id,'resume');
  async function wait(id,{signal,onStatus}={}){
    const startProject=project(),startEpoch=epoch;
    while(true){
      if(signal?.aborted)throw abortError();
      if(project()!==startProject||epoch!==startEpoch)throw Error('Worker or project changed.');
      const s=await status(id,{signal});onStatus?.(s);
      if(!['queued','running'].includes(s.state))return s;
      await waitDelay(interval,signal);
    }
  }
  async function download(id,name,{signal,expectedAsset}={}){
    assertId(name,'asset name');
    const startProject=project(),startEpoch=epoch,s=await status(id,{signal});
    if(s.state!=='succeeded')throw Error('Job is not complete.');
    const a=s.manifest.assets.find(a=>a.name===name);
    if(!a||!a.bytes||a.bytes>MAX_FILE)throw Error('Invalid or missing asset.');
    if(expectedAsset&&['name','kind','mime','bytes','sha256'].some(key=>expectedAsset[key]!==a[key]))throw Error('Worker asset manifest changed before transfer.');
    const output=new Uint8Array(a.bytes),path=scoped('/v1/jobs/'+assertId(id,'job id')+'/files/'+name,startProject);
    for(let offset=0;offset<output.length;offset+=CHUNK){
      if(epoch!==startEpoch||project()!==startProject)throw Error('Worker or project changed.');
      const end=Math.min(offset+CHUNK,output.length),r=await request('GET',path,{signal,headers:{Range:`bytes=${offset}-${end-1}`}});
      if(r.status!==206||r.bytes.length!==end-offset||header(r.headers,'Content-Range')!==`bytes ${offset}-${end-1}/${a.bytes}`)throw Error('Invalid worker download range.');
      output.set(r.bytes,offset);
    }
    if(signal?.aborted)throw abortError();
    if(!crypto?.subtle||await hash(crypto,output)!==a.sha256)throw Error('Worker asset hash mismatch.');
    if(epoch!==startEpoch||project()!==startProject)throw Error('Worker or project changed.');
    return output;
  }
  return {configure,configuration,disconnect,health,providers:async()=>(await health()).providers,upload,submit,status,list,cancel,resume,wait,download};
}
