import {EditContactGesture} from './gap17-edit-contacts.mjs';
import {refreshLimb,bindLimb,chainFor,switchMode,status} from './limb-editor.mjs';
import {driveVolume,soften,jointZone,setVolume,compareVolumeCorrection,suggestVolumeCorrection} from './limb.mjs';
import {organization} from './outliner.mjs';
import {stamp,evictUndo} from './history.mjs';
import {active as currentFaceClip,faces} from './morph.mjs';
import * as T from '../vendor/three/build/three.module.js';
import {createRig} from './rigging-core.mjs';
import {read,createWeightBrush,weightForBone,mirror,diagnose} from './character.mjs';
import {cages} from './retopo.mjs';
import {driveFollowers,movePivot} from './followers.mjs';
import {fallbackWeightBone} from './weights.mjs';
import {inspectSkinnedPose,poseSnapshot} from './skinned-pose-diagnostic.mjs';

const el=id=>document.getElementById('joint-'+id);
const panel=()=>document.getElementById('character');
const info=text=>el('info').textContent=text;
const axes=['x','y','z'];
const ids=s=>s.skeleton.bones.map(b=>b.userData.scultaBoneId);
let shown, pendingUnbind, clipCheck;
const clipPeaks=new WeakMap();
const peakButton=()=>panel().querySelector('[data-joint=scan-peak]');
const floorButton=()=>panel().querySelector('[data-joint=scan-floor]');
function snapshotClip(clip){
  const scalars=clip.tracks.reduce((sum,track)=>sum+track.times.length+track.values.length,0);
  if(clip.tracks.length>4096||scalars>2_000_000)throw Error('Imported clip is too large to verify safely.');
  const duration=clip.duration,tracks=clip.tracks.map(track=>({
    track,name:track.name,factory:track.createInterpolant,times:track.times.slice(),values:track.values.slice()
  }));
  const same=(a,b)=>a.length===b.length&&a.every((value,i)=>Object.is(value,b[i]));
  return ()=>clip.duration===duration&&clip.tracks.length===tracks.length&&tracks.every((saved,i)=>{
    const track=clip.tracks[i];
    return track===saved.track&&track.name===saved.name&&track.createInterpolant===saved.factory&&
      same(track.times,saved.times)&&same(track.values,saved.values);
  });
}
function currentPeak(view,peak){
  return !!peak&&peak.mesh===view.selectedObject&&peak.root===view.modelRoot&&
    (!peak.native||view.riggedMeshes.get(peak.mesh)===peak.state&&peak.sameTracks())&&
    (!peak.imported||peak.clip===view.importedAction?.getClip())&&(!peak.sameObjects||peak.sameObjects())&&
    (!peak.sameFace||peak.sameFace())&&(!peak.sameInputs||peak.sameInputs());
}
export function refreshCharacter(view) {
  const s=view.riggedMeshes.get(view.selectedObject);
  panel().hidden=!s;
  const sampled=clipPeaks.get(view),valid=s&&currentPeak(view,sampled);
  peakButton().hidden=!valid;
  floorButton().hidden=!valid||!Number.isFinite(sampled.floorTime);
  if(s) refreshLimb(view,s);
  const bone=s?.bones.get(s.activeBoneId);
  if(shown===bone) return;
  pendingUnbind=null;
  panel().querySelector('[data-joint=unbind]').textContent='Unbind mesh';
  shown=bone;
  if(!bone) return;
  const def=s.rig.bones.find(b=>b.id===s.activeBoneId);
  el('name').value=def.name;
  el('parent').replaceChildren(new Option('Root',''),...s.rig.bones.filter(b=>b!==def).map(b=>new Option(b.name,b.id)));
  el('parent').value=def.parentId||'';
  el('parent').disabled=!def.parentId;
  axes.forEach((axis,i)=>el(axis).value=def.restTransform.position[i]);
  el('limit').value=bone.userData.limit??180;
  info('Blue = zero weight · red = full weight. Paint in rest pose. Mirror matches .L and .R bone IDs.');
  view.weights?.update();
}

