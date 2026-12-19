import {SparseCapacityError,SparseSculptVolume} from './sparse-sculpt-volume.mjs';

import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {createSurfaceProjection,nearestSurfaceDistance} from './region-transfer.mjs';
import {createScanlineSigner} from './sparse-sign-core.mjs';

const MAX_SAMPLES=200000,MAX_NODES=250000;
const OFFSETS=Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,(i>>2)&1]);

// A true signed-distance sampler is 1-Lipschitz. If the signed distance at
// a block's center is greater in magnitude than the block's half-diagonal,
// every point in that block has the same sign; no leaf there can cross.
export function sampleAdaptiveCrossings(sample,{origin,size,maxSamples=MAX_SAMPLES,maxNodes=MAX_NODES,includeZeroBoundary=false,onCrossing}={}){
 if(typeof sample!=='function')throw new TypeError('Expected a signed-distance sampler.');
 if(!Number.isInteger(size)||size<2||size>128||(size&(size-1)))
  throw new RangeError('Adaptive field size must be a power of two from 2 to 128.');
 if(!Array.isArray(origin)||origin.length!==3||!Array.from(origin).every(v=>Number.isInteger(v)&&Math.abs(v)<=1e9-size))
  throw new RangeError('Adaptive field needs a bounded integer origin.');
 for(const [value,limit,name] of [[maxSamples,MAX_SAMPLES,'sample'],[maxNodes,MAX_NODES,'node']]){
  if(!Number.isInteger(value)||value<1||value>limit)throw new RangeError('Invalid adaptive '+name+' budget.');
 }
 const stride=size+1,cache=new Map(),cells=[];
 let visited=0,prunedInterior=0,prunedExterior=0,leafCells=0;
 const read=(x,y,z)=>{
  const key=x+stride*(y+stride*z),old=cache.get(key);
  if(old!==undefined)return old;
  if(cache.size>=maxSamples)throw new SparseCapacityError('Adaptive sample budget exceeded.');
  const d=sample(origin[0]+x,origin[1]+y,origin[2]+z);
  if(!Number.isFinite(d))throw Error('The adaptive sampler returned a non-finite distance.');
  cache.set(key,d);return d;
 };
 function visit(x,y,z,width){
  if(++visited>maxNodes)throw new SparseCapacityError('Adaptive node budget exceeded.');
  if(width===1){
   leafCells++;
   const corners=OFFSETS.map(([a,b,c])=>read(x+a,y+b,z+c));
   if(corners.some(v=>v<0)&&corners.some(v=>v>=0)||includeZeroBoundary&&corners.includes(0)){
    const p=[origin[0]+x,origin[1]+y,origin[2]+z];
    cells.push(p);
    onCrossing?.(p,corners);
   }
   return;
  }
  const half=width/2,center=read(x+half,y+half,z+half),radius=half*Math.sqrt(3);
  // On the numeric boundary refine rather than claiming that a cell is empty.
  if(Math.abs(center)>radius+1e-10*Math.max(1,Math.abs(center))){
   if(center<0)prunedInterior++;else prunedExterior++;
   return;
  }
  for(const [a,b,c] of OFFSETS)visit(x+a*half,y+b*half,z+c*half,half);
 }
 visit(0,0,0,size);
 return {cells,stats:{samples:cache.size,visited,leafCells,prunedInterior,prunedExterior}};
}

// Independently verified mesh oracle. This produces exact crossing corners
// rather than pretending to be a complete narrow band for legacy extraction.
export function sampleAdaptiveMesh(mesh,{voxelSize=1,origin=[0,0,0],size=32,maxChunks=512,maxSamples,maxNodes}={}){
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
 let nearGridZero=false;
 const result=sampleAdaptiveCrossings((x,y,z)=>scanner.signPoint(x,y,z,nearestSurfaceDistance(projection,[x,y,z])),{
  origin:gridOrigin,size,maxSamples,maxNodes,includeZeroBoundary:true,
  onCrossing([x,y,z],corners){
   for(const [i,[a,b,c]] of OFFSETS.entries()){
    if(Math.abs(corners[i])<=1e-7)nearGridZero=true;
    field.set(x+a,y+b,z+c,corners[i]);
   }
  }
 });
 return {...result,field,origin:origin.slice(),voxelSize,nearGridZero,stats:{...result.stats,
  ...projection.stats(),rayTriangleTests:scanner.rayTriangleTests,windingEvaluations:scanner.windingEvaluations}};
}
