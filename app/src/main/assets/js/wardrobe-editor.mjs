import {fit,reset,detach,outfit,defaults} from './wardrobe.mjs';

const panel=()=>document.getElementById('wardrobe');
const el=k=>document.getElementById('wear-'+k);
const report=text=>el('status').textContent=text;
const preview=()=>panel().querySelector('[data-wear=preview]');
let last;
function collisionReadout(state){
  const line=el('contact');
  line.hidden=!state;
  line.textContent=!state?'':state.collisionMode==='skinned'?'Contact: posed mesh surface.':
    state.bodyCollider&&!state.playing?'Contact: start preview to check the posed surface.':
    state.bodyCollider?'Contact: simplified proxy until a valid posed surface is restored.':
    'Contact: simplified proxy. This mesh is unrigged, invalid, or above the detailed collision budget.';
}
function watchCollision(state){
  if(state) state.onCollisionMode=()=>{if(panel().open) collisionReadout(state);};
  collisionReadout(state);
}
export function syncWardrobe(view){
  const mesh=view?.selectedObject;
  if(!panel().open||mesh===last) return;
  const prior=outfit(last);
  if(prior){prior.playing=false;prior.onCollisionMode=null;}
  last=mesh;
  const state=outfit(mesh);
  for(const [key,value] of Object.entries(state?.settings??defaults)){
    const field=el(key);
    if(!field) continue;
    if(field.type==='checkbox') field.checked=value;
    else field.value=value;
    if(field.type==='range') field.nextElementSibling.value=value+'%';
  }
  preview().textContent=state?.playing?'Pause preview':'Preview motion';
  watchCollision(state);
  report(state?'Outfit fitted.':mesh?.isMesh?'Ready to fit.':'Choose a mesh in the scene.');
}

export function bindWardrobe(getView,save){
  panel().ontoggle=()=>{
    if(!panel().open){
      const state=outfit(last);
      if(state){state.playing=false;state.onCollisionMode=null;}
      last=null;
    }else syncWardrobe(getView());
  };
  panel().oninput=e=>{
    if(e.target.type==='range') e.target.nextElementSibling.value=e.target.value+'%';
  };
  let waiting=false;
  panel().onclick=async e=>{
    const op=e.target.dataset.wear;
    if(!op||waiting) return;
    // A local autosave exports the scene for a moment; wait for it instead of refusing the tap.
    waiting=true;
    for(let tries=0;getView()?.savingWardrobe&&tries<200;tries++) await new Promise(done=>setTimeout(done,50));
    waiting=false;
    try{
      const view=getView(),mesh=view?.selectedObject;
      if(!mesh?.isMesh||mesh.isInstancedMesh||view.componentMode!=='object'||view.sculptMode||
         view.paint||view.weights||view.retopo||view.savingWardrobe)
        throw Error('Select a mesh in Object mode and finish other edits first.');
      let state=outfit(mesh);
      if(op==='fit'){
        let count=0;
        view.modelRoot.traverse(m=>{if(outfit(m)) count++;});
        if(!state&&count>=8) throw Error('Mobile limit of eight outfits per scene.');
        const settings={};
        for(const key of Object.keys(defaults)){
          const field=el(key);
          settings[key]=field.type==='checkbox'?field.checked:field.type==='range'?field.valueAsNumber:field.value;
        }
        state=fit(mesh,settings);
        view.hasWardrobe=true;
      }else{
        if(!state) throw Error('Fit the outfit first.');
        if(op==='preview') state.playing=!state.playing;
        if(op==='reset'){state.playing=false;reset(mesh,state);}
        if(op==='remove'){detach(mesh);state=null;}
      }
      preview().textContent=state?.playing?'Pause preview':'Preview motion';
      watchCollision(state);
      report(state?state.parts.map(p=>p.mesh.name+' · '+p.points.length+' particles').join(' / '):'Outfit removed.');
      if(op==='fit'||op==='remove'){
        view.hasEdits=true;
        save();
      }
    }catch(error){report(error.message);}
  };
}