function rest(mesh,s) {
  for(const def of s.rig.bones) {
    const b=s.bones.get(def.id), t=def.restTransform;
    b.position.fromArray(t.position);
    b.quaternion.fromArray(t.quaternion);
    b.scale.fromArray(t.scale);
  }
  driveVolume(mesh,s);
  driveFollowers(s.followers);
  mesh.updateMatrixWorld(true);
  s.skeleton.update();
  mesh.computeBoundingSphere();
}

function edit(view,mesh,s,add) {
  const defs=structuredClone(s.rig.bones);
  const active=defs.find(b=>b.id===s.activeBoneId),before=structuredClone(active);
  const name=el('name').value.trim(), limit=el('limit').valueAsNumber;
  const position=axes.map(a=>el(a).valueAsNumber);
  if(!name||!position.every(Number.isFinite)||!(limit>=0&&limit<=180)) throw Error('Enter a name, three offsets and a limit from 0 to 180.');
  const parentId=add?active.id:el('parent').value||null;
  const id=add?T.MathUtils.generateUUID():active.id;
  if(add) defs.push({name,id,parentId,position});
  else {
    if(s.tracks.has(id)&&(parentId!==active.parentId||position.some((n,i)=>n!==active.restTransform.position[i])))
      throw Error('Changing this keyed pivot would invalidate animation.');
    Object.assign(active,{name,parentId});
    active.restTransform.position=position;
  }
  const rig=createRig(defs);
  const bone=add?new T.Bone():s.bones.get(id);
  bone.name=name;
  Object.assign(bone.userData,{scultaBoneId:id,limit});
  if(add||parentId!==before.parentId) (s.bones.get(parentId)||mesh).add(bone);
  if(!add) movePivot(s.followers,id,before.restTransform.position,position);
  s.bones.set(id,bone);
  s.rig=rig;
  s.activeBoneId=id;
  // Preserve the skin index order even when hierarchy order changes.
  const ordered=[...s.skeleton.bones];
  if(add) ordered.push(bone);
  rest(mesh,s);
  s.skeleton.dispose();
  s.skeleton=new T.Skeleton(ordered);
  mesh.bind(s.skeleton);
  s.helper.removeFromParent();
  s.helper.dispose();
  s.helper=new T.SkeletonHelper(mesh);
  s.helper.material.depthTest=false;
  s.helper.renderOrder=30;
  view.scene.add(s.helper);
  shown=null;
}

function snapshot(g) {
  return ['skinIndex','skinWeight'].map(k=>g.attributes[k].array.slice());
}
function restore(g,data) {
  ['skinIndex','skinWeight'].forEach((k,i)=>g.attributes[k].array.set(data[i]));
}
function changed(view,mesh,markDirty=true) {
  const g=mesh.geometry;
  g.attributes.skinWeight.needsUpdate=g.attributes.skinIndex.needsUpdate=true;
  mesh.computeBoundingSphere();
  mesh.computeBoundingBox();
  view.weights?.update();
  if(markDirty) view.hasEdits=true;
}
function remember(view,s,g,before) {
  view.recordAction(before);
  s.undo.push(before);
  if(s.undo.length>Math.max(1,Math.min(16,Math.floor(8388608/(24*g.attributes.position.count))))) evictUndo(view,s.undo);
  s.redo.length=0;
}

