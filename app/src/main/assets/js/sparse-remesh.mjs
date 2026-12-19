import {planRemesh} from './remesh-core.mjs';
import {transferRegions,transferSparseUv} from './region-transfer.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {prepareSparseField,voxelizeSparseMesh} from './sparse-mesh-field.mjs';
import {reconstructSparseSurface} from './sparse-sculpt-surface.mjs';
import {classifyRemeshUvCharts} from './sparse-remesh-uv.mjs';
import {fitSparseTriangleBudget} from './sparse-adaptive-density.mjs';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';
import {signSparseField} from './sparse-sign-parallel.mjs';

// Split normals and UV charts often duplicate positions at exact seams. Weld
// only equal positions in the temporary sampling mesh; keep the source intact
// for region projection and Undo. Strict connectivity rejects invalid welds.
function weldPositions({positions,indices}){
 const vertices=[],byPosition=new Map(),remap=new Uint32Array(positions.length/3);
 for(let i=0;i<remap.length;i++){
  const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2],key=x+':'+y+':'+z;
  let index=byPosition.get(key);
  if(index===undefined){index=vertices.length/3;byPosition.set(key,index);vertices.push(x,y,z);}
  remap[i]=index;
 }
 return {positions:Float32Array.from(vertices),indices:Uint32Array.from(indices,i=>remap[i])};
}

function getVolume(positions,indices,center){
 let volume=0;
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  const ax=positions[a]-center[0],ay=positions[a+1]-center[1],az=positions[a+2]-center[2];
  const bx=positions[b]-center[0],by=positions[b+1]-center[1],bz=positions[b+2]-center[2];
  const cx=positions[c]-center[0],cy=positions[c+1]-center[1],cz=positions[c+2]-center[2];
  volume+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx);
 }
 return Math.abs(volume)/6;
}

function prepare(parts,resolution,budget){
 if(!Array.isArray(parts)||parts.length!==1)throw Error('Sparse preview supports one closed mesh. Use Standard for fusion.');
 const plan=planRemesh(parts,resolution,budget,{estimateScanlines:false}),part=parts[0];
 if(part.colors!==undefined&&(!(part.colors instanceof Float32Array)||![3,4].includes(part.colors.length/plan.vertices)||
   !part.colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Invalid normalized sparse vertex color buffer.');
 const uvCharts=part.uv===undefined?null:classifyRemeshUvCharts({...part,indices:Uint32Array.from(part.indices)});
 const source=weldPositions(part);
 return {source,plan,uvCharts,parts,resolution,budget};
}
function samplingOptions({plan,resolution},onProgress){
 return {origin:plan.center,voxelSize:plan.voxel,band:2,maxChunks:1024,
  onProgress:event=>onProgress?.({...event,resolution})};
}
function finish({plan,source,uvCharts,parts,resolution,budget},band,preserve,emit,prepared){
 if(!prepared)emit({stage:'surface',completed:0,total:1});
 const {positions,indices}=prepared??reconstructSparseSurface(band.field,{origin:band.origin,voxelSize:band.voxelSize,maxTriangles:budget});
 const originalVolume=getVolume(source.positions,source.indices,plan.center);
 let volume=getVolume(positions,indices,plan.center);
 if(!(originalVolume>0)||!(volume>0)||!Number.isFinite(originalVolume)||!Number.isFinite(volume))
  throw Error('Sparse preview requires closed solids with nonzero volume.');
 if(preserve&&volume!==originalVolume){
  const scale=Math.cbrt(originalVolume/volume);
  for(let i=0;i<positions.length;i++){
   const center=plan.center[i%3];
   positions[i]=center+(positions[i]-center)*scale;
  }
  if(buildSculptConnectivity(positions,indices).boundaryCount)throw Error('Volume scaling left an open sparse surface.');
  volume=getVolume(positions,indices,plan.center);
  if(!(volume>0)||!Number.isFinite(volume))throw Error('Sparse volume scaling lost precision.');
 }
 emit({stage:'surface',completed:1,total:1});
 emit({stage:'attributes',completed:0,total:1});
 const output={positions,indices,volume,originalVolume,resolution};
 transferRegions(parts,output);
 if(uvCharts)transferSparseUv(parts[0],output,uvCharts);
 emit({stage:'attributes',completed:1,total:1});
 return output;
}


export function runSparseRemesh(parts,resolution,budget,preserve=false,{onProgress,signMode='winding'}={}){
 const job=prepare(parts,resolution,budget),options={...samplingOptions(job,onProgress),signMode};
 return finish(job,voxelizeSparseMesh(job.source,options),preserve,options.onProgress);
}

export async function runSparsePreviewInWorker(parts,resolution,budget,preserve=false,{onProgress,runShard,signMode='winding',adaptiveDensity=false}={}){
 const auto=resolution==='auto',attemptedResolutions=[];
 for(const cells of auto?[40,24,16]:[resolution]){
  attemptedResolutions.push(cells);
  try{
   const job=prepare(parts,cells,budget),options={...samplingOptions(job,onProgress),signMode};
   if(adaptiveDensity&&job.uvCharts)throw Error('Detail-aware output currently needs an untextured source.');
   const band=await signSparseField(prepareSparseField(job.source,options),{...options,runShard,createWorker:null});
   let prepared,rawTriangles;
   if(adaptiveDensity){
    options.onProgress({stage:'surface',completed:0,total:1});
    const raw=reconstructSparseSurface(band.field,{origin:band.origin,voxelSize:band.voxelSize});
    rawTriangles=raw.indices.length/3;
    prepared=await fitSparseTriangleBudget(raw,budget,band.voxelSize);
   }
   return {...finish(job,band,preserve,options.onProgress,prepared),rawTriangles,sampleDeviation:prepared?.sampleDeviation,signingWorkers:band.signingWorkers,
    parallelFallback:band.parallelFallback,parallelFallbackReason:band.parallelFallbackReason,attemptedResolutions,
    signMode:band.signMode,rayTriangleTests:band.rayTriangleTests,windingEvaluations:band.windingEvaluations};
  }catch(error){
   if(!auto||!(error instanceof SparseCapacityError))throw error;
  }
 }
 throw new SparseCapacityError('No sparse grid fits the triangle and work limits. Try a larger triangle budget or a simpler mesh.');
}

export function runSparseAutoRemesh(parts,budget,preserve=false,options){
 const attemptedResolutions=[];
 for(const resolution of [40,24,16]){
  attemptedResolutions.push(resolution);
  try{return {...runSparseRemesh(parts,resolution,budget,preserve,options),attemptedResolutions};}
  catch(error){
   // Retrying cannot repair malformed geometry, missing charts or bad settings.
   if(!(error instanceof SparseCapacityError))throw error;
  }
 }
 throw new SparseCapacityError('No sparse grid fits the triangle and work limits. Try a larger triangle budget or a simpler mesh.');
}
