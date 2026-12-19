import {BufferGeometry,BufferAttribute} from '../vendor/three/build/three.module.js';
import {generate} from './guided.mjs';
import {pairSourceTriangles} from './retopo.mjs';
import {voxelQuadCage} from './voxel-quad-cage.mjs';
import {transferQuadCageUvs,transferQuadCagePaint} from './region-transfer.mjs';
import {prepareMeshRenderData,packMeshRenderIndices} from './mesh-render-data.mjs';

export function projectGuidedMesh({positions,indices,axis,bands,resolution,strategy='guided',keepRenderSeams=false,faceIds,materialIds,voxelCells=16,voxelMirrorX=false,voxelMirrorAxes=[],voxelRelax=false,voxelFeatureFit=false}){
  if(!['guided','pairing','voxel'].includes(strategy))throw Error('Unknown quad preview method.');
  if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||
     positions.length>270000||!positions.every(Number.isFinite)||
     indices!==null&&(!(indices instanceof Uint32Array)||indices.length>90000))
    throw Error('Invalid guided projection mesh.');
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(positions,3));
  if(indices)geometry.setIndex(new BufferAttribute(indices,1));
  try{
    if(strategy==='voxel')return voxelQuadCage(geometry,{cells:voxelCells,mirrorX:voxelMirrorX,mirrorAxes:voxelMirrorAxes,relax:voxelRelax,featureFit:voxelFeatureFit});
    return strategy==='pairing'?pairSourceTriangles(geometry,{keepRenderSeams,faceIds,materialIds}):generate(geometry,axis,bands,resolution);
  }
  finally{geometry.dispose();}
}

export function projectCageAttributes({source,target,maxDistance,paintOnly}){
  const result=(paintOnly?transferQuadCagePaint:transferQuadCageUvs)(source,target,maxDistance);
  const {normals,...renderBounds}=prepareMeshRenderData(result);
  return {...result,normals,renderBounds,indices:packMeshRenderIndices(result.indices,result.positions.length/3)};
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope)
  globalThis.addEventListener('message',event=>{
    try{
      if(event.data?.texture){
        const result=projectCageAttributes(event.data.texture);
        const transfer=[result.positions.buffer,result.indices.buffer];
        if(result.normals)transfer.push(result.normals.buffer);
        if(result.uv)transfer.push(result.uv.buffer);
        if(result.uvAlt)transfer.push(result.uvAlt.buffer);
        if(result.colors)transfer.push(result.colors.buffer);
        if(result.mask)transfer.push(result.mask.buffer);
        if(result.faceIds)transfer.push(result.faceIds.buffer);
        globalThis.postMessage({texture:result},transfer);
      }else globalThis.postMessage({cage:projectGuidedMesh(event.data)});
    }
    catch(error){globalThis.postMessage({error:error.message||String(error)});}
  });
