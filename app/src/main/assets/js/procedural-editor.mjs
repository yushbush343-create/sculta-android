// The Procedural motion panel: parameters in, ordinary keys on the selected rig out.
import {proceduralMotion} from './procedural-motion.mjs';
import {secondaryMotion} from './procedural-secondary.mjs';

const KEY='sculta.procedural.v1';
const PRESETS={'Start, walk, stop':'trip',Walk:'walk',Run:'run','Turn in place':'turn',Idle:'idle'};

export function installProceduralPanel({view,save,panel=document.querySelector('#procedural-panel')}){
  if(!panel) return;
  const body=document.createElement('div');panel.append(body);
  const number=(name,label,value,min,max,step)=>`<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;
  const select=(name,label,entries)=>`<label>${label}<select name="${name}">${entries.map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select></label>`;
  body.innerHTML=`
    <p class="graph-help">Select a rigged mesh. Bake writes keys on its bones and replaces their old keys. Planted feet stay put.</p>
    <div class="graph-fields">
      ${select('preset','Motion',Object.entries(PRESETS).map(([t,v])=>[v,t]))}
      ${number('duration','Length (s)',6,1,60,.5)}
      ${number('speed','Speed (m/s)',1.2,0,12,.1)}
      ${number('turn','Turn (°/s)',0,-180,180,5)}
      ${select('terrain','Ground',[['flat','Flat'],['slope','Slope 10°'],['stairs','Stairs']])}
      ${select('gesture','Gesture',[['','None'],['wave','Wave'],['nod','Nod'],['shake','Head shake'],['flinch','Flinch']])}
      ${number('seed','Seed',1,0,999999,1)}
      ${number('variation','Variation (0–1)',.3,0,1,.1)}
      ${number('balance','Balance (0–1)',0,0,1,.1)}
      ${select('mode','Target pose',[['','None'],['look','Look at'],['reach','Reach with selected bone'],['aim','Aim selected bone']])}
      ${number('x','Target X',0,-100,100,.1)}${number('y','Target Y',1.5,-100,100,.1)}${number('z','Target Z',2,-100,100,.1)}
    </div>
    <div class="graph-actions"><button data-do="bake">Bake motion</button><button data-do="secondary">Trail tails and hair</button>
    <button data-do="undo">Undo bake</button><button data-do="json">Settings as JSON</button></div>
    <details><summary>Behaviour JSON</summary><textarea rows="8" aria-label="Behaviour JSON" spellcheck="false"></textarea>
    <div class="graph-actions"><button data-do="bake-json">Bake from JSON</button></div></details>
    <output role="status"></output>`;
  const field=name=>body.querySelector(`[name=${name}]`),text=body.querySelector('textarea'),status=body.querySelector('output'),history=new WeakMap();
  try{text.value=localStorage.getItem(KEY)??'';}catch{/* storage is optional */}

  function rigged(){
    const v=view(),mesh=v?.riggedMeshes.has(v.selectedObject)?v.selectedObject:v?.riggedMeshes.size===1?v.riggedMeshes.keys().next().value:null;
    if(!mesh) throw Error('Select a rigged mesh first.');
    return {v,mesh,state:v.riggedMeshes.get(mesh)};
  }
  function spec(state){
    const n=name=>field(name).valueAsNumber,preset=field('preset').value,total=n('duration'),gesture=field('gesture').value||undefined;
    const speed=preset==='idle'||preset==='turn'?0:preset==='run'?Math.max(n('speed'),3):n('speed'),turn=preset==='turn'?n('turn')||90:n('turn');
    const one=(share,speed,turn)=>({duration:total*share,speed,turn,gesture});
    const out={segments:preset==='trip'?[one(.15,0,0),one(.55,speed,turn),one(.3,0,0)]:[one(1,speed,turn)],
      seed:n('seed'),variation:n('variation'),balance:n('balance'),terrain:field('terrain').value==='stairs'?{kind:'stairs',rise:.12,run:.35,start:.5}:{kind:field('terrain').value,angle:10,start:.5}};
    const mode=field('mode').value,target=['x','y','z'].map(n);
    if(mode==='look') out.look={target};
    else if(mode) out[mode]=[{bone:state.activeBoneId,target}];
    return out;
  }
  function apply(v,state,tracks){
    const kept=new Map(state.tracks),list=history.get(state)??[];
    state.tracks.clear();for(const t of tracks) state.tracks.set(t.objectId,t);
    try{v.seekAnimation(0);}catch(error){state.tracks.clear();for(const [id,t] of kept) state.tracks.set(id,t);throw error;}
    list.push(kept);if(list.length>8) list.shift();history.set(state,list);
    v.hasEdits=true;save();
  }
  for(const button of body.querySelectorAll('[data-do]')) button.onclick=()=>{
    try{
      const {v,mesh,state}=rigged(),action=button.dataset.do;
      if(action==='json'){text.value=JSON.stringify(spec(state),null,1);text.closest('details').open=true;status.textContent='Edit the settings, then Bake from JSON.';return;}
      if(action==='undo'){
        const kept=history.get(state)?.pop();if(!kept) throw Error('Nothing to undo for this rig.');
        state.tracks.clear();for(const [id,t] of kept) state.tracks.set(id,t);
        v.seekAnimation(0);save();status.textContent='Restored the keys from before the last bake.';return;
      }
      if(action==='secondary'){
        const tracks=[...state.tracks.values()],duration=Math.max(0,...tracks.map(t=>t.keyframes.at(-1)?.time??0));
        if(!duration) throw Error('Bake or key a motion first.');
        const made=secondaryMotion(mesh,state.bones,state.rig,tracks,duration);
        apply(v,state,made.tracks);status.textContent=`Trailed ${made.loose.length} loose bones over ${duration.toFixed(2)} s.`;return;
      }
      const settings=action==='bake-json'?JSON.parse(text.value):spec(state),made=proceduralMotion(state.rig,settings),r=made.report;
      apply(v,state,made.tracks);
      try{localStorage.setItem(KEY,JSON.stringify(settings,null,1));}catch{/* storage is optional */}
      status.textContent=`Baked ${made.duration.toFixed(2)} s on ${r.legs.length} legs, ${r.steps} steps${r.short>.01*r.legHeight?', some targets out of reach':''}. Press Play in the timeline.`;
    }catch(error){status.textContent=error.message;}
  };
}
