import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseSculptVolume,SparseCapacityError} from './sparse-sculpt-volume.mjs';
import {signSparseBlock,createScanlineSigner} from './sparse-sign-core.mjs';
export {signSparseBlock} from './sparse-sign-core.mjs';

const MAX_VISITS=2000000,MAX_WINDING=2000000;
const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

function segment(a,b){
 const ab=minus(b,a);
 return {a,ab,len2:dot(ab,ab)};
}
function segmentDistanceSquared(x,y,z,{a,ab,len2}){
 const wx=x-a[0],wy=y-a[1],wz=z-a[2],dx=ab[0],dy=ab[1],dz=ab[2];
 const t=Math.min(1,Math.max(0,(wx*dx+wy*dy+wz*dz)/len2));
 const u=wx-dx*t,v=wy-dy*t,w=wz-dz*t;
 return u*u+v*v+w*w;
}
function triangleDistanceSquared(x,y,z,{a,ab,ac,normal,normal2,sides}){
 const wx=x-a[0],wy=y-a[1],wz=z-a[2],nx=normal[0],ny=normal[1],nz=normal[2];
 const u=(wy*ac[2]-wz*ac[1])*nx+(wz*ac[0]-wx*ac[2])*ny+(wx*ac[1]-wy*ac[0])*nz;
 const v=(ab[1]*wz-ab[2]*wy)*nx+(ab[2]*wx-ab[0]*wz)*ny+(ab[0]*wy-ab[1]*wx)*nz;
 if(u>=0&&v>=0&&u+v<=normal2)return (wx*nx+wy*ny+wz*nz)**2/normal2;
 return Math.min(segmentDistanceSquared(x,y,z,sides[0]),segmentDistanceSquared(x,y,z,sides[1]),segmentDistanceSquared(x,y,z,sides[2]));
}

function progressReporter(onProgress,stage,total){
 const stride=Math.max(1,Math.ceil(total/32));
 return completed=>{
  if(completed===0||completed===total||completed%stride===0)onProgress?.({stage,completed,total});
 };
}

