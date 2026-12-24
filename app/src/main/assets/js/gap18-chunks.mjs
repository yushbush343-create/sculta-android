// Transactional, versioned, position-only backing store. The editor retains the
// authoritative geometry; this adapter is suitable for streamed/static inputs
// and does not silently discard topology, UVs, skin or morph data.
const abort=signal=>{if(signal?.aborted)throw new DOMException('Operation aborted.','AbortError');};
const idCheck=id=>{if(typeof id!=='string'||id.length<1||id.length>128)throw TypeError('Invalid mesh id.');};
function validatePositions(values){
  if(!(values instanceof Float32Array)||!values.length||values.length%3||!values.every(Number.isFinite))throw TypeError('Position triplets must be finite Float32 values.');
}
const clone=m=>m&&{...m};
const matches=(actual,expected)=>actual?.version===expected?.version&&actual?.storage===expected?.storage;
const expectedMatches=(actual,expected)=>typeof expected==='number'?(actual?.version??0)===expected:matches(actual,expected);
// Private cache IDs are capability tokens (random IDs owned by a single job).
// Expired leases cannot be renewed or published: a paused old writer is fenced
// even if reclamation has not run yet. Permanent geometry has no expiry.
const leaseError=()=>Error('Geometry storage lease expired or missing.');
const expired=(record,now)=>record?.expires!==undefined&&record.expires<=now;
function leaseConfig(target,{clock=()=>Date.now(),leaseMs=5*60*1000}={}){
  if(typeof clock!=='function'||!Number.isSafeInteger(leaseMs)||leaseMs<1||leaseMs>86400000)throw RangeError('Invalid geometry lease settings.');
  target.clock=clock;target.leaseMs=leaseMs;
}
function renew(record,now,leaseMs){if(expired(record,now))throw leaseError();return record?.expires===undefined?record:{...record,expires:now+leaseMs};}
export class MemoryChunkBackend {
  constructor(options){leaseConfig(this,options);this.manifests=new Map();this.chunks=new Map();this.stages=new Map();this.journals=new Map();}
  async manifest(id){const prior=this.manifests.get(id),next=renew(prior,this.clock(),this.leaseMs);if(next!==prior)this.manifests.set(id,next);return clone(next);}
  async read(id,index,version){
    const prior=this.manifests.get(id),next=renew(prior,this.clock(),this.leaseMs);
    if(typeof version==='number'?prior?.version!==version:!matches(prior,version))throw Error('Geometry version conflict.');
    if(next!==prior)this.manifests.set(id,next);return this.chunks.get(id)?.get(index)?.slice();
  }
  async commit(id,expected,manifest,updates){
    const previous=this.manifests.get(id),now=this.clock();if(expired(previous,now))throw leaseError();
    if(!expectedMatches(previous,expected))throw Error('Geometry version conflict.');
    const original=this.chunks.get(id)??new Map(),next=new Map(original);
    for(const i of next.keys())if(i>=manifest.count)next.delete(i);
    for(const [i,p] of updates)next.set(i,p.slice());
    this.chunks.set(id,next);this.manifests.set(id,{...manifest,...(previous?.expires===undefined?{}:{expires:now+this.leaseMs})});
  }
  async beginStage(id,count){
    if(this.journals.has(id)||this.stages.has(id))throw Error('Geometry stage already exists.');
    this.journals.set(id,{count,written:0,expires:this.clock()+this.leaseMs});this.stages.set(id,new Map());
  }
  async stage(id,index,positions){
    const journal=this.journals.get(id),now=this.clock();if(!journal||expired(journal,now))throw leaseError();
    if(index!==journal.written||index>=journal.count)throw Error('Invalid geometry stage sequence.');
    this.stages.get(id).set(index,positions.slice());this.journals.set(id,{...journal,written:index+1,expires:now+this.leaseMs});
  }
  async publishStage(id,expected,manifest,stageId){
    const journal=this.journals.get(stageId),previous=this.manifests.get(id),now=this.clock();
    if(!journal||expired(journal,now)||expired(previous,now))throw leaseError();
    if(!expectedMatches(previous,expected))throw Error('Geometry version conflict.');
    const stage=this.stages.get(stageId);if(journal.count!==manifest.count||journal.written!==manifest.count||stage?.size!==manifest.count)throw Error('Incomplete geometry stage.');
    const {temporary,...meta}=manifest;
    const published={...meta,storage:stageId,...(temporary?{expires:now+this.leaseMs}:{})};
    this.chunks.set(id,stage);this.manifests.set(id,published);this.stages.delete(stageId);this.journals.delete(stageId);return clone(published);
  }
  async discardStage(id){this.stages.delete(id);this.journals.delete(id);}
  async reclaimExpired(){const now=this.clock(),result={stages:0,temporaries:0,pages:0};
    for(const [id,m] of this.journals)if(expired(m,now)){result.stages++;result.pages+=m.written;await this.discardStage(id);}
    for(const [id,m] of this.manifests)if(expired(m,now)){result.temporaries++;result.pages+=m.count;this.manifests.delete(id);this.chunks.delete(id);}
    return result;
  }
  async remove(id,expected){
    if((this.manifests.get(id)?.version??0)!==expected)throw Error('Geometry version conflict.');
    this.manifests.delete(id);this.chunks.delete(id);
  }
}
const storageKey=(id,manifest,index)=>manifest?.storage?['stage',manifest.storage,index]:[id,index];
function request(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function completion(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('Storage transaction aborted.'));tx.onerror=()=>reject(tx.error??Error('Storage transaction failed.'));});}
export class IndexedChunkBackend {
  constructor(indexedDB=globalThis.indexedDB,name='sculta-gap18-geometry',options){
    if(!indexedDB)throw Error('IndexedDB unavailable.');leaseConfig(this,options);this.ready=new Promise((resolve,reject)=>{
      const open=indexedDB.open(name,2);let blocked=false;
      open.onupgradeneeded=()=>{const db=open.result;if(!db.objectStoreNames.contains('manifest'))db.createObjectStore('manifest');if(!db.objectStoreNames.contains('chunks'))db.createObjectStore('chunks');if(!db.objectStoreNames.contains('journal'))db.createObjectStore('journal');};
      open.onsuccess=()=>{if(blocked){open.result.close();return;}open.result.onversionchange=()=>open.result.close();resolve(open.result);};open.onerror=()=>reject(open.error);open.onblocked=()=>{blocked=true;reject(Error('Geometry cache database blocked.'));};
    });
  }
  async manifest(id){const db=await this.ready,tx=db.transaction('manifest','readwrite'),m=tx.objectStore('manifest');
    const prior=await request(m.get(id)),next=renew(prior,this.clock(),this.leaseMs);if(next!==prior)await request(m.put(next,id));return next;
  }
  async read(id,index,version){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),manifests=tx.objectStore('manifest');
    const m=await request(manifests.get(id));if(typeof version==='number'?m?.version!==version:!matches(m,version))throw Error('Geometry version conflict.');
    const next=renew(m,this.clock(),this.leaseMs);if(next!==m)await request(manifests.put(next,id));
    return request(tx.objectStore('chunks').get(storageKey(id,m,index)));
  }
  async commit(id,expected,manifest,updates){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),done=completion(tx);
    const manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks'),previous=manifests.get(id);let failure;
    previous.onsuccess=()=>{
      const now=this.clock();if(expired(previous.result,now)){failure=leaseError();tx.abort();return;}
      if(!expectedMatches(previous.result,expected)){failure=Error('Geometry version conflict.');tx.abort();return;}
      if(previous.result&&previous.result.count!==manifest.count)for(let i=manifest.count;i<previous.result.count;i++)chunks.delete(storageKey(id,previous.result,i));
      for(const [i,p] of updates)chunks.put(p,storageKey(id,manifest,i));
      manifests.put({...manifest,...(manifest.expires===undefined?{}:{expires:now+this.leaseMs})},id);
    };
    try{await done;}catch(e){throw failure??e;}
  }
  async beginStage(id,count){
    const db=await this.ready,tx=db.transaction('journal','readwrite'),done=completion(tx);
    tx.objectStore('journal').add({count,written:0,expires:this.clock()+this.leaseMs},id);await done;
  }
  async stage(id,index,positions){
    const db=await this.ready,tx=db.transaction(['chunks','journal'],'readwrite'),done=completion(tx),journal=tx.objectStore('journal'),get=journal.get(id);let failure;
    get.onsuccess=()=>{
      const prior=get.result,now=this.clock();if(!prior||expired(prior,now)){failure=leaseError();tx.abort();return;}
      if(index!==prior.written||index>=prior.count){failure=Error('Invalid geometry stage sequence.');tx.abort();return;}
      tx.objectStore('chunks').put(positions,['stage',id,index]);journal.put({...prior,written:index+1,expires:now+this.leaseMs},id);
    };
    try{await done;}catch(e){throw failure??e;}
  }
  async publishStage(id,expected,manifest,stageId){
    const db=await this.ready,tx=db.transaction(['manifest','chunks','journal'],'readwrite'),done=completion(tx);
    const manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks'),journals=tx.objectStore('journal'),prior=manifests.get(id),journal=journals.get(stageId);let failure,published;
    // Requests complete in queue order inside this one transaction. The journal
    // also proves every contiguous page write reached a committed transaction.
    journal.onsuccess=()=>{
      const j=journal.result,now=this.clock();if(!j||expired(j,now)||expired(prior.result,now)){failure=leaseError();tx.abort();return;}
      if(!expectedMatches(prior.result,expected)){failure=Error('Geometry version conflict.');tx.abort();return;}
      if(j.count!==manifest.count||j.written!==manifest.count){failure=Error('Incomplete geometry stage.');tx.abort();return;}
      for(let i=0;i<(prior.result?.count??0);i++)chunks.delete(storageKey(id,prior.result,i));
      const {temporary,...meta}=manifest;published={...meta,storage:stageId,...(temporary?{expires:now+this.leaseMs}:{})};manifests.put(published,id);journals.delete(stageId);
    };
    try{await done;}catch(e){throw failure??e;}return published;
  }
  async discardStage(id){
    const db=await this.ready,tx=db.transaction(['chunks','journal'],'readwrite'),done=completion(tx),chunks=tx.objectStore('chunks'),journals=tx.objectStore('journal'),get=journals.get(id);
    get.onsuccess=()=>{if(!get.result)return;for(let i=0;i<get.result.written;i++)chunks.delete(['stage',id,i]);journals.delete(id);};await done;
  }
  async reclaimExpired(){
    const db=await this.ready,tx=db.transaction(['manifest','chunks','journal'],'readwrite'),done=completion(tx),chunks=tx.objectStore('chunks'),now=this.clock(),result={stages:0,temporaries:0,pages:0};
    const journals=tx.objectStore('journal').openCursor(),manifests=tx.objectStore('manifest').openCursor();
    // Cursor scans metadata only. Never hydrate page buffers or infer expiry from
    // key names: committed permanent geometry and old v1 rows are protected.
    journals.onsuccess=()=>{const c=journals.result;if(!c)return;const j=c.value;if(expired(j,now)){for(let i=0;i<j.written;i++)chunks.delete(['stage',c.key,i]);result.stages++;result.pages+=j.written;c.delete();}c.continue();};
    manifests.onsuccess=()=>{const c=manifests.result;if(!c)return;const m=c.value;if(expired(m,now)){for(let i=0;i<m.count;i++)chunks.delete(storageKey(c.key,m,i));result.temporaries++;result.pages+=m.count;c.delete();}c.continue();};
    await done;return result;
  }
  async remove(id,expected){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),done=completion(tx),manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks');
    const previous=manifests.get(id);let conflict=false;
    previous.onsuccess=()=>{if(!expectedMatches(previous.result,expected)){conflict=true;tx.abort();return;}
      for(let i=0;i<(previous.result?.count??0);i++)chunks.delete(storageKey(id,previous.result,i));manifests.delete(id);};
    try{await done;}catch(e){if(conflict)throw Error('Geometry version conflict.');throw e;}
  }
  async close(){(await this.ready).close();}
}
export class ChunkGeometryStore {
  constructor(backend,{chunkVertices=16384,cacheBytes=4*1024*1024,maxBytes=64*1024*1024}={}){
    if(!backend||!Number.isSafeInteger(chunkVertices)||chunkVertices<1||chunkVertices>262144||!Number.isSafeInteger(cacheBytes)||cacheBytes<0||!Number.isSafeInteger(maxBytes)||maxBytes<12||maxBytes>256*1024*1024)throw RangeError('Invalid geometry storage limits.');
    this.backend=backend;this.width=chunkVertices*3;this.budget=cacheBytes;this.maxBytes=maxBytes;this.cache=new Map();this.bytes=0;this.generation=0;
  }
  stats(){return {cacheBytes:this.bytes,entries:this.cache.size,budget:this.budget};}
  clear(){this.cache.clear();this.bytes=0;this.generation++;}
  async chunk(id,m,i){
    const generation=this.generation,key=JSON.stringify([id,m.version,m.storage??null,i]),hit=this.cache.get(key);
    if(hit){
      if(!matches(await this.backend.manifest(id),m))throw Error('Geometry version conflict.');
      if(generation===this.generation&&this.cache.get(key)===hit){this.cache.delete(key);this.cache.set(key,hit);}return hit.slice();}
    const p=await this.backend.read(id,i,m);
    if(!(p instanceof Float32Array)||p.length!==Math.min(m.width,m.length-i*m.width)||!p.every(Number.isFinite))throw Error('Corrupt geometry chunk.');
    if(generation===this.generation&&p.byteLength<=this.budget&&!this.cache.has(key)){
      while(this.bytes+p.byteLength>this.budget){const k=this.cache.keys().next().value;this.bytes-=this.cache.get(k).byteLength;this.cache.delete(k);}
      this.cache.set(key,p);this.bytes+=p.byteLength;
    }
    return p.slice();
  }
  // Each awaited page write releases its source before the next page. Only a
  // successful CAS switches readers to the new set; interrupted stages are private.
  async stageReplacement(id,expected,manifest,produce,{signal}={}){
    if(manifest.count>65536)throw RangeError('Geometry chunk count exceeds storage budget.');
    const stageId=globalThis.crypto?.randomUUID?.()??(Date.now()+'-'+Math.random().toString(16).slice(2));let begun=false,published=false;
    try{
      await this.backend.beginStage(stageId,manifest.count);begun=true;
      for(let i=0;i<manifest.count;i++){
        abort(signal);const p=await produce(i);abort(signal);validatePositions(p);
        if(p.length!==Math.min(manifest.width,manifest.length-i*manifest.width))throw Error('Invalid geometry chunk length.');
        await this.backend.stage(stageId,i,p);
      }
      abort(signal);const result=await this.backend.publishStage(id,expected,manifest,stageId);published=true;this.clear();
      return result;
    }finally{if(!published&&begun)await this.backend.discardStage(stageId);}
  }
  async put(id,positions,{signal,temporary=false}={}){
    idCheck(id);abort(signal);
    if(positions?.byteLength>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    validatePositions(positions);
    const prior=await this.backend.manifest(id),version=(prior?.version??0)+1;
    const manifest={version,length:positions.length,width:this.width,count:Math.ceil(positions.length/this.width),temporary:temporary||prior?.expires!==undefined};
    return this.stageReplacement(id,prior??0,manifest,i=>positions.slice(i*this.width,(i+1)*this.width),{signal});
  }
  async transform(id,version,transform,{signal}={}){
    idCheck(id);abort(signal);if(typeof transform!=='function')throw TypeError('Geometry transform must be a function.');
    const m=await this.backend.manifest(id);
    if(!m||m.version!==version)throw Error('Geometry version conflict.');
    if(m.length*4>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    const {storage,expires,...meta}=m;
    return this.stageReplacement(id,m,{...meta,version:version+1,temporary:expires!==undefined},async index=>{
      const positions=await this.chunk(id,m,index);abort(signal);
      return await transform({index,offset:index*m.width,positions,version});
    },{signal});
  }
  async *stream(id,{signal}={}){
    idCheck(id);abort(signal);const m=await this.backend.manifest(id);if(!m)throw Error('Geometry not found.');
    for(let i=0;i<m.count;i++){abort(signal);const positions=await this.chunk(id,m,i);abort(signal);yield {index:i,offset:i*m.width,positions,version:m.version,storage:m.storage};}
    if(!matches(await this.backend.manifest(id),m))throw Error('Geometry version conflict.');
  }
  async read(id,{signal}={}){
    const m=await this.backend.manifest(id);if(!m)throw Error('Geometry not found.');
    if(m.length*4>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    const p=new Float32Array(m.length);
    for await(const c of this.stream(id,{signal})){if(!matches(c,m))throw Error('Geometry version conflict.');p.set(c.positions,c.offset);}
    return p;
  }
  async edit(id,version,patches,{signal}={}){
    idCheck(id);abort(signal);const m=await this.backend.manifest(id);
    if(!m||m.version!==version)throw Error('Geometry version conflict.');
    if(!Array.isArray(patches)||!patches.length||patches.length>1024)throw Error('Invalid geometry patches.');
    let bytes=0;
    for(const p of patches){validatePositions(p.values);bytes+=p.values.byteLength;
      if(!Number.isSafeInteger(p.offset)||p.offset<0||p.offset%3||p.offset+p.values.length>m.length||bytes>this.maxBytes)throw RangeError('Geometry patch outside budget or mesh.');}
    const updates=new Map();
    for(const {offset,values} of patches)for(let at=0;at<values.length;){
      abort(signal);const i=Math.floor((offset+at)/m.width),start=(offset+at)%m.width;
      const chunk=updates.get(i)??await this.chunk(id,m,i),count=Math.min(chunk.length-start,values.length-at);
      chunk.set(values.subarray(at,at+count),start);updates.set(i,chunk);at+=count;
    }
    abort(signal);const next={...m,version:m.version+1};await this.backend.commit(id,m,next,updates);this.clear();return next;
  }
  async remove(id,version){idCheck(id);await this.backend.remove(id,version);this.clear();}
}
