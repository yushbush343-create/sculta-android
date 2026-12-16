import {match,solve} from './limb.mjs';

const el=name=>document.getElementById('limb-'+name);
const axes=['x','y','z'];
const fields=kind=>axes.map(axis=>el(kind+'-'+axis));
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
  status(state.ik?'IK matched. Drag a slider to pose.':'FK · use bone rotations above.');
}

let previous;
export function refreshLimb(view,state){
  syncAngles(state);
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
    try{align(state);}catch(error){el('inputs').disabled=true;status(error.message);}
  }
}

export function switchMode(view,state,ik){
  state.ik=ik;
  align(state);
  view.selectedObject.userData.scultaControl={end:el('end').value,ik};
  view.hasEdits=true;
}

export function bindLimb(getView,save){
  el('end').onchange=()=>{
    const view=getView(),state=view.riggedMeshes.get(view.selectedObject);
    try{switchMode(view,state,false);save();}catch(error){status(error.message);}
  };
  el('inputs').oninput=e=>{
    const view=getView(),mesh=view.selectedObject,state=view.riggedMeshes.get(mesh);
    if(!state?.ik) return;
    try{
      view.animationPlaying=false;
      view.weights?.close();
      const chain=chainFor(state);
      const {reach}=match(chain);
      const read=(kind,scale)=>fields(kind).map(input=>+input.value*scale/100);
      const result=solve(chain,read('target',reach),read('pole',1));
      e.target.nextElementSibling.value=Math.round(+e.target.value);
      view.updateRigPose(mesh,state);
      syncAngles(state);
      view.hasEdits=true;
      status(result.error>1e-5?'Limited by reach or joint constraints · error '+result.error.toPrecision(3):'IK target reached');
    }catch(error){status(error.message);}
  };
  el('inputs').onchange=()=>save();
}
