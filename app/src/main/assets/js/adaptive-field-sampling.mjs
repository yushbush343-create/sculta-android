import {SparseCapacityError,SparseSculptVolume,SparseCandidateCells} from './sparse-sculpt-volume.mjs';

import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {createSurfaceProjection,nearestSurfaceDistance} from './region-transfer.mjs';
import {createScanlineSigner} from './sparse-sign-core.mjs';
import {createPlanarTileCertifier} from './adaptive-planar-tiles.mjs';

const MAX_SAMPLES=200000,MAX_NODES=250000;
const OFFSETS=Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,(i>>2)&1]);

// A true signed-distance sampler is 1-Lipschitz. If the signed distance at
// a block's center is greater in magnitude than the block's half-diagonal,
// every point in that block has the same sign; no leaf there can cross.
export function sampleAdaptiveCrossings(sample,{origin,size,maxSamples=MAX_SAMPLES,maxNodes=MAX_NODES,includeZeroBoundary=false,packCells=false,onCrossing,certifyPlane,onProgress}={}){
 if(typeof sample!=='function')throw new TypeError('Expected a signed-distance sampler.');
 if(!Number.isInteger(size)||size<2||size>128||(size&(size-1)))
  throw new RangeError('Adaptive field size must be a power of two from 2 to 128.');
 if(!Array.isArray(origin)||origin.length!==3||!Array.from(origin).every(v=>Number.isInteger(v)&&Math.abs(v)<=1e9-size))
  throw new RangeError('Adaptive field needs a bounded integer origin.');
 for(const [value,limit,name] of [[maxSamples,MAX_SAMPLES,'sample'],[maxNodes,MAX_NODES,'node']]){
  if(!Number.isInteger(value)||value<1||value>limit)throw new RangeError('Invalid adaptive '+name+' budget.');
 }
 const stride=size+1,cache=new Map(),cells=packCells?new SparseCandidateCells(origin,size):[];
 let visited=0,prunedInterior=0,prunedExterior=0,leafCells=0,exactSamples=0,analyticSamples=0,certifiedBlocks=0;
 let nextProgress=512,interval=512;
 function report(completed){onProgress?.({stage:'sample',completed,total:1,visited});}
 const read=(x,y,z,plane)=>{
  const key=x+stride*(y+stride*z),old=cache.get(key);
  if(old!==undefined)return old;
  if(cache.size>=maxSamples)throw new SparseCapacityError('Adaptive sample budget exceeded.');
  const point=[origin[0]+x,origin[1]+y,origin[2]+z];
  let d;
  if(plane){d=(point[plane.axis]-plane.offset)*plane.sign;if(Math.abs(d)<=1e-10)d=0;analyticSamples++;}
  else{d=sample(...point);exactSamples++;}
  if(d===0)d=0;
  if(!Number.isFinite(d))throw Error('The adaptive sampler returned a non-finite distance.');
  cache.set(key,d);return d;
 };
 function visit(x,y,z,width,plane){
  if(++visited>maxNodes)throw new SparseCapacityError('Adaptive node budget exceeded.');
  if(onProgress&&visited===nextProgress){report(0);interval=Math.ceil(interval*1.2);nextProgress+=interval;}
  if(width===1){
   leafCells++;
   const corners=OFFSETS.map(([a,b,c])=>read(x+a,y+b,z+c,plane));
   if(corners.some(v=>v<0)&&corners.some(v=>v>=0)||includeZeroBoundary&&corners.includes(0)){
    const p=[origin[0]+x,origin[1]+y,origin[2]+z];
    if(packCells)cells.append(x,y,z);else cells.push(p);
    onCrossing?.(p,corners);
   }
   return;
  }
  const half=width/2,center=read(x+half,y+half,z+half,plane),radius=half*Math.sqrt(3);
  // On the numeric boundary refine rather than claiming that a cell is empty.
  if(Math.abs(center)>radius+1e-10*Math.max(1,Math.abs(center))){
   if(center<0)prunedInterior++;else prunedExterior++;
   return;
  }
  if(!plane&&certifyPlane&&width<=4){
  plane=certifyPlane([origin[0]+x,origin[1]+y,origin[2]+z],width);
  if(plane)certifiedBlocks++;
 }
 for(const [a,b,c] of OFFSETS)visit(x+a*half,y+b*half,z+c*half,half,plane);
 }
 report(0);
 visit(0,0,0,size);
 report(1);
 return {cells,stats:{...(packCells?{candidateCells:cells.length,candidateCellBytes:cells.allocatedBytes}:{}),samples:cache.size,exactSamples,analyticSamples,certifiedBlocks,visited,leafCells,prunedInterior,prunedExterior}};
}

