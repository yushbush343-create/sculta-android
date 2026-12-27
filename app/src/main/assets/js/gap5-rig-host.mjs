// Coordinator-owned bridge mounting Gap 5 Rig panels and routing Gap 5 MCP tools.
// Keeps shared-file edits to app.mjs, index.html, and mcp-editor.mjs minimal.

import { BufferAttribute } from '../vendor/three/build/three.module.js';
import { createRig, normalizeSkinWeights, validateRigAnimationTracks } from './rigging-core.mjs';
import { rigPositions } from './autorig.mjs';
import {buildRetargetMap,retargetClip} from './retarget.mjs';
import {extractImportedRetargetSource} from './gap15-imported-rig.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import { createRigExtension } from './rig-contract.mjs';
import { registerSkeletonPanel, SKELETON_MCP_TOOLS } from './rig-skeleton-panel.mjs';
import { registerBindingPanel, BINDING_MCP_TOOLS } from './rig-binding-panel.mjs';
import { registerDeformPanel, DEFORM_MCP_TOOLS } from './rig-deform-panel.mjs';

const ALL_GAP5_TOOLS = new Map(
  [...SKELETON_MCP_TOOLS, ...BINDING_MCP_TOOLS, ...DEFORM_MCP_TOOLS].map((t) => [t.name, t])
);

export const GAP5_MCP_TOOL_NAMES = Object.freeze([...ALL_GAP5_TOOLS.keys()]);

function createStarterDoc() {
  const bones = [
    { id: 'root', name: 'Root', parentId: null, restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'upper', name: 'Upper', parentId: 'root', restTransform: { position: [0, 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'lower', name: 'Lower', parentId: 'upper', restTransform: { position: [0, 0.5, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } },
    { id: 'helper', name: 'Helper', parentId: 'root', restTransform: { position: [0.3, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } }
  ];
  return {
    rig: createRig(bones),
    mesh: {
      positions: new Float32Array([-0.15, 0, 0, 0.15, 0, 0, 0.15, 1.0, 0, -0.15, 1.0, 0]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3])
    },
    binding: {
      vertexCount: 4,
      influencesPerVertex: 4,
      boneIds: ['root', 'upper', 'lower', 'helper'],
      indices: new Uint16Array([
        0, 1, 0, 0,
        0, 1, 0, 0,
        1, 2, 0, 0,
        1, 2, 0, 0
      ]),
      weights: new Float32Array([
        0.2, 0.8, 0, 0,
        0.2, 0.8, 0, 0,
        0.3, 0.7, 0, 0,
        0.3, 0.7, 0, 0
      ])
    },
    extension: createRigExtension(),
    tracks: [],
    landmarks: {},
    lockedBones: []
  };
}

let activeCtx = null;

// shortcut: bone metadata, landmarks and locks last for the session; save them in the project when users ask to reopen them.
const rigExtras = new WeakMap();
export function lockedSkinSlots(mesh) {
  const ids = new Set(rigExtras.get(mesh)?.lockedBones || []);
  return (mesh.skeleton?.bones || []).flatMap((bone, i) => {
    for (let node = bone; node; node = node.parent) {
      if (ids.has(node.userData?.scultaBoneId)) return [i];
    }
    return [];
  });
}
const NO_RIG = 'Select a rigged mesh first, or add a rig with sculta_rig.';

function extrasFor(mesh) {
  if (!rigExtras.has(mesh)) rigExtras.set(mesh, { extension: createRigExtension(), landmarks: {}, lockedBones: [], segments: null });
  return rigExtras.get(mesh);
}

function meshData(mesh) {
  const positions = rigPositions(mesh.geometry.getAttribute('position'));
  const index = mesh.geometry.index;
  return { positions, indices: index ? Uint32Array.from(index.array) : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) };
}

// Weights on helper bones (muscle, twist) count towards the rig bone the helper hangs from.
function readBinding(mesh, state) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const boneIds = state.rig.bones.map((bone) => bone.id);
  const slots = state.skeleton.bones.map((bone) => {
    let owner = bone;
    while (owner && !state.rig.boneIndexById.has(owner.userData.scultaBoneId)) owner = owner.parent;
    return state.rig.boneIndexById.get(owner?.userData.scultaBoneId) ?? 0;
  });
  const indices = new Uint16Array(skinIndex.count * 4);
  const weights = new Float32Array(indices.length);
  for (let v = 0; v < skinIndex.count; v++) {
    for (let k = 0; k < 4; k++) {
      indices[v * 4 + k] = slots[skinIndex.getComponent(v, k)] ?? 0;
      weights[v * 4 + k] = skinWeight.getComponent(v, k);
    }
  }
  return { vertexCount: skinIndex.count, influencesPerVertex: 4, boneIds, indices, weights };
}

function influencesFrom(binding, rig) {
  const k = binding.influencesPerVertex;
  return normalizeSkinWeights(Array.from({ length: binding.vertexCount }, (_, v) =>
    Array.from({ length: k }, (_, slot) => ({
      boneId: binding.boneIds[binding.indices[v * k + slot]], weight: binding.weights[v * k + slot]
    })).filter((item) => item.weight > 0)), rig);
}

function captureRig(mesh, state) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  return { state, tracks: state.tracks, skinIndex, skinWeight, bindMatrix: mesh.bindMatrix.clone() };
}

