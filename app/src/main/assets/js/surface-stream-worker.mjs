import {SurfaceRenderer} from './surface-renderer.mjs';
import {readJob,streamPNG} from './surface-stream.mjs';

let resume;
function send(block){
  return new Promise(resolve=>{
    resume=resolve;
    self.postMessage({block},[block.buffer]);
  });
}
self.onmessage=async({data})=>{
  if(data==='ready'){
    resume?.();
    resume=null;
    return;
  }
  let renderer;
  try{
    const {plan,size,color,photo,fields}=readJob(data);
    renderer=new SurfaceRenderer();
    const image=photo?new ImageData(photo.data,photo.width):null;
    if(fields)renderer.setFields(fields.data,fields.width);
    const stats=await streamPNG(size,color,(x,y,w,h)=>renderer.draw(plan,size,x,y,w,h,image),
      send,progress=>self.postMessage({progress}));
    self.postMessage({done:stats});
  }catch(e){self.postMessage({error:e.message});}
  finally{renderer?.dispose();}
};
