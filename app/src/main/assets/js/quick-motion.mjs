// One-tap looping motions: keyframes for a whole part, worked out from its size and pose.
import * as T from '../vendor/three/build/three.module.js';
import {createAnimationTrack} from './animation-core.mjs';
import {ready} from './library.mjs';

export const MOTIONS=['spin','bounce','float','swing','pulse','shake'];
const STEPS=24,wave=t=>Math.sin(2*Math.PI*t);
// t runs from 0 to 1 over one loop. Every motion starts and ends in the pose the part already has.
const MOVE={ // turn in radians, lift in part heights, scale; `at` is the point that stays put: 0 bottom, .5 middle, 1 top
  spin:{at:.5,go:(t,s)=>({turn:2*Math.PI*t*Math.sign(s||1),axis:'up'})},
  bounce:{at:0,go:(t,s)=>({lift:4*t*(1-t)*s})},
  float:{at:.5,go:(t,s)=>({lift:.15*wave(t)*s})},
  swing:{at:1,go:(t,s)=>({turn:.5*wave(t)*s,axis:'front'})},
  pulse:{at:.5,go:(t,s)=>({scale:1+.2*Math.sin(Math.PI*t)**2*s})},
  shake:{at:.5,go:(t,s)=>({turn:.12*wave(4*t)*s,axis:'front'})}
};

/** Keyframes that move `object` from its present pose. `strength` 1 is the usual size of the motion. */
export function motionKeys(object,{motion,seconds=2,strength=1,times=1}) {
  if(!MOTIONS.includes(motion)) throw Error('Choose '+MOTIONS.join(', ')+'.');
  const within=(v,low,high,name)=>{ if(!Number.isFinite(v)||v<low||v>high) throw Error(`${name} must be ${low} to ${high}.`); return v; };
  within(seconds,.1,60,'Seconds'); within(Math.abs(strength),.05,5,'Strength'); within(times,1,50,'Loops');
  if(!Number.isInteger(times)) throw Error('Loops must be a whole number.');
  const {at,go}=MOVE[motion];
  object.updateWorldMatrix(true,true); object.updateMatrix();
  const box=new T.Box3().setFromObject(object,true); if(box.isEmpty()) throw Error('This part is empty.');
  const height=box.max.y-box.min.y||Math.max(...box.getSize(new T.Vector3()).toArray());
  const pivot=box.getCenter(new T.Vector3()); pivot.y=box.min.y+(box.max.y-box.min.y)*at;
  const toParent=new T.Matrix4(); if(object.parent) toParent.copy(object.parent.matrixWorld).invert();
  const base=pivot.clone().applyMatrix4(toParent),arrow=v=>v.add(pivot).applyMatrix4(toParent).sub(base);
  const up=arrow(new T.Vector3(0,height,0)),axes={up:up.clone().normalize(),front:arrow(new T.Vector3(0,0,1)).normalize()};
  const reach=object.position.clone().sub(base),keys=[];
  for(let i=0;i<=STEPS*times;i++) {
    const t=(i%STEPS)/STEPS,m=i===STEPS*times?{}:go(t,strength),turn=new T.Quaternion();
    if(m.turn) turn.setFromAxisAngle(axes[m.axis],m.turn);
    keys.push({time:i*seconds/STEPS,transform:{
      position:reach.clone().multiplyScalar(m.scale??1).applyQuaternion(turn).add(base).addScaledVector(up,m.lift??0).toArray(),
      quaternion:turn.multiply(object.quaternion).toArray(),
      scale:object.scale.clone().multiplyScalar(m.scale??1).toArray()
    }});
  }
  return keys;
}

let mcp=null;
export const runQuickMotion=args=>{ if(!mcp) throw Error('Quick motion is not ready.'); return mcp(args); };
export function bindQuickMotion(view,busy,checkpoint) {
  const el=id=>document.getElementById('quick-motion-'+id),status=text=>{ el('status').textContent=text; };
  mcp=({uuid,...options})=>{
    const v=view(); ready(v);
    const object=uuid?v.modelRoot.getObjectByProperty('uuid',uuid):v.selectedObject;
    if(!object||object===v.modelRoot) throw Error('Select a part first.');
    object.traverse(o=>{ if(o.isSkinnedMesh||o.isBone) throw Error('This part has a rig. Animate its bones instead.'); });
    v.setQuickMotion(object,base=>createAnimationTrack(v.animationObjectId(object,true),motionKeys(base,options)));
    checkpoint();
    return {success:true,name:object.name,uuid:object.uuid,motion:options.motion,seconds:(options.seconds??2)*(options.times??1)};
  };
  el('kind').append(...MOTIONS.map(k=>new Option(k[0].toUpperCase()+k.slice(1),k)));
  el('add').addEventListener('click',()=>{
    if(busy()) return status('Wait for the current operation.');
    try {
      const r=mcp({motion:el('kind').value,seconds:el('seconds').valueAsNumber,strength:el('strength').valueAsNumber/100,times:el('times').valueAsNumber});
      status(`${r.name||'Part'}: ${r.motion}, ${r.seconds} seconds. Press Play to see it. Undo removes it.`);
    } catch(error) { status(error?.message||'That did not work.'); }
  });
}
