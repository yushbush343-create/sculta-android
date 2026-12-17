import {Quaternion} from '../vendor/three/build/three.module.js';
import {limbHandles} from './limb-handles.mjs';
import {match,solve} from './limb.mjs';

const el=name=>document.getElementById('limb-'+name);
const axes=['x','y','z'];
const fields=kind=>axes.map(axis=>el(kind+'-'+axis));
const twists=()=>[el('twist-upper'),el('twist-mid')];
const read=kind=>fields(kind).map(input=>+input.value/100);
const validLimit=n=>Number.isFinite(n)&&n>=0&&n<=180;
const controlFor=mesh=>mesh.userData.scultaControl;
const limitsFor=(mesh,end)=>controlFor(mesh)?.twists?.[end];
export const status=text=>el('info').textContent=text;

export function chainFor(state){
  const end=state.bones.get(el('end').value);
  if(!end?.parent?.isBone||!end.parent.parent?.isBone) throw Error('Choose an end bone with two parent joints.');
  return [end.parent.parent,end.parent,end];
}

export function syncAngles(state){
  const bone=state.bones.get(state.activeBoneId);
  axes.forEach(axis=>{
    const input=document.getElementById('rig-rotate-'+axis);
    if(document.activeElement!==input) input.value=+(bone.rotation[axis]*180/Math.PI).toFixed(5);
  });
}

function values(kind,vector){
  fields(kind).forEach((input,i)=>{
    input.value=vector[i]*100;
    input.nextElementSibling.value=Math.round(+input.value);
  });
}

function align(state){
  const chain=chainFor(state);
  const {target,pole,reach}=match(chain);
  el('chain').textContent=chain.map(b=>b.name).join(' → ');
  values('target',target.map(x=>x/reach));
  values('pole',pole);
  el('inputs').disabled=!state.ik;
  status(state.ik?'IK matched. Drag Target (T) or Pole (P) in the viewport, or use sliders.':'FK · use bone rotations above.');
}

let previous,attachHandles;
export function refreshLimb(view,state){
  syncAngles(state);
  attachHandles?.(view);
  const mesh=view.selectedObject;
  if(previous!==state.rig){
    previous=state.rig;
    const options=state.rig.bones.filter(b=>state.bones.get(b.id).parent?.parent?.isBone);
    el('panel').hidden=!options.length;
    if(!options.length) return;
    el('end').replaceChildren(...options.map(b=>new Option(b.name,b.id)));
    const saved=mesh.userData.scultaControl;
    const preferred=[saved?.end,'hand.L','foot.L'].find(id=>options.some(b=>b.id===id));
    if(preferred) el('end').value=preferred;
    state.ik=saved?.ik===true;
    el('volume').value=Number.isFinite(mesh.userData.scultaVolume?.amount)?mesh.userData.scultaVolume.amount*100:65;
  }
  if(!el('panel').hidden){
    try{align(state);syncTwists(mesh,el('end').value);}catch(error){el('inputs').disabled=true;status(error.message);}
  }
}

export function switchMode(view,state,ik){
  state.ik=ik;
  align(state);
  const mesh=view.selectedObject,end=el('end').value;
  mesh.userData.scultaControl={...controlFor(mesh),end,ik};
  syncTwists(mesh,end);
  view.hasEdits=true;
}

function syncTwists(mesh,end){
  const limits=limitsFor(mesh,end);
  twists().forEach((input,i)=>{
    if(document.activeElement!==input) input.value=validLimit(limits?.[i])?limits[i]:180;
  });
}

