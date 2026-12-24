import init from '../vendor/jolt/jolt.mjs';
import {createWorld} from './physics-core.mjs';

onmessage=async({data:{config,last,fps}})=>{
  try{
    const J=await init(),world=createWorld(J,config),poses=[];
    let ms=0;
    try{
      for(let i=0;i<=last;i++){
        const start=performance.now();
        while(world.steps<i*config.fps/fps) world.step();
        ms+=performance.now()-start;
        poses.push(world.transform('Body'));
      }
      postMessage({poses,step:ms/Math.max(world.steps,1),heap:J.HEAP8?.byteLength,readMetrics:world.readMetrics()});
    }finally{world.dispose();}
  }catch(e){postMessage({error:e.message});}
};
