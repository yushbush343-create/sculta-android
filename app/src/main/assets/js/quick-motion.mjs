// One-tap looping motions: keyframes for a whole part, worked out from its size and pose.
import * as T from '../vendor/three/build/three.module.js';
import {createAnimationTrack} from './animation-core.mjs';
import {ready} from './library.mjs';
import {applyAiMotion} from './ai-motion.mjs';
import {clipKeys} from './ragdoll-sim.mjs';

export const MOTIONS=['spin','bounce','float','swing','pulse','shake','nod','wobble','orbit','heartbeat'];
/** Ready settings for the panel. seconds is one loop, strength in percent. */
export const PRESETS=[['Turntable','spin',8,100,1],['Gentle hover','float',4,60,1],['Happy hops','bounce',.6,40,4],['Slow sway','swing',5,30,1],['Breathing','pulse',4,15,1],['Alarm','shake',.8,150,3],['Yes, yes','nod',1,100,2],['Tipsy','wobble',3,100,1],['Circling','orbit',4,100,1],['In love','heartbeat',1.2,100,3]].map(([name,motion,seconds,strength,times])=>({name,motion,seconds,strength,times}));
const STORE='sculta-motion-presets-v1';
/** Saved presets that this version can still play. */
export function readPresets(text) {
  let list; try { list=JSON.parse(text??'[]'); } catch { return []; }
  return (Array.isArray(list)?list:[]).filter(p=>p&&typeof p.name==='string'&&p.name.trim()&&p.name.length<=40&&MOTIONS.includes(p.motion)&&p.seconds>=.1&&p.seconds<=60&&p.strength>=5&&p.strength<=500&&Number.isInteger(p.times)&&p.times>=1&&p.times<=50).slice(0,50).map(({name,motion,seconds,strength,times})=>({name,motion,seconds,strength,times}));
}
const STEPS=24,wave=t=>Math.sin(2*Math.PI*t);
const beat=t=>Math.exp(-(((t-.15)/.06)**2))+.6*Math.exp(-(((t-.4)/.06)**2));
// t runs from 0 to 1 over one loop. Every motion starts and ends in the pose the part already has.
const MOVE={ // turn in radians, lift, right and near in part heights, scale; `at` is the point that stays put: 0 bottom, .5 middle, 1 top
  spin:{at:.5,go:(t,s)=>({turn:2*Math.PI*t*Math.sign(s||1),axis:'up'})},
  bounce:{at:0,go:(t,s)=>({lift:4*t*(1-t)*s})},
  float:{at:.5,go:(t,s)=>({lift:.15*wave(t)*s})},
  swing:{at:1,go:(t,s)=>({turn:.5*wave(t)*s,axis:'front'})},
  pulse:{at:.5,go:(t,s)=>({scale:1+.2*Math.sin(Math.PI*t)**2*s})},
  shake:{at:.5,go:(t,s)=>({turn:.12*wave(4*t)*s,axis:'front'})},
  nod:{at:0,go:(t,s)=>({turn:.35*Math.sin(Math.PI*t)**2*s,axis:'right'})},
  wobble:{at:0,go:(t,s)=>({turn:.18*wave(t)*s,axis:'front',then:.18*(Math.cos(2*Math.PI*t)-1)*s})},
  orbit:{at:.5,go:(t,s)=>({right:.5*wave(t)*s,near:.5*(Math.cos(2*Math.PI*t)-1)*s})},
  heartbeat:{at:.5,go:(t,s)=>({scale:1+.15*(t?beat(t):0)*s})}
};

/** Keyframes that move `object` from its present pose. `strength` 1 is the usual size of the motion. `about` {pivot,height} is for a bone, which has no size of its own. */
export function motionKeys(object,{motion,seconds=2,strength=1,times=1},about) {
  if(!MOTIONS.includes(motion)) throw Error('Choose '+MOTIONS.join(', ')+'.');
  const within=(v,low,high,name)=>{ if(!Number.isFinite(v)||v<low||v>high) throw Error(`${name} must be ${low} to ${high}.`); return v; };
  within(seconds,.1,60,'Seconds'); within(Math.abs(strength),.05,5,'Strength'); within(times,1,50,'Loops');
  if(!Number.isInteger(times)) throw Error('Loops must be a whole number.');
  const {at,go}=MOVE[motion];
  object.updateWorldMatrix(true,true); object.updateMatrix();
  const box=about?.box??new T.Box3().setFromObject(object,true); if(box.isEmpty()&&!about?.pivot) throw Error('This part is empty.');
  const height=about?.height??(box.max.y-box.min.y||Math.max(...box.getSize(new T.Vector3()).toArray()));
  const pivot=about?.pivot?.clone()??box.getCenter(new T.Vector3()); if(!about?.pivot) pivot.y=box.min.y+(box.max.y-box.min.y)*at;
  const toParent=new T.Matrix4(); if(object.parent) toParent.copy(object.parent.matrixWorld).invert();
  const base=pivot.clone().applyMatrix4(toParent),arrow=v=>v.add(pivot).applyMatrix4(toParent).sub(base);
  const up=arrow(new T.Vector3(0,height,0)),right=arrow(new T.Vector3(height,0,0)),near=arrow(new T.Vector3(0,0,height)),axes={up:up.clone().normalize(),right:right.clone().normalize(),front:near.clone().normalize()};
  const reach=object.position.clone().sub(base),keys=[];
  for(let i=0;i<=STEPS*times;i++) {
    const t=(i%STEPS)/STEPS,m=i===STEPS*times?{}:go(t,strength),turn=new T.Quaternion();
    if(m.turn) turn.setFromAxisAngle(axes[m.axis],m.turn);
    if(m.then) turn.premultiply(new T.Quaternion().setFromAxisAngle(axes.right,m.then));
    keys.push({time:i*seconds/STEPS,transform:{
      position:reach.clone().multiplyScalar(m.scale??1).applyQuaternion(turn).add(base).addScaledVector(up,m.lift??0).addScaledVector(right,m.right??0).addScaledVector(near,m.near??0).toArray(),
      quaternion:turn.multiply(object.quaternion).toArray(),
      scale:object.scale.clone().multiplyScalar(m.scale??1).toArray()
    }});
  }
  return keys;
}

