import {registry} from './pg-registry.mjs';
import {createEvaluator,validateGeometryOutput,QUALITY_PROFILES} from './pg-runtime.mjs';
import {summarizePgValue,graphOutputType} from './pg-mcp.mjs';
import {realizeFoliageInstances} from './pg-scatter.mjs';
const evaluator=createEvaluator(registry);
let busy=false;
self.onmessage=async ({data})=>{
 const id=data?.id;
 if(!Number.isSafeInteger(id))return;
 if(busy){self.postMessage({id,error:'Procedural worker is busy.'});return;}
 busy=true;
 try {
  // The evaluator returns a deep copy of selected output, so transferring its
  // ArrayBuffers never detaches the cached geometry's backing stores.
  let result=await evaluator.evaluateAsync(data.graph,{budget:data.budget,seed:data.seed,quality:data.quality,onProgress:progress=>self.postMessage({id,progress})});
  if(data.mode==='metrics'){
   self.postMessage({id,result:summarizePgValue(graphOutputType(data.graph,registry),result),stats:evaluator.stats});
   return;
  }
  const quality=data.quality??'final';
  if(result&&Array.isArray(result.groups)){
   if(quality==='final'){
    result=realizeFoliageInstances(result,{maxTriangles:data.budget?.maxTriangles??QUALITY_PROFILES.final.maxTriangles});
    validateGeometryOutput(result,{budget:data.budget,quality});
   }
  }else if(!result||!Array.isArray(result.parts))throw Error('Choose a geometry output or foliage instances output to preview or bake.');
  const buffers=new Set(),seen=new Set();
  function collect(x){
   if(ArrayBuffer.isView(x)){buffers.add(x.buffer);return;}
   if(typeof x==='function')throw Error('Runtime field functions cannot be transferred; choose a geometry output.');
   if(x&&typeof x==='object'&&!seen.has(x)){seen.add(x);for(const v of Object.values(x))collect(v);}
  }
  collect(result);
  self.postMessage({id,result,stats:evaluator.stats},[...buffers]);
 }catch(error){self.postMessage({id,error:error.message||String(error),stats:evaluator.stats});}
 finally{busy=false;}
};
