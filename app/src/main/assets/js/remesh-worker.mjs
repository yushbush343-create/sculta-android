import {loadSculta} from '../engine/sculta-edge.mjs';
import {runFittedRemesh} from './remesh-core.mjs';
import {runSparsePreviewInWorker} from './sparse-remesh.mjs';
import {prepareParallelRender,packMeshRenderIndices} from './mesh-render-data.mjs';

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
    try{self.postMessage({signRequest:{id,blocks,triangles,settings}},[triangles.buffer,...blocks.map(block=>block.values.buffer)]);}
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
    const {parts,resolution,budget,preserve,method='standard',parallel=false,signMode='winding',adaptiveDensity=false,localShells=false,mixedCells=false,hierarchicalField=false,detail=false}=data;
    let result;
    if(method==='sparse'){
      const report={onProgress:progress=>self.postMessage({progress}),runShard:parallel?requestSignShard:undefined,signMode,adaptiveDensity,localShells,mixedCells,hierarchicalField};
      result=await runSparsePreviewInWorker(parts,resolution,budget,preserve,report);
    }
    else if(method==='standard'){
      const response=await fetch(new URL('../engine/sculta.wasm',import.meta.url));
      if(!response.ok)throw Error('Local WASM engine unavailable.');
      result=await runFittedRemesh(await loadSculta(response),parts,resolution,budget,preserve,{detail});
    }else throw Error('Choose a remesh method.');
    const {data:render,parallelNormals}=await prepareParallelRender(result,parallel&&self.navigator.hardwareConcurrency>=4?requestSignShard:null);
    result.parallelNormals=parallelNormals;
    const {normals,...renderBounds}=render;
    result.normals=normals;
    result.renderBounds=renderBounds;
    result.indices=packMeshRenderIndices(result.indices,result.positions.length/3);
    // Return the unchanged transferred geometry snapshot so Apply can
    // check exact values, even when an in-place edit didn't bump a version.
    result.previewInputs=parts.map(({positions,indices})=>({positions,indices}));
    const transfer=[result.positions.buffer,result.indices.buffer,normals.buffer,
      ...result.previewInputs.flatMap(({positions,indices})=>[positions.buffer,indices.buffer])];
    for(const name of ['mask','faceIds','colors','materialIds','uv','uvAlt'])
      if(result[name])transfer.push(result[name].buffer);
    self.postMessage(result,transfer);
  } catch (error) {
    self.postMessage({error:error.message || String(error)});
  }
};
