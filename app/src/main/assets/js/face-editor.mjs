import {syncOriginalFaceDetails} from './original-face-motion.mjs';
import {bindActing,keyGaze,look,syncActing} from './acting.mjs';
import {correct} from './performance-face.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {active,faces,sample,shape,validate} from './morph.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';
import {CORRECTIVE_RECIPE,autoVolumeSlots,onlyAutoVolumes,MAX_SHAPES,MAX_AUTHORED_SHAPES} from './limb.mjs';

const el=id=>document.getElementById('face-'+id);
const names=m=>Object.keys(m.morphTargetDictionary||{}).sort((a,b)=>m.morphTargetDictionary[a]-m.morphTargetDictionary[b]);
const index=()=>Math.max(0,el('target').selectedIndex);
const check=(ok,message)=>{if(!ok) throw Error(message);};
let previous,clipboard;

function recipe() {
  const params=['strength','center','height'].map(id=>{
    const input=el(id);
    check(input.checkValidity()&&input.value!=='','Check face percentages.');
    return input.valueAsNumber/100;
  });
  const offset=el('offset').value.split(',').map(x=>Number(x)/100);
  check(offset.length===3&&offset.every(x=>Math.abs(x)<=2),'Enter three offsets between −200 and 200.');
  return [el('preset').value,...params,offset];
}

function addShape(view,m,replace) {
  const data=faces.get(m), count=m.morphTargetInfluences?.length||0;
  check(!replace||data,'Add a shape first.');
  check(!count||data||onlyAutoVolumes(m),'Imported morph targets cannot be overwritten.');
  check(!layersFor.has(m)&&!levelsFor.has(m)&&!regions.has(m.geometry)&&!view.modifierStacks.get(m.uuid)?.length&&!view.sculptMode&&!view.paint&&!view.retopo,
    'Finish sculpt, UV and cage work. Apply modifiers and use a single level without face sets.');
  const n=replace?index():count, labels=names(m);
  check(!replace||data.recipes[n][0]!=='performance','Refit landmark shapes with Fit expressions.');
  check(!replace||data.recipes[n][0]!=='corrective','Bend correctives follow their joints and cannot be replaced.');
  const label=el('name').value.trim();
  check(label&&!(label in Object.prototype)&&!labels.some((x,i)=>x===label&&i!==n),'Choose a unique shape name.');
  check(n-autoVolumeSlots(m).length<MAX_AUTHORED_SHAPES&&n<MAX_SHAPES&&m.geometry.attributes.position.count*(replace?count:count+1)<=1000000,'Shape memory budget exceeded.');
  const settings=recipe();
  const delta=shape(m.geometry,...settings);
  check(delta.array.some(x=>Math.abs(x)>1e-8),'No affected vertices. Check mesh density and face placement.');
  const g=m.geometry.clone();
  delta.name=label;
  g.morphTargetsRelative=true;
  g.morphAttributes.position??=[];
  g.morphAttributes.position[n]=delta;
  labels[n]=label;
  g.morphAttributes.position.forEach((attr,i)=>attr.name=labels[i]);
  g.computeBoundingBox(); g.computeBoundingSphere();
  const weights=m.morphTargetInfluences?.slice()||[];
  const old=m.geometry;
  m.geometry=g;
  m.updateMorphTargets();
  m.morphTargetInfluences=weights;
  m.morphTargetInfluences[n]=1;
  const next=data||{active:0,clips:[{name:'Expression',step:false,keyframes:[]}],recipes:[]};
  for(const slot of data?[]:autoVolumeSlots(m))next.recipes[slot]=CORRECTIVE_RECIPE();
  next.recipes[n]=settings;
  if(!replace) for(const c of next.clips) for(const k of c.keyframes) k.values.push(0);
  faces.set(m,next);
  view.updateSculptMaskDisplay(m);
  let shared=false;
  view.modelRoot.traverse(o=>{ if(o.geometry===old) shared=true; });
  if(!shared) old.dispose();
  selection(m,n);
}

function selection(m,n=0) {
  previous=m;
  const labels=m?names(m):[];
  el('target').replaceChildren(...labels.map((name,i)=>new Option(name,i)));
  el('target').selectedIndex=n;
  const data=faces.get(m);
  el('clip').replaceChildren(...(data?.clips||[]).map((c,i)=>new Option(c.name,i)));
  if(!data) return;
  el('clip').selectedIndex=data.active;
  el('blend').value=active(m).step?'step':'linear';
  el('name').value=labels[n];
  const [preset,strength,center,height,offset]=data.recipes[n];
  if(preset==='performance'||preset==='corrective') return;
  el('preset').value=preset;
  el('strength').value=Math.round(strength*100);
  el('center').value=Math.round(center*100);
  el('height').value=Math.round(height*100);
  el('offset').value=offset.map(x=>x*100).join(',');
}