/** The rig this part belongs to, or null. */
function rigOf(v,object) { for(let o=object;o&&o!==v.modelRoot;o=o.parent) if(v.riggedMeshes?.has(o)) return {mesh:o,state:v.riggedMeshes.get(o)}; return null; }
const listBones=({state})=>state.rig.bones.map(b=>b.name||b.id);
/** Moves one bone of a rig. The other bones keep their keys, and a ready-made clip becomes keys first. */
function moveBone(v,busy,{mesh,state},name,options) {
  const bone=state.rig.bones.find(b=>b.id===name)??state.rig.bones.find(b=>(b.name||b.id)===name); if(!bone) throw Error(`Choose a bone: ${listBones({state}).slice(0,60).join(', ')}.`);
  const top=!bone.parentId,object=state.bones.get(bone.id),time=v.animationCurrentTime??0;
  // The whole body may only be driven from one place, or it would move twice.
  if(top) for(let o=mesh;o;o=o===v.modelRoot?null:o.parent) if(v.animationTracks.get(v.animationObjectId(o))?.keyframes.length) throw Error('This character already moves as a whole part. Remove that motion first, or choose another bone.');
  v.stopAnimation(); if(v.selectedObject!==mesh) v.selectObject(mesh);
  const clip=v.importedAction?clipKeys(v,state,v.describeAnimation().duration):null; if(clip||state.tracks.size) v.seekAnimation(0);
  try {
    v.modelRoot.updateWorldMatrix(true,true);
    let about; if(top) { mesh.skeleton?.update(); about={box:new T.Box3().setFromObject(mesh,true)}; }
    else { const pivot=object.getWorldPosition(new T.Vector3()),far=state.rig.bones.filter(b=>b.parentId===bone.id).map(b=>state.bones.get(b.id).getWorldPosition(new T.Vector3()).distanceTo(pivot)); about={pivot,height:Math.max(...far,object.parent.getWorldPosition(new T.Vector3()).distanceTo(pivot)*.5)||1}; }
    const now=o=>({position:o.position.toArray(),quaternion:o.quaternion.toArray(),scale:o.scale.toArray()}),tracks=state.rig.bones.flatMap(b=>{
      const old=state.tracks.get(b.id),keyframes=b===bone?motionKeys(object,options,about):clip?.get(b.id).length?clip.get(b.id):old?.keyframes??[{time:0,transform:now(state.bones.get(b.id))}]; // a bone posed by hand keeps its pose
      return [{...(old??{}),objectId:b.id,keyframes}];
    });
    applyAiMotion({view:()=>v,busy},v,mesh,state,{tracks},()=>{});
  } catch(error) { v.seekAnimation(time); throw error; }
  return bone.name||bone.id;
}

