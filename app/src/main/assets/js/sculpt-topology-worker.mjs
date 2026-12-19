import { adaptiveMirrorAxes } from './sculpt-mirror.mjs';
import { tessellateSculptRegion, tessellateMirroredSculptRegion } from './sculpt-dyntopo.mjs';

const MAX_VERTICES=20000, MAX_TRIANGLES=40000;

export function checkTopologyWorkerInputs(mesh,options){
 if(!mesh||Object.keys(mesh).some(k=>!['positions','indices','mask','colors','uv','uv1'].includes(k))||
   !(mesh.positions instanceof Float32Array)||!(mesh.indices instanceof Uint32Array)||
   mesh.mask!=null&&!(mesh.mask instanceof Float32Array)||
   mesh.colors!==undefined&&!(mesh.colors instanceof Float32Array)||mesh.uv!==undefined&&!(mesh.uv instanceof Float32Array)||mesh.uv1!==undefined&&!(mesh.uv1 instanceof Float32Array))throw new TypeError('Unsupported topology worker buffers.');
 if(mesh.positions.length>3*MAX_VERTICES||mesh.indices.length>3*MAX_TRIANGLES||mesh.mask?.length>MAX_VERTICES||mesh.colors?.length>4*MAX_VERTICES||mesh.uv?.length>2*MAX_VERTICES||mesh.uv1?.length>2*MAX_VERTICES)
  throw new RangeError('Topology worker mesh limit is 20,000 vertices or 40,000 triangles.');
 for(const [key,maximum] of [['maxVertices',MAX_VERTICES],['maxTriangles',MAX_TRIANGLES]]){
  const value=options?.[key]??maximum;
  if(!Number.isSafeInteger(value)||value<1||value>maximum)throw new RangeError('Topology worker capacity limit.');
 }
 if(options?.mirror!==undefined)adaptiveMirrorAxes(options.mirror);
 const limit=options?.maxOperations??8;
 if(!Number.isInteger(limit)||limit<0||limit>8)throw new RangeError('Topology worker operation limit is 8.');
}
// Compute area-weighted normals and render bounds away from the UI thread.
function prepareRenderData({positions:p,indices}){
 const sum=new Float64Array(p.length), normals=new Float32Array(p.length);
 for(let k=0;k<indices.length;k+=3){
  const a=3*indices[k],b=3*indices[k+1],c=3*indices[k+2];
  const ux=p[c]-p[b],uy=p[c+1]-p[b+1],uz=p[c+2]-p[b+2];
  const vx=p[a]-p[b],vy=p[a+1]-p[b+1],vz=p[a+2]-p[b+2];
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  sum[a]+=nx;sum[a+1]+=ny;sum[a+2]+=nz;
  sum[b]+=nx;sum[b+1]+=ny;sum[b+2]+=nz;
  sum[c]+=nx;sum[c+1]+=ny;sum[c+2]+=nz;
 }
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<p.length;i+=3){
  const len=Math.hypot(sum[i],sum[i+1],sum[i+2]);
  for(let k=0;k<3;k++){
   if(len)normals[i+k]=sum[i+k]/len;
   min[k]=Math.min(min[k],p[i+k]);max[k]=Math.max(max[k],p[i+k]);
  }
 }
 const center=min.map((v,i)=>(v+max[i])*.5);
 let maxSquared=0;
 for(let i=0;i<p.length;i+=3){
  const x=p[i]-center[0],y=p[i+1]-center[1],z=p[i+2]-center[2];
  maxSquared=Math.max(maxSquared,x*x+y*y+z*z);
 }
 return {normals,min,max,center,radius:Math.sqrt(maxSquared)};
}
export function runTopologyJob({mesh,options}){
 checkTopologyWorkerInputs(mesh,options);
 const tessellate=options?.mirror?tessellateMirroredSculptRegion:tessellateSculptRegion;
 const result=tessellate(mesh,{...options,
  maxVertices:options?.maxVertices??MAX_VERTICES,maxTriangles:options?.maxTriangles??MAX_TRIANGLES});
 if(result.operations)result.render=prepareRenderData(result.mesh);
 return result;
}

if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
 globalThis.addEventListener('message',({data})=>{
  const id=data?.id;
  if(!Number.isSafeInteger(id)||id<1)return;
  try{
   const result=runTopologyJob(data),{positions,indices,mask,colors,uv,uv1}=result.mesh;
   const transfer=[positions.buffer,indices.buffer];
   if(mask)transfer.push(mask.buffer);
   if(colors)transfer.push(colors.buffer);
   if(uv)transfer.push(uv.buffer);
   if(uv1)transfer.push(uv1.buffer);
   if(result.render)transfer.push(result.render.normals.buffer);
   globalThis.postMessage({id,result},transfer);
  }catch(error){globalThis.postMessage({id,error:error instanceof Error?error.message:'Topology job failed.'});}
 });
}
