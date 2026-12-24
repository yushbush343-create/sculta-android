// Read-only, temporary position cache check against the selected authored mesh.
// Reopens a durable IndexedDB connection and streams chunk-by-chunk; the
// result does not replace the editor's geometry or become project data.
import {ChunkGeometryStore,IndexedChunkBackend} from './gap18-chunks.mjs';
import {sourceRevision,sameSourceRevision} from './gap18-lod.mjs';
const abort=signal=>{if(signal?.aborted)throw new DOMException('Geometry cache test aborted.','AbortError');};
export async function cacheSelectedGeometry(view,{
  openBackend=()=>new IndexedChunkBackend(),cacheBytes=512*1024,chunkVertices=8192,signal,onProgress=()=>{}
}={}){
  const root=view?.modelRoot,mesh=view?.selectedObject,g=mesh?.geometry,p=g?.attributes.position;
  if(!root||!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||
     Object.values(g?.morphAttributes??{}).some(a=>a.length)||!p||p.itemSize!==3||
     p.normalized||p.isInterleavedBufferAttribute||!(p.array instanceof Float32Array)||p.array.byteLength>64*1024*1024)
    throw Error('Select a static mesh with packed Float32 positions below 64 MiB.');
  abort(signal);
  const stamp=sourceRevision(g),source=p.array;
  const current=()=>{abort(signal);if(view.disposed||view.modelRoot!==root||view.selectedObject!==mesh||
    mesh.geometry!==g||!sameSourceRevision(g,stamp))throw Error('Selection or geometry changed; result discarded.');};
  // Snapshot ID is temporary and unique, and is always deleted in finally.
  const id='qa-'+(globalThis.crypto?.randomUUID?.()??(Date.now()+'-'+Math.random().toString(16).slice(2)));
  let backend,store,manifest;
  const start=performance.now();
  try{
    backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});
    await backend.reclaimExpired();current();manifest=await store.put(id,source,{signal,temporary:true});current();
    const writeMs=performance.now()-start;
    store.clear();await backend.close?.();backend=null;
    backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});
    let chunks=0,bytes=0,peakCacheBytes=0;const streamStart=performance.now();
    for await(const chunk of store.stream(id,{signal})){
      current();
      const exact=new Uint32Array(chunk.positions.buffer,chunk.positions.byteOffset,chunk.positions.length);
      const expected=new Uint32Array(source.buffer,source.byteOffset+chunk.offset*4,chunk.positions.length);
      if(exact.some((word,k)=>word!==expected[k]))throw Error('Position cache fidelity mismatch.');
      chunks++;bytes+=chunk.positions.byteLength;peakCacheBytes=Math.max(peakCacheBytes,store.stats().cacheBytes);
      onProgress({chunks,total:manifest.count,bytes});current();
    }
    current();if(bytes!==source.byteLength||chunks!==manifest.count)throw Error('Incomplete geometry stream.');
    return {vertices:p.count,bytes,chunks,peakCacheBytes,writeMs,streamMs:performance.now()-streamStart};
  }finally{
    if(manifest){
      if(!backend){backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});}
      // The temporary snapshot belongs to this action. Cleanup is attempted
      // even on cancellation and stale scene.
      try{await store.remove(id,manifest.version);}finally{store.clear();}
    }
    await backend?.close?.();
  }
}