let mcp=null;
export const runQuickMotion=args=>{ if(!mcp) throw Error('Quick motion is not ready.'); return mcp(args); };
export function bindQuickMotion(view,busy,checkpoint) {
  const el=id=>document.getElementById('quick-motion-'+id),status=text=>{ el('status').textContent=text; };
  mcp=({uuid,bone,...options})=>{
    const v=view(); ready(v);
    const object=uuid?v.modelRoot.getObjectByProperty('uuid',uuid):v.selectedObject;
    if(!object||object===v.modelRoot) throw Error('Select a part first.');
    const rig=rigOf(v,object),done=(name,extra)=>{ checkpoint(); return {success:true,name,uuid:object.uuid,motion:options.motion,...extra,seconds:(options.seconds??2)*(options.times??1)}; };
    if(rig) { if(!bone) throw Error(`This part has a rig. Choose a bone: ${listBones(rig).slice(0,60).join(', ')}.`); return done(object.name,{bone:moveBone(v,busy,rig,bone,options)}); }
    if(bone) throw Error('This part has no bones.');
    object.traverse(o=>{ if(o.isSkinnedMesh||o.isBone) throw Error('This part holds a rigged model. Select the model inside it.'); });
    v.setQuickMotion(object,base=>createAnimationTrack(v.animationObjectId(object,true),motionKeys(base,options)));
    return done(object.name);
  };
  el('kind').append(...MOTIONS.map(k=>new Option(k[0].toUpperCase()+k.slice(1),k)));
  let saved=[]; try { saved=readPresets(localStorage.getItem(STORE)); } catch { /* Presets then last until the app closes. */ }
  const settings=()=>({motion:el('kind').value,seconds:el('seconds').valueAsNumber,strength:el('strength').valueAsNumber,times:el('times').valueAsNumber});
  const list=()=>{ const group=(label,items,mark)=>{ const g=document.createElement('optgroup'); g.label=label; g.append(...items.map((p,i)=>new Option(p.name,mark+i))); return g; }; el('preset').replaceChildren(new Option('My own settings',''),group('Ready',PRESETS,'r'),...(saved.length?[group('Saved by me',saved,'s')]:[])); el('forget').disabled=true; };
  const keep=()=>{ try { localStorage.setItem(STORE,JSON.stringify(saved)); return ''; } catch { return ' It lasts until the app closes, because storage is full.'; } };
  el('preset').addEventListener('change',()=>{ const v=el('preset').value,p=v&&(v[0]==='s'?saved:PRESETS)[+v.slice(1)]; el('forget').disabled=v[0]!=='s'; if(p) { el('kind').value=p.motion; for(const k of ['seconds','strength','times']) el(k).value=p[k]; } });
  for(const k of ['kind','seconds','strength','times']) el(k).addEventListener('input',()=>{ el('preset').value=''; el('forget').disabled=true; });
  el('save').addEventListener('click',()=>{
    const name=el('name').value.trim(),[p]=readPresets(JSON.stringify([{...settings(),name}])); if(!p) return status('Type a name and check the numbers.');
    const others=saved.filter(x=>x.name!==name); if(others.length>=50) return status('There are 50 presets. Delete one first.');
    saved=[...others,p]; const note=keep(); list(); el('preset').value='s'+(saved.length-1); el('forget').disabled=false; el('name').value=''; status(`Preset "${name}" is saved.${note}`);
  });
  el('forget').addEventListener('click',()=>{ const [p]=saved.splice(+el('preset').value.slice(1),1); keep(); list(); status(`Preset "${p.name}" is deleted.`); });
  // Preview: a little block shows the motion, and the model stays as it is.
  let frame=0; const g=el('look').getContext('2d'),block=(m={})=>{
    const {width:w,height:h}=g.canvas,up={spin:.5,bounce:0,swing:1,nod:0,wobble:0}[el('kind').value]??.5,size=h*.34,x=w/2,y=h*.78-up*size; g.clearRect(0,0,w,h); g.fillStyle='#4a4660'; g.fillRect(0,h*.78,w,2);
    g.save(); g.translate(x+(m.right??0)*size,y-(m.lift??0)*size-(m.near??0)*-.3*size); if(m.axis==='front') g.rotate(-m.turn); const k=(m.scale??1)*(1+.4*(m.near??0)); g.scale(k*(m.axis==='up'?Math.cos(m.turn):1),k*(m.axis==='right'?Math.cos(m.turn):1)*Math.cos(m.then??0)); g.fillStyle='#dedde8'; g.fillRect(-size*.35,-(1-up)*size,size*.7,size); g.fillStyle='#e5383b'; g.fillRect(size*.05,-(1-up)*size+size*.15,size*.2,size*.2); g.restore();
  };
  const halt=()=>{ cancelAnimationFrame(frame); frame=0; el('preview').textContent='Preview'; block(); };
  el('preview').addEventListener('click',()=>{ if(frame) return halt(); const start=performance.now(); el('preview').textContent='Stop preview'; const tick=now=>{ const {motion,seconds,strength}=settings(); if(!el('look').offsetParent||!(seconds>0)||!Number.isFinite(strength)) return halt(); block(MOVE[motion].go(Math.max(0,now-start)/1000/seconds%1,strength/100)); frame=requestAnimationFrame(tick); }; frame=requestAnimationFrame(tick); });
  const bones=()=>{ const v=view(),rig=v?.selectedObject&&v.modelRoot?rigOf(v,v.selectedObject):null,old=el('bone').value; el('bone-row').hidden=!rig; if(!rig) return el('bone').replaceChildren(); el('bone').replaceChildren(...rig.state.rig.bones.map(b=>new Option((b.name||b.id)+(b.parentId?'':' (whole body)'),b.id))); if([...el('bone').options].some(o=>o.value===old)) el('bone').value=old; };
  document.getElementById('quick-motion').addEventListener('toggle',bones); list(); block();
  el('add').addEventListener('click',()=>{
    if(busy()) return status('Wait for the current operation.');
    try {
      const r=mcp({...settings(),strength:el('strength').valueAsNumber/100,...(el('bone').value?{bone:el('bone').value}:{})});
      status(`${r.bone||r.name||'Part'}: ${r.motion}, ${r.seconds} seconds. Press Play to see it. Undo removes it.`);
    } catch(error) { status(error?.message||'That did not work.'); }
  });
  return bones;
}
