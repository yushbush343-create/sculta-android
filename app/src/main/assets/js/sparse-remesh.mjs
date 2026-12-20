import {planRemesh} from './remesh-core.mjs';
import {transferRegions,transferSparseUv,sampleSparseUvCharts,createSurfaceProjection,createSparseRegionSampler,CollapsedSparseUvError} from './region-transfer.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {prepareSparseField,voxelizeSparseMesh} from './sparse-mesh-field.mjs';
import {reconstructSparseSurface,reconstructSparseMixedCells} from './sparse-sculpt-surface.mjs';
import {classifyRemeshUvCharts} from './sparse-remesh-uv.mjs';
import {fitSparseTriangleBudget,fitChartedSparseBudget,closedShellSignature} from './sparse-adaptive-density.mjs';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';
import {signSparseField} from './sparse-sign-parallel.mjs';
import {sampleAdaptiveMesh} from './adaptive-field-sampling.mjs';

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

function getVolume(positions,indices,center,signed=false){
 let volume=0;
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  const ax=positions[a]-center[0],ay=positions[a+1]-center[1],az=positions[a+2]-center[2];
  const bx=positions[b]-center[0],by=positions[b+1]-center[1],bz=positions[b+2]-center[2];
  const cx=positions[c]-center[0],cy=positions[c+1]-center[1],cz=positions[c+2]-center[2];
  volume+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx);
 }
 return (signed?volume:Math.abs(volume))/6;
}

// Some closed generators emit unused degenerate cap triangles at UV poles.
// Remove only exactly coincident corners in the private input; never repair
// nonzero thin triangles, holes, or non-manifold topology silently.
function regionPairs(faceIds,materialIds,faces){
 const set=new Set();
 if(faces){for(const i of faces)set.add(faceIds[i]*8+materialIds[i]);}
 else for(let i=0;i<faceIds.length;i++)set.add(faceIds[i]*8+materialIds[i]);
 return set;
}
function samePairs(a,b){return a.size===b.size&&[...a].every(v=>b.has(v));}

function removeCoincidentCornerFaces(part){
 const {positions,indices,faceIds,materialIds}=part,kept=[];
 const same=(a,b)=>positions[3*a]===positions[3*b]&&positions[3*a+1]===positions[3*b+1]&&
  positions[3*a+2]===positions[3*b+2];
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i],b=indices[i+1],c=indices[i+2];
  if(a!==b&&b!==c&&c!==a&&(same(a,b)||same(b,c)||same(c,a)))continue;
  kept.push(i/3);
 }
 if(kept.length*3===indices.length)return part;
 if(faceIds&&new Set(kept.map(i=>faceIds[i])).size!==new Set(faceIds).size)
   throw Error('Coincident corners would remove an entire face set.');
 if(materialIds&&new Set(kept.map(i=>materialIds[i])).size!==new Set(materialIds).size)
   throw Error('Coincident corners would remove an entire material region.');
 if(faceIds&&materialIds&&!samePairs(regionPairs(faceIds,materialIds),regionPairs(faceIds,materialIds,kept)))
   throw Error('Coincident corners would remove a face set and material pairing.');
 const packed=new Uint32Array(kept.length*3);
 for(let i=0;i<kept.length;i++)packed.set(indices.subarray(3*kept[i],3*kept[i]+3),i*3);
 return {...part,indices:packed,...(faceIds?{faceIds:Uint8Array.from(kept,i=>faceIds[i])}:{}),
   ...(materialIds?{materialIds:Uint8Array.from(kept,i=>materialIds[i])}:{})};
}

