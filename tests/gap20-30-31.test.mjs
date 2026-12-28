import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerrainRegion,streamTerrainTiles} from '../app/src/main/assets/js/pg-terrain.mjs';

test('refined region shares eroded borders and stays stable across camera tile visits', async()=>{
 const r=createTerrainRegion({chunksX:5,chunksZ:2,chunkSize:32,refinement:2,spacing:1,
   hydraulic:{steps:2},thermal:{steps:2}},17);
 const f=r.heightfield;
 assert.equal(createTerrainRegion({spacing:.01,refinement:2}).heightfield.spacing,.005);
 assert.deepEqual([f.width,f.height,f.spacing,...f.origin],[321,129,.5,-80,-32]);
 const visit=async x=>{
   const tileX=Math.floor((x-f.origin[0])/16);
   return (await streamTerrainTiles(f,{chunkSize:32,singleTile:true,tileX,tileZ:1}).next()).value.parts[0];
 };
 const a=await visit(-.1), b=await visit(.1);
 for(const [key,n] of [['positions',3],['normals',3],['colors',3],['uv',2]]){
   for(let row=0;row<33;row++){
     const i=row*33;
     assert.deepEqual(a[key].slice((i+32)*n,(i+33)*n),b[key].slice(i*n,(i+1)*n));
   }
 }
 assert.deepEqual(await visit(-.1),a);
 assert.throws(()=>createTerrainRegion({chunksX:5,chunkSize:64,refinement:2}),/budget/);
});
test('interrupted checkpoint resumes only verified chunks and keeps prior revision',async()=>{
 const {saveChunks,readChunks}=await import('../app/src/main/assets/js/quality-chunks.mjs');
 const map=new Map();
 let writes=0,full=false;
 const store={get:k=>map.get(k),put:(k,v)=>{if(full&&++writes===2)throw Error('storage full');map.set(k,v)}};
 const old=Uint8Array.of(1), bytes=new Uint8Array(1024*1024+2).fill(9);
 await saveChunks(store,old);
 await assert.rejects(async()=>{full=true;await saveChunks(store,bytes)},/storage full/);
 assert.deepEqual(await readChunks(store),old);
 full=false;
 assert.equal((await saveChunks(store,bytes)).reused,1);
 assert.deepEqual(await readChunks(store),bytes);
 map.get(map.get("head")[0].hashes[1])[0]^=1;
 assert.deepEqual(await readChunks(store),old);
 assert.equal((await saveChunks(store,bytes)).reused,1);
 assert.deepEqual(await readChunks(store),bytes);
});

test('a checkpoint from before chunks is still recovered when the only chunked one is damaged',async()=>{
 const {saveChunks,readChunks}=await import('../app/src/main/assets/js/quality-chunks.mjs');
 const map=new Map(),store={get:k=>map.get(k),put:(k,v)=>{map.set(k,v)}},before=Uint8Array.of(7),older=async()=>before,none=async()=>{throw Error('No recoverable revision')};
 assert.deepEqual(await readChunks(store,undefined,older),before);
 await assert.rejects(readChunks(store,undefined,none),/No recoverable revision/);
 await saveChunks(store,Uint8Array.of(1));
 assert.deepEqual(await readChunks(store,undefined,older),Uint8Array.of(1));
 map.get(map.get('head')[0].hashes[0])[0]^=1;
 assert.deepEqual(await readChunks(store,undefined,older),before);
 await assert.rejects(readChunks(store,undefined,none),/No intact chunked checkpoint/);
});