export function syncFace(view) {
  syncActing(view);
  const m=view?.selectedObject;
  if(previous!==m) selection(m);
  const c=active(m);
  el('weight').disabled=!c;
  el('weight').value=Math.round(100*(m?.morphTargetInfluences?.[index()]||0));
  el('value').textContent=el('weight').value+'%';
  el('status').textContent=c?c.keyframes.length+' facial keys · shared object and bone tracks':'Select a mesh and add a shape.';
}

export function bindFace(getView,notify,save) {
  function changed(view) {
    const body=view.selectedObject;
    if(body) syncOriginalFaceDetails(body,faces.get(body)?.performance);
    view.hasEdits=true;
    view.onAnimationChange(view.describeAnimation());
    save();
  }
  bindActing(getView,(view,m)=>{
    selection(m,Math.min(index(),names(m).length-1));
    changed(view);
  });
  el('preset').onchange=()=>el('name').value=el('preset').selectedOptions[0].textContent;
  el('target').onchange=()=>{selection(getView().selectedObject,index());syncFace(getView());};
  el('weight').oninput=()=>{
    const v=getView(),m=v.selectedObject;
    if(!active(m)) return;
    v.animationPlaying=false;
    m.morphTargetInfluences[index()]=Number(el('weight').value)/100;
    const perf=faces.get(m).performance;
    if(perf&&index()!==perf.start+9) correct(m.morphTargetInfluences,perf.start);
    changed(v);
  };
  el('clip').onchange=()=>{
    const v=getView(),m=v.selectedObject;
    if(!active(m)) return;
    faces.get(m).active=el('clip').selectedIndex;
    v.stopAnimation();
    m.morphTargetInfluences=sample(active(m),v.animationCurrentTime)||m.morphTargetInfluences.map(()=>0);
    selection(m,index()); changed(v);
  };
  el('blend').onchange=()=>{
    const v=getView(),c=active(v.selectedObject);
    if(c) { c.step=el('blend').value==='step'; v.applyAnimationPose(v.animationCurrentTime); changed(v); }
  };
  document.getElementById('facial').onclick=e=>{
    const op=e.target.dataset.face;
    if(!op) return;
    try {
      const v=getView(),m=v?.selectedObject;
      check(m?.isMesh&&v.componentMode==='object','Select a mesh in Object mode.');
      v.stopAnimation();
      v.weights?.close();
      const data=faces.get(m),c=active(m);
      if(op==='add'||op==='edit') addShape(v,m,op==='edit');
      else {
        check(c,'Add a shape first.');
        const time=v.animationCurrentTime;
        if(op==='zero'){m.morphTargetInfluences.fill(0);look(v,0,0);}
        if(op==='key'||op==='remove') {
          const next=c.keyframes.filter(k=>Math.abs(k.time-time)>.005);
          if(op==='key') next.push({time,values:m.morphTargetInfluences.slice()});
          else check(next.length<c.keyframes.length,'Move the playhead to a facial key first.');
          check(next.length<=1000,'Clip key limit reached.');
          c.keyframes=next.sort((a,b)=>a.time-b.time);
          keyGaze(v,time,op==='remove');
        }
        if(op==='copy') {
          clipboard={labels:names(m),clip:structuredClone(c)};
          return notify('Copied clip. Match shape names on the destination.');
        }
        if(op==='new'||op==='paste') {
          const name=el('title').value.trim();
          check(name&&!data.clips.some(c=>c.name===name),'Enter a unique new clip name.');
          let next={name,keyframes:[],step:false};
          if(op==='paste') {
            const labels=names(m);
            check(clipboard&&clipboard.labels.every(x=>labels.includes(x)),'Destination must contain every copied shape name.');
            next={...structuredClone(clipboard.clip),name};
            for(const k of next.keyframes) k.values=labels.map(x=>k.values[clipboard.labels.indexOf(x)]??0);
          }
          validate({...data,clips:[...data.clips,next]},names(m).length);
          data.active=data.clips.push(next)-1;
          selection(m,index());
          el('clip').onchange();
        }
      }
      changed(v);
    } catch(error) {notify(error.message,true);el('status').textContent=error.message;}
  };
}