function prepare(parts,resolution,budget,projectionBudget){
 if(!Array.isArray(parts)||parts.length!==1)throw Error('Sparse preview supports one closed mesh. Use Standard for fusion.');
 const plan=planRemesh(parts,resolution,budget,{estimateScanlines:false}),input=parts[0];
 if(input.faceIds!==undefined&&(!(input.faceIds instanceof Uint8Array)||input.faceIds.length!==input.indices.length/3))
   throw Error('Invalid sparse face sets.');
 if(input.materialIds!==undefined&&input.materialIds.length!==input.indices.length/3)
   throw Error('Invalid sparse material slots.');
 const part=removeCoincidentCornerFaces(input);
 if(part.colors!==undefined&&(!(part.colors instanceof Float32Array)||![3,4].includes(part.colors.length/plan.vertices)||
   !part.colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Invalid normalized sparse vertex color buffer.');
 if(part.materialIds!==undefined&&(!(part.materialIds instanceof Uint8Array)||
   !Number.isInteger(part.materialCount)||part.materialCount<2||part.materialCount>8||
   part.materialIds.length!==part.indices.length/3||!part.materialIds.every(id=>id<part.materialCount)))
  throw Error('Invalid sparse material slots.');
 const uvCharts=part.uv===undefined?null:classifyRemeshUvCharts({...part,indices:Uint32Array.from(part.indices)});
 const source=weldPositions(part);
 return {source,plan,uvCharts,parts:[part],resolution,budget,projectionBudget};
}
function samplingOptions({plan,resolution},onProgress){
 return {origin:plan.center,voxelSize:plan.voxel,band:2,maxChunks:1024,compactSignedBlocks:true,
  onProgress:event=>onProgress?.({...event,resolution})};
}
function volumeAndScale(source,{positions,indices},center,preserve){
 const originalVolume=getVolume(source.positions,source.indices,center);
 let volume=getVolume(positions,indices,center);
 if(!(originalVolume>0)||!(volume>0)||!Number.isFinite(originalVolume)||!Number.isFinite(volume))
  throw Error('Sparse preview requires closed solids with nonzero volume.');
 if(preserve&&volume!==originalVolume){
  const scale=Math.cbrt(originalVolume/volume);
  for(let i=0;i<positions.length;i++){
   const c=center[i%3];
   positions[i]=c+(positions[i]-c)*scale;
  }
  if(buildSculptConnectivity(positions,indices).boundaryCount)throw Error('Volume scaling left an open sparse surface.');
  volume=getVolume(positions,indices,center);
  if(!(volume>0)||!Number.isFinite(volume))throw Error('Sparse volume scaling lost precision.');
 }
 return {originalVolume,volume};
}

function projectAttributes({parts,uvCharts,resolution,projectionBudget,projection},surface,emit,retainedCharts,rejectCollapsedUv=false){
 emit({stage:'attributes',completed:0,total:1});
 const output={...surface,resolution};
 const context=projection??(uvCharts||parts.some(p=>p.mask||p.colors||p.faceIds||p.materialIds)?createSurfaceProjection(parts,projectionBudget):undefined);
 transferRegions(parts,output,context);
 if(parts[0].faceIds&&new Set(output.faceIds).size!==new Set(parts[0].faceIds).size)
  throw new SparseCapacityError('Sparse remesh lost a face set. Try a finer grid or turn off detail reduction.');
 if(uvCharts){
  transferSparseUv(parts[0],output,uvCharts,retainedCharts,{projection:context,copySourceColors:!!parts[0].materialIds,rejectCollapsedUv});
  if(uvCharts.internalSeams)output.wrappedUvSeams=uvCharts.internalSeams;
 }
 if(parts[0].faceIds&&parts[0].materialIds&&!samePairs(
  regionPairs(parts[0].faceIds,parts[0].materialIds),regionPairs(output.faceIds,output.materialIds)))
  throw new SparseCapacityError('Sparse remesh changed a face set and material pairing. Try a finer grid or turn off detail reduction.');
 if(context)output.projectionStats=context.stats();
 emit({stage:'attributes',completed:1,total:1});
 return output;
}

function finish(job,band,preserve,emit,prepared){
 if(!prepared)emit({stage:'surface',completed:0,total:1});
 const {positions,indices,shellSignature}=prepared??reconstructSparseSurface(band.field,
  {origin:band.origin,voxelSize:band.voxelSize,maxTriangles:job.budget,includeShellSignature:true});
 const sourceShape=job.sourceShape??closedShellSignature(job.source.positions,job.source.indices);
 if((shellSignature??closedShellSignature(positions,indices))!==sourceShape){
  let separate=false;
  if(sourceShape.includes(',')){
   try{splitShells(job.source,job.resolution,job.budget);separate=true;}catch{}
  }
  throw new SparseCapacityError('Sparse preview would change the closed shell topology. '+
   (separate?'Try Separate shell grids for these detached parts.':'Try a finer grid.'));
 }
 const volume=job.sharedShells?restoreSharedVolumes(job,{positions,indices},preserve):volumeAndScale(job.source,{positions,indices},job.plan.center,preserve);
 emit({stage:'surface',completed:1,total:1});
 const {rawFieldBytes,fieldBytes,compactedBlocks}=band;
 return projectAttributes(job,{positions,indices,...volume,...(compactedBlocks?{fieldStorage:{rawFieldBytes,fieldBytes,compactedBlocks}}:{})},
  emit,prepared?.charts,prepared?.rejectCollapsedUv);
}

function shellBounds(positions){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 positions.forEach((p,i)=>{const k=i%3;min[k]=Math.min(min[k],p);max[k]=Math.max(max[k],p);});
 return {min,max};
}

function separation(a,b){
 return Math.max(...a.min.map((lo,k)=>Math.max(b.min[k]-a.max[k],lo-b.max[k])));
}

function shellGroups({positions,indices}){
 const {faces,twin,boundaryCount}=buildSculptConnectivity(positions,indices);
 if(boundaryCount)throw Error('Separate shell grids need a closed consistently wound mesh.');
 const seen=new Uint8Array(faces.length),groups=[];
 for(let start=0;start<faces.length;start++){
  if(seen[start])continue;
  if(groups.length===8)throw Error('Separate shell grids support two to eight separated solids.');
  const queue=[start];seen[start]=1;
  for(let i=0;i<queue.length;i++)for(let k=0;k<3;k++){
   const next=Math.floor(twin[3*queue[i]+k]/3);
   if(!seen[next]){seen[next]=1;queue.push(next);}
  }
  groups.push(queue);
 }
 return {faces,groups};
}

function extractShell(positions,faces,queue){
  const points=[],corners=[],ids=new Map();
  for(const face of queue)for(const id of faces[face]){
   if(!ids.has(id)){
    ids.set(id,points.length/3);points.push(positions[id*3],positions[id*3+1],positions[id*3+2]);
   }
   corners.push(ids.get(id));
  }
  const mesh={positions:Float32Array.from(points),indices:Uint32Array.from(corners)};
  return {mesh,slots:[...ids.keys()],euler:ids.size-queue.length/2};
}

function splitShells(source,resolution,budget,topology=shellGroups(source)){
 const {positions}=source,{faces,groups}=topology,shells=[];
 for(const queue of groups){
  const {mesh,euler}=extractShell(positions,faces,queue);
  const plan=planRemesh([mesh],resolution,budget,{estimateScanlines:false});
  const bounds=shellBounds(mesh.positions);
  if(!(getVolume(mesh.positions,mesh.indices,plan.center,true)>0))
   throw Error('Separate shell grids need outward-facing closed solids, not cavities.');
  for(const other of shells)if(separation(bounds,other.bounds)<=2*(plan.voxel+other.plan.voxel))
   throw Error('Separate shell grids need well-separated bounds; turn them off for overlapping, nested or nearby shells.');
  shells.push({mesh,plan,bounds,sourceFaces:queue,euler});
 }
 if(shells.length<2)throw Error('Separate shell grids need at least two separated solids in one mesh.');
 return shells;
}

// A common grid can preserve relative placement only when the islands are
// resolved separately. Never match by traversal order or aggregate volume.
function sharedGridShells(job){
 const topology=shellGroups(job.source);
 if(topology.groups.length===1)return;
 const shells=splitShells(job.source,job.resolution,job.budget,topology);
 const voxel=job.plan.voxel;
 for(const [i,shell] of shells.entries()){
  const {min,max}=shell.bounds;
  if(min.some((lo,k)=>max[k]-lo<2*voxel)||
     shells.slice(0,i).some(other=>separation(shell.bounds,other.bounds)<=2*voxel))
   throw new SparseCapacityError('Shared grid cannot resolve these solids. Try Separate shell grids or a finer grid.');
 }
 return shells;
}

function restoreSharedVolumes(job,surface,preserve){
 const sources=new Set(job.sharedShells),finished=[];
 let originalVolume=0,volume=0;
 const invalid=()=>new SparseCapacityError('Shared reconstruction changed a solid. Try Separate shell grids or a finer grid.');
 const topology=shellGroups(surface);
 if(topology.groups.length!==sources.size)throw invalid();
 for(const queue of topology.groups){
  const {mesh,slots,euler}=extractShell(surface.positions,topology.faces,queue);
  const bounds=shellBounds(mesh.positions);
  const matches=[...sources].filter(s=>s.euler===euler&&['min','max'].every(side=>
   bounds[side].every((v,k)=>Math.abs(s.bounds[side][k]-v)<=job.plan.voxel)));
  if(matches.length!==1)throw invalid();
  const source=matches[0],center=source.plan.center;
  sources.delete(source);
  if(!(getVolume(mesh.positions,mesh.indices,center,true)>0))throw invalid();
  const size=volumeAndScale(source.mesh,mesh,center,preserve);
  const scaled=shellBounds(mesh.positions);
  if(finished.some(other=>separation(scaled,other)<=0))throw invalid();
  finished.push(scaled);
  originalVolume+=size.originalVolume;volume+=size.volume;
  if(preserve)slots.forEach((id,i)=>surface.positions.set(mesh.positions.subarray(i*3,i*3+3),id*3));
 }
 return {originalVolume,volume,sharedShellCount:finished.length};
}

function divideShellBudget(counts,budget){
 const total=counts.reduce((sum,n)=>sum+n,0),minimum=4*counts.length;
 if(total<=budget)return counts;
 const shares=counts.map((n,i)=>{
  const ideal=(n-4)*(budget-minimum)/(total-minimum);
  return {i,triangles:4+Math.floor(ideal),left:ideal%1,max:n};
 });
 let extra=budget-shares.reduce((sum,share)=>sum+share.triangles,0);
 for(const share of [...shares].sort((a,b)=>b.left-a.left||a.i-b.i)){
  if(extra>0&&share.triangles<share.max){share.triangles++;extra--;}
 }
 return shares.map(share=>share.triangles);
}

// Keep fine cells on steep paint/alpha/mask transitions. A half-range
// change within a coarse cell diagonal would disappear at its center.
function sharpPaintFaces({positions,indices,mask,colors},voxel){
 if(!mask&&!colors)return;
 const width=colors?.length/(positions.length/3),limit=8*voxel*voxel;
 let marked;
 for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
  const a=indices[i+k],b=indices[i+(k+1)%3];
  const x=positions[3*a]-positions[3*b],y=positions[3*a+1]-positions[3*b+1],z=positions[3*a+2]-positions[3*b+2];
  if(x*x+y*y+z*z>limit)continue;
  let sharp=mask&&Math.abs(mask[a]-mask[b])>=.5;
  for(let c=0;c<width&&!sharp;c++)sharp=Math.abs(colors[a*width+c]-colors[b*width+c])>=.5;
  if(sharp){
   (marked??=new Uint8Array(indices.length/3))[i/3]=1;
   break;
  }
 }
 return marked;
}

function mixedRegionSampler(job,voxel=job.plan.voxel){
 const part=job.parts[0];
 const triangleChart=job.uvCharts?.chartCount>1?job.uvCharts.triangleChart:undefined;
 const sharp=sharpPaintFaces(part,voxel);
 if(!sharp&&!triangleChart&&!part.faceIds?.some(v=>v!==part.faceIds[0])&&!part.materialIds?.some(v=>v!==part.materialIds[0]))return;
 job.projection??=createSurfaceProjection(job.parts,job.projectionBudget);
 return createSparseRegionSampler(part,job.projection,triangleChart,sharp);
}

function mixedCellStats({coarseCells,fineCells,protectedCells}){
 return {coarseCells,fineCells,...(protectedCells?{protectedCells}:{})};
}

function hierarchicalGrid(mesh,plan,cells,budget,mixedCells,onProgress,sampleRegion){
 const size=2**Math.ceil(Math.log2(cells+4));
 const shape=closedShellSignature(mesh.positions,mesh.indices);
 const band=sampleAdaptiveMesh(mesh,{origin:plan.center,size,voxelSize:plan.voxel,maxChunks:1024,
  certifiedPlanes:true,mergeCoplanarPairs:true,compactBlocks:true,packCells:true,onProgress});
 onProgress({stage:'surface',completed:0,total:1});
 const surfaceOptions={origin:band.origin,voxelSize:band.voxelSize,candidateCells:band.cells,maxTriangles:budget,includeShellSignature:true,sampleRegion,
  onCandidateProgress:(processedCells,totalCells)=>onProgress({stage:'surface',completed:0,total:1,processedCells,totalCells})};
 const surface=mixedCells?reconstructSparseMixedCells(band.field,surfaceOptions):reconstructSparseSurface(band.field,surfaceOptions);
 if(surface.indices.length/3>budget)throw new SparseCapacityError('Mixed-size surface exceeds the triangle budget.');
 if(surface.shellSignature!==shape)
  throw new SparseCapacityError('Hierarchical sampling would change the closed shell topology. Try a finer grid.');
 return {band,surface,sourceShape:shape};
}

async function previewShells(job,preserve,{onProgress,runShard,signMode,adaptiveDensity,mixedCells,hierarchicalField}){
 const shells=splitShells(job.source,job.resolution,job.budget);
 const raw=[],rawLimit=adaptiveDensity?40000:job.budget;
 let rawTriangles=0,rawVertices=0,reconstructionTriangles=0;
 const mixedStats={coarseCells:0,fineCells:0,protectedCells:0},hierarchicalStats={};
 let signingWorkers=1,windingEvaluations=0,rayTriangleTests=0,parallelFallbackReason;
 for(const [i,{mesh,plan}] of shells.entries()){
  const sampleRegion=mixedCells?mixedRegionSampler(job,plan.voxel):undefined;
  const emit=event=>onProgress?.({...event,shell:i+1,shellCount:shells.length});
  const options={...samplingOptions({...job,plan},emit),signMode};
  if(rawLimit-reconstructionTriangles<4)throw new SparseCapacityError('Separate shell grids exceed the triangle budget.');
  let band,surface;
  const remaining=rawLimit-reconstructionTriangles;
  if(hierarchicalField){
   ({band,surface}=hierarchicalGrid(mesh,plan,job.resolution,remaining,mixedCells,options.onProgress,sampleRegion));
   for(const [key,value] of Object.entries(band.stats))
    if(Number.isFinite(value))hierarchicalStats[key]=(hierarchicalStats[key]??0)+value;
  }else{
   band=await signSparseField(prepareSparseField(mesh,options),{...options,runShard,createWorker:null});
   options.onProgress({stage:'surface',completed:0,total:1});
   const surfaceOptions={origin:band.origin,voxelSize:band.voxelSize,sampleRegion};
   surface=mixedCells?reconstructSparseMixedCells(band.field,surfaceOptions):
     reconstructSparseSurface(band.field,{...surfaceOptions,maxTriangles:remaining});
  }
  reconstructionTriangles+=surface.indices.length/3;
  if(reconstructionTriangles>rawLimit)throw new SparseCapacityError('Separate shell grids exceed the triangle budget.');
  raw.push(surface);rawTriangles+=surface.rawTriangles??surface.indices.length/3;rawVertices+=surface.positions.length/3;
  if(mixedCells){mixedStats.coarseCells+=surface.coarseCells;mixedStats.fineCells+=surface.fineCells;mixedStats.protectedCells+=surface.protectedCells;}
  if(rawVertices>20000)throw new SparseCapacityError('Separate shell grids exceed the vertex budget.');
  signingWorkers=Math.max(signingWorkers,band.signingWorkers??1);
  windingEvaluations+=band.stats?.windingEvaluations??band.windingEvaluations??0;
  rayTriangleTests+=band.stats?.rayTriangleTests??band.rayTriangleTests??0;
  parallelFallbackReason??=band.parallelFallbackReason;
  options.onProgress({stage:'surface',completed:1,total:1});
 }
 const sourceCounts=raw.map(surface=>surface.indices.length/3);
 const wrappedCharts=new Set();
 const {seamPairs,triangleChart}=job.uvCharts??{};
 if(adaptiveDensity&&seamPairs)for(const face of seamPairs)wrappedCharts.add(triangleChart[face]);
 const assemble=async budget=>{
  const targets=divideShellBudget(sourceCounts,budget),outputs=[];
  let count=0,vertices=0,originalVolume=0,volume=0,sampleDeviation=0,rejectCollapsedUv=false;
  if(adaptiveDensity&&job.uvCharts)job.projection=createSurfaceProjection(job.parts,job.projectionBudget);
  for(const [i,{mesh,plan,euler,sourceFaces}] of shells.entries()){
   let output=raw[i];
   if(adaptiveDensity){
    if(job.uvCharts){
     const {chartCount}=job.uvCharts;
     const labels=sampleSparseUvCharts(job.parts[0],output,triangleChart,job.projection);
     const charts=new Set(sourceFaces.map(face=>triangleChart[face]));
     if([...charts].some(chart=>wrappedCharts.has(chart))&&output.indices.length/3>targets[i]){
      if(charts.size!==1)throw Error('Separate grid reduction needs one chart on each solid with wrapped UV seams.');
      output=await fitSparseTriangleBudget(output,targets[i],plan.voxel);
      output.charts=new Uint16Array(output.indices.length/3).fill(charts.values().next().value);
      rejectCollapsedUv=true;
     }else output=await fitChartedSparseBudget(output,targets[i],plan.voxel,labels,chartCount);
    }else output=await fitSparseTriangleBudget(output,targets[i],plan.voxel);
   }
   if(preserve&&output.positions===raw[i].positions)output={...output,positions:output.positions.slice()};
   const size=volumeAndScale(mesh,output,plan.center,preserve),bounds=shellBounds(output.positions);
   if(shellGroups(output).groups.length!==1||new Set(output.indices).size-output.indices.length/6!==euler)
    throw new SparseCapacityError('Separate grids changed a shell topology. Adjust the resolution or triangle budget.');
   if(outputs.some(other=>separation(bounds,other.bounds)<=0))throw Error('Reconstructed shell bounds overlap. Use a single grid.');
   outputs.push({...output,bounds});count+=output.indices.length/3;vertices+=output.positions.length/3;
   originalVolume+=size.originalVolume;volume+=size.volume;
   sampleDeviation=Math.max(sampleDeviation,output.sampleDeviation??0);
  }
  const positions=new Float32Array(vertices*3),indices=new Uint32Array(count*3);
  const retainedCharts=adaptiveDensity&&job.uvCharts?new Uint16Array(count):undefined;
  let vertex=0,slot=0;
  for(const output of outputs){
   positions.set(output.positions,vertex*3);
   retainedCharts?.set(output.charts,slot/3);
   for(const id of output.indices)indices[slot++]=id+vertex;
   vertex+=output.positions.length/3;
  }
  return {...projectAttributes(job,{positions,indices,originalVolume,volume},
   samplingOptions(job,onProgress).onProgress,retainedCharts,rejectCollapsedUv),sampleDeviation};
 };
 let result,uvBudgetRetried;
 try{result=await assemble(job.budget);}
 catch(error){
  if(!(error instanceof CollapsedSparseUvError))throw error;
  // The simplifier is non-monotonic near wraps. Try one slightly smaller
  // target on the already built grids; never exceed the requested budget.
  const alternate=Math.floor(job.budget*.95/4)*4;
  if(alternate<1000)throw error;
  try{result=await assemble(alternate);uvBudgetRetried=alternate;}
  catch(retryError){if(retryError instanceof SparseCapacityError)throw error;throw retryError;}
 }
 return {...result,...(uvBudgetRetried?{uvBudgetRetried}:{}),
  shellVoxels:shells.map(shell=>shell.plan.voxel),signingWorkers,windingEvaluations,rayTriangleTests,signMode:hierarchicalField?'scanline':signMode,
  ...(hierarchicalField?{hierarchicalStats}:{}),
  ...(adaptiveDensity||mixedCells?{rawTriangles}:{}),...(mixedCells?{mixedCells:mixedCellStats(mixedStats)}:{}),parallelFallback:!!parallelFallbackReason,parallelFallbackReason};
}


export function runSparseRemesh(parts,resolution,budget,preserve=false,{onProgress,signMode='winding',projectionBudget}={}){
 const job=prepare(parts,resolution,budget,projectionBudget),options={...samplingOptions(job,onProgress),signMode};
 return finish(job,voxelizeSparseMesh(job.source,options),preserve,options.onProgress);
}

export async function runSparsePreviewInWorker(parts,resolution,budget,preserve=false,{onProgress,runShard,signMode='winding',adaptiveDensity=false,localShells=false,mixedCells=false,hierarchicalField=false,projectionBudget}={}){
 const auto=resolution==='auto',attemptedResolutions=[];
 for(const cells of auto?[40,24,16]:[resolution]){
  attemptedResolutions.push(cells);
  try{
   const job=prepare(parts,cells,budget,projectionBudget),options={...samplingOptions(job,onProgress),signMode};
   if(hierarchicalField&&(adaptiveDensity||runShard))
    throw Error('Hierarchical sampling cannot combine with flat-detail reduction or parallel signing.');
   if((hierarchicalField||mixedCells)&&!localShells)job.sharedShells=sharedGridShells(job);
   if(hierarchicalField&&!localShells){
    const {band,surface:prepared,sourceShape}=hierarchicalGrid(job.source,job.plan,cells,budget,mixedCells,options.onProgress,mixedCells?mixedRegionSampler(job):undefined);
    const emit=options.onProgress,charts=job.uvCharts;
    const canRetry=mixedCells&&!prepared.coarseCells&&!job.sharedShells&&
      charts?.chartCount===1&&charts.internalSeams&&charts.poleVertices?.length;
    // The retry uses the already sampled field and the same projection
    // meter. Keep the original preview unless the alternative actually
    // repairs both UV maps within the user's existing work/triangle limits.
    if(canRetry)job.projection??=createSurfaceProjection(job.parts,job.projectionBudget);
    const common={hierarchicalStats:band.stats,signingWorkers:1,attemptedResolutions,signMode:'scanline'};
    const result=finish({...job,sourceShape},band,preserve,emit,prepared);
    if(canRetry&&result.wrappedUvCollapsedFaces>0){
     try{
      emit({stage:'surface',completed:0,total:1});
      const candidate=reconstructSparseSurface(band.field,{origin:band.origin,voxelSize:band.voxelSize,
        candidateCells:band.cells,maxTriangles:Math.min(40000,budget*3),includeShellSignature:true});
      if(candidate.shellSignature===sourceShape&&candidate.indices.length>budget*3){
       // The dual cells can also flatten entire strips along zero-valued
       // lattice lines. Fit the regular surface to the original preview size
       // before projecting, using the same region and projection guards.
       const target=result.indices.length/3;
       const fitted=await fitSparseTriangleBudget(candidate,target,band.voxelSize);
       const reduced=finish({...job,sourceShape},band,preserve,emit,fitted);
       if(reduced.wrappedUvCollapsedFaces===0&&reduced.wrappedUvStretchFaces<=result.wrappedUvStretchFaces)
        return {...reduced,...common,poleUvFallback:true,rawTriangles:candidate.indices.length/3,
         sampleDeviation:fitted.sampleDeviation};
      }else if(candidate.shellSignature===sourceShape){
       const regular=finish({...job,sourceShape},band,preserve,emit,candidate);
       if(regular.wrappedUvCollapsedFaces===0&&regular.wrappedUvStretchFaces<=result.wrappedUvStretchFaces)
        return {...regular,...common,poleUvFallback:true};
      }
     }catch(error){if(!(error instanceof SparseCapacityError))throw error;}
    }
    return {...result,...common,
     ...(mixedCells?{mixedCells:mixedCellStats(prepared),rawTriangles:prepared.rawTriangles,
       sampleDeviation:prepared.sampleDeviation}:{})};
   }
   if(mixedCells&&adaptiveDensity)
    throw Error('Mixed-size cells support no other density mode.');
   if(adaptiveDensity&&!localShells&&job.uvCharts?.internalSeams&&job.uvCharts.chartCount!==1)throw Error('Textured reduction needs a single chart when the source has wrapped seams.');
   if(localShells)return {...await previewShells(job,preserve,{onProgress,runShard,signMode,adaptiveDensity,mixedCells,hierarchicalField}),attemptedResolutions};
   const band=await signSparseField(prepareSparseField(job.source,options),{...options,runShard,createWorker:null});
   let prepared,rawTriangles,mixedStats;
   if(mixedCells){
    options.onProgress({stage:'surface',completed:0,total:1});
    prepared=reconstructSparseMixedCells(band.field,{origin:band.origin,voxelSize:band.voxelSize,includeShellSignature:true,sampleRegion:mixedRegionSampler(job)});
    if(prepared.indices.length/3>budget)throw new SparseCapacityError('Mixed-size surface exceeds the triangle budget.');
    mixedStats=mixedCellStats(prepared);
    rawTriangles=prepared.rawTriangles;
   }else if(adaptiveDensity){
    options.onProgress({stage:'surface',completed:0,total:1});
    const raw=reconstructSparseSurface(band.field,{origin:band.origin,voxelSize:band.voxelSize});
    rawTriangles=raw.indices.length/3;
    if(job.uvCharts?.internalSeams){
     prepared={...await fitSparseTriangleBudget(raw,budget,band.voxelSize),rejectCollapsedUv:rawTriangles>budget};
    }else if(job.uvCharts){
     job.projection=createSurfaceProjection(job.parts,projectionBudget);
     prepared=await fitChartedSparseBudget(raw,budget,band.voxelSize,
       sampleSparseUvCharts(job.parts[0],raw,job.uvCharts.triangleChart,job.projection),job.uvCharts.chartCount);
    }else prepared=await fitSparseTriangleBudget(raw,budget,band.voxelSize);
   }
   return {...finish(job,band,preserve,options.onProgress,prepared),rawTriangles,mixedCells:mixedStats,sampleDeviation:prepared?.sampleDeviation,signingWorkers:band.signingWorkers,
    parallelFallback:band.parallelFallback,parallelFallbackReason:band.parallelFallbackReason,attemptedResolutions,
    signMode:band.signMode,scanAxis:band.scanAxis,rayTriangleTests:band.rayTriangleTests,windingEvaluations:band.windingEvaluations,alternateQueries:band.alternateQueries};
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