function installRig(viewport, mesh, snap) {
  const current = viewport.riggedMeshes.get(mesh);
  if (current !== snap.state) {
    current.helper.removeFromParent();
    current.bones.get(current.rig.rootId).removeFromParent();
    mesh.add(snap.state.bones.get(snap.state.rig.rootId));
    viewport.scene.add(snap.state.helper);
  }
  mesh.geometry.dispose();
  mesh.geometry.setAttribute('skinIndex', snap.skinIndex);
  mesh.geometry.setAttribute('skinWeight', snap.skinWeight);
  if (current !== snap.state) mesh.bind(snap.state.skeleton, snap.bindMatrix);
  snap.state.tracks = snap.tracks;
  viewport.riggedMeshes.set(mesh, snap.state);
  viewport.updateRigPose(mesh, snap.state);
}

/** Undo/redo for one rig-panel or MCP rig edit. */
export function swapRigDocHistory(viewport, entry) {
  const state = viewport.riggedMeshes.get(entry.mesh);
  if (!state || viewport.animationPlaying) throw Error('Pause animation and keep the rig before restoring this edit.');
  viewport.finishWeightPaint();
  const inverse = { ...entry, snap: captureRig(entry.mesh, state), hadEdits: viewport.hasEdits };
  installRig(viewport, entry.mesh, entry.snap);
  return inverse;
}

function requireEditable(viewport, mesh) {
  if (viewport.componentMode !== 'object' || viewport.animationPlaying) throw Error('Use Object mode and pause animation before editing the rig.');
  if (organization.get(mesh)?.locked || !visibleInScene(mesh)) throw Error('Use a visible, unlocked mesh.');
}

function writeRig(viewport, mesh, state, next, issued) {
  requireEditable(viewport, mesh);
  const rig = createRig(next.rig.bones);
  const rigChanged = JSON.stringify(rig.bones) !== JSON.stringify(state.rig.bones);
  const skinChanged = rigChanged || (next.binding && !issued.has(next.binding));
  const tracks = validateRigAnimationTracks(rig, next.tracks ?? [...state.tracks.values()]);
  const tracksChanged = JSON.stringify(tracks) !== JSON.stringify([...state.tracks.values()]);
  if (!skinChanged && !tracksChanged) return;
  const snap = captureRig(mesh, state);
  const hadEdits = viewport.hasEdits;
  if (skinChanged) {
    if (state.followers?.length || state.springs || mesh.userData.scultaVolume || mesh.userData.scultaVolumes || viewport.hasWardrobe || viewport.importedMixer) {
      throw Error('This rig drives helper bones, cloth or an imported clip. Edit its weights with the weight brush instead.');
    }
    viewport.modelRoot.traverse((other) => {
      if (other !== mesh && other.geometry === mesh.geometry) throw Error('Another object shares this mesh. Duplicate it first.');
    });
    if (rigChanged) for (const bone of state.bones.values()) {
      if (bone.children.some((child) => !child.isBone)) throw Error('Detach the objects held by this rig before changing its bones.');
    }
  }
  const influences = skinChanged ? influencesFrom(next.binding ?? readBinding(mesh, state), rig) : null;
  if (influences && influences.length !== snap.skinIndex.count) throw Error('The weights do not match the selected mesh.');
  viewport.finishWeightPaint();
  try {
    if (influences) {
      mesh.geometry.dispose();
      mesh.geometry.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from(influences.flatMap((item) => item.boneIndices)), 4));
      mesh.geometry.setAttribute('skinWeight', new BufferAttribute(Float32Array.from(influences.flatMap((item) => item.weights)), 4));
    }
    const trackMap = new Map(tracks.map((track) => [track.objectId, track]));
    if (rigChanged) {
      state.helper.removeFromParent();
      state.bones.get(state.rig.rootId).removeFromParent();
      const built = viewport.buildRigForMesh(mesh, rig, trackMap);
      for (const [id, bone] of built.bones) {
        const limit = state.bones.get(id)?.userData.limit;
        if (limit !== undefined) bone.userData.limit = limit;
      }
      if (rig.boneIndexById.has(state.activeBoneId)) built.activeBoneId = state.activeBoneId;
      viewport.scene.add(built.helper);
      viewport.riggedMeshes.set(mesh, built);
    } else state.tracks = trackMap;
    viewport.updateRigPose(mesh, viewport.riggedMeshes.get(mesh));
  } catch (error) {
    installRig(viewport, mesh, snap);
    throw error;
  }
  viewport.editHistory.push({ kind: 'gap5-rig', mesh, snap, hadEdits });
  viewport.trimEditHistory();
  viewport.hasEdits = true;
  viewport.onAnimationChange(viewport.describeAnimation());
  viewport.onEditChange(viewport.describeEditState());
}

