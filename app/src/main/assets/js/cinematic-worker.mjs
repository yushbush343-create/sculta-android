// Writes the camera GLB off the interface thread; a long sequence is tens of thousands of samples.
import {cameraGlb} from './cinematic-export.mjs';

onmessage=async({data:{sequence,options}})=>{
  try{
    const made=await cameraGlb(sequence,options);
    postMessage(made,[made.bytes.buffer]);
  }catch(error){postMessage({error:error.message});}
};