// Independently verified mesh oracle. This produces exact crossing corners
// rather than pretending to be a complete narrow band for legacy extraction.
export function sampleAdaptiveMesh(mesh,{voxelSize=1,origin=[0,0,0],size=32,maxChunks=512,maxSamples,maxNodes,certifiedPlanes=false,mergeCoplanarPairs=false,compactBlocks=false,packCells=false,onProgress}={}){
 if(!Number.isFinite(voxelSize)||voxelSize<=0||!Array.isArray(origin)||origin.length!==3||
   !Array.from(origin).every(Number.isFinite))throw new RangeError('Invalid adaptive mesh grid transform.');
 if(!Number.isInteger(size)||size<2||size>128||(size&(size-1)))
  throw new RangeError('Adaptive field size must be a power of two from 2 to 128.');
 const {positions,indices}=mesh??{};
 if(!(positions instanceof Float32Array)||positions.length>60000||
    !(indices instanceof Uint32Array)||indices.length>120000)throw new Error('Expected a bounded indexed adaptive mesh.');
 const topology=buildSculptConnectivity(positions,indices);
 if(topology.boundaryCount)throw Error('Adaptive sampling requires a closed consistently wound mesh.');
 const grid=Float64Array.from(positions,(v,i)=>(v-origin[i%3])/voxelSize);
 const radius=size/2,gridOrigin=[-radius,-radius,-radius];
 if(grid.some(v=>!Number.isFinite(v)||Math.abs(v)>=radius-1))
  throw new SparseCapacityError('Adaptive sample grid needs a one-cell border around the source.');
 const triangles=Float64Array.from({length:indices.length*3},(_,i)=>grid[3*indices[Math.floor(i/3)]+i%3]);
 const projection=createSurfaceProjection([{positions:grid,indices}],1000000);
 const scanner=createScanlineSigner(triangles,2000000),field=new SparseSculptVolume({maxChunks});
 let certifyPlane;
 if(certifiedPlanes&&topology.faces.length<=128){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  grid.forEach((v,i)=>{const k=i%3;lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v);});
  const thickEnough=lo.every((v,k)=>hi[k]-v>4);

  const reached=new Set([0]),queue=[0];
  for(let i=0;i<queue.length;i++)for(let j=0;j<3;j++){
   const next=Math.floor(topology.twin[queue[i]*3+j]/3);
   if(!reached.has(next)){reached.add(next);queue.push(next);}
  }
  if(thickEnough&&reached.size===topology.faces.length)certifyPlane=createPlanarTileCertifier(triangles,{mergeCoplanarPairs});
 }
 const result=sampleAdaptiveCrossings((x,y,z)=>{
  const distance=nearestSurfaceDistance(projection,[x,y,z]);
  return distance<=1e-10?0:scanner.signPoint(x,y,z,distance);
 },{
  origin:gridOrigin,size,maxSamples,maxNodes,includeZeroBoundary:true,packCells,certifyPlane,onProgress,
  onCrossing([x,y,z],corners){
   for(const [i,[a,b,c]] of OFFSETS.entries())field.set(x+a,y+b,z+c,corners[i]);
  }
 });
 const rawFieldBytes=field.stats.allocatedBytes,compactedBlocks=compactBlocks?field.compactSparseBlocks():0;
 return {...result,field,origin:origin.slice(),voxelSize,stats:{...result.stats,rawFieldBytes,fieldBytes:field.stats.allocatedBytes,compactedBlocks,
  ...projection.stats(),certificateVisits:certifyPlane?.visits??0,rayTriangleTests:scanner.rayTriangleTests,windingEvaluations:scanner.windingEvaluations}};
}
