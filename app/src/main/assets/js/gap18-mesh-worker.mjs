import {runMeshJob} from './gap18-jobs.mjs';
self.onmessage=async({data:{id,operation,input}})=>{
  try{const result=await runMeshJob(operation,input);
    self.postMessage({id,result},[result.normals,result.indices,result.positions].filter(Boolean).map(a=>a.buffer));}
  catch(e){self.postMessage({id,error:e.message});}
};
