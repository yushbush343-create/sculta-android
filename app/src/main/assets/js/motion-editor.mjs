import { mountStripComposer } from './strip-composer.mjs';
import { clips as sceneClips } from './morph.mjs';
import {bakeAnimationKeys,createAnimationTrack,upsertKeyframe} from './animation-core.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {cubicTangents,editCubicTangents,isCubicChannel,editChannel,editTransform,propertyOf,poseRows,importedRows,transfer} from './motion.mjs';

const el=id=>document.getElementById('motion-'+id);
const status=text=>el('status').textContent=text;
const key='sculta.poses.v1';
const actions=['apply','copy','delete'];
const button=name=>el('panel').querySelector('[data-motion='+name+']');
const options=(element,labels)=>element.replaceChildren(...labels.map((s,i)=>new Option(s,i)));

function channels(view){
  const result=[],labels=new Map(),names=new Map();
  view.modelRoot?.traverse(o=>{
    const label=o.userData.scultaBoneId||o.userData.name||o.name||o.type;
    labels.set(o.uuid,label);
    if(o.userData.scultaAnimationId) names.set(o.userData.scultaAnimationId,label);
  });
  const clip=view.importedClips[view.importedClip];
  for(const [index,t] of (clip?.tracks??[]).entries()){
    const property=propertyOf(t);
    const label=labels.get(T.PropertyBinding.parseTrackName(t.name).nodeName)||'Imported';
    result.push({label:label+'.'+property,t,clip,index,property});
  }
  function native(map,name){
    for(const [id,track] of map){
      if(!track.keyframes.length) continue;
      const times=track.keyframes.map(k=>k.time);
      for(const property of ['position','quaternion','scale']){
        const Type=property==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack;
        const t=new Type(id+'.'+property,times,track.keyframes.flatMap(k=>k.transform[property]),
          track.step?T.InterpolateDiscrete:T.InterpolateLinear);
        result.push({label:name(id)+'.'+property,t,track,map,id,property});
      }
    }
  }

  native(view.animationTracks,id=>names.get(id)||id);
  for(const [mesh,state] of view.riggedMeshes) native(state.tracks,id=>mesh.name+' / '+state.bones.get(id).name);
  return result;
}

function curve(row,axis,activeKey){
  const {t}=row,canvas=el('curve'),ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,640,200);
  const end=t.times.at(-1)||1;
  let interpolated=t;
  if(row.track?.keyframes.some(k=>k.ease)&&!row.track.step){
    const samples=bakeAnimationKeys(row.track);
    interpolated=new t.constructor(t.name,samples.map(k=>k.time),samples.flatMap(k=>k.transform[row.property]));
  }
  const interp=interpolated.createInterpolant();
  const samples=Array.from({length:321},(_,i)=>interp.evaluate(i*end/320)[axis]);
  const low=Math.min(...samples),high=Math.max(...samples);
  const y=v=>high===low?100:184-168*(v-low)/(high-low);
  ctx.strokeStyle='#74e7c8';ctx.lineWidth=3;ctx.beginPath();
  samples.forEach((v,i)=>ctx.lineTo(8+624*i/320,y(v)));
  ctx.stroke();
  for(const [i,time] of t.times.entries()){
    const marker=624*time/end+8, center=y(interp.evaluate(time)[axis]), radius=i===activeKey?6:4;
    if(i===activeKey){
      ctx.strokeStyle='#54766b';ctx.lineWidth=2;
      ctx.beginPath();ctx.moveTo(marker,12);ctx.lineTo(marker,188);ctx.stroke();
    }
    ctx.fillStyle=i===activeKey?'#ffdfac':'#ffc168';
    ctx.fillRect(marker-radius,center-radius,radius*2,radius*2);
  }
  el('range').textContent='0–'+end.toFixed(3)+' s · '+low.toFixed(3)+' to '+high.toFixed(3);
}

