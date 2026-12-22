import {fitOriginalFaceDetails,ownsOriginalFaceDetail} from './original-face-motion.mjs';
import {humanExpressions,prepareHuman} from './human.mjs';
import {baseMesh} from './bases.mjs';
import {Float32BufferAttribute,Vector3} from '../vendor/three/build/three.module.js';
import {active,faces,sample} from './morph.mjs';
import {correct,deltas,insertBlink,labels,validPoints} from './performance-face.mjs';
import {bindVoice,syncVoice} from './voice-guide.mjs';
import {layersFor} from './sculpt-layers.mjs';
import {CORRECTIVE_RECIPE,autoVolumeSlots,onlyAutoVolumes,MAX_SHAPES,MAX_AUTHORED_SHAPES} from './limb.mjs';
import {levelsFor} from './multires.mjs';
import {regions} from './regions.mjs';

const el=k=>document.getElementById('acting-'+k);
const message=s=>el('status').textContent=s;
const draft=new WeakMap();
const marks=m=>draft.get(m)??faces.get(m)?.performance?.points??m.userData.scultaLandmarks;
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

// People made from the sculpted base bring their own expression shapes, as long as the skin keeps its vertices.
function sculptedShapes(m){
  const spec=m.userData.scultaRecipe?.spec;
  if(spec?.base!=='human') return null;
  const shapes=humanExpressions(spec);
  if(shapes.Body[0].length!==m.geometry.attributes.position.count*3) return null;
  return {...shapes,targets:shapes.Body.map((array,i)=>Object.assign(new Float32BufferAttribute(array,3),{name:labels[i]}))};
}

function fit(view,m){
  const data=faces.get(m);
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
  const points=marks(m),start=data?.performance?.start??count;
  const total=data?.performance?count:count+labels.length;
  if(total-autoVolumeSlots(m).length>MAX_AUTHORED_SHAPES||total>MAX_SHAPES||total*m.geometry.attributes.position.count>1000000) throw Error('Need ten available shapes and at most one million total shape vertices.');
  const names=Object.keys(m.morphTargetDictionary??{}).sort((a,b)=>m.morphTargetDictionary[a]-m.morphTargetDictionary[b]);
  if(!data?.performance&&labels.some(name=>names.includes(name))) throw Error('Rename existing shapes that use an expression name.');
  const sculpted=sculptedShapes(m),targets=sculpted?.targets??deltas(m.geometry,points);
  const old=m.geometry,g=old.clone();
  g.morphTargetsRelative=true;
  g.morphAttributes.position??=[];
  const next=data??{active:0,recipes:[],clips:[{name:'Expression',step:false,keyframes:[]}]};
  for(const slot of data?[]:autoVolumeSlots(m))next.recipes[slot]=CORRECTIVE_RECIPE();
  targets.forEach((target,i)=>{
    g.morphAttributes.position[start+i]=target;
    names[start+i]=target.name;
    next.recipes[start+i]=['performance',1,.5,1,[0,0,0]];
  });
  g.morphAttributes.position.forEach((attr,i)=>attr.name=names[i]);
  g.computeBoundingBox();g.computeBoundingSphere();
  const weights=m.morphTargetInfluences?.slice()??[];
  if(!data?.performance){
    weights.push(...Array(labels.length).fill(0));
    for(const clip of next.clips) for(const k of clip.keyframes) k.values.push(...Array(labels.length).fill(0));
  }
  next.performance={start,points};
  faces.set(m,next);
  m.geometry=g;
  m.updateMorphTargets();
  m.morphTargetInfluences=weights;
  fitOriginalFaceDetails(m,points,targets,sculpted);
  view.updateSculptMaskDisplay(m);
  let shared=false;
  view.modelRoot.traverse(o=>{if(o.geometry===old) shared=true;});
  if(!shared) old.dispose();
  message('Fitted ten shapes. Mix expressions and key them below.');
}

export function syncActing(view){
  syncVoice(view);
  const m=view?.selectedObject,perf=faces.get(m)?.performance;
  if(previous!==m){
    previous=m;
    cancel();
    message(m&&validPoints(marks(m))?'Landmarks available. Fit or adjust the face.':'Select a mesh and place three landmarks.');
  }
  el('controls').hidden=!perf;
  if(!perf) return;
  [...el('sliders').querySelectorAll('input')].forEach((input,i)=>{
    input.value=Math.round(m.morphTargetInfluences[perf.start+i]*100);
    input.nextElementSibling.value=input.value+'%';
  });
  const speech=m.morphTargetInfluences.slice(perf.start+5,perf.start+9);
  el('speech').selectedIndex=speech.findIndex(v=>v>.5)+1;
}

export function bindActing(getView,changed){
  bindVoice(getView,changed);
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
  el('fit').onclick=async()=>{
    const made=getView()?.selectedObject?.userData.scultaRecipe?.spec;
    try{if(made?.base==='human') await prepareHuman(made);}
    catch(error){message(error.message);return;}
    guard((view,m)=>{cancel();fit(view,m);changed(view,m);})();
  };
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
  labels.slice(0,9).forEach((name,i)=>{
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='range';input.value=0;input.id='acting-weight-'+i;
    label.append(name,input,document.createElement('output'));
    el('sliders').append(label);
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
