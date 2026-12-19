import {BufferGeometry,BufferAttribute} from '../vendor/three/build/three.module.js';
import {generate} from './guided.mjs';
import {pairSourceTriangles} from './retopo.mjs';
import {voxelQuadCage} from './voxel-quad-cage.mjs';

export function projectGuidedMesh({positions,indices,axis,bands,resolution,strategy='guided',keepRenderSeams=false,voxelCells=16,voxelMirrorX=false,voxelRelax=false}){
  if(!['guided','pairing','voxel'].includes(strategy))throw Error('Unknown quad preview method.');
  if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||
     positions.length>270000||!positions.every(Number.isFinite)||
     indices!==null&&(!(indices instanceof Uint32Array)||indices.length>90000))
    throw Error('Invalid guided projection mesh.');
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(positions,3));
  if(indices)geometry.setIndex(new BufferAttribute(indices,1));
  try{
    if(strategy==='voxel')return voxelQuadCage(geometry,{cells:voxelCells,mirrorX:voxelMirrorX,relax:voxelRelax});
    return strategy==='pairing'?pairSourceTriangles(geometry,{keepRenderSeams}):generate(geometry,axis,bands,resolution);
  }
  finally{geometry.dispose();}
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope)
  globalThis.addEventListener('message',event=>{
    try{globalThis.postMessage({cage:projectGuidedMesh(event.data)});}
    catch(error){globalThis.postMessage({error:error.message||String(error)});}
  });
