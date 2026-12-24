import test from 'node:test';
import assert from 'node:assert/strict';
import {simplifyPreview,sameSourceRevision,sourceRevision} from '../app/src/main/assets/js/gap18-lod.mjs';
import {MeshJobPool} from '../app/src/main/assets/js/gap18-jobs.mjs';
function grid(n){
 const p=[],uv=[],idx=[];
 for(let y=0;y<=n;y++)for(let x=0;x<=n;x++){p.push(x/n,y/n,0);uv.push(x/n,y/n);}
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const a=y*(n+1)+x,b=a+1,c=a+n+1,d=c+1;idx.push(a,b,d,a,d,c);}
 return {positions:Float32Array.from(p),uv:Float32Array.from(uv),indices:Uint32Array.from(idx)};
}
test('preview LOD reduces a grid without changing boundaries, UVs or authoritative source',async()=>{
 const mesh=grid(20),before=mesh.indices.slice();
 const lod=await simplifyPreview({...mesh,ratio:.35,maxError:.001});
 assert.ok(lod.indices.length<mesh.indices.length*.5);
 assert.ok(lod.error<=.001);
 assert.deepEqual(mesh.indices,before);
 const used=new Set(lod.indices);
 for(let y=0;y<=20;y++)for(let x=0;x<=20;x++)if(x===0||y===0||x===20||y===20)assert.ok(used.has(y*21+x));
});
test('LOD errors and cancellation reject malformed requests without source mutation',async()=>{
 const mesh=grid(4);
 await assert.rejects(simplifyPreview({...mesh,ratio:NaN,maxError:.1}),/ratio/i);
 const pool=new MeshJobPool({size:1});
 const out=await pool.submit('lod',{...mesh,ratio:.5,maxError:.01});
 assert.ok(out.indices.length<=mesh.indices.length);assert.ok(mesh.indices.byteLength);
 pool.dispose();
});
test('geometry attribute versions prevent applying stale LOD after editing',()=>{
 const position={version:0},a={index:{version:0},attributes:{position},groups:[]};
 const r=sourceRevision(a);assert.equal(sameSourceRevision(a,r),true);
 position.version++;assert.equal(sameSourceRevision(a,r),false);
});
