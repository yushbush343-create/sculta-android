// The Procedural motion panel: a behaviour is a list of steps plus settings; baking turns it into ordinary keys on the
// selected rig. The last bake and the behaviours saved by name belong to the project.
import {Matrix4,Vector3} from '../vendor/three/build/three.module.js';
import {proceduralMotion,findLegs,gaitNames} from './procedural-motion.mjs';
import {pawSoles} from './procedural-feet.mjs';
import {secondaryMotion} from './procedural-secondary.mjs';
import {heightField} from './procedural-terrain.mjs';
import {sceneBlockers} from './procedural-blockers.mjs';
import {proceduralData} from './procedural-project.mjs';
import {compileBehaviour} from './procedural-behaviour.mjs';
import {installBehaviourCanvas} from './procedural-canvas.mjs';
import {keyStamp,STALE_UNDO} from './channel-ownership.mjs';

// Fields only a branching behaviour has.
const GRAPH=[['name','Name','walk'],['next','Then','walk:3, look:1'],['on','On event','hit=flinch']];
const step=(duration,speed=0,turn=0,gesture='')=>({duration,speed,turn,...(gesture?{gesture}:{})});
const PRESETS={trip:['Start, walk, stop',[step(1),step(3.5,1.2),step(1.5)]],walk:['Walk',[step(6,1.2)]],run:['Run',[step(6,3.2)]],
  turn:['Turn in place',[step(4,0,90),step(1)]],idle:['Idle',[step(6)]],greet:['Walk up and wave',[step(3,1.1),step(1),step(2.5,0,0,'wave'),step(1)]],
  wander:['Wander and react',[{...step(2,1),name:'walk',next:'walk:3, look:1',on:'hit=flinch'},{...step(1.5,0,0,'nod'),name:'look',next:'walk'},{...step(.8,0,0,'flinch'),name:'flinch',next:'back'}],{events:'hit@3',length:10}]};
const GESTURES=[['','None'],['wave','Wave'],['nod','Nod'],['shake','Head shake'],['flinch','Flinch']];
const TERRAIN={flat:{kind:'flat'},slope:{kind:'slope',angle:10,start:.5},stairs:{kind:'stairs',rise:.12,run:.35,start:.5},scene:{kind:'scene'}};

