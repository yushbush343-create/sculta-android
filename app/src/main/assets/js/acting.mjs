import {fitOriginalFaceDetails,ownsOriginalFaceDetail,grownBeard} from './original-face-motion.mjs';
import {humanExpressions,PERFORMANCE,prepareHuman} from './human.mjs';
import {gazeLids,gazeOf,gazeTurn,WIDE,wideMixes} from './person-face.mjs';
import {baseMesh} from './bases.mjs';
import {Float32BufferAttribute,Vector3} from '../vendor/three/build/three.module.js';
import {active,faces,sample} from './morph.mjs';
import {correct,deltas,fittedSlots,insertBlink,labels,validPoints} from './performance-face.mjs';
import {bindVoice,syncVoice} from './voice-guide.mjs';
import {installFacePerformance,syncFacePerformance} from './face-performance-panel.mjs';
import {installFaceBonePanel,syncFaceBones} from './face-bone-panel.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {CORRECTIVE_RECIPE,autoVolumeSlots,onlyAutoVolumes,MAX_SHAPES,MAX_AUTHORED_SHAPES} from './limb.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';

const el=k=>document.getElementById('acting-'+k);
const message=s=>el('status').textContent=s;
const draft=new WeakMap();
const marks=m=>draft.get(m)??faces.get(m)?.performance?.points??m.userData.scultaLandmarks;
// Sliders of the wider set by their place in it.
const wide=new Map();
let picking,previous;

// Hits come nearest first. Hair or a hat in front of the face is looked through.
export function pickLandmark(view,hits){
  if(!picking||picking.mesh!==view.selectedObject) return false;
  if(!document.getElementById('acting').getClientRects().length||!document.getElementById('facial').open){
    cancel();return false;
  }
  const hit=hits.find(({object})=>object===picking.mesh||ownsOriginalFaceDetail(picking.mesh,object));
  if(!hit){message('Tap the selected face.');return true;}
  const p=picking.mesh.worldToLocal(hit.point.clone()).toArray();
  picking.list.push(p);
  if(picking.list.length<3) message(picking.list.length===1?'Tap the screen-right eye.':'Tap the mouth center.');
  else{
    const [left,right,mouth]=picking.list;
    const {fitScale,eyeRims,eyeSupports}=picking.mesh.userData.scultaLandmarks??{};
    const points={left,right,mouth,...(Number.isFinite(fitScale)?{fitScale}:{}),...(Array.isArray(eyeRims)?{eyeRims,eyeSupports}:{})};
    if(validPoints(points)){
      draft.set(picking.mesh,points);
      message('Three landmarks set. Tap Fit expressions.');
    }else message('Invalid landmarks. Start again in front view.');
    cancel();
  }
  return true;
}
function cancel(){
  picking=null;
  el('pick').textContent='Place landmarks';
}

// Generated people bring their own expression shapes, as long as the skin keeps its vertices. The wider set is theirs alone.
function sculptedShapes(m,all){
  const spec=m.userData.scultaRecipe?.spec;
  if(spec?.base!=='human') return null;
  const shapes=humanExpressions(spec,all?[...PERFORMANCE,...wideMixes]:PERFORMANCE,grownBeard(m)),list=all?[...labels,...WIDE.map(([name])=>name)]:labels;
  if(shapes.Body[0].length!==m.geometry.attributes.position.count*3) return null;
  return {...shapes,targets:shapes.Body.map((array,i)=>Object.assign(new Float32BufferAttribute(array,3),{name:list[i]}))};
}

