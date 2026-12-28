import {BufferGeometry,BufferAttribute} from '../vendor/three/build/three.module.js';
import {generate} from './guided.mjs';
import {edit,pairSourceTriangles} from './retopo.mjs';
import {voxelQuadCage} from './voxel-quad-cage.mjs';
import {createSurfaceProjection,nearestStableCagePoint,transferQuadCageUvs,transferQuadCagePaint,transferSkinWeights} from './region-transfer.mjs';
import {prepareMeshRenderData,packMeshRenderIndices} from './mesh-render-data.mjs';

export function projectGuidedMesh({positions,indices,axis,bands,resolution,strategy='guided',keepRenderSeams=false,faceIds,materialIds,joints,voxelBudget,voxelCells=16,voxelMirrorX=false,voxelMirrorAxes=[],voxelRelax=false,voxelFeatureFit=false,voxelSurfaceFit=false},onProgress){
  if(!['guided','pairing','voxel'].includes(strategy))throw Error('Unknown quad preview method.');
  if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||
     positions.length>270000||!positions.every(Number.isFinite)||
     indices!==null&&(!(indices instanceof Uint16Array)&&!(indices instanceof Uint32Array)||indices.length>90000))
    throw Error('Invalid guided projection mesh.');
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(positions,3));
  if(indices)geometry.setIndex(new BufferAttribute(indices,1));
  try{
    if(strategy==='voxel')return voxelQuadCage(geometry,{maxFaces:voxelBudget,cells:voxelCells,mirrorX:voxelMirrorX,mirrorAxes:voxelMirrorAxes,relax:voxelRelax,featureFit:voxelFeatureFit,surfaceFit:voxelSurfaceFit,onProgress});
    return strategy==='pairing'?pairSourceTriangles(geometry,{keepRenderSeams,faceIds,materialIds,joints}):generate(geometry,axis,bands,resolution);
  }
  finally{geometry.dispose();}
}

export function projectCageShrinkwrap({positions,indices,cage,ids,action='wrap',pinBoundary=false,passes=1}){
  if(!['wrap','relax'].includes(action)||typeof pinBoundary!=='boolean'||
     !Number.isInteger(passes)||passes<1||passes>5||action==='wrap'&&passes!==1)throw Error('Invalid cage surface operation.');
  if(!(positions instanceof Float32Array)||positions.length<9||positions.length%3||
     positions.length>270000||!positions.every(Number.isFinite))throw Error('Invalid shrinkwrap mesh.');
  const vertices=positions.length/3;
  const ix=indices??Uint32Array.from({length:vertices},(_,i)=>i);
  if(!(ix instanceof Uint16Array)&&!(ix instanceof Uint32Array)||ix.length<3||
     ix.length%3||ix.length>90000||ix.some(i=>i>=vertices))throw Error('Invalid shrinkwrap mesh.');
  if(!Array.isArray(cage?.points)||!Array.isArray(ids)||new Set(ids).size!==ids.length||
     ids.some(i=>!Number.isInteger(i)||i<0||i>=cage.points.length))throw Error('Invalid shrinkwrap selection.');
  const projection=createSurfaceProjection([{positions,indices:ix}]);
  const wrapped=edit(cage,action,ids,point=>nearestStableCagePoint(projection,point),{pinBoundary,passes});
  return {cage:wrapped,triangleChecks:projection.stats().triangleChecks};
}

// Group whole panels by slot off-thread. Keep face-set IDs aligned with
// their triangles and avoid hundreds of tiny draw groups in a saved cage.
function groupProjectedPanels(result){
  const {materialIds:slots,indices,faceIds}=result;
  if(!slots)return;
  const starts=new Uint32Array(8),grouped=new Uint32Array(indices.length);
  for(let i=0;i<slots.length;i+=2)starts[slots[i]]+=2;
  for(let i=0,offset=0;i<starts.length;i++){
    const count=starts[i];starts[i]=offset;offset+=count;
  }
  const materials=new Uint8Array(slots.length),sets=faceIds&&new Uint8Array(faceIds.length);
  for(let i=0;i<slots.length;i+=2){
    const slot=slots[i],at=starts[slot];starts[slot]+=2;
    grouped.set(indices.subarray(i*3,i*3+6),at*3);
    materials[at]=materials[at+1]=slot;
    if(sets){sets[at]=faceIds[i];sets[at+1]=faceIds[i+1];}
  }
  result.indices=grouped;
  result.materialIds=materials;
  if(sets)result.faceIds=sets;
}

export function projectCageAttributes({source,target,maxDistance,paintOnly}){
  const result=(paintOnly?transferQuadCagePaint:transferQuadCageUvs)(source,target,maxDistance);
  groupProjectedPanels(result);
  const {normals,...renderBounds}=prepareMeshRenderData(result);
  return {...result,normals,renderBounds,indices:packMeshRenderIndices(result.indices,result.positions.length/3)};
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope)
  globalThis.addEventListener('message',event=>{
    try{
      if(event.data?.wrap){
        globalThis.postMessage({wrap:projectCageShrinkwrap(event.data.wrap)});
      }else if(event.data?.skin){
        const {source,target,maxDistance,normals}=event.data.skin;
        const result=transferSkinWeights(source,target,maxDistance,{normals});
        globalThis.postMessage({skin:result},[result.skinIndices.buffer,result.skinWeights.buffer]);
      }else if(event.data?.texture){
        const result=projectCageAttributes(event.data.texture);
        const transfer=[result.positions.buffer,result.indices.buffer];
        if(result.normals)transfer.push(result.normals.buffer);
        if(result.uv)transfer.push(result.uv.buffer);
        if(result.uvAlt)transfer.push(result.uvAlt.buffer);
        if(result.colors)transfer.push(result.colors.buffer);
        if(result.mask)transfer.push(result.mask.buffer);
        if(result.faceIds)transfer.push(result.faceIds.buffer);
        if(result.materialIds)transfer.push(result.materialIds.buffer);
        globalThis.postMessage({texture:result},transfer);
      }else globalThis.postMessage({cage:projectGuidedMesh(event.data,progress=>globalThis.postMessage({progress}))});
    }
    catch(error){globalThis.postMessage({error:error.message||String(error)});}
  });
