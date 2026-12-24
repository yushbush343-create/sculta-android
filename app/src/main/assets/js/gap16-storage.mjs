import {unpackProject,FILE_LIMIT} from './project-core.mjs';
const MAX_BUNDLE=256*1024*1024,DEFAULT_BUNDLE=64*1024*1024;
const HEADER=40,MAGIC=0x31423653,MAX_MANIFEST=2*1024*1024,MAX_ASSETS=512,MAX_PINS=12;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const byteView=value=>{
  if(value instanceof ArrayBuffer)return new Uint8Array(value);
  if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  throw Error('Expected binary payload.');
};
const validHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validId=v=>{if(typeof v!=='string'||! /^[A-Za-z0-9._:-]{1,128}$/.test(v))throw Error('Invalid version/project ID.');return v;};
const budget=v=>{if(!Number.isSafeInteger(v)||v<HEADER||v>MAX_BUNDLE)throw Error('Invalid storage limit.');return v;};
function label(value){if(typeof value!=='string'||!value.trim()||value.length>120||/[\\/\u0000-\u001f\u007f]/.test(value)||value==='.'||value==='..')throw Error('Invalid resource label.');return value;}
async function digest(value){return new Uint8Array(await crypto.subtle.digest('SHA-256',byteView(value)));}
export async function sha256(value){return [...await digest(value)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function checkedProject(value){
  const bytes=byteView(value);
  if(!bytes.length||bytes.length>FILE_LIMIT)throw Error('Project payload exceeds size limit.');
  try{unpackProject(bytes);}catch(error){throw Error('Invalid project payload: '+error.message);}
  return bytes;
}
async function validatePinProject(pin,targetId){
  if(!pin||typeof pin.bundle!=='boolean'||!validHash(pin.sha256))throw Error('Invalid external project pin.');
  const pid=validId(pin.projectId);
  if(pid===targetId)throw Error('External project self-reference.');
  const bytes=byteView(pin.bytes);
  if(!bytes.length||bytes.length>FILE_LIMIT)throw Error('External project pin exceeds size budget.');
  if(await sha256(bytes)!==pin.sha256)throw Error('External project pin checksum mismatch.');
  const projectBytes=pin.bundle?(await readProjectBundle(bytes,{limitBytes:FILE_LIMIT,allowPins:false})).projectBytes:bytes;
  if(unpackProject(checkedProject(projectBytes)).project.id!==pid)throw Error('External project pin identity mismatch.');
  return {projectId:pid,sha256:pin.sha256,bundle:pin.bundle,bytes};
}
export async function createProjectBundle(projectBytes,{assets=[],pins=[],projectId,previousVersion=null,limitBytes=DEFAULT_BUNDLE}={}){
  const project=checkedProject(projectBytes).slice(),limit=budget(limitBytes);
  const actualId=unpackProject(project).project.id,pid=validId(projectId??actualId);
  if(pid!==actualId)throw Error('Project ID identity mismatch.');
  if(previousVersion!==null)validId(previousVersion);
  if(!Array.isArray(assets)||assets.length>MAX_ASSETS||!Array.isArray(pins)||pins.length>MAX_PINS)throw Error('Resource count exceeds limit.');
  let bytesTotal=project.length;
  if(bytesTotal+HEADER>limit)throw Error('Project bundle exceeds storage budget.');
  const unique=new Map();
  // Snapshot all inputs synchronously before the first asynchronous digest.
  // Limit total input copy bytes, including duplicates, to the requested budget.
  let inputSize=project.length;
  const captured=assets.map(entry=>{
    const bytes=byteView(entry.bytes);inputSize+=bytes.length;
    if(inputSize+HEADER>limit)throw Error('Resource input exceeds storage budget.');
    return {bytes:bytes.slice(),label:label(entry.label??'Asset'),sha256:entry.sha256};
  });
  const capturedPins=pins.map(entry=>{
    const bytes=byteView(entry.bytes);inputSize+=bytes.length;
    if(inputSize+HEADER>limit)throw Error('Resource input exceeds storage budget.');
    return {...entry,bytes:bytes.slice()};
  });
  for(const entry of captured){
    const bytes=entry.bytes,name=entry.label;
    if(!bytes.length||bytes.length>limit)throw Error('Resource exceeds storage limit.');
    const hash=await sha256(bytes);
    if(entry.sha256!==undefined&&entry.sha256!==hash)throw Error('Resource hash mismatch.');
    if(unique.has(hash)){
      const current=unique.get(hash);if(!current.labels.includes(name))current.labels.push(name);
    }else{
      bytesTotal+=bytes.length;
      if(bytesTotal+HEADER>limit)throw Error('Project bundle exceeds storage budget.');
      unique.set(hash,{sha256:hash,length:bytes.length,labels:[name],bytes});
    }
  }
  const uniquePins=new Map();
  for(const raw of capturedPins){
    const pin=await validatePinProject(raw,pid);
    const old=uniquePins.get(pin.sha256);
    if(old){if(old.projectId!==pin.projectId||old.bundle!==pin.bundle)throw Error('Conflicting external pin identity.');continue;}
    if(unique.has(pin.sha256))throw Error('Payload cannot be both mesh resource and external project pin.');
    bytesTotal+=pin.bytes.length;if(bytesTotal+HEADER>limit)throw Error('Project bundle exceeds storage budget.');
    uniquePins.set(pin.sha256,pin);
  }
  const manifest={version:uniquePins.size?2:1,projectId:pid,previousVersion,project:{sha256:await sha256(project),length:project.length},
    assets:[...unique.values()].map(({bytes,...row})=>row),...(uniquePins.size?{pins:[...uniquePins.values()].map(({bytes,...row})=>({...row,length:bytes.length}))}:{})};
  const meta=encoder.encode(JSON.stringify(manifest));
  if(meta.length>MAX_MANIFEST||HEADER+meta.length+bytesTotal>limit)throw Error('Manifest or bundle exceeds storage limit.');
  const output=new Uint8Array(HEADER+meta.length+bytesTotal),view=new DataView(output.buffer);
  view.setUint32(0,MAGIC,true);view.setUint32(4,meta.length,true);output.set(await digest(meta),8);
  let offset=HEADER;output.set(meta,offset);offset+=meta.length;output.set(project,offset);offset+=project.length;
  for(const entry of unique.values()){output.set(entry.bytes,offset);offset+=entry.length;}
  for(const pin of uniquePins.values()){output.set(pin.bytes,offset);offset+=pin.bytes.length;}
  return output;
}
export async function readProjectBundle(input,{limitBytes=DEFAULT_BUNDLE,allowPins=true}={}){
  const source=byteView(input),limit=budget(limitBytes);
  if(source.length<HEADER||source.length>limit)throw Error('Invalid bundle length or storage limit.');
  const data=source.slice();
  if(data.length<HEADER||data.length>limit)throw Error('Invalid bundle length or storage limit.');
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength),n=view.getUint32(4,true);
  if(view.getUint32(0,true)!==MAGIC||n<2||n>MAX_MANIFEST||HEADER+n>data.length)throw Error('Invalid manifest length or magic.');
  const meta=data.subarray(HEADER,HEADER+n);
  const expected=data.subarray(8,40),actual=await digest(meta);
  if(actual.some((byte,i)=>byte!==expected[i]))throw Error('Manifest checksum mismatch.');
  let manifest;
  try{manifest=JSON.parse(decoder.decode(meta));}catch{throw Error('Malformed bundle manifest.');}
  if(![1,2].includes(manifest?.version)||!Array.isArray(manifest.assets)||manifest.assets.length>MAX_ASSETS)throw Error('Unsupported or oversized bundle manifest.');
  if(manifest.version===2&&(!allowPins||!Array.isArray(manifest.pins)||!manifest.pins.length||manifest.pins.length>MAX_PINS))throw Error('Recursive or invalid external project pin manifest.');
  if(manifest.version===1&&Object.hasOwn(manifest,'pins'))throw Error('Unexpected external project pin manifest.');
  const projectId=validId(manifest.projectId),previousVersion=manifest.previousVersion===null?null:validId(manifest.previousVersion);
  let offset=HEADER+n;
  const hashes=new Set();
  function extract(row,max){
    if(!validHash(row?.sha256)||!Number.isSafeInteger(row?.length)||row.length<1||row.length>max||offset+row.length>data.length)
      throw Error('Invalid resource length or hash in manifest.');
    const bytes=data.slice(offset,offset+row.length);offset+=row.length;return bytes;
  }
  const projectBytes=extract(manifest.project,FILE_LIMIT);
  if(await sha256(projectBytes)!==manifest.project.sha256)throw Error('Project checksum mismatch.');
  if(unpackProject(checkedProject(projectBytes)).project.id!==projectId)throw Error('Project ID identity mismatch.');
  const assets=[];
  for(const row of manifest.assets){
    if(hashes.has(row.sha256)||!Array.isArray(row.labels)||!row.labels.length||row.labels.length>MAX_ASSETS)throw Error('Invalid or duplicate resource manifest entry.');
    hashes.add(row.sha256);
    const labels=row.labels.map(label),bytes=extract(row,limit);
    if(await sha256(bytes)!==row.sha256)throw Error('Resource checksum mismatch.');
    assets.push({sha256:row.sha256,labels,bytes});
  }
  const pins=[];
  for(const row of manifest.pins??[]){
    if(hashes.has(row.sha256))throw Error('Duplicate external project pin hash.');
    hashes.add(row.sha256);pins.push(await validatePinProject({...row,bytes:extract(row,FILE_LIMIT)},projectId));
  }
  if(offset!==data.length)throw Error('Unexpected trailing bundle data length.');
  return {projectId,previousVersion,projectBytes,projectHash:manifest.project.sha256,assets,pins};
}
export function diffBundle(a,b){
  if(a.projectId!==b.projectId)throw Error('Cannot diff versions of different projects.');
  const old=new Set(a.assets.map(x=>x.sha256)),next=new Set(b.assets.map(x=>x.sha256));
  const oldPins=new Set((a.pins??[]).map(x=>x.sha256)),newPins=new Set((b.pins??[]).map(x=>x.sha256));
  return {projectChanged:a.projectHash!==b.projectHash,addedAssets:[...next].filter(x=>!old.has(x)),removedAssets:[...old].filter(x=>!next.has(x)),...(oldPins.size||newPins.size?{addedPins:[...newPins].filter(x=>!oldPins.has(x)),removedPins:[...oldPins].filter(x=>!newPins.has(x))}:{})};
}
function validateVersion(entry){
  if(!entry||!validHash(entry.sha256)||!Number.isSafeInteger(entry.size)||entry.size<1||!Number.isSafeInteger(entry.time)||entry.time<0)throw Error('Invalid stored version.');
  validId(entry.id);validId(entry.projectId);
  return entry;
}
export function planVersionCommit(entries,entry,{limitBytes=DEFAULT_BUNDLE,maxVersions=12}={}){
  if(!Number.isSafeInteger(limitBytes)||limitBytes<1||limitBytes>MAX_BUNDLE||!Number.isSafeInteger(maxVersions)||maxVersions<1||maxVersions>100)
    throw Error('Invalid history budget.');
  if(!Array.isArray(entries)||entries.length>100)throw Error('Invalid stored history.');
  entries.forEach(validateVersion);validateVersion(entry);
  if(new Set(entries.map(x=>x.id)).size!==entries.length||entries.some(x=>x.id===entry.id))throw Error('Duplicate version ID.');
  if(entry.size>limitBytes)throw Error('Version exceeds history budget.');
  const latest=entries.filter(x=>x.projectId===entry.projectId).at(-1);
  if(latest?.sha256===entry.sha256)return {keep:entries,remove:[],reused:latest};
  const keep=[...entries,entry],remove=[];
  let total=keep.reduce((sum,v)=>sum+v.size,0);
  while(total>limitBytes||keep.length>maxVersions){
    const old=keep.shift();total-=old.size;remove.push(old.id);
  }
  return {keep,remove,reused:null};
}
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('Storage request failed.'));});
const completed=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Storage transaction aborted.'));});
export async function openVersionStore({indexedDB=globalThis.indexedDB,name='sculta-project-versions',limitBytes=DEFAULT_BUNDLE,maxVersions=12}={}){
  if(!indexedDB)throw Error('Version storage unavailable.');
  budget(limitBytes);
  const open=indexedDB.open(name,1);
  open.onupgradeneeded=()=>{const db=open.result;if(!db.objectStoreNames.contains('versions'))db.createObjectStore('versions');};
  const db=await request(open);db.onversionchange=()=>db.close();
  function begin(mode){const tx=db.transaction('versions',mode),done=completed(tx);
    // Prevent an early abort producing an unhandled rejection while request awaits.
    done.catch(()=>{});return {tx,done,store:tx.objectStore('versions')};}
  async function list(projectId){
    const {done,store}=begin('readonly'),rows=await request(store.get('index'))??[];await done;
    return structuredClone(projectId?rows.filter(x=>x.projectId===projectId):rows);
  }
  async function save(projectBytes,{projectId,assets,pins,previousVersion=null,description='Revision',expectedHead,stillCurrent=()=>true,signal}={}){
    const raw=checkedProject(projectBytes),pid=projectId??unpackProject(raw).project.id;
    const packageBytes=await createProjectBundle(raw,{assets,pins,projectId:pid,previousVersion,limitBytes});
    const entry={id:crypto.randomUUID(),projectId:validId(pid),sha256:await sha256(packageBytes),size:packageBytes.length,time:Date.now(),description:label(description),previousVersion};
    if(signal?.aborted||!stillCurrent())throw Error('Project changed or version save cancelled.');
    const {tx,done,store}=begin('readwrite'),abort=()=>{try{tx.abort();}catch{}};
    signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    try{
      const history=await request(store.get('index'))??[];
      if(signal?.aborted||!stillCurrent())throw Error('Project changed or version save cancelled.');
      const head=history.filter(x=>x.projectId===pid).at(-1)?.id??null;
      if(expectedHead!==undefined&&head!==expectedHead)throw Error('Version conflict: project history changed.');
      const plan=planVersionCommit(history,entry,{limitBytes,maxVersions});
      if(plan.reused){await done;return structuredClone(plan.reused);}
      store.add(packageBytes,entry.id);
      for(const key of plan.remove)store.delete(key);
      store.put(plan.keep,'index');await done;return structuredClone(entry);
    }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}finally{signal?.removeEventListener('abort',abort);}
  }
  async function read(id){
    validId(id);const {done,store}=begin('readonly');
    const [rows,bytes]=await Promise.all([request(store.get('index')),request(store.get(id))]);await done;
    const entry=rows?.find(x=>x.id===id);
    if(!entry||!bytes)throw Error('Version missing.');
    if(await sha256(bytes)!==entry.sha256)throw Error('Stored version checksum mismatch.');
    const bundle=await readProjectBundle(bytes,{limitBytes});
    if(bundle.projectId!==entry.projectId)throw Error('Stored version identity mismatch.');
    return {entry:structuredClone(entry),...bundle};
  }
  async function remove(id){
    const {tx,done,store}=begin('readwrite');
    try{const index=await request(store.get('index'))??[];
      if(!index.some(x=>x.id===id)){await done;return false;}
      store.delete(id);store.put(index.filter(x=>x.id!==id),'index');await done;return true;
    }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
  }
  return {list,save,read,remove,close:()=>db.close()};
}