function fit(view,m,all=false){
  const data=faces.get(m);
  all||=Boolean(data?.performance?.more);
  const count=m.morphTargetInfluences?.length||0;
  if(count&&!data&&!onlyAutoVolumes(m)) throw Error('Imported shapes and joint volume correctives need a separate mesh.');
  if(view.sculptMode||view.paint||view.retopo||view.modifierStacks.get(m.uuid)?.length||
    layersFor.has(m)||levelsFor.has(m)||regions.has(m.geometry)) throw Error('Finish other editing and bake layers first.');
  // Recover markers for unmodified starter meshes saved before landmarks existed.
  if(!marks(m)&&m.userData.scultaBase){
    const ref=baseMesh(m.userData.scultaBase);
    const src=ref.geometry.attributes.position,p=m.geometry.attributes.position;
    const a=new Vector3(),b=new Vector3();
    let same=src.count===p.count;
    for(let i=0;same&&i<p.count;i++) same=a.fromBufferAttribute(src,i).distanceToSquared(b.fromBufferAttribute(p,i))<1e-10;
    if(same) draft.set(m,ref.userData.scultaLandmarks);
    ref.geometry.dispose();
    ref.material.dispose();
  }
  const sculpted=sculptedShapes(m,all),points=marks(m),start=data?.performance?.start??count;
  if(all&&!sculpted) throw Error('The wider set needs a generated person whose skin still has its own vertices.');
  const more=all?data?.performance?.more??{start:data?.performance?count:count+labels.length,count:WIDE.length}:undefined,slots=fittedSlots({start,more}),total=Math.max(count,...slots.map(i=>i+1));
  if(total-autoVolumeSlots(m).length>MAX_AUTHORED_SHAPES||total>MAX_SHAPES||total*m.geometry.attributes.position.count>1000000) throw Error(`Need ${slots.length} available shapes and at most one million total shape vertices.`);
  const names=Object.keys(m.morphTargetDictionary??{}).sort((a,b)=>m.morphTargetDictionary[a]-m.morphTargetDictionary[b]);
  // A wider set fitted before shapes were appended keeps its own count.
  const targets=sculpted?.targets.slice(0,slots.length)??deltas(m.geometry,points);
  if(targets.some(({name},i)=>names.includes(name)&&names.indexOf(name)!==slots[i])) throw Error('Rename existing shapes that use an expression name.');
  const old=m.geometry,g=old.clone();
  g.morphTargetsRelative=true;
  g.morphAttributes.position??=[];
  const next=data??{active:0,recipes:[],clips:[{name:'Expression',step:false,keyframes:[]}]};
  for(const slot of data?[]:autoVolumeSlots(m))next.recipes[slot]=CORRECTIVE_RECIPE();
  targets.forEach((target,i)=>{
    g.morphAttributes.position[slots[i]]=target;
    names[slots[i]]=target.name;
    next.recipes[slots[i]]=['performance',1,.5,1,[0,0,0]];
  });
  g.morphAttributes.position.forEach((attr,i)=>attr.name=names[i]);
  g.computeBoundingBox();g.computeBoundingSphere();
  const weights=m.morphTargetInfluences?.slice()??[];
  const added=Array(total-count).fill(0);
  weights.push(...added);
  for(const clip of next.clips) for(const k of clip.keyframes) k.values.push(...added);
  next.performance={start,points,...(more?{more}:{})};
  faces.set(m,next);
  m.geometry=g;
  m.updateMorphTargets();
  m.morphTargetInfluences=weights;
  fitOriginalFaceDetails(m,points,targets,sculpted,targets.map(t=>t.name));
  view.updateSculptMaskDisplay(m);
  let shared=false;
  view.modelRoot.traverse(o=>{if(o.geometry===old) shared=true;});
  if(!shared) old.dispose();
  message(`Fitted ${all?targets.length:'ten'} shapes. Mix expressions and key them below.`);
}

const show=(input,v)=>{input.value=Math.round(v*100);input.nextElementSibling.value=input.value+'%';};
// Both eyes of the selected body, when its skeleton has them.
function eyeBones(view){
  const bones=view?.riggedMeshes?.get(view.selectedObject)?.bones,eyes=['eye.L','eye.R'].map(id=>bones?.get(id));
  return eyes.every(Boolean)?eyes:null;
}
export function look(view,side,rise){
  const eyes=eyeBones(view);
  if(!eyes) return;
  const m=view.selectedObject,state=view.riggedMeshes.get(m),{more}=faces.get(m)?.performance??{};
  for(const eye of eyes) eye.quaternion.copy(gazeTurn(side,rise));
  if(more){const lids=gazeLids(side,rise);WIDE.forEach(([name],i)=>{if(name.startsWith('Lids ')) m.morphTargetInfluences[more.start+i]=lids[name]??0;});}
  view.updateRigPose(m,state);view.hasEdits=true;
}
// Records where the eyes look, next to the expression. Eyes that never moved get no track.
export function keyGaze(view,time,remove=false){
  const state=view.riggedMeshes?.get(view.selectedObject),eyes=eyeBones(view);
  if(!eyes) return;
  const ids=['eye.L','eye.R'],active=state.activeBoneId;
  if(remove){
    for(const id of ids){
      const track=state.tracks.get(id),keyframes=track?.keyframes.filter(k=>Math.abs(k.time-time)>.005);
      if(keyframes?.length) state.tracks.set(id,{...track,keyframes});else state.tracks.delete(id);
    }
    return;
  }
  if(Math.abs(eyes[0].quaternion.w)>1-1e-9&&!state.tracks.get(ids[0])?.keyframes.length) return;
  for(const id of ids){view.setActiveRigBone(id);view.setRigBoneKeyframe(time);}
  view.setActiveRigBone(active);
}

export function syncActing(view){
  syncVoice(view);
  syncFacePerformance();
  syncFaceBones();
  const m=view?.selectedObject,perf=faces.get(m)?.performance;
  if(previous!==m){
    previous=m;
    cancel();
    message(m&&validPoints(marks(m))?'Landmarks available. Fit or adjust the face.':'Select a mesh and place three landmarks.');
  }
  el('controls').hidden=!perf;
  const eyes=eyeBones(view);
  el('gaze').hidden=!eyes;
  if(eyes) gazeOf(eyes[0].quaternion).forEach((v,i)=>show(el(['side','rise'][i]),v));
  if(!perf) return;
  [...el('sliders').querySelectorAll('input')].forEach((input,i)=>show(input,m.morphTargetInfluences[perf.start+i]));
  el('more').hidden=m.userData.scultaRecipe?.spec?.base!=='human';
  el('widen').hidden=Boolean(perf.more);
  for(const [i,input] of wide){const fitted=i<(perf.more?.count??0);input.parentElement.hidden=!fitted;if(fitted) show(input,m.morphTargetInfluences[perf.more.start+i]);}
  const speech=m.morphTargetInfluences.slice(perf.start+5,perf.start+9);
  el('speech').selectedIndex=speech.findIndex(v=>v>.5)+1;
}

