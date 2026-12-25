// Shared Gap 14 contracts. No DOM, network or editor access.
export const AI_VERSION=1;
export const JOB_STATES=['queued','running','succeeded','failed','cancelled','interrupted'];
export const OPERATIONS=['text-to-3d','text-to-image','image-to-3d','multiview-to-3d','texture','motion','text-to-motion','critique','retopo'];
export const ASSET_KINDS=['mesh','splat','image','motion','report'];
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,SHA=/^[0-9a-f]{64}$/;
const plain=x=>!!x&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const id=x=>typeof x==='string'&&ID.test(x),sha=x=>typeof x==='string'&&SHA.test(x);
const finiteJson=(x,n=0)=>n<=32&&(x===null||typeof x==='string'||typeof x==='boolean'||(typeof x==='number'&&Number.isFinite(x))||(Array.isArray(x)?x.every(v=>finiteJson(v,n+1)):plain(x)&&Object.entries(x).every(([k,v])=>!['__proto__','constructor','prototype'].includes(k)&&finiteJson(v,n+1))));
const demand=(ok,message)=>{if(!ok)throw Error(message);};
const text=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n;
const jsonLimit=(v,n)=>finiteJson(v)&&new TextEncoder().encode(JSON.stringify(v)).length<=n;

export function jobRequest(x){
  demand(plain(x)&&id(x.provider)&&OPERATIONS.includes(x.operation),'Invalid provider or operation.');
  demand(plain(x.input)&&finiteJson(x.input)&&JSON.stringify(x.input).length<=65536,'Invalid job input.');
  demand(Number.isInteger(x.seed)&&x.seed>=0&&x.seed<=0x7fffffff,'Use a seed from 0 to 2147483647.');
  demand(id(x.project)&&id(x.idempotencyKey),'Invalid project or idempotency key.');
  // Files leave the phone only when the person has agreed to this exact worker.
  demand(x.consent===true,'Allow remote processing before sending this job.');
  const files=x.files??{};
  demand(plain(files)&&Object.keys(files).length<=64&&Object.entries(files).every(([k,v])=>id(k)&&sha(v)),'Invalid job files.');
  return {provider:x.provider,operation:x.operation,input:JSON.parse(JSON.stringify(x.input)),files:{...files},seed:x.seed,project:x.project,idempotencyKey:x.idempotencyKey,consent:true};
}

export function jobStatus(x){
  demand(plain(x)&&id(x.id)&&JOB_STATES.includes(x.state),'Invalid job status.');
  demand(x.state!=='succeeded'||plain(x.manifest),'Missing completed job manifest.');
  return {id:x.id,state:x.state,progress:Math.min(1,Math.max(0,Number(x.progress)||0)),message:String(x.message??'').slice(0,300),
    error:x.error?String(x.error).slice(0,1000):null,manifest:x.manifest?assetManifest(x.manifest):null};
}

export function assetManifest(x){
  demand(plain(x)&&x.version===AI_VERSION&&Array.isArray(x.assets)&&x.assets.length>0&&x.assets.length<=64&&jsonLimit(x,32768),'Unsupported or oversized asset manifest.');
  demand((x.metrics===undefined||plain(x.metrics))&&(x.warnings===undefined||Array.isArray(x.warnings)&&x.warnings.length<=32&&x.warnings.every(w=>typeof w==='string'&&w.length<=2000)),'Invalid manifest metadata.');
  const names=new Set();
  const assets=x.assets.map(a=>{
    demand(plain(a)&&id(a.name)&&!names.has(a.name)&&ASSET_KINDS.includes(a.kind)&&(a.mime===undefined||text(a.mime,100)&&/^[A-Za-z0-9.+_-]+\/[A-Za-z0-9.+_-]+$/.test(a.mime))&&sha(a.sha256)&&Number.isInteger(a.bytes)&&a.bytes>0&&a.bytes<=64*1024*1024,'Invalid manifest asset.');
    names.add(a.name);
    return {name:a.name,kind:a.kind,mime:String(a.mime??'').slice(0,100),sha256:a.sha256,bytes:a.bytes};
  });
  return {version:AI_VERSION,assets,provenance:provenance(x.provenance),metrics:plain(x.metrics)?x.metrics:{},warnings:(Array.isArray(x.warnings)?x.warnings:[]).slice(0,32).map(w=>String(w).slice(0,300))};
}

export function provenance(x){
  demand(plain(x)&&id(x.provider)&&text(x.model,200)&&text(x.revision,100)&&Number.isInteger(x.seed)&&x.seed>=0&&x.seed<=0x7fffffff&&(x.license===undefined||text(x.license,300))&&(x.settings===undefined||plain(x.settings)&&jsonLimit(x.settings,32768))&&(x.prompt==null||typeof x.prompt==='string'&&x.prompt.length<=2000)&&(x.seconds===undefined||typeof x.seconds==='number'&&Number.isFinite(x.seconds)&&x.seconds>=0),'Missing or invalid provenance.');
  return {provider:x.provider.slice(0,64),model:x.model.slice(0,200),revision:x.revision.slice(0,100),license:String(x.license??'unknown').slice(0,100),
    seed:x.seed,settings:plain(x.settings)?JSON.parse(JSON.stringify(x.settings)):{},prompt:x.prompt==null?null:String(x.prompt).slice(0,2000),
    createdAt:String(x.createdAt??''),hardware:String(x.hardware??'').slice(0,200),seconds:Number(x.seconds)||0};
}
