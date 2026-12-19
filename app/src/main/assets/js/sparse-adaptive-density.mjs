import {validateSurfaceDeviation} from './region-transfer.mjs';
import {buildSculptConnectivity} from './sculpt-connectivity.mjs';
import {SparseCapacityError} from './sparse-sculpt-volume.mjs';

function closedShells(positions,indices){
  const topology=buildSculptConnectivity(positions,indices);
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

export async function fitSparseTriangleBudget(surface,budget,voxel){
  const {positions,indices}=surface;
  if(indices.length/3<=budget)return {...surface,sampleDeviation:0};
  const {MeshoptSimplifier}=await import('../vendor/modifiers/meshopt_simplifier.module.js');
  await MeshoptSimplifier.ready;
  if(!MeshoptSimplifier.supported)throw Error('Density reduction is unavailable in this WebView.');
  const shape=closedShells(positions,indices);
  const limit=voxel*.18;
  const [next,error]=MeshoptSimplifier.simplify(indices,positions,3,budget*3,limit,['LockBorder','ErrorAbsolute']);
  if(next.length<12||next.length>budget*3||!Number.isFinite(error)||error>limit*1.001)
    throw new SparseCapacityError('Cannot fit this triangle budget without exceeding the sparse detail tolerance.');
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
  try{signature=closedShells(points,next);}catch{}
  if(shape!==signature)throw new SparseCapacityError('Density reduction would change the closed shell topology. Raise the budget.');
  const output={positions:points,indices:next};
  return {...output,sampleDeviation:validateSurfaceDeviation(surface,output,voxel*.38)};
}