function enablePaint(view,mesh,s,save) {
  const g=mesh.geometry,canvas=view.canvas,brush=createWeightBrush(g);
  const colors=new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count*3),3);
  const mat=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide,toneMapped:false});
  const abort=new AbortController(), options={capture:true,signal:abort.signal};
  const controls=view.controls.enabled;
  const pose=s.skeleton.bones.map(b=>[b,b.position.clone(),b.quaternion.clone(),b.scale.clone()]);
  rest(mesh,s);
  if(mesh.boundingBox) mesh.computeBoundingBox();
  view.controls.enabled=false;
  let stroke=null;
  function update() {
    const bone=ids(s).indexOf(s.activeBoneId),color=new T.Color();
    for(let i=0;i<colors.count;i++) {
      color.setHSL((1-(weightForBone(g,i,bone)))*.66,1,.5);
      colors.setXYZ(i,color.r,color.g,color.b);
    }
    colors.needsUpdate=true;
  }
  function sample(e) {
    const rect=canvas.getBoundingClientRect();
    const point=new T.Vector2((e.clientX-rect.left)*2/rect.width-1,1-(e.clientY-rect.top)*2/rect.height);
    view.raycaster.setFromCamera(point,view.camera);
    const hit=view.raycaster.intersectObject(mesh,false)[0];
    if(!hit) return;
    const boneIds=ids(s), bone=boneIds.indexOf(s.activeBoneId);
    const fallback=fallbackWeightBone(bone,boneIds.length,boneIds.indexOf(s.rig.rootId));
    const count=brush(bone,mesh.worldToLocal(hit.point),
      g.boundingSphere.radius*Number(el('radius').value)/100,Number(el('strength').value)/100,
      el('mode').value,Number(el('max').value),fallback);
    info(count?count+' vertices in brush · blue to red':'No weights changed. Try another bone, target or brush radius.');
    if(count) { stroke.modified=true; changed(view,mesh,false); }
  }
  function finish(cancel) {
    if(!stroke) return;
    const done=stroke;stroke=null;
    if(cancel && done.modified) { restore(g,done.before); changed(view,mesh,false); }
    else if(!cancel && done.modified) { remember(view,s,g,done.before); view.hasEdits=true; save(); }
  }
  const contact=new EditContactGesture({
    canNavigate:true,
    profile:()=>view.resolveEditGestureProfile?.('weight-'+el('mode').value)||{one:'edit',two:'none',speed:1},
    capture:e=>{try{canvas.setPointerCapture(e.pointerId);return true;}catch{return false;}},
    release:id=>{try{if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);}catch{}},
    start:e=>{stroke={id:e.pointerId,before:snapshot(g)};sample(e);},edit:sample,finish,
    one:(dx,dy,p)=>{view.navigateSculptMidpoint(p.one,dx,dy,p.speed);view.controls.update();},
    two:(a,b,p)=>view.navigateEditPair(a,b,p),
  });
  const guard=fn=>{try{fn();}catch(error){contact.cancelAll();info(error.message);}};
  canvas.addEventListener('pointerdown',e=>{e.stopImmediatePropagation();guard(()=>contact.down(e));},options);
  canvas.addEventListener('pointermove',e=>{
    if(contact.contacts.has(e.pointerId)){e.stopImmediatePropagation();guard(()=>contact.move(e));}
  },options);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])
    canvas.addEventListener(type,e=>{
      if(contact.contacts.has(e.pointerId)){e.stopImmediatePropagation();guard(()=>contact.up(e,type!=='pointerup'||!canvas.hasPointerCapture(e.pointerId)));}
    },options);
  const checkCapture=e=>{if(contact.contacts.has(e.pointerId)&&!canvas.hasPointerCapture(e.pointerId))contact.up(e,true);};
  window.addEventListener('pointermove',checkCapture,options);
  window.addEventListener('pointerup',checkCapture,options);
  window.addEventListener('blur',e=>{if(e.target===window)contact.cancelAll();},options);
  window.addEventListener('sculta-native-pause',()=>contact.cancelAll(),options);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)contact.cancelAll();},options);
  el('mode').addEventListener('change',()=>contact.cancelAll(),options);
  document.getElementById('rig-bone').addEventListener('change',()=>contact.cancelAll(),options);
  const button=panel().querySelector('[data-joint=paint]');
  button.textContent='Finish painting';
  view.weights={update,gestureTool:()=>'weight-'+el('mode').value,
    get activeContact(){return contact.active;},get drawing(){return !!stroke||contact.active;},preview(render){
    const old=mesh.material,attr=g.attributes.color;
    try { mesh.material=mat; g.setAttribute('color',colors); render(); }
    finally { mesh.material=old; if(attr) g.setAttribute('color',attr); else g.deleteAttribute('color'); }
  },close(){
    contact.cancelAll();
    finish(true);
    abort.abort();
    mat.dispose();
    view.controls.enabled=controls;
    view.weights=null;
    if(view.riggedMeshes.get(mesh)===s) {
      for(const [bone,p,q,scale] of pose) { bone.position.copy(p); bone.quaternion.copy(q); bone.scale.copy(scale); }
      view.updateRigPose(mesh,s);
      if(mesh.boundingBox) mesh.computeBoundingBox();
    }
    button.textContent='Paint weights';
  }};
  update();
  info('Brush input edits weights · blue = zero · red = full. Configure finger camera gestures in Layout or finish painting to orbit.');
}

