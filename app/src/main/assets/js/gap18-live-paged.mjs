// Bounded storage-backed local-coordinate edits for an independent static mesh.
// Only the transaction's pages are out-of-core; the render buffers and bounded
// native sculpt undo delta remain resident. No topology or attribute replacement.
import {ChunkGeometryStore,IndexedChunkBackend} from './gap18-chunks.mjs';
import {sourceRevision,sameSourceRevision} from './gap18-lod.mjs';
import {visibleInScene,organization} from './outliner.mjs';
import {levelsFor} from './multires.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {regions} from './regions.mjs';
import {faces} from './morph.mjs';
const abort=signal=>{if(signal?.aborted)throw new DOMException('Paged edit aborted.','AbortError');};
// A sculpt history entry uses 28 bytes per vertex; stay under the 8 MiB
// global sculpt history cap even at the highest permitted selection count.
const MAX_VERTICES=200000;
function eligible(view){
 const mesh=view?.selectedObject,g=mesh?.geometry,p=g?.attributes.position;
 if(!view?.modelRoot||!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||
    view.componentMode!=='object'||!visibleInScene(mesh)||organization.get(mesh)?.locked||view.modelRoot.getObjectById(mesh.id)!==mesh||
    view.sculptMode||view.sculptStroke||view.shapeDrag||view.paint||view.retopo||view.weights||view.animationPlaying||view.renderingFilm||view.savingWardrobe||
    mesh.children.some(n=>!n.userData.componentOverlay)||Object.values(g?.morphAttributes??{}).some(a=>a.length)||
    !g?.index||!p||p.itemSize!==3||p.normalized||p.isInterleavedBufferAttribute||!(p.array instanceof Float32Array)||p.count>MAX_VERTICES||
    levelsFor.has(mesh)||layersFor.has(mesh)||regions.has(g)||faces.has(mesh)||view.modifierStacks?.get(mesh.uuid)?.length||
    [...(view.modifierStacks?.values()??[])].some(stack=>stack.some(m=>m.live)))
   throw Error('Choose an unlocked indexed static mesh in Object mode (up to 200,000 vertices), without active tools, shape keys, levels, face sets or modifiers.');
 if(mesh.userData.scultaMask?.some(Boolean))throw Error('Clear sculpt mask before a whole-mesh paged edit.');
 if(view.geometryShared(mesh,g))throw Error('Choose an independent copy before editing shared geometry.');
 return mesh;
}
export async function translateSelectedPaged(view,delta,{
 openBackend=()=>new IndexedChunkBackend(),cacheBytes=512*1024,chunkVertices=8192,signal,onProgress=()=>{}
}={}){
 if(!Array.isArray(delta)||delta.length!==3||delta.some(v=>!Number.isFinite(v))||!delta.some(Boolean))throw Error('Choose a nonzero finite local translation.');
 // Freeze input intent while callbacks and storage can yield.
 delta=delta.slice();abort(signal);
 const root=view.modelRoot,mesh=eligible(view),g=mesh.geometry,p=g.attributes.position,source=p.array,stamp=sourceRevision(g);
 const current=()=>{abort(signal);if(view.disposed||view.modelRoot!==root||view.selectedObject!==mesh||mesh.geometry!==g||!sameSourceRevision(g,stamp))throw Error('Selection or geometry changed; paged edit discarded.');eligible(view);};
 const id='edit-'+(globalThis.crypto?.randomUUID?.()??(Date.now()+'-'+Math.random().toString(16).slice(2)));
 const start=performance.now();let backend,store,manifest,chunks=0,peakCacheBytes=0,before,after,vertexIndices;
 try{
   backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});
   await backend.reclaimExpired();current();manifest=await store.put(id,source,{signal,temporary:true});current();
   manifest=await store.transform(id,manifest.version,({index,positions})=>{
     current();for(let k=0;k<positions.length;k++)if(delta[k%3])positions[k]+=delta[k%3];
     peakCacheBytes=Math.max(peakCacheBytes,store.stats().cacheBytes);
     onProgress({phase:'transform',chunks:index+1,total:manifest.count});current();return positions;
   },{signal});
   current();store.clear();await backend.close?.();backend=null;
   // Only final bounded undo buffers survive publication, not a second edit map.
   backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});
   before=source.slice();after=new Float32Array(source.length);vertexIndices=Uint32Array.from({length:p.count},(_,i)=>i);
   for await(const c of store.stream(id,{signal})){
      current();after.set(c.positions,c.offset);chunks++;
      peakCacheBytes=Math.max(peakCacheBytes,store.stats().cacheBytes);
      onProgress({phase:'read',chunks,total:manifest.count});current();
   }
 }finally{
   try{if(manifest){if(!backend){backend=openBackend();store=new ChunkGeometryStore(backend,{cacheBytes,chunkVertices});}await store.remove(id,manifest.version);store.clear();}}
   finally{await backend?.close?.();}
 }
 current();
 if(chunks!==manifest.count)throw Error('Incomplete paged edit.');
 if(before.every((v,i)=>Object.is(v,after[i])))throw Error('Translation too small to change stored coordinates.');
 // No awaits after this point: publish exact float values and native history as
 // one synchronous editor operation. Existing refresh handles bounds, normals,
 // GPU uploads and the sculpt spatial cache (also used by undo/redo).
 const entry={mesh,meshId:mesh.uuid,vertexIndices,before,after,sampleCount:1};
 source.set(after);
 try{
   view.refreshSculptVertices(mesh,vertexIndices);
   if(view.recordSculptEdit(entry)===false)throw Error('Paged edit history rejected.');
 }catch(error){source.set(before);view.refreshSculptVertices(mesh,vertexIndices);throw error;}
 view.hasEdits=true;view.selectionBox?.update();view.onEditChange(view.describeEditState());
 return {vertices:p.count,bytes:source.byteLength,chunks,peakCacheBytes,historyBytes:before.byteLength+after.byteLength+vertexIndices.byteLength,elapsedMs:performance.now()-start};
}
