import {signSparseBlock} from './sparse-sign-core.mjs';

self.onmessage=({data})=>{
 try{
  if(!(data.triangles instanceof Float64Array)||!data.triangles.length||data.triangles.length%9||
    !Array.isArray(data.blocks)||data.blocks.length>192)throw Error('Invalid sparse sign task.');
  const blocks=data.blocks.map(block=>signSparseBlock(block,data.triangles));
  self.postMessage({blocks},blocks.map(b=>b.values.buffer));
 }catch(error){self.postMessage({error:error.message||'Sparse sign worker failed.'});}
};
