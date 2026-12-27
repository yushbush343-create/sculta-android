import {validateSurfaceDeviation} from './region-transfer.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';

export function closedShellSignature(positions,indices){
  return signatureFromClosedConnectivity(positions,buildSculptConnectivity(positions,indices));
}

export function signatureFromClosedConnectivity(positions,topology){
  if(topology.boundaryCount)throw Error('Density reduction needs a closed surface.');
  const {faces,twin}=topology,seen=new Uint8Array(faces.length),shells=[];
  for(let root=0;root<faces.length;root++){
    if(seen[root])continue;
    const queue=[root],vertices=new Set();
    seen[root]=1;
    const offset=3*faces[root][0],ox=positions[offset],oy=positions[offset+1],oz=positions[offset+2];
    let volume=0;
    for(let i=0;i<queue.length;i++){
      const f=queue[i],[u,v,w]=faces[f],a=u*3,b=v*3,c=w*3;
      vertices.add(u);vertices.add(v);vertices.add(w);
      const ax=positions[a]-ox,ay=positions[a+1]-oy,az=positions[a+2]-oz;
      const bx=positions[b]-ox,by=positions[b+1]-oy,bz=positions[b+2]-oz;
      const cx=positions[c]-ox,cy=positions[c+1]-oy,cz=positions[c+2]-oz;
      volume+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx);
      for(let k=0;k<3;k++){
        const next=Math.floor(twin[3*f+k]/3);
        if(!seen[next]){seen[next]=1;queue.push(next);}
      }
    }
    shells.push((vertices.size-queue.length/2)+':'+Math.sign(volume));
  }
  return shells.sort().join(',');
}

async function simplifier(){
  const {MeshoptSimplifier}=await import('../vendor/modifiers/meshopt_simplifier.module.js');
  await MeshoptSimplifier.ready;
  if(!MeshoptSimplifier.supported)throw Error('Density reduction is unavailable in this WebView.');
  return MeshoptSimplifier;
}

function finalizeReduction(surface,next,shape,voxel,work){
  const {positions}=surface;
  const remap=new Uint32Array(positions.length/3).fill(0xffffffff),compact=[];
  for(let i=0;i<next.length;i++){
    const id=next[i];
    if(remap[id]===0xffffffff){
      remap[id]=compact.length/3;
      compact.push(positions[id*3],positions[id*3+1],positions[id*3+2]);
    }
    next[i]=remap[id];
  }
  const points=Float32Array.from(compact);
  let signature;
  try{signature=closedShellSignature(points,next);}catch{}
  if(shape!==signature)throw new SparseCapacityError('Density reduction would change the closed shell topology. Raise the budget.');
  const output={positions:points,indices:next};
  return {...output,sampleDeviation:validateSurfaceDeviation(surface,output,voxel*.38,work)};
}

export async function fitSparseTriangleBudget(surface,budget,voxel,work){
  const {positions,indices}=surface;
  if(indices.length/3<=budget)return {...surface,sampleDeviation:0};
  const meshopt=await simplifier(),shape=closedShellSignature(positions,indices),limit=voxel*.18;
  const [next,error]=meshopt.simplify(indices,positions,3,budget*3,limit,['LockBorder','ErrorAbsolute']);
  if(next.length<12||next.length>budget*3||!Number.isFinite(error)||error>limit*1.001)
    throw new SparseCapacityError('Cannot fit this triangle budget without exceeding the sparse detail tolerance.');
  return finalizeReduction(surface,next,shape,voxel,work);
}

function chartSeams(indices,charts,vertices){
  const adjacent=new Map(),seams=new Map();
  for(let i=0;i<indices.length;i+=3){
    const chart=charts[i/3];
    for(let j=0;j<3;j++){
      const a=indices[i+j],b=indices[i+(j+1)%3],key=Math.min(a,b)*vertices+Math.max(a,b);
      if(!adjacent.has(key)){adjacent.set(key,chart);continue;}
      const other=adjacent.get(key);adjacent.delete(key);
      if(other!==chart)seams.set(key,[Math.min(chart,other),Math.max(chart,other)]);
    }
  }
  return seams;
}

function chartTargets(groups,seams,budget){
  const edges=new Uint32Array(groups.length);
  for(const [a,b] of seams.values()){edges[a]++;edges[b]++;}
  const floors=groups.map((corners,i)=>corners.length?Math.min(corners.length/3,Math.max(1,edges[i]-2)):0);
  const minimum=floors.reduce((n,v)=>n+v,0),total=groups.reduce((n,v)=>n+v.length/3,0);
  if(minimum>budget)throw new SparseCapacityError('The triangle budget is too small to preserve every UV seam.');
  const goals=groups.map((corners,i)=>{
    const ideal=total===minimum?0:(corners.length/3-floors[i])*(budget-minimum)/(total-minimum);
    return {i,count:floors[i]+Math.floor(ideal),remainder:ideal%1};
  });
  let extra=budget-goals.reduce((n,v)=>n+v.count,0);
  for(const goal of [...goals].sort((a,b)=>b.remainder-a.remainder||a.i-b.i)){
    if(extra>0&&goal.count<groups[goal.i].length/3){goal.count++;extra--;}
  }
  return goals;
}

export async function fitChartedSparseBudget(surface,budget,voxel,charts,chartCount){
  if(surface.indices.length/3<=budget)return {...surface,sampleDeviation:0,charts};
  if(chartCount>32)throw new SparseCapacityError('Textured reduction supports at most 32 UV charts.');
  const {positions,indices}=surface,n=positions.length/3,shape=closedShellSignature(positions,indices);
  const meshopt=await simplifier(),groups=Array.from({length:chartCount},()=>[]),limit=voxel*.18;
  for(let i=0;i<indices.length;i+=3)groups[charts[i/3]].push(indices[i],indices[i+1],indices[i+2]);
  const seams=chartSeams(indices,charts,n),corners=[],nextCharts=[];
  for(const {i,count} of chartTargets(groups,seams,budget)){
    if(!groups[i].length)continue;
    const input=Uint32Array.from(groups[i]);
    const [next,error]=count*3<input.length?meshopt.simplify(input,positions,3,count*3,limit,['LockBorder','ErrorAbsolute']):[input,0];
    if(next.length<3||!Number.isFinite(error)||error>limit*1.001)
      throw new SparseCapacityError('Could not reduce a textured patch without exceeding the surface tolerance.');
    for(const vertex of next)corners.push(vertex);
    for(let face=0;face<next.length/3;face++)nextCharts.push(i);
  }
  if(corners.length>budget*3)throw new SparseCapacityError('Cannot keep the UV seams within this triangle budget. Raise the budget.');
  const next=Uint32Array.from(corners),chartIds=Uint16Array.from(nextCharts),after=chartSeams(next,chartIds,n);
  if(after.size!==seams.size||[...seams].some(([edge,[a,b]])=>{
    const same=after.get(edge);return !same||same[0]!==a||same[1]!==b;
  }))
    throw new SparseCapacityError('Textured reduction would move a UV seam. Raise the triangle budget.');
  return {...finalizeReduction(surface,next,shape,voxel),charts:chartIds};
}
