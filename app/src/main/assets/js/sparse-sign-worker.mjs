import {normalRange} from './mesh-render-data.mjs';
import {signSparseBatch} from './sparse-sign-core.mjs';

self.onmessage=({data})=>{
 try{
  if(data?.settings?.operation==='normals'){
   const values=normalRange(data.triangles,data.blocks[0].values,data.settings.start,data.triangles.length);
   self.postMessage({blocks:[{values}]},[values.buffer]);
   return;
  }
  if(!(data.triangles instanceof Float64Array)||!data.triangles.length||data.triangles.length%9||
    !Array.isArray(data.blocks)||data.blocks.length>192)throw Error('Invalid sparse sign task.');
  const blocks=signSparseBatch(data.blocks,data.triangles,data.settings);
  self.postMessage({blocks},blocks.map(b=>b.values.buffer));
 }catch(error){self.postMessage({error:error.message||'Sparse sign worker failed.'});}
};
