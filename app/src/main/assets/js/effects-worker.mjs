import init from '../vendor/jolt/jolt.mjs';
import {createWorld} from './physics-core.mjs';

onmessage=async({data:{config,last,fps,captureContacts=false,captureContactMotion=false}})=>{
  try{
    const J=await init(),world=createWorld(J,config,{captureContacts,captureContactMotion}),poses=[],contacts=[];
    let ms=0;
    try{
      for(let i=0;i<=last;i++){
        const start=performance.now();
        while(world.steps<i*config.fps/fps){
          world.step();
          if(captureContacts||captureContactMotion){for(const c of world.drainContacts())if(contacts.length<4096)contacts.push(c);}
        }
        ms+=performance.now()-start;
        poses.push(world.transform('Body'));
      }
      postMessage({poses,contacts,contactEventsSupported:world.contactEventsSupported,step:ms/Math.max(world.steps,1),heap:J.HEAP8?.byteLength,readMetrics:world.readMetrics()});
    }finally{world.dispose();}
  }catch(e){postMessage({error:e.message});}
};
