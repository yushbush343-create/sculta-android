// Trusted editor adapter. The addon runtime never receives a live mesh or a
// WebView bridge. Only a bounded selected-mesh pose/material transaction enters.
import {visibleInScene,organization} from './outliner.mjs';
import {createMaterialSettings,updateMaterialSettings} from './material-core.mjs';
import {ensureSceneMetadata} from './gap16-scene.mjs';
import {applyManagedSceneEdit} from './gap16-panel.mjs';
import {createAnimationTrack,sampleAnimationTrack} from './animation-core.mjs';
import {buildMeshGroup} from './gap19-mesh-node.mjs';
import {validateAddonAnimationContext} from './gap19-animation.mjs';

const DEG=180/Math.PI;
const materialKeys=Object.keys(createMaterialSettings());
const fields=m=>Object.fromEntries(materialKeys.map(k=>[k,m[k]]));
const operations=['position','rotation','scale','material'];
function eligible(v,{animation=false,mesh=v?.selectedObject}={}){
  if(!v?.modelRoot||!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||Array.isArray(mesh.material)||
    !mesh.material?.isMeshStandardMaterial||v.componentMode!=='object'||v.sculptMode||v.sculptStroke||v.paint||v.weights||v.retopo||v.animationPlaying||v.renderingFilm||
    !visibleInScene(mesh)||organization.get(mesh)?.locked||v.modelRoot.getObjectById(mesh.id)!==mesh)
    throw Error('Select an unlocked static single-material mesh in Object mode; close active tools and pause playback.');
  // Live modifier dependencies, animations and child hierarchies can propagate
  // edits elsewhere. Keep v1 atomic scope intentionally to independent meshes.
  if(mesh.children.some(n=>!n.userData.componentOverlay)||(!animation&&v.animationTracks?.size)||v.importedClips?.length||v.riggedMeshes?.size||
    [...(v.modifierStacks?.values()??[])].some(stack=>stack.some(m=>m.live)))throw Error('Addon edits require a standalone static mesh without live modifiers or active animation.');
  return mesh;
}
export function snapshotAddonScene(v){
  const mesh=eligible(v),material=mesh.material,geometry=mesh.geometry;
  return {
    root:v.modelRoot.uuid,target:mesh.uuid,name:mesh.name.slice(0,160),visible:mesh.visible,
    position:mesh.position.toArray(),rotation:mesh.rotation.toArray().slice(0,3).map(x=>x*DEG),rotationOrder:mesh.rotation.order,
    scale:mesh.scale.toArray(),material:fields(v.describeMaterial()),
    // Include identity + version values that change on mesh/material replacement
    // or buffer edits. This is advisory against stale external edits, not a hash.
    fingerprint:JSON.stringify([material.uuid,material.version,geometry.uuid,geometry.attributes.position?.version,geometry.index?.version,mesh.parent?.uuid,v.editHistory?.length??0,v.sculptUndoHistory?.length??0])
  };
}
function assignMaterial(m,settings){m.color.set(settings.color);m.metalness=settings.metalness;m.roughness=settings.roughness;m.opacity=settings.opacity;m.transparent=settings.transparent;m.emissive.set(settings.emissive);m.emissiveIntensity=settings.emissiveIntensity;m.needsUpdate=true;}
function refresh(v){v.selectionBox?.update();v.onEditChange(v.describeEditState());}
export function applyAddonScene(v,next,before,changes){
  const mesh=eligible(v);
  if(next.target!==mesh.uuid||next.root!==v.modelRoot.uuid||before.target!==mesh.uuid||before.root!==v.modelRoot.uuid||!Array.isArray(changes)||changes.some(k=>!operations.includes(k)))throw Error('Addon target or operation changed.');
  if(!changes.length)return {changed:false};
  const past={kind:'addon',mesh,hadEdits:v.hasEdits,position:mesh.position.clone(),quaternion:mesh.quaternion.clone(),scale:mesh.scale.clone(),material:changes.includes('material')?mesh.material.clone():null,materialChanged:changes.includes('material')};
  const original=mesh.material;let material;
  try{
    if(past.materialChanged){material=mesh.material.clone();assignMaterial(material,updateMaterialSettings(createMaterialSettings(),next.material));}
    // Only independent static mesh pose; no geometry mutation or live callouts.
    if(changes.includes('position'))mesh.position.fromArray(next.position);
    if(changes.includes('rotation'))mesh.rotation.set(...next.rotation.map(d=>d/DEG),next.rotationOrder??mesh.rotation.order);
    if(changes.includes('scale'))mesh.scale.fromArray(next.scale);
    if(material){rememberAddonMaterial(material);mesh.material=material;}
    mesh.updateMatrixWorld(true);
  }catch(error){mesh.position.copy(past.position);mesh.quaternion.copy(past.quaternion);mesh.scale.copy(past.scale);mesh.material=original;material?.dispose();past.material?.dispose();mesh.updateMatrixWorld(true);throw error;}
  if(past.materialChanged){rememberAddonMaterial(past.material);releaseIfUnused(v,original,null);}
  v.editHistory.push(past);v.trimEditHistory();v.hasEdits=true;refresh(v);
  return {changed:true,target:mesh.uuid};
}
// The viewport history handler invokes this with the last ordered entry; no
// addon's callbacks run on undo/redo. Clone vs pointer swaps preserve textures.
export function swapAddonHistory(v,entry){
  const mesh=entry.mesh;if(v.modelRoot?.getObjectById(mesh.id)!==mesh)throw Error('Restore the addon target mesh first.');
  if([...v.modifierStacks.values()].some(stack=>stack.some(m=>m.live)))throw Error('Remove live modifiers before undoing an addon edit.');
  const inverse={kind:'addon',mesh,hadEdits:v.hasEdits,position:mesh.position.clone(),quaternion:mesh.quaternion.clone(),scale:mesh.scale.clone(),material:entry.materialChanged?mesh.material.clone():null,materialChanged:entry.materialChanged};
  mesh.position.copy(entry.position);mesh.quaternion.copy(entry.quaternion);mesh.scale.copy(entry.scale);
  if(entry.materialChanged){const original=mesh.material;rememberAddonMaterial(inverse.material);mesh.material=entry.material;releaseIfUnused(v,original,entry);}
  mesh.updateMatrixWorld(true);v.selectionBox?.update();return inverse;
}
// History snapshots own independent materials. Disposal only releases material
// GPU resources, not shared textures, and never touches other live meshes or
// surviving native history references. Track clone ownership outside userData.
const ownedMaterials=new WeakSet();
export function rememberAddonMaterial(m){ownedMaterials.add(m);}
function referencesMaterial(entry,material){return entry&&(entry.material===material||entry.materials?.includes(material)||entry.items?.some(x=>x.material===material||Array.isArray(x.material)&&x.material.includes(material)));}
function releaseIfUnused(v,material,excluded){
  let used=false;v.modelRoot?.traverse(n=>{if(n.material===material||Array.isArray(n.material)&&n.material.includes(material))used=true;});
  if(used||v.editHistory?.some(e=>e!==excluded&&referencesMaterial(e,material))||v.editRedoHistory?.some(e=>e!==excluded&&referencesMaterial(e,material)))return;
  if(ownedMaterials.has(material))material.dispose();else v.retiredMaterials?.add(material);
}
export function retireAddonHistory(v,entry){if(entry.kind==='addon'&&entry.materialChanged&&ownedMaterials.has(entry.material))releaseIfUnused(v,entry.material,entry);}

