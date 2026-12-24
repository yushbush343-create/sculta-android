// Sliders for a face made of bones: pose it, then key the pose on the timeline. Controls appear for the bones the rig has
// (jaw, eye.L, brow.R, cheek.L, lid_upper.L, lip_corner.R ...). Shape keys are never touched, so body correctives stay as they are.
import {createAnimationTrack,upsertKeyframe} from './animation-core.mjs';
import {createFaceRigConfig,evaluateFaceRigPose,faceControlsFromPose,availableFaceControls} from './face-rig.mjs';
import {faceBones} from './face-performance.mjs';

const LABELS={jawOpen:'Jaw open',smileL:'Smile, left corner',smileR:'Smile, right corner',frown:'Frown',pucker:'Pucker',
  blinkL:'Close left eye',blinkR:'Close right eye',browRaiseL:'Left brow down to up',browRaiseR:'Right brow down to up',
  cheekL:'Left cheek up',cheekR:'Right cheek up',gazeYaw:'Look right to left',gazePitch:'Look up to down'};
const PRESETS=['neutral','blink','jawOpen','smile','frown','surprise','pucker'];

let ui;
export function syncFaceBones(){ui?.draw();}

export function installFaceBonePanel({getView,changed}){
  const facial=document.getElementById('facial');
  // Test documents without a real DOM get no panel, as with the curve plot.
  if(!facial?.append||!document.createElementNS) return;
  const make=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node;};
  const inputs=new Map(),rows=Object.entries(LABELS).map(([name,text])=>{
    const input=make('input',{type:'range',id:'bone-face-'+name,value:0,max:100,ariaLabel:text}),output=make('output');
    inputs.set(name,input);
    return make('label',{},text+' ',output,input);
  });
  const preset=make('select',{id:'bone-face-preset'},make('option',{value:'',textContent:'Choose a pose'}),...PRESETS.map(n=>make('option',{value:n,textContent:n})));
  const key=make('button',{type:'button',id:'bone-face-key',textContent:'Key face bones'}),
    unkey=make('button',{type:'button',id:'bone-face-unkey',textContent:'Remove face key here'});
  const status=make('p',{id:'bone-face-status'});status.setAttribute('role','status');
  const box=make('details',{id:'bone-face',hidden:true},make('summary',{textContent:'Face bones'}),
    make('p',{textContent:'Pose the face with bones, then key it at the timeline time.'}),
    make('label',{},'Pose',preset),...rows,key,unkey,status);
  facial.append(box);

  const current=()=>{
    const view=getView(),mesh=view?.selectedObject,state=view?.riggedMeshes?.get(mesh);
    if(!state||view.componentMode!=='object') return null;
    const config=createFaceRigConfig(state.rig,faceBones(state.rig),mesh.userData.scultaRecipe?.spec?.base==='human'?{jawMaxRad:.282}:{}).value;
    const names=config?availableFaceControls(config):[];
    return names.length?{view,mesh,state,config,names}:null;
  };
  // Only bones a control moves are posed or keyed; the rest of the rig is left alone.
  const faceIds=c=>[c.jawBone,...c.eyeBones,...c.browBones,...c.cheekBones,...Object.values(c.lidBones),...Object.values(c.lipBones)].filter(Boolean);
  const read=({state,config})=>faceControlsFromPose(state.rig,config,new Map(faceIds(config).map(id=>{
    const b=state.bones.get(id);return [id,{position:b.position.toArray(),quaternion:b.quaternion.toArray()}];
  })));
  const pose=(now,controls)=>{
    const {view,mesh,state,config}=now,result=evaluateFaceRigPose(state.rig,config,{controls});
    view.stopAnimation();
    for(const id of faceIds(config)){
      const t=result.value.pose[id],b=state.bones.get(id);
      if(!t) continue;
      b.position.fromArray(t.position);b.quaternion.fromArray(t.quaternion);
    }
    view.updateRigPose(mesh,state);view.hasEdits=true;
  };
  const guard=fn=>()=>{
    try{
      const now=current();
      if(!now) throw Error('Select a rigged face in Object mode.');
      status.textContent='';fn(now);
    }catch(error){status.textContent=error.message;}
  };
  const show=(input,v)=>{input.value=Math.round(v*100);input.previousElementSibling.value=input.value+'%';};
  function draw(){
    const now=current();
    box.hidden=!now;
    if(!now) return;
    const values=read(now);
    for(const [name,input] of inputs){
      input.parentElement.hidden=!now.names.includes(name);
      if(input.parentElement.hidden) continue;
      input.min=now.config.limits[name][0]*100;
      show(input,values[name]);
    }
  }
  for(const [name,input] of inputs) input.oninput=guard(now=>{
    pose(now,{...read(now),[name]:+input.value/100});
    changed(now.view,now.mesh);draw();
  });
  preset.onchange=guard(now=>{
    if(!preset.value) return;
    pose(now,now.config.presets[preset.value]);
    preset.value='';
    changed(now.view,now.mesh);draw();
  });
  const commit=(now,tracks,text)=>{
    for(const [id,track] of tracks){if(track.keyframes.length) now.state.tracks.set(id,track);else now.state.tracks.delete(id);}
    now.view.onAnimationChange(now.view.describeAnimation());
    now.view.seekAnimation(now.view.animationCurrentTime);
    changed(now.view,now.mesh);draw();
    status.textContent=text;
  };
  key.onclick=guard(now=>{
    const {state,config,view}=now,time=view.animationCurrentTime,ids=faceIds(config);
    commit(now,ids.map(id=>{
      const b=state.bones.get(id);
      return [id,upsertKeyframe(state.tracks.get(id)??createAnimationTrack(id),{time,transform:{position:b.position.toArray(),quaternion:b.quaternion.toArray(),scale:b.scale.toArray()}})];
    }),ids.length+' face bones keyed at '+time.toFixed(2)+' s.');
  });
  unkey.onclick=guard(now=>{
    const {state,config,view}=now,time=view.animationCurrentTime;
    const tracks=faceIds(config).flatMap(id=>{
      const track=state.tracks.get(id),keyframes=track?.keyframes.filter(k=>Math.abs(k.time-time)>.005);
      return track&&keyframes.length<track.keyframes.length?[[id,{...track,keyframes}]]:[];
    });
    if(!tracks.length) throw Error('No face key at this time.');
    commit(now,tracks,'Face key removed.');
  });
  ui={draw};
  draw();
}
