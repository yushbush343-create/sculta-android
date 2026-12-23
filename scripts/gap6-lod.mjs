// Desktop-only timing of what preview animation LOD saves and costs. Not a phone measurement.
// node scripts/gap6-lod.mjs
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {createRig,sampleRigPose} from '../app/src/main/assets/js/rigging-core.mjs';
import {createAnimationLod} from '../app/src/main/assets/js/animation-lod.mjs';

const rest={position:[0,.02,0],quaternion:[0,0,0,1],scale:[1,1,1]};
const rig=createRig(Array.from({length:64},(_,i)=>({id:'b'+i,name:'b'+i,parentId:i?'b'+(i-1):null,restTransform:rest})));
const tracks=rig.bones.map(b=>({objectId:b.id,keyframes:Array.from({length:65},(_,k)=>({time:k/30,transform:rest}))}));
const root=new T.Group();let parent=root;
for(let i=0;i<64;i++){const bone=new T.Bone();bone.position.y=.02;parent.add(bone);parent=bone;}
root.updateMatrixWorld(true);
const camera=new T.PerspectiveCamera(42,1,.01,1000),view={modelRoot:root,camera};
const median=list=>list.sort((a,b)=>a-b)[list.length>>1];
const FRAMES=120;
for(const [label,distance] of [['near',2],['far',40]]){
  camera.position.set(0,.6,distance);camera.lookAt(0,.6,0);
  const run=lod=>{
    let posed=0;const start=performance.now();
    for(let f=0;f<FRAMES;f++) if(!lod||lod.due(view)){sampleRigPose(rig,tracks,(f%64)/30);posed++;}
    return {ms:(performance.now()-start)/FRAMES,posed};
  };
  for(const lod of [false,true]){
    run(lod&&createAnimationLod()); // warmup
    const samples=Array.from({length:5},()=>run(lod&&createAnimationLod()));
    console.log(JSON.stringify({view:label,lod,msPerFrame:+median(samples.map(s=>s.ms)).toFixed(3),posedFrames:samples[0].posed,frames:FRAMES}));
  }
}
console.log(process.version,process.platform,process.arch);