const geometryOp=action=>{if(action?.op==='mesh-cleanup')return 'cleanup';if(action?.op==='mesh-normals')return 'normals';throw Error('Unsupported addon geometry operation.');};
export function previewAddonGeometry(v,action){const mesh=eligible(v);const count=mesh.geometry.index?.count/3;if(!Number.isSafeInteger(count)||count<1||count>100000)throw Error('Choose an indexed mesh within the 100,000 triangle geometry limit.');return {before:count,after:v.applyModelTool(geometryOp(action),{preview:true})};}
export function applyAddonGeometry(v,action){eligible(v);return {changed:true,triangles:v.applyModelTool(geometryOp(action))};}

export function applyAddonMetadata(v,action){const mesh=eligible(v),id=ensureSceneMetadata(mesh).id;const c=action.op==='rename'?{name:action.name}:action.op==='visibility'?{visible:action.visible}:null;if(!c)throw Error('Unsupported metadata operation.');return {changed:applyManagedSceneEdit(v,[{id,changes:c}])};}

// An animation recipe never replaces authored keys. It may add one standalone
// object's editable native track alongside unrelated native object tracks.
function animationId(mesh,v){
 const id=mesh.userData.scultaAnimationId??'sculta-'+mesh.uuid;
 let duplicate=false;v.modelRoot.traverse(o=>{if(o!==mesh&&o.userData?.scultaAnimationId===id)duplicate=true;});
 if(duplicate)throw Error('Duplicate animation target ID.');
 return id;
}
function animationTarget(v,mesh=v?.selectedObject){
 eligible(v,{animation:true,mesh});
 if(mesh.morphTargetInfluences?.length||v.importedMixer||v.hasWardrobe)throw Error('Animation add-ons require a standalone target without morphs, cloth or imported clips.');
 for(let parent=mesh.parent;parent;parent=parent.parent){
  if(organization.get(parent)?.locked||parent.isMesh||parent.isBone||v.animationTracks.has(parent.userData.scultaAnimationId))throw Error('Animation add-ons cannot use a locked, animated or mesh ancestor.');
  if(parent===v.modelRoot)break;
 }
 return mesh;
}
export function snapshotAddonAnimation(v){
 const mesh=animationTarget(v),trackId=animationId(mesh,v);
 if(v.animationTracks.has(trackId))throw Error('Selected object already has an animation track. Add-ons cannot overwrite authored keys.');
 return validateAddonAnimationContext({root:v.modelRoot.uuid,target:mesh.uuid,parent:mesh.parent.uuid,trackId,time:v.animationCurrentTime,
  position:mesh.position.toArray(),quaternion:mesh.quaternion.toArray(),scale:mesh.scale.toArray()});
}
function capturePose(mesh){return {position:mesh.position.toArray(),quaternion:mesh.quaternion.toArray(),scale:mesh.scale.toArray()};}
function setPose(mesh,pose){mesh.position.fromArray(pose.position);mesh.quaternion.fromArray(pose.quaternion);mesh.scale.fromArray(pose.scale);mesh.updateMatrixWorld(true);}
function refreshAnimation(v){v.selectionBox?.update();v.onAnimationChange(v.describeAnimation());refresh(v);}
function installTrack(v,mesh,id,track,pose){
 if(track){mesh.userData.scultaAnimationId=id;v.animationTracks.set(id,structuredClone(track));setPose(mesh,sampleAnimationTrack(track,v.animationCurrentTime));}
 else {v.animationTracks.delete(id);setPose(mesh,pose);}
}
export function applyAddonAnimation(v,track,before){
 const context=snapshotAddonAnimation(v),mesh=v.selectedObject;
 if(JSON.stringify(context)!==JSON.stringify(before)||track.objectId!==context.trackId)throw Error('Animation target or pose changed.');
 const next=createAnimationTrack(track.objectId,track.keyframes,track.step),id=context.trackId;
 if(next.keyframes.length<2||next.keyframes.length>32)throw Error('Animation keyframe quota exceeded.');
 const past={kind:'addon-animation',mesh,parent:mesh.parent,id,track:null,expected:structuredClone(next),pose:capturePose(mesh),hadEdits:v.hasEdits};
 installTrack(v,mesh,id,next,past.pose);
 v.editHistory.push(past);v.trimEditHistory();v.hasEdits=true;refreshAnimation(v);
 return {changed:true,target:mesh.uuid,keys:next.keyframes.length};
}
// The native history path also supports a reviewed one-key change/removal.
export function applyReviewedObjectTrack(v,mesh,expected,next){
 animationTarget(v,mesh);const id=animationId(mesh,v);
 const current=v.animationTracks.get(id)??null;
 if(JSON.stringify(current)!==JSON.stringify(expected))throw Error('Object track changed independently.');
 if(next?.objectId!==id&&next!==null)throw Error('Animation target changed.');
 const track=next===null?null:createAnimationTrack(id,next.keyframes,next.step);
 if(track&&!track.keyframes.length)throw Error('An empty track must be removed.');
 const past={kind:'addon-animation',mesh,parent:mesh.parent,id,track:structuredClone(current),expected:structuredClone(track),pose:capturePose(mesh),preservePose:true,hadEdits:v.hasEdits};
 // Do not seek or alter the currently posed mesh. The edited track will be
 // sampled on the editor's next native seek/play. This matches key recording.
 if(track){mesh.userData.scultaAnimationId=id;v.animationTracks.set(id,track);}
 else v.animationTracks.delete(id);
 v.editHistory.push(past);v.trimEditHistory();v.hasEdits=true;refreshAnimation(v);
 return {target:mesh.uuid,keys:track?.keyframes.length??0};
}
export function swapAddonAnimationHistory(v,entry){
 const mesh=animationTarget(v,entry.mesh);
 if(mesh.parent!==entry.parent||animationId(mesh,v)!==entry.id)throw Error('Animation target ID changed.');
 const live=v.animationTracks.get(entry.id)??null;
 if(JSON.stringify(live)!==JSON.stringify(entry.expected))throw Error('Animation track was edited independently; cannot overwrite newer keys.');
 const inverse={kind:'addon-animation',mesh,parent:mesh.parent,id:entry.id,track:structuredClone(live),expected:structuredClone(entry.track),pose:capturePose(mesh),preservePose:entry.preservePose,hadEdits:v.hasEdits};
 if(entry.preservePose){if(entry.track)v.animationTracks.set(entry.id,structuredClone(entry.track));else v.animationTracks.delete(entry.id);setPose(mesh,entry.pose);}
 else installTrack(v,mesh,entry.id,entry.track,entry.pose);
 v.selectionBox?.update();v.onAnimationChange(v.describeAnimation());return inverse;
}

