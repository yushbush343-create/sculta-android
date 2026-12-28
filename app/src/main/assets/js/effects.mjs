import {recipe,groups,trackFields,decode} from './effects-core.mjs';
import {film,preparePhysicsPreview} from './effects-film.mjs';
import {controlsFor,validateEffectsContext,applyEffectControls} from './gap19-effects.mjs';
import {renderOutput} from './render.mjs';

const saved=new WeakMap(),revisions=new WeakMap(),trackIdentities=new WeakMap();
const revisionFor=root=>revisions.get(root)??0;
function setSaved(root,value){
 const prior=saved.get(root),previousIds=trackIdentities.get(root)??[];
 if(value){
  const next=recipe(value);
  // No audio bytes enter addon plans/history. Track identity survives changing
  // controls only, but deletion/reordering/replacement invalidates it.
  trackIdentities.set(root,next.tracks.map((t,i)=>prior?.tracks[i]?.data===t.data?previousIds[i]??{}:{}));
  saved.set(root,next);
 }else{saved.delete(root);trackIdentities.delete(root);}
 revisions.set(root,revisionFor(root)+1);
}
export const effectsFor=root=>saved.get(root);
let refresh;
export function loadEffects(root,input){
  if(input)setSaved(root,input);
  refresh?.();
}
// The native editor host owns the full recipe. The public snapshot exposes
// numeric controls only, never embedded audio data. Every edit binds root,
// selected effect target, exact scene-local recipe revision and track index.
export function snapshotAddonEffects(v,track=0){
 const root=v?.modelRoot,mesh=v?.selectedObject;
 if(!root||!mesh?.isMesh||mesh.userData.componentOverlay||root.getObjectById(mesh.id)!==mesh||v.renderingFilm||v.animationPlaying||v.sculptStroke||v.paint||v.weights||v.retopo)throw Error('Select a scene mesh and pause active editing or playback.');
 const r=recipe(saved.get(root));
 return validateEffectsContext({root:root.uuid,target:mesh.uuid,revision:revisionFor(root),track,controls:controlsFor(r,track)});
}
function selectedTarget(v){for(const [key,mesh] of meshes(v.modelRoot))if(mesh===v.selectedObject)return key;throw Error('Effect mesh target is unavailable.');}
function refreshAddonEffects(v){refresh?.();v.onEditChange?.(v.describeEditState());}
export function applyAddonEffects(v,kind,changes,before){
 const state=snapshotAddonEffects(v,before.track);
 if(JSON.stringify(state)!==JSON.stringify(before))throw Error('Effect context changed.');
 const root=v.modelRoot,pre=saved.get(root),next=applyEffectControls(pre,kind,before.track,changes);
 if(kind==='vfx')next.target=selectedTarget(v);
 // Store only numeric/target fields in history; never copy user audio bytes
 // into an addon history entry. Native current recipe remains the data owner.
 const fields=Object.keys(changes),read=(raw)=>{const r=recipe(raw);return kind==='vfx'?Object.fromEntries([...fields,'target'].map(k=>[k,r[k]])):Object.fromEntries(fields.map(k=>[k,r.tracks[before.track][k]]));};
 const old=read(pre),after=read(next);
 if(JSON.stringify(old)===JSON.stringify(after))return {changed:false};
 const past={kind:'addon-effects',root,domain:kind,track:before.track,trackIdentity:kind==='sfx'?trackIdentities.get(root)?.[before.track]:null,values:old,expected:after,wasEmpty:!pre,hadEdits:v.hasEdits};
 setSaved(root,next);past.revision=revisionFor(root);
 v.editHistory.push(past);v.trimEditHistory();v.hasEdits=true;refreshAddonEffects(v);
 return {changed:true};
}
export function swapAddonEffectsHistory(v,entry){
 const root=v.modelRoot;
 if(root!==entry.root||v.renderingFilm||v.animationPlaying||v.sculptStroke||v.paint||v.weights||v.retopo)throw Error('Restore the original effects scene and pause editing.');
 const r=recipe(saved.get(root)),kind=entry.domain,track=entry.track;
 if(kind==='sfx'&&!r.tracks[track])throw Error('The imported WAV track has changed.');
 const live=Object.fromEntries(Object.keys(entry.expected).map(k=>[k,kind==='vfx'?r[k]:r.tracks[track][k]]));
 if(JSON.stringify(live)!==JSON.stringify(entry.expected))throw Error('Effect parameters were edited independently; cannot overwrite newer changes.');
 // Track substitution is not inferred from a name or gain. Bind the native
 // imported immutable string by identity/content without copying into addons.
 if(kind==='sfx'&&entry.trackIdentity!==trackIdentities.get(root)?.[track])throw Error('Effects changed after this audio edit. Cannot overwrite a newer track.');
 const values={...entry.values};let target;
 if(kind==='vfx'){target=values.target;delete values.target;}
 const next=applyEffectControls(r,kind,track,values);if(kind==='vfx')next.target=target;
 const inverse={...entry,expected:entry.values,values:live,wasEmpty:!saved.get(root),hadEdits:v.hasEdits};
 // A first effect edit can restore no recipe when it is the only edit.
 setSaved(root,entry.wasEmpty&&JSON.stringify(next)===JSON.stringify(recipe())?undefined:next);
 inverse.revision=revisionFor(root);refreshAddonEffects(v);return inverse;
}
function meshes(root){
  const targets=new Map();
  root?.traverse(m=>{
    if(m.isMesh&&!m.userData.componentOverlay) targets.set((targets.size+1)+' · '+(m.name||'Mesh').slice(0,200),m);
  });
  return targets;
}
const el=id=>document.getElementById(id);
export function bindEffects(view,checkpoint,busy,setBusy,save){
  const panel=el('effects'),form=el('fx-fields'),image=el('fx-image');
  let root,o,pending,urls=[],audio,raf,context,previewAbort,livePreview,liveCleanup;
  const status=text=>el('fx-status').textContent=text;
  function stop(){
    cancelAnimationFrame(raf);
    if(previewAbort){previewAbort.abort();previewAbort=null;}
    const oldAudio=audio;audio=null;try{oldAudio?.stop();}catch{}try{oldAudio?.disconnect();}catch{}
    if(livePreview){livePreview.restore();livePreview=null;}
    if(liveCleanup){liveCleanup();liveCleanup=null;}
    el('fx-replay').disabled=true;
    el('fx-replay').onclick=null;
    image.hidden=true;image.removeAttribute('src');
    urls.forEach(url=>URL.revokeObjectURL(url));urls=[];
  }
  function change(){
    stop();
    if(root&&root===view()?.modelRoot){setSaved(root,o);checkpoint();}
    else refresh();
  }
  function section(title,fields,values,prefix=''){
    const group=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=title;group.append(legend);form.append(group);
    for(const [key,spec] of Object.entries(fields)){
      const label=document.createElement('label'),choice=typeof spec[0]==='string';
      label.textContent=key.replace(/[A-Z]/g,x=>' '+x.toLowerCase());
      const input=document.createElement(choice?'select':'input');
      input.id='fx-'+prefix+key;
      if(choice) for(const value of spec) input.add(new Option(value,value));
      else Object.assign(input,{type:'number',min:spec[1],max:spec[2],step:spec[3]});
      input.value=values[key];
      input.onchange=()=>{
        if(!input.value||!input.checkValidity()){input.value=values[key];status('Use a value from '+input.min+' to '+input.max);return;}
        values[key]=choice?input.value:input.valueAsNumber;
        change();
      };
      label.append(input);group.append(label);
    }
    return group;
  }
  refresh=()=>{
    stop();status('');form.replaceChildren();
    root=view()?.modelRoot;
    const targets=[...meshes(root).keys()];
    o=recipe(saved.get(root));
    if(!targets.length){status('Build a mesh first.');return;}
    if(!o.target) o.target=targets[0];
    section('Scene mesh',{target:targets},o);
    if(!targets.includes(o.target)) status('Choose a replacement mesh.');
    for(const [name,spec] of Object.entries(groups)) section(name,spec,o);
    o.tracks.forEach((t,i)=>{
      const group=section('WAV '+(i+1)+' · start in seconds',trackFields,t,i+'-');
      const remove=document.createElement('button');
      remove.textContent='Remove track';
      remove.onclick=()=>{o.tracks.splice(i,1);change();refresh();};
      group.append(remove);
    });
  };
  panel.ontoggle=()=>panel.open?refresh():stop();
  new MutationObserver(()=>{
    if(panel.open&&root!==view()?.modelRoot) refresh();
  }).observe(el('scene-list'),{childList:true});
  el('fx-add').onclick=()=>{
    if(!root||root!==view()?.modelRoot) return refresh();
    pending=root;
    window.NativeBridge?.chooseEffectsAudio?.();
  };
  window.onNativeEffectsAudioError=(_,message)=>status(message);
  window.onNativeEffectsAudio=data=>{
    try{
      if(!pending||pending!==view()?.modelRoot) throw Error('Scene changed. Import again.');
      pending=null;
      const next=recipe({...o,tracks:[...o.tracks,{data}]});
      decode(data);
      o=next;change();refresh();
    }catch(e){status(e.message);}
  };
  el('fx-stop').onclick=stop;
  // Explicit user gesture for AudioContext. The worker bakes positions and
  // observed contacts; the normal Three viewport draws the mesh as sound plays.
  const live=document.createElement('button');live.type='button';live.id='fx-live-preview';live.textContent='Live 3D physics preview';
  el('fx-preview').parentElement.insertBefore(live,el('fx-replay'));
  const onHidden=()=>{if(document.visibilityState==='hidden')stop();};
  document.addEventListener('visibilitychange',onHidden);
  window.addEventListener('sculta-native-pause',stop);
  live.onclick=async()=>{
    if(busy())return;stop();
    const owner=view(),model=owner?.modelRoot,mesh=meshes(root).get(o?.target);
    if(!owner||root!==model||!mesh){status('Choose a scene mesh.');return;}
    if(owner.sculptStroke||owner.weights||owner.paint||owner.retopo){status('Finish active edits before previewing.');return;}
    const controller=new AbortController();previewAbort=controller;
    setBusy(true);
    const playing=owner.animationPlaying,startedAt=owner.animationStartedAt,at=owner.animationCurrentTime,oldFilm=owner.renderingFilm;
    // Keep project controls/animation untouched and prevent competing viewport
    // edits; use own render calls from the Web Audio clock.
    owner.animationPlaying=false;owner.renderingFilm=true;
    liveCleanup=()=>{
      owner.animationPlaying=playing;owner.animationStartedAt=playing?performance.now()-at*1000:startedAt;owner.animationCurrentTime=at;
      owner.renderingFilm=oldFilm;
      setBusy(false);
    };
    try{
      context??=new AudioContext();await context.resume();
      const result=await preparePhysicsPreview(owner,mesh,o,{signal:controller.signal});
      if(controller.signal.aborted||view()!==owner||owner.modelRoot!==model){result.restore();return;}
      const buffer=await context.decodeAudioData(result.wav.buffer);
      if(controller.signal.aborted||view()!==owner||owner.modelRoot!==model){result.restore();return;}
      livePreview=result;
      audio=context.createBufferSource();audio.buffer=buffer;audio.connect(context.destination);
      const start=context.currentTime;
      audio.onended=()=>{if(livePreview===result){stop();status('Baked physics preview finished.');}};
      audio.start(start);
      status('Baked Jolt 3D playback · '+result.contacts.length+' observed contacts · '+result.duration.toFixed(2)+' s');
      function tick(){
        if(livePreview!==result)return;
        if(view()!==owner||owner.modelRoot!==model||owner.disposed){stop();return;}
        const time=Math.max(0,context.currentTime-start);
        result.pose(time);
        owner.controls.update();owner.studio.render();
        if(time<result.duration)raf=requestAnimationFrame(tick);else{stop();status('Baked physics preview finished.');}
      }
      tick();
    }catch(e){if(previewAbort===controller){stop();status(e.message||String(e));}}
    finally{if(previewAbort===controller&&!livePreview)stop();}
  };
  for(const preview of [true,false]) el(preview?'fx-preview':'fx-export').onclick=async()=>{
    if(busy()) return;
    stop();
    try{
      setBusy(true);
      if(!root||root!==view()?.modelRoot) return refresh();
      const mesh=meshes(root).get(o.target);
      if(!mesh) throw Error('Choose a scene mesh.');
      if(preview){
        context??=new AudioContext();
        await context.resume();
      }
      const result=await renderOutput(view(),true,el('render-progress'),film(view(),mesh,o));
      status(result.stats);
      if(!preview) return save(new Uint8Array(await result.avi.arrayBuffer()));
      urls=result.frames.map(frame=>URL.createObjectURL(frame));
      const buffer=await context.decodeAudioData(result.wav.buffer);
      function play(){
        cancelAnimationFrame(raf);
        audio?.stop();
        audio=context.createBufferSource();
        audio.buffer=buffer;
        audio.connect(context.destination);
        const start=context.currentTime;
        audio.start(start);
        image.hidden=false;
        function tick(){
          const frame=Math.floor((context.currentTime-start)*result.fps);
          image.src=urls[Math.min(urls.length-1,frame)];
          if(frame<urls.length-1) raf=requestAnimationFrame(tick);
        }
        tick();
      }
      el('fx-replay').disabled=false;
      el('fx-replay').onclick=play;
      play();
    }catch(e){stop();status(e.message||String(e));}
    finally{setBusy(false);}
  };
}
