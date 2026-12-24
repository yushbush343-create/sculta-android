// Save the authored keys of the open scene as a v1 animation document, and load one back.
// Imported clips are not keys and stay in the model. Facial keys use the active facial clip.
import {createAnimationDocument,serializeAnimationDocument,parseAnimationDocument} from './animation-document.mjs';
import {documentFromProject,projectChangesFromDocument} from './animation-project.mjs';
import {channelKeys,channelOwners} from './channel-ownership.mjs';
import {validateRigAnimationTracks} from './rigging-core.mjs';
import {faces,active as facialClip,sample,validate as validateFace} from './morph.mjs';
import {isSequenceClip} from './strip-composer.mjs';

const FILE_LIMIT=25*1024*1024; // the app's export limit

function sceneObjects(view){
  const objects=new Map();
  view.modelRoot.traverse(o=>{const id=view.animationObjectId(o,false);if(id)objects.set(id,o);});
  return objects;
}
const morphNames=mesh=>{
  const names=[];
  for(const [name,i] of Object.entries(mesh.morphTargetDictionary??{}))names[i]=name;
  return Array.from({length:mesh.morphTargetInfluences.length},(_,i)=>names[i]??String(i));
};

export function captureAnimation(view){
  const morphTracks=[];
  view.modelRoot.traverse(mesh=>{
    const clip=facialClip(mesh);
    if(!clip?.keyframes.length)return;
    const objectId=view.animationObjectId(mesh,true);
    morphNames(mesh).forEach((morphId,i)=>morphTracks.push({objectId,morphId,step:!!clip.step,
      keyframes:clip.keyframes.map(k=>({time:k.time,value:k.values[i]}))}));
  });
  const {tracks,rigs}=view.exportAnimationState(),present=sceneObjects(view);
  // Keys of deleted objects cannot be loaded again, so leave them out and say how many.
  const animationTracks=tracks.filter(t=>present.has(t.objectId));
  const doc=documentFromProject({animationTracks,rigs});
  return {doc:createAnimationDocument({...doc,morphTracks}),skipped:tracks.length-animationTracks.length};
}

function sameRest(a,b){
  const near=(x,y)=>x.every((v,i)=>Math.abs(v-y[i])<=1e-5);
  return near(a.position,b.position)&&near(a.scale,b.scale)&&
    (near(a.quaternion,b.quaternion)||near(a.quaternion,b.quaternion.map(v=>-v)));
}

