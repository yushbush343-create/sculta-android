// Local authoritative synchronization reference. No network, account service or cloud
// deployment is implied. Transport authenticates tokens before handing operations here.
import {SceneGraph} from './gap16-scene.mjs';
import {sha256} from './gap16-storage.mjs';
const MAX_GEOMETRY_BYTES=2*1024*1024,MAX_GEOMETRY_STORE=16*1024*1024,MAX_GEOMETRY_PENDING=16;
const MAX_OPS=2048,MAX_ACTORS=32,MAX_CHANGES=128,MAX_PENDING=128;
const ALLOWED=new Set(['name','collection','tags','links','visible','locked','parentId','geometryHash']);
function id(v){if(typeof v!=='string'||! /^[A-Za-z0-9._:-]{1,128}$/.test(v)||['__proto__','prototype','constructor'].includes(v))throw Error('Invalid operation or actor ID.');return v;}
function checkRevision(value,revision){
  if(!Number.isSafeInteger(value)||value<0||value>revision)throw Error('Invalid base revision.');
}
function own(o,k){return Object.hasOwn(o,k);}
function sanitizeUpdates(updates){
  if(!Array.isArray(updates)||!updates.length||updates.length>MAX_CHANGES)throw Error('Invalid operation edits.');
  const seen=new Set();
  return updates.map(value=>{
    const nodeId=id(value?.id),changes=value?.changes;
    if(seen.has(nodeId)||!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('Invalid operation edit.');
    seen.add(nodeId);
    const keys=Object.keys(changes);
    if(!keys.length||keys.some(k=>!ALLOWED.has(k)))throw Error('Unsupported operation field.');
    if(own(changes,'geometryHash')&&! /^[a-f0-9]{64}$/.test(changes.geometryHash??''))throw Error('Invalid mesh content hash.');
    if(JSON.stringify(changes).length>16000)throw Error('Operation payload exceeds limit.');
    return {id:nodeId,changes:structuredClone(changes)};
  });
}
const operationFingerprint=operation=>JSON.stringify(operation);
export function createSyncSession(nodes,{now=()=>Date.now(),leaseMs=30_000,ownerId='owner',requireGeometryPayload=false,ownerCapability=crypto.randomUUID()}={}){
  if(!Number.isSafeInteger(leaseMs)||leaseMs<100||leaseMs>5*60*1000)throw Error('Invalid mesh lease duration.');
  let graph=new SceneGraph(nodes,{historyBytes:0}),revision=0,floor=0;
  const owners=new Map(),opLog=new Map(),fields=new Map(),meshes=new Map(),leases=new Map(),presence=new Map(),publishedPayloads=new Map(),pendingPayloads=new Map();
  let payloadBytes=0;
  const ownerToken=id(ownerCapability);owners.set(ownerToken,{id:id(ownerId),role:'owner'});
  function actor(token,role){
    const identity=owners.get(token);
    if(!identity||(role==='owner'&&identity.role!=='owner')||(role==='editor'&&identity.role==='viewer'))throw Error('Permission denied.');
    return identity;
  }
  function grant(token,actorId,role,capability=crypto.randomUUID()){
    actor(token,'owner');id(actorId);
    if(!['viewer','editor'].includes(role)||owners.size>=MAX_ACTORS||[...owners.values()].some(a=>a.id===actorId))throw Error('Invalid actor grant.');
    const key=id(capability);if(owners.has(key))throw Error('Duplicate actor grant.');owners.set(key,{id:actorId,role});return key;
  }
  function revoke(token,target){
    actor(token,'owner');if(target===ownerToken)throw Error('Cannot revoke project owner.');
    const old=owners.get(target);owners.delete(target);if(old)presence.delete(old.id);
    for(const [node,row] of leases)if(row.owner===target)leases.delete(node);
    prunePending();
  }
  function snapshot(token){actor(token);return {revision,nodes:graph.snapshot(),geometry:[...meshes]};}
  function acquireMeshLease(token,nodeId){
    actor(token,'editor');id(nodeId);if(!graph.get(nodeId))throw Error('Unknown mesh.');
    const current=leases.get(nodeId),time=now();
    if(current&&current.expires>time&&current.owner!==token)throw Error('Mesh locked by another editor.');
    const key=crypto.randomUUID();leases.set(nodeId,{owner:token,key,expires:time+leaseMs});return key;
  }
  function requireLease(token,nodeId,key){
    actor(token,'editor');id(nodeId);
    const current=leases.get(nodeId);
    if(!current||current.owner!==token||current.key!==key||current.expires<=now())throw Error('Valid mesh edit lease required.');
    return current;
  }
  function prunePending(){
    for(const [node,pending] of pendingPayloads){
      const lease=leases.get(node);
      if(!lease||lease.key!==pending.key||lease.expires<=now()){pendingPayloads.delete(node);payloadBytes-=pending.bytes.length;}
    }
  }
  async function uploadGeometry(token,nodeId,key,hash,input){
    requireLease(token,nodeId,key);
    if(!/^[a-f0-9]{64}$/.test(hash??'')||!(input instanceof Uint8Array)||!input.length||input.length>MAX_GEOMETRY_BYTES)throw Error('Invalid geometry payload size or hash.');
    const bytes=input.slice();
    if(await sha256(bytes)!==hash)throw Error('Geometry payload hash mismatch.');
    // SHA executes asynchronously; check permission, lease and memory again before publication.
    requireLease(token,nodeId,key);prunePending();
    const old=pendingPayloads.get(nodeId);
    if((!old&&pendingPayloads.size>=MAX_GEOMETRY_PENDING)||payloadBytes-(old?.bytes.length??0)+bytes.length>MAX_GEOMETRY_STORE)throw Error('Geometry payload storage budget exceeded.');
    pendingPayloads.set(nodeId,{key,hash,bytes});payloadBytes+=bytes.length-(old?.bytes.length??0);
    return {hash,byteLength:bytes.length};
  }
  function readGeometry(token,nodeId,hash){
    actor(token);id(nodeId);
    const row=publishedPayloads.get(nodeId);
    if(!row||row.hash!==hash)throw Error('Geometry payload not published or superseded. Refresh.');
    return row.bytes.slice();
  }
  function releaseMeshLease(token,nodeId,key){
    actor(token,'editor');
    const current=leases.get(nodeId);if(current?.owner!==token||current.key!==key)throw Error('Permission denied: invalid lease.');
    leases.delete(nodeId);prunePending();
  }
  function setPresence(token,value){
    const a=actor(token);
    if(value===null){presence.delete(a.id);return;}
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||!own(value,'selected')||(value.selected!==null&&!graph.get(value.selected)))throw Error('Invalid selection presence.');
    presence.set(a.id,{actorId:a.id,selected:value.selected,time:now()});
  }
  function listPresence(token){
    actor(token);const t=now();return [...presence.values()].filter(v=>v.time+leaseMs>t).map(v=>({...v}));
  }
  function apply(token,input){
    const a=actor(token,'editor'),opId=id(input?.id);
    checkRevision(input.baseRevision,revision);
    const updates=sanitizeUpdates(input.updates),predecessors=input.predecessors??[];
    if(!Array.isArray(predecessors)||predecessors.length>MAX_PENDING||new Set(predecessors.map(id)).size!==predecessors.length)throw Error('Invalid operation predecessors.');
    const operation={id:opId,baseRevision:input.baseRevision,updates,lease:input.lease??{},predecessors};
    if(JSON.stringify(operation.lease).length>20000||!operation.lease||typeof operation.lease!=='object'||Array.isArray(operation.lease))throw Error('Invalid mesh lease map.');
    const key=token+':'+opId,fp=operationFingerprint(operation),prior=opLog.get(key);
    if(prior){if(prior.fingerprint!==fp)throw Error('Operation ID reused with different content.');return {...prior.result};}
    if(operation.baseRevision<floor)throw Error('Revision expired; reconciliation required.');
    const predecessorRevisions=new Set(predecessors.map(op=>opLog.get(token+':'+op)?.result.revision).filter(Number.isSafeInteger));
    prunePending();
    const edits=[],affected=[],nextMeshes=new Map(meshes),payloads=[];
    for(const update of updates){
      const node=graph.get(update.id);if(!node)throw Error('Unknown operation target.');
      const changes={...update.changes};
      for(const field of Object.keys(changes)){
        const fieldKey=update.id+'\u0000'+field;
        const lastChanged=fields.get(fieldKey)??0;
        if(lastChanged>operation.baseRevision&&!predecessorRevisions.has(lastChanged))throw Error('Conflict on '+update.id+'.'+field+'. Refresh and resolve.');
        affected.push(fieldKey);
      }
      if(own(changes,'geometryHash')){
        const lease=leases.get(update.id);
        if(!lease||lease.owner!==token||lease.key!==operation.lease[update.id]||lease.expires<=now())throw Error('Valid mesh edit lease required.');
        const pending=pendingPayloads.get(update.id);
        const old=publishedPayloads.get(update.id);
        if(requireGeometryPayload&&pending?.hash!==changes.geometryHash&&old?.hash!==changes.geometryHash)throw Error('Verified mesh payload required before publication.');
        if(pending?.hash===changes.geometryHash)payloads.push([update.id,pending]);
        nextMeshes.set(update.id,changes.geometryHash);delete changes.geometryHash;
      }
      if(Object.keys(changes).length)edits.push({id:update.id,changes});
    }
    // Graph validates all dependencies and updates before any authoritative publication.
    const candidate=new SceneGraph(graph.snapshot(),{historyBytes:0});candidate.edit(edits);
    graph=candidate;for(const [node,hash] of nextMeshes)meshes.set(node,hash);
    for(const [node,pending] of payloads){
      const old=publishedPayloads.get(node);if(old)payloadBytes-=old.bytes.length;
      publishedPayloads.set(node,pending);pendingPayloads.delete(node);
    }
    revision++;
    for(const field of affected)fields.set(field,revision);
    const result={revision,actor:a.id,operationId:opId};
    opLog.set(key,{fingerprint:fp,result});
    if(opLog.size>MAX_OPS){
      const oldest=opLog.keys().next().value;floor=Math.max(floor,opLog.get(oldest).result.revision);opLog.delete(oldest);
      for(const [field,changed] of fields)if(changed<=floor)fields.delete(field);
    }
    return {...result};
  }
  return {ownerToken,server:{grant,revoke,snapshot,apply,acquireMeshLease,releaseMeshLease,setPresence,listPresence,uploadGeometry,readGeometry}};
}
export class SyncClient {
  #pending=[];#snapshot;#acknowledged=[]; // own accepted operations newer than the snapshot revision
  constructor(snapshot,queue=[]){this.reconcile(snapshot);
    if(!Array.isArray(queue)||queue.length>MAX_PENDING)throw Error('Invalid offline queue.');
    this.#pending=queue.map(op=>({id:id(op.id),baseRevision:op.baseRevision,updates:sanitizeUpdates(op.updates),...(op.lease?{lease:structuredClone(op.lease)}:{}),predecessors:(op.predecessors??[]).map(id)}));
    for(const op of this.#pending)checkRevision(op.baseRevision,this.#snapshot.revision);
    const waiting=new Set(this.#pending.map(op=>op.id));
    this.#acknowledged=[...new Set(this.#pending.flatMap(op=>op.predecessors))].filter(op=>!waiting.has(op));
  }
  get localSnapshot(){
    const g=new SceneGraph(this.#snapshot.nodes,{historyBytes:0}),geometry=new Map(this.#snapshot.geometry);
    for(const op of this.#pending){
      const updates=op.updates.map(({id,changes})=>{
        const c={...changes};if(own(c,'geometryHash')){geometry.set(id,c.geometryHash);delete c.geometryHash;}
        return {id,changes:c};
      });
      g.edit(updates);
    }
    return {revision:this.#snapshot.revision,nodes:g.snapshot(),geometry:[...geometry]};
  }
  enqueue(updates,lease){
    if(this.#pending.length>=MAX_PENDING)throw Error('Offline operation queue full.');
    const op={id:crypto.randomUUID(),baseRevision:this.#snapshot.revision,updates:sanitizeUpdates(updates),predecessors:[...this.#acknowledged,...this.#pending.map(op=>op.id)].slice(-MAX_PENDING),...(lease?{lease:structuredClone(lease)}:{})};
    this.#pending.push(op);
    try{this.localSnapshot;}catch(error){this.#pending.pop();throw error;}
    return op.id;
  }
  #acknowledge(op,result){
    if(!result||!Number.isSafeInteger(result.revision)||result.operationId!==op.id)throw Error('Invalid synchronization acknowledgement.');
    // A repeated request may return a revision that a newer snapshot already contains.
    if(result.revision>this.#snapshot.revision){
      const g=new SceneGraph(this.#snapshot.nodes,{historyBytes:0}),geometry=new Map(this.#snapshot.geometry);
      g.edit(op.updates.map(({id,changes})=>{
        const c={...changes};if(own(c,'geometryHash')){geometry.set(id,c.geometryHash);delete c.geometryHash;}
        return {id,changes:c};
      }));
      // Advance only when nothing from another writer lies between; otherwise a later edit would hide the conflict.
      const seen=result.revision===this.#snapshot.revision+1;
      this.#snapshot={revision:seen?result.revision:this.#snapshot.revision,nodes:g.snapshot(),geometry:[...geometry]};
      if(!seen)this.#acknowledged.push(op.id);
    }
    this.#pending.shift();
  }
  flush(send){
    const accepted=[];
    // Preserve original base revision. The server tolerates changes only from explicitly
    // named predecessor operations, not a remote writer between acknowledgements.
    while(this.#pending.length){
      const op=this.#pending[0];
      try{this.#acknowledge(op,send(structuredClone(op)));accepted.push(op.id);}
      catch(error){return {accepted,remaining:this.#pending.length,error:error.message};}
    }
    return {accepted,remaining:0};
  }
  async flushAsync(send){
    const accepted=[];
    while(this.#pending.length){
      const op=this.#pending[0];
      try{this.#acknowledge(op,await send(structuredClone(op)));accepted.push(op.id);}
      catch(error){return {accepted,remaining:this.#pending.length,error:error.message};}
    }
    return {accepted,remaining:0};
  }
  reconcile(snapshot){
    if(!snapshot||!Number.isSafeInteger(snapshot.revision)||snapshot.revision<0||!Array.isArray(snapshot.geometry))throw Error('Invalid synchronization snapshot.');
    if(this.#snapshot&&snapshot.revision<this.#snapshot.revision)throw Error('Stale synchronization snapshot.');
    const graph=new SceneGraph(snapshot.nodes,{historyBytes:0});
    const geometry=snapshot.geometry.map(([node,hash])=>{
      if(!graph.get(node)||! /^[a-f0-9]{64}$/.test(hash))throw Error('Invalid geometry reference.');return [id(node),hash];
    });
    this.#snapshot={revision:snapshot.revision,nodes:graph.snapshot(),geometry};this.#acknowledged=[];
  }
  exportQueue(){return structuredClone(this.#pending);}
  exportBase(){return structuredClone(this.#snapshot);}
  discardOperation(id){const old=this.#pending.length;this.#pending=this.#pending.filter(op=>op.id!==id);return old!==this.#pending.length;}
}

// Explicit same-origin, in-memory transport. BroadcastChannel is NOT a security
// boundary between hostile same-origin scripts; do not expose this as a cloud service.
const LOCAL_METHODS=['snapshot','apply','acquireMeshLease','releaseMeshLease','setPresence','listPresence','uploadGeometry','readGeometry'];
export function hostLocalSync(server,{Broadcast=globalThis.BroadcastChannel}={}){
 if(!Broadcast)throw Error('Same-origin messaging unavailable.');
 const channel='sculta-sync-'+crypto.randomUUID(),bus=new Broadcast(channel);
 let closed=false;
 bus.onmessage=async event=>{
  const data=event.data;
  if(closed||data?.kind!=='request'||typeof data.requestId!=='string'||!LOCAL_METHODS.includes(data.method)||!Array.isArray(data.args)||data.args.length>4)return;
  let response;
  try{response={ok:true,value:await server[data.method](data.token,...data.args)};}
  catch(error){response={ok:false,error:error.message};}
  if(!closed)bus.postMessage({kind:'response',requestId:data.requestId,...response});
 };
 return {channel,close(){closed=true;bus.close();}};
}
export function connectLocalSync(channel,token,{Broadcast=globalThis.BroadcastChannel,timeoutMs=5000}={}){
 if(!Broadcast||typeof channel!=='string'||!/^sculta-sync-[0-9a-f-]{36}$/.test(channel)||typeof token!=='string'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>30000)
  throw Error('Invalid local synchronization session.');
 const bus=new Broadcast(channel),pending=new Map();let closed=false;
 bus.onmessage=event=>{
  const data=event.data;if(data?.kind!=='response')return;
  const item=pending.get(data.requestId);if(!item)return;
  pending.delete(data.requestId);clearTimeout(item.timer);
  if(data.ok===true)item.resolve(data.value);else item.reject(Error(String(data.error??'Synchronization failed.')));
 };
 function send(method,args){
  if(closed||pending.size>=32)return Promise.reject(Error('Local connection closed or busy.'));
  return new Promise((resolve,reject)=>{
   const requestId=crypto.randomUUID(),timer=setTimeout(()=>{pending.delete(requestId);reject(Error('Local synchronization timeout.'));},timeoutMs);
   pending.set(requestId,{resolve,reject,timer});
   try{bus.postMessage({kind:'request',requestId,token,method,args});}
   catch(error){clearTimeout(timer);pending.delete(requestId);reject(error);}
  });
 }
 return Object.assign(Object.fromEntries(LOCAL_METHODS.map(method=>[method,(...args)=>send(method,args)])),{close(){
  closed=true;bus.close();
  for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error('Local connection closed.'));}pending.clear();
 }});
}
