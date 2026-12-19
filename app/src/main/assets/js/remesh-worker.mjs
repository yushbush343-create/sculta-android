import {loadSculta} from '../engine/sculta-edge.mjs';
import {runRemesh} from './remesh-core.mjs';
import {runSparsePreviewInWorker} from './sparse-remesh.mjs';
import {prepareMeshRenderData,packMeshRenderIndices} from './mesh-render-data.mjs';

// The editor owns sibling workers and terminates them with the preview.
// Do not spawn nested workers from a WebView remesh worker.
const signReplies=new Map();
let signId=0;
function requestSignShard(blocks,triangles,settings){
  const id=++signId;
  let rejectTask,timer;
  const promise=new Promise((resolve,reject)=>{
    rejectTask=reject;signReplies.set(id,{resolve,reject});
    timer=setTimeout(()=>reject(Error('Sparse sign worker timed out.')),4000);
    try{self.postMessage({signRequest:{id,blocks,triangles,settings}},blocks.map(block=>block.values.buffer));}
    catch(error){reject(error);}
  });
  return {promise,close(){
    clearTimeout(timer);
    if(signReplies.delete(id))self.postMessage({signCancel:id});
    rejectTask(Error('Sparse sign worker closed.'));
  }};
}

self.onmessage = async ({data}) => {
  if(data?.signReply){
    const {id,blocks,error}=data.signReply,c=signReplies.get(id);
    signReplies.delete(id);
    if(c){if(error)c.reject(Error(error));else c.resolve(blocks);}
    return;
  }
  try {
    const {parts,resolution,budget,preserve,method='standard',parallel=false,signMode='winding',adaptiveDensity=false,localShells=false,mixedCells=false}=data;
    let result;
    if(method==='sparse'){
      const report={onProgress:progress=>self.postMessage({progress}),runShard:parallel?requestSignShard:undefined,signMode,adaptiveDensity,localShells,mixedCells};
      result=await runSparsePreviewInWorker(parts,resolution,budget,preserve,report);
    }
    else if(method==='standard'){
      const response=await fetch(new URL('../engine/sculta.wasm',import.meta.url));
      if(!response.ok)throw Error('Local WASM engine unavailable.');
      result=runRemesh(await loadSculta(response),parts,resolution,budget,preserve);
    }else throw Error('Choose a remesh method.');
    const {normals,...renderBounds}=prepareMeshRenderData(result);
    result.normals=normals;
    result.renderBounds=renderBounds;
    result.indices=packMeshRenderIndices(result.indices,result.positions.length/3);
    const transfer=[result.positions.buffer,result.indices.buffer,normals.buffer];
    if(result.colors)transfer.push(result.colors.buffer);
    if(result.materialIds)transfer.push(result.materialIds.buffer);
    if(result.uv)transfer.push(result.uv.buffer);
    if(result.uvAlt)transfer.push(result.uvAlt.buffer);
    self.postMessage(result,transfer);
  } catch (error) {
    self.postMessage({error:error.message || String(error)});
  }
};