// A mesh named event_door raises the event "door" when the body walks into it. Loading a model drops ":" from names.
const TRIGGER=/^event[_ -]+(.+?)(_\d+)?$/i;
// Event volumes as boxes seen from above, in the same space as the obstacles. Hidden ones count.
export function sceneTriggers(root,mesh,{bones,rig}){
  root.updateMatrixWorld(true);
  const rootBone=bones.get(rig.bones.find(b=>!b.parentId).id),into=new Matrix4().copy((rootBone.parent??root).matrixWorld).invert(),out=[];
  root.traverse(m=>{
    const name=m.isMesh&&TRIGGER.exec(m.name);if(!name) return;
    m.geometry.computeBoundingBox();const b=m.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(into,m.matrixWorld));
    out.push({event:name[1],box:[b.min.x,b.min.z,b.max.x,b.max.z]});
  });
  return out;
}
// The scene's static meshes, with the matrix that places each in the space the rig's root bone is placed in, and the
// character's own box there (its soles are at box.min.y).
function scenery(root,mesh,{bones,rig}){
  root.updateMatrixWorld(true);
  const rootBone=bones.get(rig.bones.find(b=>!b.parentId).id),into=new Matrix4().copy((rootBone.parent??root).matrixWorld).invert();
  mesh.geometry.computeBoundingBox();
  const box=mesh.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(into,mesh.matrixWorld)),list=[];
  root.traverseVisible(m=>{
    if(!m.isMesh||m.isSkinnedMesh||m.isInstancedMesh) return;
    if(TRIGGER.test(m.name)) return; // an event volume is walked into, not stood on
    for(let a=m;a;a=a.parent) if(a.isBone||a===mesh) return; // eyes and claws ride on the character; they are not scenery
    list.push({m,place:new Matrix4().multiplyMatrices(into,m.matrixWorld)});
  });
  return {box,list};
}
// The scenery as ground, with the character's soles at y = 0.
export function sceneGround(root,mesh,state){
  const {box,list:meshes}=scenery(root,mesh,state),floor=box.min.y,list=[],p=new Vector3();
  for(const {m,place} of meshes){
    const {position}=m.geometry.attributes,index=m.geometry.index,flip=place.determinant()<0;
    const count=index?index.count:position.count;
    if(list.length+3*count>9*300000) throw Error('The scene has too many triangles for terrain.');
    for(let i=0;i+2<count;i+=3) for(const k of flip?[0,2,1]:[0,1,2]){
      p.fromBufferAttribute(position,index?index.getX(i+k):i+k).applyMatrix4(place);list.push(p.x,p.y-floor,p.z);
    }
  }
  if(!list.length) throw Error('There is no ground in the scene: add a plain mesh under or ahead of the character.');
  // Anything higher than half the character is overhead, not ground.
  return heightField(list,{ceiling:.5*(box.max.y-box.min.y)});
}
export function installProceduralPanel({view,save,panel=document.querySelector('#procedural-panel')}){
  if(!panel) return;
  const body=document.createElement('div');panel.append(body);
  const number=(name,label,value,min,max,by)=>`<label>${label}<input name="${name}" type="number" value="${value}" min="${min}" max="${max}" step="${by}"></label>`;
  const options=entries=>entries.map(([v,t])=>`<option value="${v}">${t}</option>`).join('');
  const select=(name,label,entries)=>`<label>${label}<select name="${name}">${options(entries)}</select></label>`;
  body.innerHTML=`
    <p class="graph-help">Select a rigged mesh. Bake writes keys on its bones and replaces their old keys. Planted feet stay put.</p>
    <div class="graph-fields">${select('preset','Start from',[['','Choose…'],...Object.entries(PRESETS).map(([v,[t]])=>[v,t])])}</div>
    <ol class="procedural-steps" aria-label="Behaviour steps"></ol>
    <div class="graph-actions"><button data-do="add">Add step</button></div>
    <details class="behaviour-graph"></details>
    <div class="graph-fields"><label>Events<input name="events" maxlength="400" placeholder="hit@2.5, noise@6"></label><label>Clip length (s)<input name="length" type="number" min="0.1" max="60" step="0.5" placeholder="10"></label></div>
    <p class="graph-help">To branch or react, name steps. Then picks what follows, by weight (end stops, back resumes what was interrupted). On event jumps when an event above happens during the step.</p>
    <div class="graph-fields">
      ${select('gait','Gait',[...gaitNames,'slither'].map(g=>[g,g[0].toUpperCase()+g.slice(1)]))}
      ${select('terrain','Ground',[['flat','Flat'],['slope','Slope 10°'],['stairs','Stairs'],['scene','Scene meshes']])}
      ${number('seed','Seed',1,0,999999,1)}
      ${number('variation','Variation (0–1)',.3,0,1,.1)}
      ${number('balance','Balance (0–1)',0,0,1,.1)}
      ${select('avoid','Obstacles',[['','Ignore'],['yes','Walk round scene meshes and characters']])}
      ${select('mode','Target pose',[['','None'],['look','Look at'],['reach','Reach with selected bone'],['aim','Aim selected bone']])}
      ${number('x','Target X',0,-100,100,.1)}${number('y','Target Y',1.5,-100,100,.1)}${number('z','Target Z',2,-100,100,.1)}
    </div>
    <div class="graph-actions"><button data-do="bake">Bake motion</button><button data-do="undo">Undo bake</button></div>
    <div class="graph-fields"><label>Event to raise now<input name="raise" maxlength="40" placeholder="hit"></label></div>
    <div class="graph-actions"><button data-do="raise">Raise at the playhead</button></div>
    <p class="graph-help">Raise works during playback: the machine takes the event at that moment and the motion continues from there. A mesh named event_door raises “door” when the character walks into it; being turned aside by an obstacle raises “blocked”.</p>
    <div class="graph-fields">${number('swing','Swing of loose parts',.5,.05,1,.05)}${number('gravity','Gravity on loose parts',.15,0,1,.05)}</div>
    <div class="graph-fields">${select('chains','Loose parts',[['','Find automatically'],['selected','From the selected bone']])}</div>
    <div class="graph-actions"><button data-do="secondary">Trail tails and hair</button></div>
    <div class="graph-fields"><label>Behaviour name<input name="name" maxlength="40"></label>${select('saved','Saved in this project',[])}</div>
    <div class="graph-actions"><button data-do="keep">Save behaviour</button><button data-do="load">Load</button><button data-do="forget">Delete</button></div>
    <details><summary>Behaviour JSON</summary><textarea rows="8" aria-label="Behaviour JSON" spellcheck="false"></textarea>
    <div class="graph-actions"><button data-do="json">Show settings</button><button data-do="bake-json">Bake from JSON</button></div></details>
    <output role="status"></output>`;
  const field=name=>body.querySelector(`[name=${name}]`),text=body.querySelector('textarea'),status=body.querySelector('output'),list=body.querySelector('ol'),history=new WeakMap();
  let steps=PRESETS.trip[1].map(s=>({...s})),extra={},shown;

  const canvas=installBehaviourCanvas(body.querySelector('.behaviour-graph'),{steps:()=>steps,changed:()=>drawSteps(),report:message=>status.textContent=message});
  function drawSteps(){
    canvas.draw();
    list.replaceChildren(...steps.map((s,i)=>{
      const row=document.createElement('li');
      row.innerHTML=`<div class="graph-fields">${number('s-duration','Length (s)',0,.1,60,.1)}${number('s-speed','Speed (m/s)',0,0,12,.1)}${number('s-turn','Turn (°/s)',0,-180,180,5)}${select('s-gesture','Gesture',GESTURES)}</div>
        <div class="graph-fields">${GRAPH.map(([key,label,hint])=>`<label>${label}<input name="s-${key}" maxlength="${key==='name'?40:400}" placeholder="${hint}"></label>`).join('')}</div>
        <div class="graph-actions"><button data-step="up" ${i?'':'disabled'}>Move up</button><button data-step="remove" ${steps.length>1?'':'disabled'}>Remove</button></div>`;
      for(const key of ['duration','speed','turn','gesture']){
        const input=row.querySelector(`[name=s-${key}]`);input.value=s[key]??(key==='gesture'?'':0);input.setAttribute('aria-label',`Step ${i+1} ${key}`);
        input.onchange=()=>{if(key==='gesture'){if(input.value) s.gesture=input.value;else delete s.gesture;}else s[key]=input.valueAsNumber;canvas.draw();};
      }
      for(const [key] of GRAPH){
        const input=row.querySelector(`[name=s-${key}]`);input.value=s[key]??'';input.setAttribute('aria-label',`Step ${i+1} ${key}`);
        input.oninput=()=>{const value=input.value.trim();if(value) s[key]=value;else delete s[key];canvas.draw();};
      }
      row.querySelector('[data-step=up]').onclick=()=>{[steps[i-1],steps[i]]=[steps[i],steps[i-1]];drawSteps();};
      row.querySelector('[data-step=remove]').onclick=()=>{steps.splice(i,1);drawSteps();};
      return row;
    }));
  }
  // Puts settings into the form. What the form has no field for (legs, constraints, several targets …) is kept as it is.
  function show(settings){
    const {segments,seed=1,variation=0,balance=0,terrain,avoid,events='',length='',gait='auto',...rest}=settings;
    steps=segments.map(s=>({...s}));extra=rest;canvas.forget();drawSteps();field('gait').value=gait;
    Object.assign(field('seed'),{value:seed});field('variation').value=variation;field('balance').value=balance;field('terrain').value=terrain?.kind??'flat';
    field('avoid').value=avoid?'yes':'';field('events').value=events;field('length').value=length;
    if(terrain&&JSON.stringify(terrain)!==JSON.stringify(TERRAIN[terrain.kind])) extra.terrain=terrain;
    field('mode').value='';
    const [mode,target]=rest.look?['look',rest.look.target]:rest.reach?.length===1?['reach',rest.reach[0].target]:rest.aim?.length===1?['aim',rest.aim[0].target]:[];
    if(mode){field('mode').value=mode;['x','y','z'].forEach((n,i)=>field(n).value=target[i]);}
  }
  function listSaved(data){
    field('saved').innerHTML='';for(const b of data?.saved??[]){const o=document.createElement('option');o.value=o.textContent=b.name;field('saved').append(o);}
  }
  // A loaded or cleared project brings its own settings.
  function sync(){
    const data=view()?.procedural??null;if(data===shown) return;
    shown=data;listSaved(data);if(data?.last) show(data.last);
  }
  function keep(v,change){
    const data={version:1,saved:[],...v.procedural,...change};
    v.procedural=shown=proceduralData(data).procedural;listSaved(v.procedural);v.hasEdits=true;save();
  }
  function rigged(){
    const v=view(),mesh=v?.riggedMeshes.has(v.selectedObject)?v.selectedObject:v?.riggedMeshes.size===1?v.riggedMeshes.keys().next().value:null;
    if(!mesh) throw Error('Select a rigged mesh first.');
    return {v,mesh,state:v.riggedMeshes.get(mesh)};
  }
  function spec(state){
    const n=name=>field(name).valueAsNumber,kind=field('terrain').value;
    const out={...extra,segments:steps.map(s=>({...s})),seed:n('seed'),variation:n('variation'),balance:n('balance'),terrain:extra.terrain?.kind===kind?extra.terrain:TERRAIN[kind]};
    if(field('gait').value!=='auto') out.gait=field('gait').value;
    if(field('avoid').value) out.avoid=true;
    if(field('events').value.trim()) out.events=field('events').value.trim();
    if(field('length').value) out.length=n('length');
    const mode=field('mode').value,target=['x','y','z'].map(n);
    for(const key of ['look','reach','aim']) if(key===mode||extra[key]?.length===1||key==='look') delete out[key];
    if(mode==='look') out.look={...extra.look,target};
    else if(mode) out[mode]=[{bone:extra[mode]?.[0]?.bone??state?.activeBoneId,target}];
    return out;
  }
  function apply(v,state,tracks){
    const kept=new Map(state.tracks),past=history.get(state)??[];
    state.tracks.clear();for(const t of tracks) state.tracks.set(t.objectId,t);
    try{v.seekAnimation(0);}catch(error){state.tracks.clear();for(const [id,t] of kept) state.tracks.set(id,t);throw error;}
    past.push({kept,made:keyStamp(state.tracks)});if(past.length>8) past.shift();history.set(state,past);
    const paused=v.releaseBakedClip();
    v.hasEdits=true;save();
    return paused?` Switched the timeline from “${paused}” to authored keys; pick it again to see it.`:'';
  }
  const actions={
    add(){if(steps.length>=32) throw Error('A behaviour has at most 32 steps.');steps.push(step(2,1));drawSteps();},
    json(){text.value=JSON.stringify(spec(view()?.riggedMeshes.values().next().value),null,1);status.textContent='Edit the settings, then Bake from JSON.';},
    keep(){
      const v=view(),name=field('name').value.trim();if(!name) throw Error('Give the behaviour a name.');
      const others=(v.procedural?.saved??[]).filter(b=>b.name!==name);if(others.length>=16) throw Error('A project keeps at most 16 behaviours.');
      keep(v,{saved:[...others,{name,settings:spec(v.riggedMeshes.get(v.selectedObject))}]});field('saved').value=name;status.textContent=`Saved “${name}” in the project.`;
    },
    load(){
      const found=view().procedural?.saved.find(b=>b.name===field('saved').value);if(!found) throw Error('No saved behaviour to load.');
      show(structuredClone(found.settings));field('name').value=found.name;status.textContent=`Loaded “${found.name}”.`;
    },
    forget(){
      const v=view(),name=field('saved').value;if(!v.procedural?.saved.some(b=>b.name===name)) throw Error('No saved behaviour to delete.');
      keep(v,{saved:v.procedural.saved.filter(b=>b.name!==name)});status.textContent=`Deleted “${name}”.`;
    },
    undo(){
      const {v,state}=rigged(),past=history.get(state),last=past?.at(-1);if(!last) throw Error('Nothing to undo for this rig.');
      if(keyStamp(state.tracks)!==last.made) throw Error(STALE_UNDO);
      const {kept}=past.pop();
      state.tracks.clear();for(const [id,t] of kept) state.tracks.set(id,t);
      v.seekAnimation(0);save();status.textContent='Restored the keys from before the last bake.';
    },
    secondary(){
      const {v,mesh,state}=rigged(),tracks=[...state.tracks.values()],duration=Math.max(0,...tracks.map(t=>t.keyframes.at(-1)?.time??0));
      if(!duration) throw Error('Bake or key a motion first.');
      const made=secondaryMotion(mesh,state.bones,state.rig,tracks,duration,{swing:field('swing').valueAsNumber,gravity:field('gravity').valueAsNumber,from:field('chains').value?state.activeBoneId:undefined});
      const note=apply(v,state,made.tracks);status.textContent=`Trailed ${made.loose.length} loose bones over ${duration.toFixed(2)} s.`+note;
    },
    bake(settings){
      const {v,mesh,state}=rigged();settings??=spec(state);
      const height=settings.terrain?.kind==='scene'?sceneGround(v.modelRoot,mesh,state):undefined;
      const soles=pawSoles(v.modelRoot,mesh,state,settings.legs?.map(l=>l.bones)??findLegs(state.rig).map(l=>l.bones));
      // The clip settles for up to three seconds after its last step.
      const seconds=Math.min(63,(settings.length??settings.segments.reduce((n,s)=>n+(+s.duration||0),0))+3);
      const blockers=settings.avoid?sceneBlockers(v,mesh,state,seconds):{};
      const made=proceduralMotion(state.rig,settings,{height,soles,...blockers,triggers:sceneTriggers(v.modelRoot,mesh,state),followers:state.followers?.map(l=>l.def)}),r=made.report;
      const note=apply(v,state,made.tracks);keep(v,{last:settings});
      status.textContent=`Baked ${made.duration.toFixed(2)} s on ${r.legs.length} legs, ${r.steps} steps${r.short>.01*r.legHeight?', some targets out of reach':''}${r.speedLimit?`; baked speed limited to ${r.speedLimit.toFixed(2)} m/s for this limb geometry`:''}${r.stepUp>.6*r.legHeight?`; warning: a foot moves ${r.stepUp.toFixed(2)} m up or down in one step`:''}${r.closest<0?'; warning: another character or moving part could not be avoided':''}. Press Play in the timeline.`+(r.path.length?` Steps taken: ${r.path.slice(0,12).join(' → ')}${r.path.length>12?' …':''}.`:'')+(r.events.length?` Scene raised: ${r.events.map(e=>`${e.event} at ${e.at.toFixed(2)} s`).join(', ')}.`:'')+note;
    },
    // The baked behaviour takes an event at the playhead. What came before is the same; playback goes on.
    raise(){
      const {v}=rigged(),event=field('raise').value.trim(),last=v.procedural?.last;
      if(!/^[^,=@]+$/.test(event)) throw Error('Type the event’s name.');
      if(!last) throw Error('Bake a behaviour first.');
      const at=Math.round(v.animationCurrentTime*100)/100,playing=v.animationPlaying;
      const settings={...last,events:[last.events,`${event}@${at}`].filter(Boolean).join(', ')};
      if(settings.events.length>400) throw Error('Too many events. Clear some from the Events field.');
      if(!last.segments.some(s=>s.on)||JSON.stringify(compileBehaviour(last))===JSON.stringify(compileBehaviour(settings)))
        throw Error(`The step playing at ${at} s does not listen for “${event}”.`);
      actions.bake(settings);show(settings);
      v.seekAnimation(at);if(playing) v.playAnimation(v.animationLoop); // times playback from here, not from before the bake
      status.textContent=`Took “${event}” at ${at} s. `+status.textContent;
    },
    'bake-json'(){const settings=JSON.parse(text.value);actions.bake(settings);show(settings);}
  };
  field('preset').onchange=()=>{const preset=PRESETS[field('preset').value];
    if(preset){canvas.forget();steps=preset[1].map(s=>({...s}));field('events').value=preset[2]?.events??'';field('length').value=preset[2]?.length??'';drawSteps();}};
  for(const button of body.querySelectorAll('[data-do]')) button.onclick=()=>{try{actions[button.dataset.do]();}catch(error){status.textContent=error.message;}};
  for(const event of ['pointerdown','focusin']) panel.addEventListener(event,sync,true);
  panel.addEventListener('toggle',sync);
  drawSteps();
}