function buildHost(getViewport, onChanged, rootEl) {
  let doc = createStarterDoc();
  const issued = new WeakSet();
  const view = () => (typeof getViewport === 'function' ? getViewport() : null) ?? null;
  const selected = () => {
    const mesh = view()?.selectedObject;
    return mesh?.isMesh ? mesh : null;
  };
  // The starter doc only stands in when there is no viewport, or nothing is selected.
  function live() {
    const mesh = selected();
    if (!mesh) return null;
    const state = view().riggedMeshes?.get(mesh) ?? null;
    return { mesh, state, extras: extrasFor(mesh) };
  }
  function setExtra(key, value) {
    const now = live();
    if (now) now.extras[key] = value;
    else doc = { ...doc, [key]: value };
  }
  function apply(next) {
    const now = live();
    if (!view()) {
      doc = { ...doc, ...next };
    } else {
      if (!now) throw Error(NO_RIG);
      let mesh = now.mesh;
      if (now.state) writeRig(view(), mesh, now.state, next, issued);
      else {
        if (!next.rig || !next.binding) throw Error(NO_RIG);
        requireEditable(view(), mesh);
        const rig = createRig(next.rig.bones);
        view().createAutoRig(3, 'human', null, { rig, influences: influencesFrom(next.binding, rig) });
        mesh = view().selectedObject;
      }
      const extras = extrasFor(mesh);
      for (const key of ['extension', 'segments']) if (next[key]) extras[key] = next[key];
    }
    if (typeof onChanged === 'function') onChanged();
  }

  return {
    root: rootEl,
    get viewport() { return view(); },
    get lockedBones() { return (live()?.extras ?? doc).lockedBones ?? []; },
    /** null when the tools would only see the starter doc. */
    getLive: live,
    getRig: () => { const now = live(); return now ? now.state?.rig ?? null : doc.rig; },
    getMesh: () => { const now = live(); return now ? meshData(now.mesh) : doc.mesh; },
    getBinding: () => {
      const now = live();
      if (!now) return doc.binding;
      if (!now.state) return null;
      const binding = readBinding(now.mesh, now.state);
      issued.add(binding);
      return binding;
    },
    getExtension: () => (live()?.extras ?? doc).extension,
    getSegments: () => (live()?.extras ?? doc).segments ?? null,
    getTracks: () => { const now = live(); return now ? [...now.state?.tracks.values() ?? []] : doc.tracks; },
    getLandmarks: () => (live()?.extras ?? doc).landmarks ?? {},
    getLockedBones: () => (live()?.extras ?? doc).lockedBones ?? [],
    getDoc() {
      return {
        rig: this.getRig(), mesh: this.getMesh(), binding: this.getBinding(), extension: this.getExtension(),
        tracks: this.getTracks(), landmarks: this.getLandmarks(), lockedBones: this.getLockedBones()
      };
    },
    setLandmarks: (landmarks) => setExtra('landmarks', landmarks ? structuredClone(landmarks) : {}),
    setLockedBones: (lockedBones) => setExtra('lockedBones', Array.isArray(lockedBones) ? [...lockedBones] : []),
    applyDoc: apply,
    setRig: (rigOrDoc, labelOrDoc) => {
      if (labelOrDoc && typeof labelOrDoc === 'object' && labelOrDoc.rig) apply(labelOrDoc);
      else if (rigOrDoc && typeof rigOrDoc === 'object' && rigOrDoc.rig) apply(rigOrDoc);
      else if (rigOrDoc && Array.isArray(rigOrDoc.bones)) apply({ rig: rigOrDoc });
    }
  };
}

// Spreading the host would freeze its viewport and lock getters at mount time.
const panelHost = (shared, root) => Object.defineProperties({}, {
  ...Object.getOwnPropertyDescriptors(shared), root: { value: root, enumerable: true }
});