export function prepareSparseField(mesh,{voxelSize=1,origin=[0,0,0],band=2,maxChunks=512,
 maxTriangleVisits=MAX_VISITS,maxWindingEvaluations=MAX_WINDING,signMode='winding',scanAxis='auto',scanAlternate=true,onProgress}={}){
 if(!['winding','scanline'].includes(signMode))throw new RangeError('Unknown sparse signing method.');
 if(!['auto','x','y','z'].includes(scanAxis))throw new RangeError('Unknown sparse scanline axis.');
 if(typeof scanAlternate!=='boolean')throw new TypeError('Invalid alternate scanline setting.');
 if(!Number.isFinite(voxelSize)||voxelSize<=0)throw new RangeError('Voxel size must be finite and positive.');
 if(!Array.isArray(origin)||origin.length!==3||![origin[0],origin[1],origin[2]].every(Number.isFinite))
  throw new RangeError('Expected a finite voxel grid origin.');
 if(!Number.isInteger(band)||band<1||band>4)throw new RangeError('Choose a sparse band of one to four voxels.');
 if(!Number.isInteger(maxTriangleVisits)||maxTriangleVisits<1||maxTriangleVisits>MAX_VISITS)
  throw new RangeError('Invalid sparse triangle visit budget.');
 if(!Number.isInteger(maxWindingEvaluations)||maxWindingEvaluations<1||maxWindingEvaluations>MAX_WINDING)
  throw new RangeError('Invalid sparse winding budget.');
 const {positions,indices}=mesh??{};
 if(!(positions instanceof Float32Array)||!(indices instanceof Uint32Array)||
   positions.length>60000||indices.length>120000)throw new TypeError('Sparse voxelization needs a bounded indexed triangle mesh.');
 const topology=buildSculptConnectivity(positions,indices);
 if(!topology.faces.length||topology.boundaryCount)
  throw new Error('Sparse voxelization requires a closed consistently wound mesh.');
 const vertices=Array.from({length:positions.length/3},(_,i)=>[0,1,2].map(k=>(positions[3*i+k]-origin[k])/voxelSize));
 if(vertices.some(v=>v.some(k=>!Number.isFinite(k)||Math.abs(k)>1e9)))
  throw new RangeError('Mesh exceeds the sparse voxel grid coordinate range.');
 const triangles=[];
 let triangleVisits=0;
 for(const ids of topology.faces){
  const [a,b,c]=ids.map(id=>vertices[id]),ab=minus(b,a),ac=minus(c,a),normal=cross(ab,ac),normal2=dot(normal,normal);
  if(!(normal2>0))throw new Error('Sparse voxelization does not accept degenerate triangles.');
  const lo=a.map((x,k)=>Math.ceil(Math.min(x,b[k],c[k])-band));
  const hi=a.map((x,k)=>Math.floor(Math.max(x,b[k],c[k])+band));
  triangleVisits+=lo.reduce((count,v,k)=>count*Math.max(0,hi[k]-v+1),1);
  if(triangleVisits>maxTriangleVisits)throw new SparseCapacityError('Sparse triangle visit budget exceeded. Use a coarser voxel size.');
  triangles.push({a,b,c,ab,ac,normal,normal2,sides:[segment(a,b),segment(b,c),segment(c,a)],lo,hi});
 }
 const field=new SparseSculptVolume({maxChunks}),band2=band*band;
 const sampleProgress=progressReporter(onProgress,'sample',triangles.length);
 let sampled=0;sampleProgress(sampled);
 for(const t of triangles){
  const [x0,y0,z0]=t.lo,[x1,y1,z1]=t.hi;
  for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
   const d2=triangleDistanceSquared(x,y,z,t);
   if(d2>band2)continue;
   field.setMin(x,y,z,Math.sqrt(d2));
  }
  sampleProgress(++sampled);
 }
 // Conservative work cap before making any angle evaluations. Unknown samples
 // stay unknown; the source mesh is not touched even if we exceed a budget.
 if(signMode==='winding'&&field.stats.samples*triangles.length>maxWindingEvaluations)
  throw new SparseCapacityError('Sparse winding budget exceeded. Use a coarser voxel size or a simpler mesh.');
 const signTriangles=new Float64Array(triangles.length*9);
 for(let i=0;i<triangles.length;i++){
  const {a,b,c}=triangles[i];
  signTriangles.set(a,i*9);signTriangles.set(b,i*9+3);signTriangles.set(c,i*9+6);
 }
 return {field,voxelSize,origin:origin.slice(),band,triangleVisits,signTriangles,signMode,scanAxis,scanAlternate,maxWindingEvaluations};
}

export function finishSparseField(plan,options={}){
 const {signTriangles,...result}=plan,{field}=result;
 const scanner=result.signMode==='scanline'?createScanlineSigner(signTriangles,result.maxWindingEvaluations,result.scanAxis,result.scanAlternate):null;
 const signProgress=progressReporter(options.onProgress,'sign',field.stats.chunks);
 let windingEvaluations=0,signedBlocks=0;signProgress(signedBlocks);
 // A private staging block is committed before advancing the iterator.
 const scratch=new Float32Array(8**3);
 for(const block of field.chunks({scratch})){
  const signed=scanner?scanner.signBlock(block):signSparseBlock(block,signTriangles);
  field.applyBlockSigns(signed);
  windingEvaluations+=signed.windingEvaluations;
  signProgress(++signedBlocks);
 }
 return compactSignedField({...result,scanAxis:scanner?.scanAxis,windingEvaluations,rayTriangleTests:scanner?.rayTriangleTests??0,alternateQueries:scanner?.alternateQueries??0},options);
}

export function compactSignedField(result,{compactSignedBlocks=false}={}){
 if(!compactSignedBlocks)return result;
 const {field}=result,rawFieldBytes=field.stats.allocatedBytes;
 const compactedBlocks=field.compactSparseBlocks();
 return {...result,rawFieldBytes,fieldBytes:field.stats.allocatedBytes,compactedBlocks};
}

export function voxelizeSparseMesh(mesh,options={}){
 return finishSparseField(prepareSparseField(mesh,options),options);
}