// Everything is checked before anything changes. Rest and bind poses are never written.
export function applyAnimation(view,doc){
  const objects=sceneObjects(view),state=view.exportAnimationState();
  for(const t of doc.animationTracks)
    if(!objects.has(t.objectId))throw Error('This scene has no object for key track '+t.objectId+'.');
  const changes=projectChangesFromDocument({rigs:state.rigs},{...doc,morphTracks:[]});
  for(const bone of doc.bones){
    const own=state.rigs.find(r=>r.meshObjectId===bone.objectId)?.bones.find(b=>b.id===bone.boneId);
    if(!own||own.parentId!==bone.parentId||!sameRest(own.restTransform,bone.rest))
      throw Error('Bone '+bone.boneId+' does not match this rig (parent or rest pose differs).');
  }
  const rigs=[...view.riggedMeshes].map(([mesh,s])=>{
    const tracks=changes.rigs.find(r=>r.meshObjectId===view.animationObjectId(mesh,false))?.tracks??[];
    return {state:s,tracks:new Map(validateRigAnimationTracks(s.rig,tracks).map(t=>[t.objectId,t]))};
  });
  const morphs=[];
  for(const objectId of new Set(doc.morphTracks.map(t=>t.objectId))){
    const mesh=objects.get(objectId),data=mesh&&faces.get(mesh);
    if(!data)throw Error('This scene has no facial shapes for '+objectId+'.');
    const names=morphNames(mesh),own=doc.morphTracks.filter(t=>t.objectId===objectId);
    const unknown=own.find(t=>!names.includes(t.morphId));
    if(unknown)throw Error('This face has no shape named '+unknown.morphId+'.');
    const step=!!own[0].step;
    if(own.some(t=>!!t.step!==step))throw Error('One face cannot mix stepped and linear shape tracks.');
    const curves=names.map(name=>own.find(t=>t.morphId===name)?.keyframes);
    const times=[...new Set(own.flatMap(t=>t.keyframes.map(k=>k.time)))].sort((a,b)=>a-b);
    const keyframes=times.map(time=>({time,values:curves.map(keys=>keys?.length?
      sample({step,keyframes:keys.map(k=>({time:k.time,values:[k.value]}))},time)[0]:0)}));
    const next=structuredClone(data);
    Object.assign(next.clips[next.active],{keyframes,step});
    validateFace(next,names.length);
    morphs.push({data,clip:data.clips[data.active],next:next.clips[next.active]});
  }

  const before={tracks:view.animationTracks,rigs:rigs.map(r=>r.state.tracks),
    faces:morphs.map(m=>({keyframes:m.clip.keyframes,step:m.clip.step}))};
  view.animationTracks=new Map(changes.animationTracks.map(t=>[t.objectId,t]));
  for(const r of rigs)r.state.tracks=r.tracks;
  for(const m of morphs)Object.assign(m.clip,{keyframes:m.next.keyframes,step:m.next.step});
  const refresh=()=>{view.hasEdits=true;view.seekAnimation(view.animationCurrentTime);};
  const mine=()=>[view.animationTracks,...rigs.map(r=>r.state.tracks)].flatMap(map=>[...map.values()])
    .concat(morphs.map(m=>m.clip.keyframes));
  const installed=mine();
  refresh();
  return {undo(){
    const now=mine();
    if(now.length!==installed.length||now.some((v,i)=>v!==installed[i]))
      throw Error('Keys changed since the load, so undoing it would lose them.');
    view.animationTracks=before.tracks;
    rigs.forEach((r,i)=>{r.state.tracks=before.rigs[i];});
    morphs.forEach((m,i)=>Object.assign(m.clip,before.faces[i]));
    refresh();
  }};
}

// Authored keys that share the scene with clip output, as runtime channel names.
export function keyedChannels(view){
  const trs=uuid=>['position','quaternion','scale'].map(p=>uuid+'.'+p);
  const facial=[],object=[],rig=[];
  view.modelRoot.traverse(o=>{
    if(facialClip(o)?.keyframes.length)facial.push(o.uuid+'.morphTargetInfluences');
    if(view.animationTracks.get(view.animationObjectId(o,false))?.keyframes.length)object.push(...trs(o.uuid));
  });
  for(const state of view.riggedMeshes.values())for(const [id,track] of state.tracks)
    if(track.keyframes.length&&state.bones.get(id))rig.push(...trs(state.bones.get(id).uuid));
  return {facial,object,rig};
}

// Which channels of the selected imported clip are replaced by keys, or paused by a baked clip.
export function channelReport(view){
  const current=view.importedClips[view.importedClip];
  const clip=current?.tracks.map(t=>t.name.replace(/\[.*\]$/,''))??[];
  const {owners,overridden,suppressed}=channelOwners({clip,sequence:!!isSequenceClip(current),...keyedChannels(view)});
  const names=new Map([...channelKeys(view.modelRoot,[...overridden,...suppressed])].map(([key,track])=>[track,key]));
  const writer={facial:'facial keys',object:'object keys',rig:'rig keys'};
  return {overridden:overridden.map(c=>(names.get(c)??c)+' ← '+writer[owners.get(c)]),
    suppressed:suppressed.map(c=>names.get(c)??c)};
}