export function bindGap5RigPanel(getViewport, onChanged) {
  const panel = document.getElementById('gap5-rig-panel');
  if (!panel) return null;
  const skelRoot = document.getElementById('gap5-rig-skeleton-root');
  const bindRoot = document.getElementById('gap5-rig-binding-root');
  const deformRoot = document.getElementById('gap5-rig-deform-root');

  const shared = buildHost(getViewport, onChanged, panel);
  activeCtx = shared;

  const disposers = [];
  if (skelRoot) {
    const h = registerSkeletonPanel(panelHost(shared, skelRoot));
    if (h?.dispose) disposers.push(h.dispose);
  }
  if (bindRoot) {
    const h = registerBindingPanel(panelHost(shared, bindRoot));
    if (h?.dispose) disposers.push(h.dispose);
  }
  if (deformRoot) {
    const h = registerDeformPanel(panelHost(shared, deformRoot));
    if (h?.dispose) disposers.push(h.dispose);
  }
  return {
    host: shared,
    dispose() { disposers.forEach((fn) => fn()); }
  };
}

/** Native editor/MCP path for authored rigs already present in the same scene.
 * Review/snapshot is owned by MCP access; this operation is synchronous and
 * commits only after source and target, map and all baked tracks validate. */
export function retargetViewportRig(viewport,args={}){
  const target=viewport?.selectedObject;
  if(!viewport?.modelRoot||viewport.componentMode!=='object'||viewport.animationPlaying)throw Error('Select a target rig in Object mode and pause animation.');
  const source=viewport.modelRoot.getObjectByProperty('uuid',args.sourceMeshId);
  if(!source||source===target)throw Error('Choose a different source rig in the current scene.');
  const sourceState=viewport.riggedMeshes.get(source),targetState=viewport.riggedMeshes.get(target);
  if(!targetState)throw Error('Target mesh requires an editable Sculta rig.');
  if(organization.get(target)?.locked||!visibleInScene(target)||!visibleInScene(source))throw Error('Use visible rigs and an unlocked target.');
  let sourceRig=sourceState?.rig,sourceTracks=[...(sourceState?.tracks?.values()??[])],sourceClip;
  if(args.clipIndex!==undefined||!sourceTracks.some(t=>t.keyframes.length>=2)){
    const index=args.clipIndex??viewport.importedClip??0;
    if(!Number.isSafeInteger(index)||index<0||!viewport.importedClips?.[index])throw Error('Source rig has no editable animation; choose a conventional imported clip.');
    const imported=extractImportedRetargetSource(viewport.modelRoot,source,viewport.importedClips[index],args);
    ({rig:sourceRig,tracks:sourceTracks,sourceClip}=imported);
  }
  if([...targetState.tracks.values()].some(t=>t.keyframes.length)&&!args.replace)throw Error('Target already has animation tracks. Explicitly enable replace to overwrite them.');
  const map=buildRetargetMap(sourceRig,targetState.rig,{overrides:args.overrides,scaleRatio:args.scaleRatio});
  if(!map.ok)throw Error(map.issues.map(i=>i.message).join(' '));
  const result=retargetClip(sourceRig,targetState.rig,sourceTracks,map.value,args);
  if(!result.ok)throw Error(result.issues.map(i=>i.message).join(' '));
  viewport.finishWeightPaint();
  const previous=targetState.tracks,wasEdited=viewport.hasEdits,time=viewport.animationCurrentTime;
  try{
    targetState.tracks=new Map(result.value.tracks.map(t=>[t.objectId,t]));
    viewport.hasEdits=true;viewport.seekAnimation(0);
  }catch(error){targetState.tracks=previous;viewport.hasEdits=wasEdited;try{viewport.seekAnimation(time);}catch{}throw error;}
  return {targetMeshId:target.uuid,sourceMeshId:source.uuid,duration:result.value.duration,frameCount:result.value.frameCount,
    ...(sourceClip?{sourceClip}:{}),mappedCount:map.value.mappings.length,unmappedSource:map.value.unmappedSource,unmappedTarget:map.value.unmappedTarget};
}

const UNRIGGED_TOOLS = new Set(['sculta_rig_autorig_humanoid', 'sculta_rig_autorig_creature', 'sculta_rig_edit_landmark']);

// Real meshes have tens of thousands of weights; send counts, not the raw buffers.
function trimResult(value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return value.length > 4096 ? { omitted: true, length: value.length } : Array.from(value, trimResult);
  }
  if (!value || typeof value !== 'object' || value instanceof Map || value instanceof Set) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, trimResult(item)]));
}

export function runGap5McpTool(name, args = {}) {
  const tool = ALL_GAP5_TOOLS.get(name);
  if (!tool) throw new Error(`Unknown Gap 5 tool: ${name}`);
  const ctx = activeCtx ?? buildHost(() => null, null, null);
  if(name==='sculta_rig_retarget')return retargetViewportRig(ctx.viewport,args);
  const now = ctx.getLive();
  if (ctx.viewport && !now?.state && !(now && UNRIGGED_TOOLS.has(name))) throw Error(NO_RIG);
  const result = tool.handler(ctx, args);
  return now ? trimResult(result) : result;
}
