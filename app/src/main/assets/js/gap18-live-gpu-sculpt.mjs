// Actual native sculpt history application; only an isolated, static mesh
// can receive a bounded asynchronous dab. No approximate result can overwrite
// a changed selection, positions, topology or protection.
import {MeshJobPool} from './gap18-jobs.mjs';
import {validateSculptDabInput} from './gap18-sculpt-gpu.mjs';
import {sourceRevision,sameSourceRevision} from './gap18-lod.mjs';
import {visibleInScene,organization} from './outliner.mjs';
import {levelsFor} from './multires.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {regions} from './regions.mjs';
import {faces} from './morph.mjs';
import {cages} from './retopo.mjs';

function eligible(view){
 const mesh=view?.selectedObject,g=mesh?.geometry,p=g?.attributes.position;
 if(!view?.modelRoot||!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||
  view.componentMode!=='object'||!visibleInScene(mesh)||organization.get(mesh)?.locked||view.modelRoot.getObjectById(mesh.id)!==mesh||
  view.sculptMode||view.sculptStroke||view.shapeDrag||view.paint||view.retopo||view.weights||view.animationPlaying||view.renderingFilm||view.savingWardrobe||
  mesh.children.some(n=>!n.userData.componentOverlay)||Object.values(g?.morphAttributes??{}).some(a=>a.length)||
  !g?.index||!p||p.itemSize!==3||p.normalized||p.isInterleavedBufferAttribute||!(p.array instanceof Float32Array)||p.count>200000||
  levelsFor.has(mesh)||layersFor.has(mesh)||regions.has(g)||faces.has(mesh)||cages.has(mesh)||view.riggedMeshes?.has(mesh)||
  view.geometryShared(mesh,g)||view.importedClips?.length||view.modifierStacks?.get(mesh.uuid)?.length||
  [...(view.modifierStacks?.values()??[])].some(stack=>stack.some(m=>m.live)))
   throw Error('Select independent unlocked static indexed mesh ≤200,000 vertices in Object mode without active tools, morphs, animation, multires or modifiers.');
 for(let n=mesh;n&&n!==view.modelRoot;n=n.parent){
  if(n.isBone||organization.get(n)?.locked||view.animationTracks?.has(n.userData.scultaAnimationId))throw Error('Animated or locked mesh hierarchy unsupported.');
 }
 return mesh;
}
function abort(signal){if(signal?.aborted)throw new DOMException('GPU sculpt dab cancelled.','AbortError');}
const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
export async function applySelectedGPUDab(view,options,{signal,submit}={}){
 abort(signal);
 const root=view.modelRoot,mesh=eligible(view),g=mesh.geometry,p=g.attributes.position,stamp=sourceRevision(g),source=p.array;
 const old=source.slice(),index=g.index.array.slice(),mask=mesh.userData.scultaMask??null,maskCopy=mask?.slice()??null;
 const input=validateSculptDabInput({...options,positions:old,vertexMask:maskCopy});
 const start=performance.now(),pool=submit?null:new MeshJobPool({size:1,maxPending:1});
 let result;
 try{result=await (submit??((operation,input)=>pool.submit(operation,input,{signal})))('sculpt-dab-gpu',input);}
 finally{pool?.dispose();}
 abort(signal);
 if(view.disposed||view.modelRoot!==root||view.selectedObject!==mesh||mesh.geometry!==g||!sameSourceRevision(g,stamp)||
    !equal(source,old)||!equal(g.index.array,index)||(mesh.userData.scultaMask??null)!==mask||mask&&!equal(mask,maskCopy))
    throw Error('Selected mesh changed; GPU sculpt result discarded.');
 eligible(view);
 const next=result?.positions;
 if(!(next instanceof Float32Array)||next.length!==old.length||!next.every(Number.isFinite)||!['cpu','webgl2-sculpt'].includes(result.backend))throw Error('Invalid GPU sculpt output.');
 const ids=[];
 for(let k=0;k<old.length;k+=3){
  if(Object.is(old[k],next[k])&&Object.is(old[k+1],next[k+1])&&Object.is(old[k+2],next[k+2]))continue;
  if(maskCopy?.[k/3]===1)throw Error('GPU attempted to change protected geometry.');
  ids.push(k/3);
 }
 if(!ids.length)return {backend:result.backend,changedVertices:0,elapsedMs:performance.now()-start};
 const vertexIndices=Uint32Array.from(ids),before=new Float32Array(ids.length*3),after=new Float32Array(ids.length*3);
 ids.forEach((id,k)=>{before.set(old.subarray(id*3,id*3+3),k*3);after.set(next.subarray(id*3,id*3+3),k*3);});
 source.set(next);
 try{
  view.refreshSculptVertices(mesh,vertexIndices);
  if(view.recordSculptEdit({mesh,meshId:mesh.uuid,vertexIndices,before,after,sampleCount:1})===false)throw Error('Sculpt history rejected GPU edit.');
 }catch(e){source.set(old);view.refreshSculptVertices(mesh,vertexIndices);throw e;}
 view.hasEdits=true;view.selectionBox?.update();view.onEditChange(view.describeEditState());
 return {backend:result.backend,changedVertices:ids.length,historyBytes:vertexIndices.byteLength+before.byteLength+after.byteLength,elapsedMs:performance.now()-start};
}