function install(view,row,next){
  if(row.clip){
    if(view.importedClips[view.importedClip]!==row.clip||row.clip.tracks[row.index]!==row.t)
      throw Error('Clip changed. Refresh the dope sheet.');
    view.importedAction.stop();
    view.importedMixer.uncacheClip(row.clip);
    row.clip.tracks[row.index]=next;
    row.clip.resetDuration();
    view.bindImportedClip(view.importedClip);
  }else{
    if(row.map.get(row.id)!==row.track) throw Error('Track changed. Reopen the dope sheet.');
    row.map.set(row.id,next);
  }
}

let redraw=()=>{};
export function refreshMotion(){redraw();}

export function bindMotion(getView,save){
  let rows=[],root,clip,undo,motion;
  const panel=el('panel'),picker=el('track'),axis=el('axis'),keys=el('key');
  const selected=()=>rows[picker.selectedIndex];
  const refreshStrips=mountStripComposer(panel,getView,save,T,view=>sceneClips(view).slice(view.importedClips.length));
  let library=[];
  try{
    const data=JSON.parse(localStorage.getItem(key)||'[]');
    if(Array.isArray(data)&&data.length<=32&&data.every(p=>typeof p?.name==='string'&&Array.isArray(p.rows))) library=data;
  }catch{status('Could not load the local pose library.');}
  const libraryList=()=>options(el('pose'),library.map(p=>p.name));
  libraryList();
  function showKey(){
    const row=selected();
    if(!row) return;
    const i=keys.selectedIndex;
    el('time').value=row.track?.keyframes[i].time??row.t.times[i];
    el('value').value=row.track?.keyframes[i].transform[row.property][axis.selectedIndex]??
      row.t.createInterpolant().evaluate(row.t.times[i])[axis.selectedIndex];
    const cubic=isCubicChannel(row.t);
    el('step').value=cubic?'cubic':row.t.getInterpolation()===T.InterpolateDiscrete?'step':'linear';
    if(cubic){
      const [incoming,outgoing]=cubicTangents(row.t,i,axis.selectedIndex);
      el('tangent-in').value=incoming;
      el('tangent-out').value=outgoing;
    }
    for(const [j,v] of (row.track?.keyframes[i]?.ease??[.42,0,.58,1]).entries())el('ease-'+j).value=v;
    el('ease-fields').hidden=cubic;
    el('ease-fields').disabled=!row.track||i<0||i>=row.track.keyframes.length-1;
    curve(row,axis.selectedIndex,i);
  }
  function select(index=0,component=0){
    const row=selected();
    for(const [i,b] of [...el('sheet').children].entries()) b.setAttribute('aria-pressed',i===picker.selectedIndex);
    const cubic=isCubicChannel(row?.t);
    el('cubic-fields').hidden=!cubic;
    el('key-edits').hidden=cubic;
    el('cubic-fields').disabled=!cubic;
    for(const id of ['time','value','step']) el(id).disabled=!row||cubic;
    for(const name of actions) button(name).disabled=!row||!!cubic;
    if(!row){
      el('time').value=el('value').value='';
      el('ease-fields').disabled=true;
      keys.replaceChildren();axis.replaceChildren();
      el('curve').getContext('2d').clearRect(0,0,640,200);
      el('range').textContent='Add keys or open an animated GLB.';
      return;
    }
    const n=row.t.getValueSize()/(cubic?3:1);
    options(axis,Array.from({length:n},(_,i)=>row.property==='morphTargetInfluences'?'Weight '+(i+1):'XYZW'[i]));
    axis.selectedIndex=Math.min(n-1,Math.max(0,component));
    options(keys,Array.from(row.t.times,(t,i)=>(i+1)+' · '+t.toFixed(4)+' s'));
    keys.selectedIndex=Math.max(0,Math.min(index,row.t.times.length-1));
    showKey();
  }
  function rebuild(index=picker.selectedIndex,k=keys.selectedIndex,c=axis.selectedIndex){
    const view=getView();
    if(!view) return;
    const current=view.importedClips[view.importedClip];
    if(root!==view.modelRoot||clip!==current){
      root=view.modelRoot;clip=current;undo=null;index=k=c=0;
    }
    rows=channels(view);
    options(picker,rows.map(r=>r.label));
    picker.selectedIndex=Math.min(rows.length-1,Math.max(0,index));
    const end=rows.reduce((v,r)=>Math.max(v,r.t.times.at(-1)),.001);
    const sheet=el('sheet');
    sheet.replaceChildren();
    for(const [i,row] of rows.entries()){
      const b=document.createElement('button'),label=document.createElement('span');
      label.textContent=row.label;
      const canvas=document.createElement('canvas');
      canvas.width=400;canvas.height=44;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#ffc168';
      for(const time of row.t.times) ctx.fillRect(4+385*time/end,17,7,10);
      b.append(label,canvas);
      b.onclick=e=>{
        picker.selectedIndex=i;
        const rect=canvas.getBoundingClientRect();
        const time=Math.max(0,((e.clientX-rect.left)/rect.width*400-7)/385)*end;
        const nearest=row.t.times.reduce((j,v,l)=>Math.abs(v-time)<Math.abs(row.t.times[j]-time)?l:j,0);
        select(nearest);
        seek();
      };
      sheet.append(b);
    }
    button('undo').disabled=!undo;
    select(k,c);
  }
  function seek(){
    const view=getView();
    if(!selected()) return;
    view.animationPlaying=false;
    view.seekAnimation(+el('time').value);
  }
  redraw=()=>{
    const view=getView();
    if(!panel.open||!view||view.animationPlaying) return;
    refreshStrips();
    const current=view.importedClips[view.importedClip];
    if(root!==view.modelRoot||clip!==current||rows.some(r=>r.map&&r.map.get(r.id)!==r.track)||
      rows.length!==(current?.tracks.length??0)+3*(view.animationTracks.size+
        [...view.riggedMeshes.values()].reduce((sum,s)=>sum+s.tracks.size,0))) rebuild();
  };
  let observedOpen=false;
  function syncDisclosure(){
    if (observedOpen===panel.open) return;
    observedOpen=panel.open;
    if (observedOpen) { rebuild(); refreshStrips(); }
  }
  // A native details toggle event is deferred. Populate controls atomically
  // with summary activation, including keyboard-generated clicks.
  panel.querySelector(':scope > summary').addEventListener('click',event=>{
    if (event.defaultPrevented) return;
    event.preventDefault();
    panel.open=!panel.open;
    syncDisclosure();
  });
  panel.ontoggle=syncDisclosure;
  picker.onchange=()=>select();
  axis.onchange=showKey;
  el('curve').onclick=e=>{
    const row=selected();
    if(!row) return;
    const rect=e.currentTarget.getBoundingClientRect();
    const time=((e.clientX-rect.left)/rect.width*640-8)/624*row.t.times.at(-1);
    keys.selectedIndex=row.t.times.reduce((j,v,i)=>Math.abs(v-time)<Math.abs(row.t.times[j]-time)?i:j,0);
    showKey();seek();
  };
  keys.onchange=()=>{showKey();seek();};
  el('blend').oninput=e=>e.target.nextElementSibling.value=e.target.value+'%';
  panel.onclick=event=>{
    const action=event.target.dataset.motion;
    if(!action) return;
    try{
      const view=getView();
      if(!view?.modelRoot) throw Error('Build or open a scene first.');
      const mesh=view.selectedObject,state=view.riggedMeshes.get(mesh);
      view.animationPlaying=false;
      if(action==='ease'||action==='clearEase'){
        const row=selected(),k=keys.selectedIndex,c=axis.selectedIndex;
        if(!row?.track||k<0||k>=row.track.keyframes.length-1)throw Error('Select a native key with a following key.');
        const ease=action==='ease'?[0,1,2,3].map(i=>el('ease-'+i).valueAsNumber):null;
        const edited=row.track.keyframes.map((key,i)=>i===k?{...key,ease}:key);
        const next=createAnimationTrack(row.id,edited,action==='ease'?false:row.track.step);
        install(view,row,next);
        undo=()=>install(view,{...row,track:next},row.track);
        view.hasEdits=true;
        rebuild(picker.selectedIndex,k,c);
        view.seekAnimation(view.animationCurrentTime);save();
        return status(ease?'Bézier curve applied to the next segment.':'Selected segment reset to linear.');
      }
      if(action==='tangents'){
        const row=selected(),key=keys.selectedIndex,component=axis.selectedIndex;
        if(!row?.clip) throw Error('Select an imported cubic-spline track.');
        const next=editCubicTangents(row.t,{key,component,incoming:el('tangent-in').valueAsNumber,
          outgoing:el('tangent-out').valueAsNumber});
        install(view,row,next);
        undo=()=>install(view,{...row,t:next},row.t);
        view.hasEdits=true;
        rebuild(picker.selectedIndex,key,component);
        view.seekAnimation(view.animationCurrentTime);save();
        return status('Cubic tangents updated. Key time and value are unchanged.');
      }
      if(actions.includes(action)||action==='undo'){
        const row=selected();
        let time=view.animationCurrentTime;
        if(action==='undo'){
          undo();undo=null;
        }else{
          const change={key:keys.selectedIndex,property:row.property,component:axis.selectedIndex,
            value:el('value').valueAsNumber,time:el('time').valueAsNumber,step:el('step').value==='step',
            remove:action==='delete',duplicate:action==='copy'};
          const next=row.clip?editChannel(row.t,change):editTransform(row.track,change);
          install(view,row,next);
          undo=()=>install(view,{...row,t:next,track:next},row.clip?row.t:row.track);
          if(!change.remove) time=change.time;
        }
        view.hasEdits=true;
        rebuild();
        if(selected()) keys.selectedIndex=Math.max(0,selected().t.times.indexOf(Math.fround(time)));
        showKey();view.seekAnimation(time);save();
        return status('Updated animation at '+time.toFixed(3)+' s.');
      }
      if(action==='capture'){
        const native=state?poseRows(state,true):[];
        const imported=mesh?.skeleton&&clip?importedRows(mesh,clip):[];
        const rows=[...native,...imported.filter(row=>!native.some(track=>track.id===row.id))];
        if(!rows.length) throw Error('Select a skinned mesh with rotation keys.');
        motion=rows;
        return status('Captured '+rows.length+' rotation tracks for this session.');
      }
      if(action==='remove'||action==='save'){
        const name=action==='save'?el('name').value.trim():library[el('pose').selectedIndex]?.name;
        if(!name) throw Error('Choose a pose name.');
        const next=library.filter(p=>p.name!==name);
        if(action==='save'){
          if(!state) throw Error('Select a Sculta rig.');
          next.push({name,rows:poseRows(state)});
        }
        if(next.length>32) throw Error('Remove a pose first.');
        localStorage.setItem(key,JSON.stringify(next));
        library=next;libraryList();el('pose').selectedIndex=next.length-1;
        return status('Library updated.');
      }
      if(!state) throw Error('Select a target Sculta rig.');
      view.weights?.close();
      if(action==='key'){
        const pending=new Map();
        for(const [id,bone] of state.bones){
          const transform={position:bone.position.toArray(),quaternion:bone.quaternion.toArray(),scale:bone.scale.toArray()};
          pending.set(id,upsertKeyframe(state.tracks.get(id)??{objectId:id},{time:view.animationCurrentTime,transform}));
        }
        state.tracks=pending;
        view.onAnimationChange(view.describeAnimation());
        status('Keyed the current pose.');
      }else{
        const animated=action==='transfer';
        const source=animated?motion:library[el('pose').selectedIndex]?.rows;
        if(!source) throw Error('Capture motion or save a pose first.');
        if(animated&&state.tracks.size&&!confirm('Replace matching bone tracks on the selected rig?')) return;
        const count=transfer(state,source,+el('blend').value/100,animated);
        if(animated) view.seekAnimation(0);
        else {view.updateRigPose(mesh,state);view.onAnimationChange(view.describeAnimation());}
        status(count+' bones matched out of '+source.length+'.');
      }
      view.hasEdits=true;undo=null;rebuild();save();
    }catch(error){status(error.message);}
  };
}