function inspectPose(view,mesh,s) {
  view.poseMarks?.dispose();
  if(view.animationPlaying||view.weights)throw Error('Pause playback and finish weight painting before checking the pose.');
  const g=mesh.geometry, names=ids(s),report=inspectSkinnedPose(mesh);
  const {invalid,counts}=diagnose(g,names),bad=new Set();
  let marked=0;
  if(report.riskVertices.length){
    const cap=1000,step=Math.ceil(report.riskVertices.length/cap),points=[];
    for(let i=0;i<report.riskVertices.length;i+=step){
      const k=report.riskVertices[i]*3;
      points.push(report.positions[k],report.positions[k+1],report.positions[k+2]);
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
    const material=new T.PointsMaterial({color:0xff5b57,size:6,sizeAttenuation:false,depthWrite:false});
    material.polygonOffset=true; material.polygonOffsetFactor=-1; material.polygonOffsetUnits=-1;
    const marker=new T.Points(geometry,material);
    marker.name='Pose strain preview';
    marker.raycast=()=>{};
    marker.matrixAutoUpdate=false;
    marker.renderOrder=4;
    const unchanged=poseSnapshot(mesh);
    view.scene.add(marker);
    marked=points.length/3;
    view.poseMarks={
      sync(){
        if(view.selectedObject!==mesh||view.animationPlaying||view.weights||!panel().open||
          !view.riggedMeshes.has(mesh)||!unchanged()){
          this.dispose();
          info('Pose changed or preview closed. Check the paused pose again to refresh the markers.');
          return;
        }
        mesh.updateWorldMatrix(true,false);
        marker.matrix.copy(mesh.matrixWorld);
        marker.matrixWorldNeedsUpdate=true;
      },
      dispose(){marker.removeFromParent();geometry.dispose();material.dispose();view.poseMarks=null;}
    };
    view.poseMarks.sync();
  }
  for(const i of report.riskVertices)for(const bone of read(g,i).keys())if(names[bone])bad.add(names[bone]);
  const labels=items=>items.map(id=>s.bones.get(id)?.name??id).join(', ')||'none';
  info(invalid+' invalid weights · unused bones '+labels(names.filter((_,i)=>!counts[i]))+
    ' · '+report.stretchedEdges+' stretched edges · '+report.compressedEdges+' compressed edges · '+
    report.collapsedFaces+' collapsed faces · '+report.compressedFaces+' compressed faces · '+report.floorDrop.toFixed(3)+' units below rest floor · affected bones '+labels([...bad])+' · '+marked+' marked vertices');
}

async function checkClip(view,mesh,button,state,mode){
  const native=mode!=='scan',imported=mode!=='scan-rig',combined=native&&imported;
  const output=el('scan-info');
  if(clipCheck){
    Object.assign(clipCheck.button,{textContent:clipCheck.label});
    clipCheck=null;
    output.textContent='Clip check canceled.';
    return;
  }
  const clip=view.importedAction?.getClip(),root=view.modelRoot;
  if((!native&&!clip)||view.animationPlaying||view.weights){
    output.textContent='Choose a clip or rig keys, pause, and finish weight painting first.';
    return;
  }
  const tracked=native?[...state.tracks]:null;
  const sameTracks=()=>state.tracks.size===tracked.length&&tracked.every(([id,track])=>state.tracks.get(id)===track);
  const trackedObjects=combined?[...view.animationTracks]:null;
  const sameObjects=trackedObjects?()=>view.animationTracks.size===trackedObjects.length&&
    trackedObjects.every(([id,track])=>view.animationTracks.get(id)===track):null;
  const objectTracks=new Map();
  if(trackedObjects?.length)root.traverse(node=>{
    const track=view.animationTracks.get(view.animationObjectId(node,false));
    if(track?.keyframes.length)objectTracks.set(node,track);
  });
  const facialClip=combined?currentFaceClip(mesh):null;
  const faceKeys=facialClip?.keyframes.map(key=>({time:key.time,values:key.values.slice()}));
  const faceStep=facialClip?.step;
  const sameFace=combined?()=>currentFaceClip(mesh)===facialClip&&(!faceKeys||
    facialClip.step===faceStep&&facialClip.keyframes.length===faceKeys.length&&faceKeys.every(({time,values},i)=>{
      const live=facialClip.keyframes[i];
      return live.time===time&&values.length===live.values.length&&values.every((v,k)=>v===live.values[k]);
    })):null;
  const scope={mesh,clip,root,native,imported,state,sameTracks,sameObjects,sameFace};
  clipPeaks.delete(view);peakButton().hidden=floorButton().hidden=true;
  const token=clipCheck={button,label:button.textContent},unchanged=poseSnapshot(mesh,{world:true});
  const active=()=>clipCheck===token&&panel().open&&!view.disposed&&!view.animationPlaying&&!view.weights&&
    currentPeak(view,scope)&&unchanged();
  button.textContent='Cancel clip check';
  output.textContent=combined?'Checking the combined rig timeline on a separate copy…':
    native?'Checking authored rig keys on a separate rig copy…':'Checking imported channels on a separate rig copy…';
  try{
    const sameImportedChannels=imported?snapshotClip(clip):null;
    const {auditImportedPoseClip,auditNativeRigKeys,auditRigTimeline}=await import('./skinned-clip-audit.mjs');
    const options={active,objectTracks,facialClip,yieldFrame:()=>new Promise(resolve=>setTimeout(resolve,0))};
    const {peak,peakTime,samples,risky,worldFloorDrop,worldFloorTime,objectTrackCount,facialKeyCount}=await (combined?auditRigTimeline(root,mesh,state,clip,options):
      native?auditNativeRigKeys(root,mesh,state,options):auditImportedPoseClip(root,mesh,clip,options));
    if(!active()||sameImportedChannels&&!sameImportedChannels())throw Error('Clip check canceled: animation channels changed.');
    const floorTime=worldFloorDrop>=.001?worldFloorTime:null;
    clipPeaks.set(view,{...scope,time:peakTime,floorTime,sameImportedChannels,sameInputs:poseSnapshot(mesh,{animatedPose:false})});
    peakButton().hidden=false;floorButton().hidden=floorTime===null;
    output.textContent=risky+' of '+samples+' sampled poses show strain. Peak at '+peakTime.toFixed(3)+
      ' s: '+peak.stretchedEdges+' stretched, '+peak.compressedEdges+' compressed, '+peak.collapsedFaces+
      ' collapsed faces, '+peak.compressedFaces+' compressed faces. '+(combined?'Imported and authored rig motion'+(objectTrackCount?' plus object keys':'')+
      (facialKeyCount?' plus facial keys':''):native?
      (mesh.userData.scultaVolume?'Authored bone keys and bend corrective':'Authored bone keys only'):'Imported channels only')+
      '; no edits made.'+(worldFloorDrop>=.001?' Lowest point dropped '+worldFloorDrop.toFixed(3)+
        ' units at '+worldFloorTime.toFixed(3)+' s relative to the clip start.':'');
  }catch(error){
    if(clipCheck===token)output.textContent=!unchanged()
      ?'Clip check canceled: the rig changed. Run it again.'
      :error.message;
  }finally{
    if(clipCheck===token){clipCheck=null;button.textContent=token.label;}
  }
}

export function bindCharacter(getView,notify,render,save,protectScene) {
  bindLimb(getView,save);
  panel().querySelector(':scope > summary').addEventListener('click',event=>{
    if (!event.defaultPrevented && panel().open) getView()?.weights?.close();
  });
  panel().ontoggle=()=>{ if(!panel().open) getView()?.weights?.close(); };
  panel().onclick=async e=>{
    const action=e.target.dataset.joint;
    if(!action) return;
    const view=getView(),mesh=view.selectedObject,s=view.riggedMeshes.get(mesh);
    if(!s) return;
    const g=mesh.geometry;
    if(action!=='unbind') {
      pendingUnbind=null;
      panel().querySelector('[data-joint=unbind]').textContent='Unbind mesh';
    }
    s.undo??=[]; s.redo??=[];
    s.history ??= {scope:'weights',undo:s.undo,redo:s.redo,apply(direction) {
      const from=s[direction], to=direction==='undo'?s.redo:s.undo;
      if (!from.length || mesh.geometry!==g) return false;
      to.push(stamp(snapshot(g),from.at(-1)));
      restore(g,from.pop());
      changed(view,mesh);
      render(); save();
      return true;
    }};
    try {
      if(action==='previewVolume'||action==='suggestVolume'){
        if(view.animationPlaying||view.weights)throw Error('Pause playback and close weight painting first.');
        if(action==='suggestVolume'){
          const match=suggestVolumeCorrection(mesh,s,chainFor(s).slice(-3),{neighborDegrees:10});
          if(!match){status('No safer setting found for this pose and nearby bends. Current values kept.');return;}
          document.getElementById('limb-volume').value=match.amount*100;
          document.getElementById('limb-volume-spread').value=match.spread*100;
          status('Suggested '+match.amount*100+'% volume, '+match.spread*100+'% spread for this pose and nearby ±10° bends. Compare or set to apply.');
          return;
        }
        const amount=Number(document.getElementById('limb-volume').value)/100;
        const spread=Number(document.getElementById('limb-volume-spread').value)/100;
        const {current,proposed}=compareVolumeCorrection(mesh,s,chainFor(s).slice(-3),amount,{spread});
        const change=(key,label)=>label+' '+current[key]+' → '+proposed[key];
        status([change('compressedFaces','Compressed faces'),change('collapsedFaces','collapsed faces'),
          change('compressedEdges','compressed edges'),change('stretchedEdges','stretched edges')].join(' · ')+' · preview only.');
        return;
      }
      if(view.animationPlaying) {
        view.animationPlaying=false;
        view.onAnimationChange(view.describeAnimation());
      }
      if(['ik','fk','keychain','blend','volume','removeVolume'].includes(action)){
        view.weights?.close();
        const chain=chainFor(s);
        if(action==='ik'||action==='fk'){
          switchMode(view,s,action==='ik');
        }else if(action==='keychain'){
          const active=s.activeBoneId,tracks=new Map(s.tracks);
          try{
            for(const bone of chain){
              s.activeBoneId=bone.userData.scultaBoneId;
              view.setRigBoneKeyframe();
            }
          }catch(error){s.tracks=tracks;throw error;}
          finally{s.activeBoneId=active;render();}
          status(chain.length+' bone rotations keyed at '+view.animationCurrentTime.toFixed(2)+' s.');
        }else if(action==='blend'){
          const before=snapshot(g);
          soften(g,jointZone(mesh,chain.slice(-3)));
          remember(view,s,g,before);
          changed(view,mesh);
          status('Hinge weights blended. Undo weights restores them.');
        }else{
          if(action==='removeVolume'&&!mesh.userData.scultaVolume) throw Error('No bend corrective to remove.');
          const amount=action==='volume'?Number(document.getElementById('limb-volume').value)/100:0;
          const spread=Number(document.getElementById('limb-volume-spread').value)/100;
          setVolume(mesh,s,chain.slice(-3),amount,{spread});
          view.updateRigPose(mesh,s);
          view.hasEdits=true;
          status(amount?'Volume follows '+chain.at(-2).name+' through 90°.':'Corrective removed.');
        }
        save();
        return;
      }
      if(action==='inspect') return inspectPose(view,mesh,s);
      if(['scan','scan-rig','scan-combined'].includes(action)) return checkClip(view,mesh,e.target,s,action);
      if(action==='scan-peak'||action==='scan-floor'){
        const peak=clipPeaks.get(view);
        if(!currentPeak(view,peak)||peak.sameImportedChannels&&!peak.sameImportedChannels()){
          peakButton().hidden=floorButton().hidden=true;
          throw Error('Check the current rig or clip before jumping to a sampled pose.');
        }
        const time=action==='scan-floor'?peak.floorTime:peak.time;
        if(!Number.isFinite(time))throw Error('No downward movement was found in the sampled clip.');
        if(view.animationPlaying||view.weights)throw Error('Pause and finish weight painting before checking a sampled pose.');
        view.seekAnimation(time);
        return inspectPose(view,mesh,s);
      }
      if(action==='paint') {
        if(view.weights) return view.weights.close();
        return enablePaint(view,mesh,s,save);
      }
      if(['edit','add','unbind','rest'].includes(action)) view.weights?.close();
      if(action==='rest') {
        rest(mesh,s);
        refreshLimb(view,s);
        for(const axis of axes) document.getElementById('rig-rotate-'+axis).value=0;
        return info('Rest pose restored. Keyframes are unchanged.');
      }
      if(action==='edit'||action==='add') edit(view,mesh,s,action==='add');
      if(action==='unbind') {
        if(pendingUnbind!==mesh || e.target.textContent!=='Confirm unbind') {
          pendingUnbind=mesh;
          e.target.textContent='Confirm unbind';
          info('Removes weights, skeleton and bone animation. Tap again within 5 seconds.');
          const target=e.target;
          setTimeout(()=>target.textContent='Unbind mesh',5000);
          return;
        }
        e.target.textContent='Unbind mesh';
        await protectScene();
        if(view.riggedMeshes.get(mesh)!==s || mesh.geometry!==g) return;
        if(mesh.userData.scultaVolume) setVolume(mesh,s,null,0);
        delete mesh.userData.scultaControl;
        const plain=new T.Mesh(g,mesh.material);
        if(organization.has(mesh)) organization.set(plain,organization.get(mesh));
        T.Object3D.prototype.copy.call(plain,mesh,false);
        plain.userData=mesh.userData;
        if(faces.has(mesh)) {
          faces.set(plain,faces.get(mesh));
          plain.morphTargetDictionary={...mesh.morphTargetDictionary};
          plain.morphTargetInfluences=mesh.morphTargetInfluences.slice();
        }
        if(cages.has(mesh)) cages.set(plain,cages.get(mesh));
        for(const child of [...mesh.children]) if(!child.isBone) plain.add(child);
        g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
        mesh.parent.add(plain); mesh.removeFromParent();
        s.helper.removeFromParent(); s.helper.dispose(); s.skeleton.dispose();
        view.discardRedo();
        view.riggedMeshes.delete(mesh);
        view.editHistory=view.editHistory.filter(entry=>entry.mesh!==mesh);
        view.prepareEditableMeshesFor(plain);
        if(plain.userData.scultaMask) view.updateSculptMaskDisplay(plain);
        view.refreshRemeshSelection(plain,false);
        view.onAnimationChange(view.describeAnimation());
        save(); return;
      }
      if(action==='mirror') {
        const before=snapshot(g);
        const result=mirror(g,ids(s));
        remember(view,s,g,before);
        info(result.matched+' mirrored · '+result.missing+' unmatched');
      }
      if(['undo','redo'].includes(action)) {
        return view.stepHistory(action,'weights');
      }
      changed(view,mesh);
      render(); save();
    } catch(error) { notify(error.message,true); info(error.message); status(error.message); }
  };
}