function apply(view,mesh,state,chain,reach,markDirty=true){
  view.animationPlaying=false;
  view.weights?.close();
  const limits=limitsFor(mesh,el('end').value);
  const twist=chain.slice(0,2).map((bone,i)=>{
    if(!validLimit(limits?.[i])||limits[i]===180) return undefined;
    const rest=state.rig.bones.find(b=>b.id===bone.userData.scultaBoneId)?.restTransform.quaternion;
    return rest&&{rest:new Quaternion().fromArray(rest),max:limits[i]};
  });
  const result=solve(chain,read('target').map(v=>v*reach),read('pole'),twist);
  view.updateRigPose(mesh,state);
  syncAngles(state);
  if(markDirty) view.hasEdits=true;
  status(result.error>1e-5?'Limited by reach or joint constraints · error '+result.error.toPrecision(3):'IK target reached');
}

export function bindLimb(getView,save){
  const inputs=el('inputs');
  const help=document.createElement('p');
  help.textContent='Twist limits are measured from the rest pose around each segment. 180° is unrestricted.';
  inputs.append(help);
  for(const [kind,text] of [['upper','Upper twist ±°'],['mid','Hinge twist ±°']]){
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent=text+' ';
    Object.assign(input,{id:'limb-twist-'+kind,type:'number',min:0,max:180,step:'any',inputMode:'decimal',value:180});
    label.append(input);
    inputs.append(label);
  }
  const context=view=>{
    const mesh=view.selectedObject,state=view.riggedMeshes.get(mesh);
    if(!state?.ik||view.animationPlaying||view.weights||view.sculptMode||
       view.componentMode!=='object'||view.renderingFilm||el('panel').hidden||!el('panel').open||
       !document.getElementById('character').open||!inputs.getClientRects().length||inputs.disabled) return null;
    try{
      const chain=chainFor(state),{reach}=match(chain);
      return {mesh,state,chain,reach,target:read('target').map(x=>x*reach),pole:read('pole')};
    }catch{return null;}
  };
  attachHandles=(view)=>{
    view.limbHandles??=limbHandles(view,()=>context(view),(c,kind,vector)=>{
      values(kind,vector);
      try{apply(view,c.mesh,c.state,c.chain,c.reach,false);}catch(error){status(error.message);}
    },(c,pose)=>{
      if(view.riggedMeshes.get(c.mesh)!==c.state) return;
      c.chain.forEach((bone,i)=>bone.quaternion.copy(pose[i]));
      view.updateRigPose(c.mesh,c.state);
      if(view.selectedObject===c.mesh&&el('end').value===c.chain[2].userData.scultaBoneId){
        values('target',c.target.map(x=>x/c.reach));
        values('pole',c.pole);
        syncAngles(c.state);
        status('IK drag canceled.');
      }
    },()=>{view.hasEdits=true;save();});
  };
  el('end').onchange=()=>{
    const view=getView(),state=view?.riggedMeshes.get(view?.selectedObject);
    try{if(state){switchMode(view,state,false);save();}}catch(error){status(error.message);}
  };
  inputs.oninput=e=>{
    if(!e.target.matches('input[type=range]')) return;
    const view=getView(),mesh=view?.selectedObject,state=view?.riggedMeshes.get(mesh);
    if(!state?.ik) return;
    try{
      const chain=chainFor(state);
      e.target.nextElementSibling.value=Math.round(+e.target.value);
      apply(view,mesh,state,chain,match(chain).reach);
    }catch(error){status(error.message);}
  };
  inputs.onchange=e=>{
    const view=getView(),mesh=view?.selectedObject,state=view?.riggedMeshes.get(mesh);
    if(!state?.ik) return;
    if(twists().includes(e.target)){
      const limits=twists().map(input=>input.valueAsNumber);
      if(limits.some(n=>!validLimit(n))){
        status('Enter a twist limit from 0 to 180°.');
        return;
      }
      try{
        const end=el('end').value,chain=chainFor(state),{reach}=match(chain);
        const control=controlFor(mesh);
        mesh.userData.scultaControl={...control,end,ik:true,twists:{...control?.twists,[end]:limits}};
        apply(view,mesh,state,chain,reach);
      }catch(error){status(error.message);return;}
    }
    save();
  };
}
