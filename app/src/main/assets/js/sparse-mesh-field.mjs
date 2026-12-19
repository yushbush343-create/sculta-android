import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseSculptVolume,SparseCapacityError} from './sparse-sculpt-volume.mjs';

const MAX_VISITS=500000,MAX_WINDING=2000000;
const minus=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

function segment(a,b){
 const ab=minus(b,a);
 return {a,ab,len2:dot(ab,ab)};
}
function segmentDistanceSquared(p,{a,ab,len2}){
 const w=minus(p,a),t=Math.min(1,Math.max(0,dot(w,ab)/len2));
 const d=[w[0]-ab[0]*t,w[1]-ab[1]*t,w[2]-ab[2]*t];
 return dot(d,d);
}
function triangleDistanceSquared(p,{a,ab,ac,normal,normal2,sides}){
 const w=minus(p,a);
 const u=dot(cross(w,ac),normal),v=dot(cross(ab,w),normal);
 if(u>=0&&v>=0&&u+v<=normal2)return dot(w,normal)**2/normal2;
 return Math.min(segmentDistanceSquared(p,sides[0]),segmentDistanceSquared(p,sides[1]),segmentDistanceSquared(p,sides[2]));
}

// Closed input: sign by the signed solid-angle sum (generalized winding).
// Reference: Jacobson, Kavan and Sorkine-Hornung, SIGGRAPH 2013.
function isInside(x,y,z,triangles){
 let total=0;
 for(let i=0;i<triangles.length;i+=9){
  const ux=triangles[i]-x,uy=triangles[i+1]-y,uz=triangles[i+2]-z;
  const vx=triangles[i+3]-x,vy=triangles[i+4]-y,vz=triangles[i+5]-z;
  const wx=triangles[i+6]-x,wy=triangles[i+7]-y,wz=triangles[i+8]-z;
  const u=Math.hypot(ux,uy,uz),v=Math.hypot(vx,vy,vz),w=Math.hypot(wx,wy,wz);
  const den=u*v*w+(ux*vx+uy*vy+uz*vz)*w+(vx*wx+vy*wy+vz*wz)*u+(wx*ux+wy*uy+wz*uz)*v;
  const det=ux*(vy*wz-vz*wy)+uy*(vz*wx-vx*wz)+uz*(vx*wy-vy*wx);
  total+=2*Math.atan2(det,den);
 }
 return Math.abs(total)>2*Math.PI;
}

export function signSparseBlock(block,triangles){
 const {origin:[x,y,z],side,values}=block;
 let windingEvaluations=0;
 for(let i=0;i<values.length;i++){
  const d=Math.abs(values[i]);
  if(d===0||Number.isNaN(d))continue;
  const px=x+i%side,py=y+Math.floor(i/side)%side,pz=z+Math.floor(i/(side*side));
  windingEvaluations+=triangles.length/9;
  values[i]=isInside(px,py,pz,triangles)?-d:d;
 }
 return {...block,windingEvaluations};
}

function progressReporter(onProgress,stage,total){
 const stride=Math.max(1,Math.ceil(total/32));
 return completed=>{
  if(completed===0||completed===total||completed%stride===0)onProgress?.({stage,completed,total});
 };
}

export function prepareSparseField(mesh,{voxelSize=1,origin=[0,0,0],band=2,maxChunks=512,
 maxTriangleVisits=MAX_VISITS,maxWindingEvaluations=MAX_WINDING,onProgress}={}){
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
   const d2=triangleDistanceSquared([x,y,z],t);
   if(d2>band2)continue;
   const d=Math.fround(Math.sqrt(d2)),current=field.get(x,y,z);
   if(current===undefined||d<current)field.set(x,y,z,d);
  }
  sampleProgress(++sampled);
 }
 // Conservative work cap before making any angle evaluations. Unknown samples
 // stay unknown; the source mesh is not touched even if we exceed a budget.
 if(field.stats.samples*triangles.length>maxWindingEvaluations)
  throw new SparseCapacityError('Sparse winding budget exceeded. Use a coarser voxel size or a simpler mesh.');
 const signTriangles=new Float64Array(triangles.length*9);
 for(let i=0;i<triangles.length;i++){
  const {a,b,c}=triangles[i];
  signTriangles.set(a,i*9);signTriangles.set(b,i*9+3);signTriangles.set(c,i*9+6);
 }
 return {field,voxelSize,origin:origin.slice(),band,triangleVisits,signTriangles};
}

export function voxelizeSparseMesh(mesh,options={}){
 const {signTriangles,...result}=prepareSparseField(mesh,options),{field}=result;
 const signProgress=progressReporter(options.onProgress,'sign',field.stats.chunks);
 let windingEvaluations=0,signedBlocks=0;signProgress(signedBlocks);
 for(const block of field.chunks()){
  const signed=signSparseBlock(block,signTriangles);
  field.applyBlockSigns(signed);
  windingEvaluations+=signed.windingEvaluations;
  signProgress(++signedBlocks);
 }
 return {...result,windingEvaluations};
}
