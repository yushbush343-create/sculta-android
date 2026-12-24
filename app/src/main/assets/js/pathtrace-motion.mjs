import {isFabric} from './wardrobe.mjs';
// Finite shutter integration by stratified snapshots of the actual editor pose.
// No mutable scene objects escape. Stateful spring/cloth evaluation is rejected
// rather than quietly changing simulation history. Imported mixer is explicitly excluded.
export function captureShutterPackets(view,time,{shutterSeconds=0,steps=1,duration,snapshot}={}){
 if(!view?.modelRoot||typeof snapshot!=='function'||typeof view.applyAnimationPose!=='function')throw Error('Invalid shutter capture.');
 if(view.animationPlaying||view.describeAnimation?.().playing)throw Error('Animation must be paused before shutter capture.');
 if(!Number.isFinite(time)||time<0||!Number.isFinite(shutterSeconds)||shutterSeconds<0||shutterSeconds>2||!Number.isInteger(steps)||steps<1||steps>7||steps%2===0)throw Error('Invalid shutter sampling settings.');
 const timeline=view.describeAnimation?.()??{};duration=duration??timeline.duration??time;
 if(!Number.isFinite(duration)||duration<0)throw Error('Invalid animation duration.');
 if(!shutterSeconds||steps===1)return [snapshot()];
 let stateful=false;view.modelRoot.traverse(o=>{if(isFabric(o))stateful=true;});
 for(const state of view.riggedMeshes?.values()??[])if(state.springs)stateful=true;
 if(stateful)throw Error('Motion blur currently excludes stateful spring or cloth simulation.');
 // Imported mixers maintain complex action state (loop/repeats/events); refuse
 // shutter evaluation until a detached nonmutating clip evaluator is available.
 if(view.importedMixer)throw Error('Motion blur currently excludes imported mixer animation.');
 const poses=[];view.modelRoot.traverse(o=>poses.push([o,o.position.clone(),o.quaternion.clone(),o.scale.clone(),o.morphTargetInfluences?.slice()]));
 const packets=[];
 try{
   for(let i=0;i<steps;i++){
    const t=Math.max(0,Math.min(duration,time+shutterSeconds*((i+.5)/steps-.5)));
    view.applyAnimationPose(t);view.modelRoot.updateMatrixWorld(true);const p=snapshot(t);
    if(p&&typeof p.then==='function')throw Error('Shutter snapshot must be synchronous.');
    packets.push(p);
   }
   return packets;
 }finally{
  for(const [o,p,q,s,morph] of poses){o.position.copy(p);o.quaternion.copy(q);o.scale.copy(s);if(morph)o.morphTargetInfluences=morph.slice();}
  view.modelRoot.updateMatrixWorld(true);
  for(const state of view.riggedMeshes?.values()??[]){state.skeleton?.update();state.helper?.updateMatrixWorld(true);}
  view.selectionBox?.update();
 }
}