export function installAnimationFile({after,view,save,saveFile,panel=document.createElement('details')}){
  panel.id='animation-file';
  panel.innerHTML=`<summary>Animation file &amp; channel owners</summary>
    <p class="graph-help">Saves object, bone and active facial clip keys (not imported clips) as a version 1 animation file. Loading replaces the object and bone keys, and the keys of faces named in the file.</p>
    <div class="graph-actions"><button type="button" data-file="save">Save animation file</button>
    <button type="button" data-file="undo" disabled>Undo load</button></div>
    <label class="graph-channel">Load animation file<input type="file" accept=".json,application/json"></label>
    <output role="status"></output><div data-part="owners"></div>`;
  after.after(panel);
  const [saveButton,undoButton]=panel.querySelectorAll('button'),input=panel.querySelector('input'),
    status=panel.querySelector('output'),owners=panel.querySelector('[data-part=owners]');
  let loaded=null,shown;
  saveFile??=(name,type,bytes)=>{
    if(globalThis.NativeBridge?.saveExport)
      return globalThis.NativeBridge.saveExport(name,type,btoa(Array.from(bytes,b=>String.fromCharCode(b)).join('')));
    const link=document.createElement('a');link.href=URL.createObjectURL(new Blob([bytes],{type}));
    link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  function list(title,items){
    if(!items.length)return;
    const heading=document.createElement('p'),ul=document.createElement('ul');
    heading.textContent=title+' ('+items.length+')';
    for(const text of [...items.slice(0,50),...(items.length>50?['… and '+(items.length-50)+' more']:[])]){
      const li=document.createElement('li');li.textContent=text;ul.append(li);
    }
    heading.className=ul.className='graph-help';
    owners.append(heading,ul);
  }
  function refresh(){
    if(!panel.open)return;
    const v=view();
    if(shown!==v?.modelRoot){shown=v?.modelRoot;loaded=null;status.textContent='';}
    undoButton.disabled=!loaded;
    owners.replaceChildren();
    if(!v?.modelRoot)return;
    const report=channelReport(v);
    list('Imported clip channels overridden by keys',report.overridden);
    list('Keyed channels paused by the baked clip',report.suppressed);
    if(!owners.childElementCount){
      owners.textContent='No channel of the selected clip is overridden or paused.';
    }
  }
  const run=action=>async()=>{
    refresh();
    try{
      const v=view();
      if(!v?.modelRoot)throw Error('Build or open a scene first.');
      status.textContent=await action(v);
    }catch(e){status.textContent=e.message;}
    refresh();
  };
  saveButton.onclick=run(v=>{
    const {doc,skipped}=captureAnimation(v);
    const bytes=new TextEncoder().encode(serializeAnimationDocument(doc));
    if(bytes.length>FILE_LIMIT)throw Error('Animation file would exceed 25 MiB and could not be loaded. Reduce keys first.');
    saveFile('sculta-animation.json','application/json',bytes);
    save(); // Keeps any new object IDs with the project, so the file still matches after reopening.
    return 'Saved '+doc.animationTracks.length+' object, '+doc.boneTracks.length+' bone and '+
      doc.morphTracks.length+' shape tracks.'+(skipped?' Left out '+skipped+' tracks of deleted objects.':'');
  });
  input.onchange=run(async v=>{
    const file=input.files[0];
    input.value='';
    if(!file)return '';
    if(file.size>FILE_LIMIT)throw Error('Animation file exceeds 25 MiB.');
    const doc=parseAnimationDocument(await file.text()),root=v.modelRoot;
    if(view()?.modelRoot!==root)throw Error('Scene changed while reading. Retry.');
    const {undo}=applyAnimation(v,doc);
    loaded={root,undo};
    save();
    return 'Loaded animation keys.';
  });
  undoButton.onclick=run(()=>{loaded.undo();loaded=null;save();return 'Load undone.';});
  panel.ontoggle=refresh;
  panel.refresh=refresh;
  return panel;
}
