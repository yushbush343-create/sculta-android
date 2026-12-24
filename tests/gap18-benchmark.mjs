import {performance} from 'node:perf_hooks';
import {simplifyPreview} from '../app/src/main/assets/js/gap18-lod.mjs';
import {ChunkGeometryStore,MemoryChunkBackend} from '../app/src/main/assets/js/gap18-chunks.mjs';
import {runMeshJob} from '../app/src/main/assets/js/gap18-jobs.mjs';
const N=150,positions=new Float32Array((N+1)**2*3),uv=new Float32Array((N+1)**2*2),indices=new Uint32Array(N*N*6);
for(let y=0;y<=N;y++)for(let x=0;x<=N;x++){
 const q=y*(N+1)+x;positions.set([x/N,y/N,.015*Math.sin(x/N*6)*Math.sin(y/N*6)],q*3);uv.set([x/N,y/N],q*2);
}
for(let y=0,k=0;y<N;y++)for(let x=0;x<N;x++){const a=y*(N+1)+x,b=a+1,c=a+N+1,d=c+1;indices.set([a,b,d,a,d,c],k);k+=6;}
await simplifyPreview({positions,indices,uv,ratio:.5,maxError:.003});
const trials=[],reduce=async()=>{
 const t=performance.now();const result=await simplifyPreview({positions,indices,uv,ratio:.5,maxError:.003});
 return [result,performance.now()-t];
};
let lod;for(let k=0;k<5;k++){let r=await reduce();lod=r[0];trials.push(r[1]);}
const p50=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const times=(fn)=>{const a=[];for(let k=0;k<11;k++){let s=performance.now();fn();a.push(performance.now()-s);}return p50(a.slice(1));};
const sourceNormalMs=times(()=>runMeshJob('normals',{positions,indices})),previewNormalMs=times(()=>runMeshJob('normals',{positions,indices:lod.indices}));
const backend=new MemoryChunkBackend(),store=new ChunkGeometryStore(backend,{chunkVertices:1024,cacheBytes:24*1024});await store.put('fixture',positions);
let total=0,peak=0,t=performance.now();
for await(const c of store.stream('fixture')){total+=c.positions.byteLength;peak=Math.max(peak,store.stats().cacheBytes);}
console.log(JSON.stringify({environment:'desktop Node '+process.version,vertices:positions.length/3,sourceTriangles:indices.length/3,previewTriangles:lod.indices.length/3,error:lod.error,errorLimit:.003,LODMedianMs:p50(trials),sourceNormalMedianMs:sourceNormalMs,previewNormalMedianMs:previewNormalMs,sourceBytes:positions.byteLength+uv.byteLength+indices.byteLength,streamedBytes:total,peakChunkCacheBytes:peak,streamMs:performance.now()-t}));
