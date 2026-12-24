// Transactional, versioned, position-only backing store. The editor retains the
// authoritative geometry; this adapter is suitable for streamed/static inputs
// and does not silently discard topology, UVs, skin or morph data.
const abort=signal=>{if(signal?.aborted)throw new DOMException('Operation aborted.','AbortError');};
const idCheck=id=>{if(typeof id!=='string'||id.length<1||id.length>128)throw TypeError('Invalid mesh id.');};
function validatePositions(values){
  if(!(values instanceof Float32Array)||!values.length||values.length%3||!values.every(Number.isFinite))throw TypeError('Position triplets must be finite Float32 values.');
}
const clone=m=>m&&{...m};
export class MemoryChunkBackend {
  constructor(){this.manifests=new Map();this.chunks=new Map();this.stages=new Map();}
  async manifest(id){return clone(this.manifests.get(id));}
  async read(id,index,version){
    if(this.manifests.get(id)?.version!==version)throw Error('Geometry version conflict.');
    return this.chunks.get(id)?.get(index)?.slice();
  }
  async commit(id,expected,manifest,updates){
    if((this.manifests.get(id)?.version??0)!==expected)throw Error('Geometry version conflict.');
    const original=this.chunks.get(id)??new Map(),next=new Map(original);
    for(const i of next.keys())if(i>=manifest.count)next.delete(i);
    for(const [i,p] of updates)next.set(i,p.slice());
    this.chunks.set(id,next);this.manifests.set(id,clone(manifest));
  }
  async stage(id,index,positions){
    let stage=this.stages.get(id);if(!stage)this.stages.set(id,stage=new Map());stage.set(index,positions.slice());
  }
  async publishStage(id,expected,manifest,stageId){
    if((this.manifests.get(id)?.version??0)!==expected)throw Error('Geometry version conflict.');
    const stage=this.stages.get(stageId);if(stage?.size!==manifest.count)throw Error('Incomplete geometry stage.');
    this.chunks.set(id,stage);this.manifests.set(id,{...manifest,storage:stageId});this.stages.delete(stageId);
  }
  async discardStage(id){this.stages.delete(id);}
  async remove(id,expected){
    if((this.manifests.get(id)?.version??0)!==expected)throw Error('Geometry version conflict.');
    this.manifests.delete(id);this.chunks.delete(id);
  }
}
const storageKey=(id,manifest,index)=>manifest?.storage?['stage',manifest.storage,index]:[id,index];
function request(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function completion(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('Storage transaction aborted.'));tx.onerror=()=>reject(tx.error??Error('Storage transaction failed.'));});}
export class IndexedChunkBackend {
  constructor(indexedDB=globalThis.indexedDB,name='sculta-gap18-geometry'){
    if(!indexedDB)throw Error('IndexedDB unavailable.');this.ready=new Promise((resolve,reject)=>{
      const open=indexedDB.open(name,1);
      open.onupgradeneeded=()=>{open.result.createObjectStore('manifest');open.result.createObjectStore('chunks');};
      open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);open.onblocked=()=>reject(Error('Geometry cache database blocked.'));
    });
  }
  async manifest(id){const db=await this.ready;return request(db.transaction('manifest').objectStore('manifest').get(id));}
  async read(id,index,version){
    const db=await this.ready,tx=db.transaction(['manifest','chunks']);
    const m=await request(tx.objectStore('manifest').get(id));
    if(m?.version!==version)throw Error('Geometry version conflict.');
    return request(tx.objectStore('chunks').get(storageKey(id,m,index)));
  }
  async commit(id,expected,manifest,updates){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),done=completion(tx);
    const manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks'),previous=manifests.get(id);let conflict=false;
    previous.onsuccess=()=>{
      if((previous.result?.version??0)!==expected){conflict=true;tx.abort();return;}
      if(previous.result&&previous.result.count!==manifest.count)for(let i=manifest.count;i<previous.result.count;i++)chunks.delete(storageKey(id,previous.result,i));
      for(const [i,p] of updates)chunks.put(p,storageKey(id,manifest,i));
      manifests.put(manifest,id);
    };
    try{await done;}catch(e){if(conflict)throw Error('Geometry version conflict.');throw e;}
  }
  async stage(id,index,positions){
    const db=await this.ready,tx=db.transaction('chunks','readwrite'),done=completion(tx);
    tx.objectStore('chunks').put(positions,['stage',id,index]);await done;
  }
  async publishStage(id,expected,manifest,stageId){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),done=completion(tx);
    const manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks'),prior=manifests.get(id);let conflict=false;
    prior.onsuccess=()=>{
      if((prior.result?.version??0)!==expected){conflict=true;tx.abort();return;}
      for(let i=0;i<(prior.result?.count??0);i++)chunks.delete(storageKey(id,prior.result,i));
      manifests.put({...manifest,storage:stageId},id);
    };
    try{await done;}catch(e){if(conflict)throw Error('Geometry version conflict.');throw e;}
  }
  async discardStage(id,count){
    const db=await this.ready,tx=db.transaction('chunks','readwrite'),done=completion(tx),chunks=tx.objectStore('chunks');
    for(let i=0;i<count;i++)chunks.delete(['stage',id,i]);await done;
  }
  async remove(id,expected){
    const db=await this.ready,tx=db.transaction(['manifest','chunks'],'readwrite'),done=completion(tx),manifests=tx.objectStore('manifest'),chunks=tx.objectStore('chunks');
    const previous=manifests.get(id);let conflict=false;
    previous.onsuccess=()=>{if((previous.result?.version??0)!==expected){conflict=true;tx.abort();return;}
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
    const key=JSON.stringify([id,m.version,i]),hit=this.cache.get(key);
    if(hit){
      if((await this.backend.manifest(id))?.version!==m.version)throw Error('Geometry version conflict.');
      this.cache.delete(key);this.cache.set(key,hit);return hit.slice();}
    const generation=this.generation,p=await this.backend.read(id,i,m.version);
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
    const stageId=globalThis.crypto?.randomUUID?.()??(Date.now()+'-'+Math.random().toString(16).slice(2));let written=0,published=false;
    try{
      for(let i=0;i<manifest.count;i++){
        abort(signal);const p=await produce(i);abort(signal);validatePositions(p);
        if(p.length!==Math.min(manifest.width,manifest.length-i*manifest.width))throw Error('Invalid geometry chunk length.');
        written=i+1;await this.backend.stage(stageId,i,p);
      }
      abort(signal);await this.backend.publishStage(id,expected,manifest,stageId);published=true;this.clear();
      return {...manifest,storage:stageId};
    }finally{if(!published&&written)await this.backend.discardStage(stageId,written);}
  }
  async put(id,positions,{signal}={}){
    idCheck(id);abort(signal);
    if(positions?.byteLength>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    validatePositions(positions);
    const prior=await this.backend.manifest(id),version=(prior?.version??0)+1;
    const manifest={version,length:positions.length,width:this.width,count:Math.ceil(positions.length/this.width)};
    return this.stageReplacement(id,version-1,manifest,i=>positions.slice(i*this.width,(i+1)*this.width),{signal});
  }
  async transform(id,version,transform,{signal}={}){
    idCheck(id);abort(signal);if(typeof transform!=='function')throw TypeError('Geometry transform must be a function.');
    const m=await this.backend.manifest(id);
    if(!m||m.version!==version)throw Error('Geometry version conflict.');
    if(m.length*4>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    const {storage,...meta}=m;
    return this.stageReplacement(id,version,{...meta,version:version+1},async index=>{
      const positions=await this.chunk(id,m,index);abort(signal);
      return await transform({index,offset:index*m.width,positions,version});
    },{signal});
  }
  async *stream(id,{signal}={}){
    idCheck(id);abort(signal);const m=await this.backend.manifest(id);if(!m)throw Error('Geometry not found.');
    for(let i=0;i<m.count;i++){abort(signal);const positions=await this.chunk(id,m,i);abort(signal);yield {index:i,offset:i*m.width,positions,version:m.version};}
    if((await this.backend.manifest(id))?.version!==m.version)throw Error('Geometry version conflict.');
  }
  async read(id,{signal}={}){
    const m=await this.backend.manifest(id);if(!m)throw Error('Geometry not found.');
    if(m.length*4>this.maxBytes)throw RangeError('Geometry storage budget exceeded.');
    const p=new Float32Array(m.length);
    for await(const c of this.stream(id,{signal})){if(c.version!==m.version)throw Error('Geometry version conflict.');p.set(c.positions,c.offset);}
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
    abort(signal);const next={...m,version:m.version+1};await this.backend.commit(id,m.version,next,updates);this.clear();return next;
  }
  async remove(id,version){idCheck(id);await this.backend.remove(id,version);this.clear();}
}
