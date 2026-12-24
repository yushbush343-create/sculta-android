// Coordinator-owned bridge mounting Gap 5 Rig panels and routing Gap 5 MCP tools.
// Keeps shared-file edits to app.mjs, index.html, and mcp-editor.mjs minimal.

import { createRig } from './rigging-core.mjs';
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

function buildHost(getViewport, onChanged, rootEl) {
  let doc = createStarterDoc();

  function syncFromViewport() {
    const vp = typeof getViewport === 'function' ? getViewport() : null;
    const mesh = vp?.selectedObject;
    const rigEntry = mesh && vp?.riggedMeshes?.get?.(mesh);
    if (!rigEntry?.bones?.length) return doc;
    // Keep internal doc in sync only if caller explicitly loads a viewport rig snapshot
    return doc;
  }

  const host = {
    root: rootEl,
    get viewport() { return typeof getViewport === 'function' ? getViewport() : null; },
    getRig: () => syncFromViewport().rig,
    getMesh: () => syncFromViewport().mesh,
    getBinding: () => syncFromViewport().binding,
    getExtension: () => syncFromViewport().extension,
    getTracks: () => syncFromViewport().tracks,
    getLandmarks: () => syncFromViewport().landmarks ?? {},
    getLockedBones: () => syncFromViewport().lockedBones ?? [],
    getDoc: () => syncFromViewport(),
    setLandmarks: (landmarks) => {
      doc = { ...doc, landmarks: landmarks ? structuredClone(landmarks) : {} };
    },
    setLockedBones: (lockedBones) => {
      doc = { ...doc, lockedBones: Array.isArray(lockedBones) ? [...lockedBones] : [] };
    },
    setRig: (rigOrDoc, labelOrDoc) => {
      if (labelOrDoc && typeof labelOrDoc === 'object' && labelOrDoc.rig) {
        doc = { ...doc, ...labelOrDoc };
      } else if (rigOrDoc && typeof rigOrDoc === 'object' && rigOrDoc.rig) {
        doc = { ...doc, ...rigOrDoc };
      } else if (rigOrDoc && Array.isArray(rigOrDoc.bones)) {
        doc = { ...doc, rig: rigOrDoc };
      }
      if (typeof onChanged === 'function') onChanged();
    }
  };
  return host;
}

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
    const h = registerSkeletonPanel({ ...shared, root: skelRoot });
    if (h?.dispose) disposers.push(h.dispose);
  }
  if (bindRoot) {
    const h = registerBindingPanel({ ...shared, root: bindRoot });
    if (h?.dispose) disposers.push(h.dispose);
  }
  if (deformRoot) {
    const h = registerDeformPanel({ ...shared, root: deformRoot });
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

export function runGap5McpTool(name, args = {}) {
  const tool = ALL_GAP5_TOOLS.get(name);
  if (!tool) throw new Error(`Unknown Gap 5 tool: ${name}`);
  const ctx = activeCtx ?? buildHost(() => null, null, null);
  if(name==='sculta_rig_retarget')return retargetViewportRig(ctx.viewport,args);
  return tool.handler(ctx, args);
}