// Insertion needs no selected mesh and never edits existing geometry. Reuse
// native insert history, selection, topology initialization and export path.
export function snapshotAddonInsertion(v,revision=0){
 if(!v?.modelRoot||v.componentMode!=='object'||v.sculptMode||v.sculptStroke||v.paint||v.weights||v.retopo||v.animationPlaying||v.renderingFilm)throw Error('Close active tools and pause playback before adding a mesh.');
 // Native history and root identity protect the context. A reviewed plan is also
 // invalidated if a script rebuild replaces the root or changes selection.
 const latest=v.editHistory?.at(-1),lastSculpt=v.sculptUndoHistory?.at(-1);
 return {root:v.modelRoot.uuid,target:v.selectedObject?.uuid??null,revision:JSON.stringify([revision,v.modelRoot.children.length,v.editHistory?.length??0,v.editRedoHistory?.length??0,latest?.mesh?.uuid??null,lastSculpt?.mesh?.uuid??null,v.sculptUndoHistory?.length??0])};
}
export function applyAddonInsertion(v,graph,before,revision=0){
 if(JSON.stringify(snapshotAddonInsertion(v,revision))!==JSON.stringify(before))throw Error('Scene or selection changed since preview.');
 const mesh=buildMeshGroup(graph),stem=mesh.name;let i=2;
 while(v.modelRoot.getObjectByName(mesh.name))mesh.name=stem+' '+i++;
 try{v.insertLibraryMesh(mesh);}
 catch(error){if(!mesh.parent){mesh.geometry.dispose();mesh.material.dispose();}throw error;}
 return {changed:true,target:mesh.uuid,triangles:mesh.geometry.index.count/3};
}