// Capture the original selection before asynchronous generator asset loading.
// Applying a deferred fit to a newly selected character can corrupt its morphs.
export function faceFitSelection(getView){
 const view=getView(),mesh=view?.selectedObject,root=view?.modelRoot,geometry=mesh?.geometry,recipe=mesh?.userData.scultaRecipe;
 return {spec:recipe?.spec,current:()=>getView()===view&&view?.selectedObject===mesh&&view?.modelRoot===root&&mesh?.geometry===geometry&&mesh?.userData.scultaRecipe===recipe};
}

export function bindActing(getView,changed){
  bindVoice(getView,changed);
  installFacePerformance({getView,changed});
  installFaceBonePanel({getView,changed});
  const guard=fn=>()=>{
    try{
      const view=getView(),m=view?.selectedObject;
      if(!m?.isMesh||view.componentMode!=='object') throw Error('Select a mesh in Object mode.');
      view.stopAnimation();
      view.weights?.close();
      fn(view,m,faces.get(m)?.performance?.start);
    }catch(error){message(error.message);}
  };
  document.getElementById('acting').ontoggle=e=>{if(!e.target.open) cancel();};
  el('pick').onclick=guard((view,m)=>{
    if(picking){cancel();message('Placement cancelled.');return;}
    if(view.sculptMode||view.paint||view.retopo) throw Error('Finish sculpt, paint or cage editing first.');
    picking={mesh:m,list:[]};
    el('pick').textContent='Cancel placement';
    message('Tap the screen-left eye.');
  });
  const fitting=all=>async()=>{
    const pending=faceFitSelection(getView),made=pending.spec;
    try{if(made?.base==='human') await prepareHuman(made);}
    catch(error){message(error.message);return;}
    if(!pending.current()){
      message('Selection or character changed during setup. Fit expressions again.');return;
    }
    guard((view,m)=>{cancel();fit(view,m,all);changed(view,m);})();
  };
  el('fit').onclick=fitting(false);el('widen').onclick=fitting(true);
  el('focus').onclick=guard((view,m)=>{
    const points=marks(m);
    if(!validPoints(points)) throw Error('Place landmarks first.');
    const world=p=>m.localToWorld(new Vector3(...p));
    const left=world(points.left),right=world(points.right);
    const distance=left.distanceTo(right)*3/Math.tan(view.camera.fov*Math.PI/360);
    view.controls.target.copy(left).lerp(right,.5).lerp(world(points.mouth),.2);
    view.camera.position.copy(view.controls.target).addScaledVector(new Vector3(0,0,1).transformDirection(m.matrixWorld),distance);
    view.controls.update();
  });
  const slider=(box,name)=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='range';input.value=0;
    label.append(name,input,document.createElement('output'));
    el(box).append(label);
    return input;
  };
  // Lids follow the gaze sliders.
  WIDE.forEach(([name],i)=>{
    if(name.startsWith('Lids ')) return;
    const input=slider('wide',name);wide.set(i,input);
    input.oninput=()=>{
      const v=getView(),m=v.selectedObject;
      v.animationPlaying=false;
      m.morphTargetInfluences[faces.get(m).performance.more.start+i]=+input.value/100;
      changed(v,m);
    };
  });
  for(const id of ['side','rise']) el(id).oninput=()=>{
    const v=getView();
    v.animationPlaying=false;
    look(v,+el('side').value/100,+el('rise').value/100);changed(v,v.selectedObject);
  };
  labels.slice(0,9).forEach((name,i)=>{
    const input=slider('sliders',name);input.id='acting-weight-'+i;
    input.oninput=()=>{
      const v=getView(),m=v.selectedObject,start=faces.get(m).performance.start;
      v.animationPlaying=false;
      m.morphTargetInfluences[start+i]=+input.value/100;
      correct(m.morphTargetInfluences,start);
      changed(v,m);
    };
  });
  el('speech').onchange=()=>{
    const v=getView(),m=v.selectedObject,start=faces.get(m).performance.start;
    v.animationPlaying=false;
    const i=el('speech').selectedIndex;
    m.morphTargetInfluences.fill(0,start+5,start+9);
    if(i) m.morphTargetInfluences[start+4+i]=1;
    correct(m.morphTargetInfluences,start);
    changed(v,m);
  };
  el('blink').onclick=guard((view,m,start)=>{
    const c=active(m);
    c.keyframes=insertBlink(c,view.animationCurrentTime,start,m.morphTargetInfluences,sample);
    view.seekAnimation(view.animationCurrentTime);
    changed(view,m);
    message('Blink keyed at '+view.animationCurrentTime.toFixed(2)+' s.');
  });
}