// Literal mesh references only; no evaluation of the script or remote lookup.
export function scriptSourceNames(script){
 if(typeof script!=='string'||script.length>1_000_000)throw Error('Invalid source script.');
 const token=/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|#[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z_0-9]*|[^\s]/g;
 let state=0;const names=new Set();
 for(const match of script.matchAll(token)){
  const value=match[0];if(value.startsWith('//')||value.startsWith('/*')||value.startsWith('#'))continue;
  if(state===2&&value.startsWith('"')){
   try{const name=JSON.parse(value);if(validSourceName(name))names.add(name);}catch{}
   state=0;continue;
  }
  if(value==='load'){state=1;continue;}
  if(state===1&&value==='('){state=2;continue;}
  state=0;
 }
 return [...names];
}
function validSourceName(name){
 return typeof name==='string'&&name.length<=120&&/^[A-Za-z0-9_ .-]+\.(glb|obj|stl)$/i.test(name)&&!name.startsWith('.')&&!name.includes('..');
}
export async function linkedAssetStatus(link,read){
 if(!link||!validSourceName(link.label)||!validHash(link.sha256)||!Number.isSafeInteger(link.byteLength)||link.byteLength<1)throw Error('Invalid asset link.');
 const value=await read(link.label);
 if(!value)return 'missing';
 const bytes=byteView(value);
 return bytes.length===link.byteLength&&await sha256(bytes)===link.sha256?'available':'mismatch';
}
function assertSourceName(name){if(!validSourceName(name))throw Error('Invalid bundled mesh resource name.');return name;}
export async function planSourceInstall(assets,read){
 if(!Array.isArray(assets)||assets.length>MAX_ASSETS)throw Error('Too many mesh resources.');
 const pending=[],names=new Map(),folded=new Map();
 for(const {sha256:hash,labels,bytes} of assets){
  if(!validHash(hash)||await sha256(bytes)!==hash||!Array.isArray(labels)||!labels.length)throw Error('Invalid mesh resource checksum.');
  for(const name of labels){
   assertSourceName(name);
   const key=name.toLowerCase();
   if(folded.has(key)&&folded.get(key)!==name)throw Error('Case-variant source name conflict: '+name);
   folded.set(key,name);
   if(names.has(name)&&names.get(name)!==hash)throw Error('Conflicting names in bundle: '+name);
   if(names.has(name))continue;names.set(name,hash);
   const existing=await read(name);
   if(existing&&await sha256(existing)!==hash)throw Error('Local resource conflict: '+name+'. Rename or remove the conflicting source first.');
   if(!existing)pending.push({name,bytes:byteView(bytes).slice(),sha256:hash});
  }
 }
 return pending;
}
export async function openSourceStore(indexedDB=globalThis.indexedDB){
 if(!indexedDB)throw Error('Source storage unavailable.');
 // Same existing mesh store as the regular import workflow. No new database.
 const open=indexedDB.open('sculta-mobile-assets',2);
 open.onupgradeneeded=()=>{
  const db=open.result;
  if(!db.objectStoreNames.contains('meshes'))db.createObjectStore('meshes');
  if(!db.objectStoreNames.contains('checkpoints'))db.createObjectStore('checkpoints');
 };
 const db=await request(open);db.onversionchange=()=>db.close();
 async function get(name){
  assertSourceName(name);
  const tx=db.transaction('meshes','readonly'),done=completed(tx);done.catch(()=>{});
  const value=await request(tx.objectStore('meshes').get(name));await done;
  return value?byteView(value):undefined;
 }
 async function names(){
  const tx=db.transaction('meshes','readonly'),done=completed(tx);done.catch(()=>{});
  const keys=await request(tx.objectStore('meshes').getAllKeys());await done;
  return keys.filter(validSourceName);
 }
 async function install(assets,validate=()=>{}){
  const plan=await planSourceInstall(assets,get);
  for(const entry of plan)await validate(entry.name,entry.bytes);
  if(!plan.length)return [];
  const tx=db.transaction('meshes','readwrite'),done=completed(tx);done.catch(()=>{});
  try{
   const store=tx.objectStore('meshes');
   // Check case-folded names inside the same transaction. Legacy exact-name
   // references can be read; a new ambiguous name is never installed.
   const keys=new Set((await request(store.getAllKeys())).map(key=>String(key).toLowerCase()));
   for(const {name} of plan){if(keys.has(name.toLowerCase()))throw Error('Local resource conflict: '+name);keys.add(name.toLowerCase());}
   for(const {name,bytes} of plan)store.add(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),name);
   await done;return plan;
  }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw Error('Source import transaction failed: '+error.message);}
 }
 async function rollback(entries){
  if(!entries.length)return;
  const tx=db.transaction('meshes','readwrite'),done=completed(tx);done.catch(()=>{});
  try{
   const store=tx.objectStore('meshes');
   for(const {name,bytes} of entries){
    const value=await request(store.get(name)),existing=value&&byteView(value);
    // Only remove this transaction's exact newly inserted content. Another
    // tab's replacement is never deleted; byte comparison is synchronous in tx.
    if(existing&&existing.length===bytes.length&&existing.every((b,i)=>b===bytes[i]))store.delete(name);
   }
   await done;
  }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
 }
 return {get,names,install,rollback,close:()=>db.close()};
}
