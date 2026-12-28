import {mountQuality} from './quality-panel.mjs';
import {encodeRadianceHDR,encodeAOV} from './production-render-formats.mjs';
import {mountRenderProduction} from './render-production-ui.mjs';
import {mountMediaSequence} from './media-sequence-ui.mjs';
import {createProductionMediaHost} from './production-media-host.mjs';
import {renderProduction,renderCapabilities,renderTiledHDR} from './render-production-host.mjs';
import {createProceduralRobloxPackage} from './pg-roblox.mjs';
import {instancesToGroup,disposeInstanceGroup,updateInstancePreview} from './pg-instance-preview.mjs';
import {splitForStudio} from './pg-export.mjs';
import {registry as pgRegistry} from './pg-registry.mjs';
import {normalizeGraph as normalizePg} from './pg-runtime.mjs';
import {legacyToGeometryGraph} from './pg-legacy.mjs';
import {mountPgEditor} from './pg-editor.mjs';
import {geometryToGroup,disposePgGroup} from './pg-host.mjs';
import {evaluateInWorker,disposePgWorker} from './pg-worker-client.mjs';
import {presets as pgPresets} from './pg-presets.mjs';
import {mountMotionEvents} from './asset-library-motion-events.mjs';
import {createAssetHost} from './asset-library-host.mjs';
import {mountAssetLibrary} from './asset-library-editor.mjs';
import {captureAssembly} from './asset-assembly.mjs';
import {MATERIAL_PRESETS} from './material-core.mjs';
import {mountGap19Panel} from './gap19-panel.mjs';
import {bindGap16Panel} from './gap16-panel.mjs';
import {validateImportAsync} from './gap15-import-async.mjs';
import {mountGap15CachePanel} from './gap15-cache-panel.mjs';
import {uniqueAssetName} from './gap1519-import-name.mjs';
import {SCULPT_BRUSH_LIBRARY} from './sculpt-brush-library.mjs';
import {deformDefaults} from './deform-modifiers.mjs';
import {CUSTOM_BRUSH_STORAGE,createCustomBrush,customBrushNameKey,decodeCustomBrushes,encodeCustomBrushes,addPortableBrush,encodePortableBrush} from './custom-sculpt-brush.mjs';
import {bindSurface} from './surface.mjs';
import {bindLibrary} from './library.mjs';
import {bindStarterModels} from './starter-models.mjs';
import {bindMakeTools} from './make-tools.mjs';
import {bindQuickMotion} from './quick-motion.mjs';
import {bindFlipbook,flipbookData,flipbookState,loadFlipbook} from './flipbook.mjs';
import {bindLandscape} from './landscape.mjs';
import {bindEffects,loadEffects,effectsFor} from './effects.mjs';
import { bindCustomRigPreview, refreshCustomRigPreview } from './custom-rig-preview.mjs';
import {binaryFbx} from './binary-fbx.mjs';
import {restoreStudio,renderOutput} from './render.mjs';
import {bindWardrobe,syncWardrobe} from "./wardrobe-editor.mjs";
import {bindClipGraph} from './clip-graph-editor.mjs';
import {installAnimationFile} from './animation-file.mjs';
import {installMotionStudio} from './motion-studio.mjs';
import {installProceduralPanel} from './procedural-editor.mjs';
import {installCinematic} from './cinematic-panel.mjs';
import {installNla} from './nla-editor.mjs';
import {bindMotion,refreshMotion} from "./motion-editor.mjs";
import {layersFor,sculptLayerName,MAX_SCULPT_LAYERS} from './sculpt-layers.mjs';
import {drawOutliner,organization,revealOutlinerSelection} from './outliner.mjs';
import {bindWorkspaces} from './workspaces.mjs';
import {bindPerformance} from './performance-panel.mjs';
import {mountFileScenePanel} from './gap18-archive-panel.mjs';
import {nextAction,hasUndoFloor} from './history.mjs';
import {preflight,verifyBytes} from './preflight.mjs';
import {bindRegions,renderRegions} from './region-panel.mjs';
import {levelsFor,MAX_LEVEL,levelTriangleLimit} from './multires.mjs';
import {bindRemeshPanel} from './remesh-panel.mjs';
import { loadSculta } from '../engine/sculta-edge.mjs';
import { base64ToBytes, bytesToBase64, extensionForFormat, mimeForFormat, safeFilename, sceneBytes as writeScene } from './core.mjs';
import {bindMcpEditor} from './mcp-editor.mjs';
import { createProject, parseProject, serializeProject, packProject, unpackProject, packageSize, FILE_LIMIT } from './project-core.mjs';
import { animationTimelineEnd, createAnimationTrack } from './animation-core.mjs';
import { bindOriginalCharacter } from './original-character-editor.mjs';
import { bindGap5RigPanel } from './gap5-rig-host.mjs';
import { bindGap7PhysicsPanel } from './gap7-physics-host.mjs';
import { bindAiPanel } from './ai-host.mjs';
import { bindVfxPanel, loadVfx, vfxAsset, vfxSheets, vfxReviewedEditor } from './vfx-host.mjs';

const DEFAULT_FLANGE = `units("mm")
flange = box(80, 40, 8)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(10, 20))
  | cut(cyl(3, 20), at=[(-28,-12,0), (-28,12,0), (28,-12,0), (28,12,0)])
`;
const EXAMPLES = {
  flange: DEFAULT_FLANGE,
  enclosure: `units("mm")
enclosure = box(70, 48, 32, z0=0)
  | bevel(vertical, 3, segs=3)
  | shell(2.5, open_top=true)
  | mat("anodized_teal", color=(0.18, 0.56, 0.60), metallic=0.7, roughness=0.35)
`,
  gear: `units("mm")
m = 2.0
z1 = 12
z2 = 24
center_distance = m * (z1 + z2) / 2
pinion = gear(z1, module=m, h=8, bore=3)
  | mat("steel", color=(0.62, 0.68, 0.76), metallic=0.9, roughness=0.25)
wheel = gear(z2, module=m, h=8, bore=4)
  | rot(0, 0, 7.5)
  | move(center_distance, 0, 0)
  | mat("brass", color=(0.82, 0.66, 0.28), metallic=0.88, roughness=0.28)
`
};

const el = (id) => document.getElementById(id);
const editor = el('code-editor');
const statusText = el('engine-status');
const statusDot = el('status-dot');
const previewState = el('preview-state');
const previewImage = el('preview-image');
const previewPlaceholder = el('preview-placeholder');
const viewportCanvas = el('viewport-canvas');
const sceneList = el('scene-list');
const sceneCount = el('scene-count');
const meshEditStatus = el('mesh-edit-status');
const meshEditHint = el('mesh-edit-hint');
const messageText = el('message-text');
const inspector = el('inspector');
const inspectorOutput = el('inspector-output');
const buildTime = el('build-time');
const toast = el('toast');

let engine = null;
let session = null;
let listMotionBones=null;
let viewport = null;
let productionHost=null,productionRender=null,productionSequence=null,pendingProductionMedia=null;
let pgEditor=null, pgDraft=null, pgPreview=null, pgHiddenRoot=null, pgHiddenVisibility=true;
function clearPgPreview(){
 if(pgPreview){if(pgPreview.userData.scultaProcedural?.instancePreview)disposeInstanceGroup(pgPreview);else disposePgGroup(pgPreview);pgPreview=null;}
 if(viewport)viewport.onProceduralFrame=null;
 if(pgHiddenRoot){pgHiddenRoot.visible=pgHiddenVisibility;pgHiddenRoot=null;}
}
let completeLibrary=null, assetHost=null, pendingAssetRelink=null, motionEventsPanel=null;
let viewportLoadError = null;
let previewUrl = null;
let toastTimer = null;
let currentRevision = 0;
let appBusy = false;
let pendingReset;
let assetDbPromise = null;
let activeProjectIdentity;
let carriedBrush=null,showCarriedBrush=()=>{},applyCarriedBrush=()=>{};

function openAssetStore() {
  if (assetDbPromise) return assetDbPromise;
  assetDbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('Local mesh storage is unavailable in this WebView.'));
    const request = indexedDB.open('sculta-mobile-assets', 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('checkpoints')) request.result.createObjectStore('checkpoints');
      if (!request.result.objectStoreNames.contains('meshes')) request.result.createObjectStore('meshes');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local mesh storage.'));
  });
  return assetDbPromise;
}

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Local mesh storage request failed.'));
  });
}

async function persistMesh(name, bytes, newOnly=false) {
  const db = await openAssetStore();
  const transaction = db.transaction('meshes', 'readwrite');
  const store=transaction.objectStore('meshes');
  const done=new Promise((resolve,reject)=>{
    transaction.oncomplete=resolve;
    transaction.onabort=()=>reject(transaction.error||Error('Mesh save was interrupted.'));
  });
  done.catch(()=>{});
  try {
    if(newOnly){
      // Recheck within the same write transaction, not just the earlier read.
      // IndexedDB keys are case-sensitive; file names are intentionally not.
      const keys=await idbRequest(store.getAllKeys());
      if(keys.some(key=>String(key).toLowerCase()===name.toLowerCase()))throw Error('Local resource conflict: '+name+'. Retry importing to choose a unique name.');
      store.add(bytes.slice().buffer,name);
    }else store.put(bytes.slice().buffer,name);
    await done;
  } catch(error){try{transaction.abort();}catch{}await done.catch(()=>{});throw error;}
}

async function restoreMeshes() {
  try {
    const db = await openAssetStore();
    // Keep at most one source payload in JS at a time. The WASM session still
    // owns its restored assets; this removes the second all-assets JS copy.
    const names=await idbRequest(db.transaction('meshes','readonly').objectStore('meshes').getAllKeys());
    let restored = 0;
    for (const name of names) {
      try {
        const value=await idbRequest(db.transaction('meshes','readonly').objectStore('meshes').get(name));
        if(!value)continue; // another tab may remove this source during startup
        session.insertAsset(String(name), new Uint8Array(value));
        restored += 1;
      } catch (error) {
        console.warn('Skipping a stored mesh that could not be restored:', error);
      }
    }
    return restored;
  } catch (error) {
    console.warn('Persistent mesh storage is unavailable:', error);
    return 0;
  }
}

const DRAFT_KEY = 'sculta.mobile.draft.v1';
try { editor.value = localStorage.getItem(DRAFT_KEY) ?? DEFAULT_FLANGE; } catch { editor.value = DEFAULT_FLANGE; }
updateLineCount();

function setStatus(state, label) {
  statusText.textContent = label;
  statusDot.className = `status-dot ${state}`;
}

function setBusy(busy) {
  appBusy = busy;
  editor.readOnly = busy;
  for (const id of ['run-button', 'undo-button', 'reset-button', 'import-button', 'export-button', 'inspect-button', 'spec-button', 'apply-transform', 'undo-edit-button', 'extrude-face-button', 'inset-face-button', 'bevel-edge-button', 'animation-keyframe', 'animation-play', 'animation-stop']) {
    el(id).disabled = busy || !session;
  }
  el('run-button').textContent = busy ? 'Building…' : '▶  Build';
  updateEditState(viewport?.describeEditState() || { mode: 'object', selectionCount: 0, canUndo: false });
  updateAnimationPanel();
}

function notify(message, isError = false) {
  messageText.textContent = message;
  toast.textContent = message;
  toast.className = `toast visible${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.className = 'toast'; }, 3200);
}

function updateLineCount() {
  const count = Math.max(1, editor.value.split('\n').length);
  el('line-count').textContent = `${count} ${count === 1 ? 'LINE' : 'LINES'}`;
}

function persistDraft() {
  try { localStorage.setItem(DRAFT_KEY, editor.value); } catch { /* Keep editing usable if storage is full. */ }
}

function setPreview(bytes) {
  viewportCanvas.hidden = true;
  const blob = new Blob([bytes], { type: 'image/png' });
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(blob);
  previewImage.src = previewUrl;
  previewImage.hidden = false;
  previewPlaceholder.hidden = true;
  previewState.textContent = 'RENDER CURRENT';
}

function updateSceneList(items) {
  sceneCount.textContent = `${items.length} ${items.length === 1 ? 'OBJECT' : 'OBJECTS'}`;
  sceneList.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'scene-empty';
    empty.textContent = 'Build a model to populate the scene.';
    sceneList.append(empty);
    return;
  }

  drawOutliner(viewport,sceneList,items);
}

function updateSelectedObject(selection) {
  revealOutlinerSelection(sceneList,selection?.id);
  el('collection').value=organization.get(viewport?.selectedObject)?.group??'';
  el('assign-group').disabled=!viewport?.selectedObject?.isMesh;
  for (const button of sceneList.querySelectorAll('.scene-item')) {
    button.classList.toggle('selected', Boolean(selection && button.dataset.objectId === selection.id));
  }
}
function renderSculptPanel() {
  if (!viewport || !el('sculpt-mode-toggle')) return;
  const mesh = viewport.selectedObject?.isMesh && !viewport.selectedObject.isSkinnedMesh;
  const hasModifiers = mesh && (viewport.modifierStacks.get(viewport.selectedObject.uuid) || []).length > 0;
  const canSculpt = Boolean(mesh && viewport.componentMode === 'object' && !hasModifiers);
  const active = Boolean(viewport.sculptMode);
  const restCopy=el('cage-rest-copy');
  restCopy.hidden=!viewport.selectedObject?.isSkinnedMesh;
  restCopy.disabled=restCopy.hidden||appBusy||active||viewport.componentMode!=='object';
  const layers=layersFor.get(viewport.selectedObject);
  const index=layers?.active??0;
  const item=layers?.items[index],opacity=item?.opacity??1,locked=!!item?.locked;
  const levelPreview=viewport.isCoarseLayerLevel();
  const busyLayer=appBusy || !active || !!viewport.sculptStroke || levelPreview;
  el('layer-index').replaceChildren(...(layers?layers.items.map((entry,i)=>new Option(sculptLayerName(entry,i),i)):[new Option('Base',0)]));
  el('layer-index').value=index;
  const layerCount=layers?.items.length??0,layerFull=layerCount>=MAX_SCULPT_LAYERS;
  el('layer-count').textContent=layerCount+' / '+MAX_SCULPT_LAYERS;
  const layerLevel=levelsFor.get(viewport.selectedObject);
  const lowerLevel=!!layerLevel&&layerLevel.active!==layerLevel.levels.length-1;
  el('layer-add').disabled=busyLayer||lowerLevel||layerFull;
  el('layer-opacity').value=opacity;
  el('layer-toggle').textContent=opacity?'Hide layer':'Show layer';
  for(const name of ['index','remove','opacity','toggle','bake','name','rename','lock','duplicate','merge','split-mask','earlier','later','mirror']) el('layer-'+name).disabled=busyLayer||!layers;
  for(const name of ['alpha','pressure','spacing','rotation']) el('sculpt-'+name).disabled=busyLayer;
  if(document.activeElement!==el('layer-name'))el('layer-name').value=item?sculptLayerName(item,index):'';
  el('layer-lock').textContent=locked?'Unlock layer':'Lock layer';
  el('layer-lock').setAttribute('aria-pressed',String(locked));
  if(locked)el('layer-remove').disabled=true;
  if(layerFull)el('layer-duplicate').disabled=el('layer-mirror').disabled=true;
  if(locked||layerFull||!viewport.selectedObject?.userData.scultaMask)el('layer-split-mask').disabled=true;
  if(!index||locked||layers?.items[index-1]?.locked)el('layer-merge').disabled=true;
  if(!index)el('layer-earlier').disabled=true;
  if(!layers||index>=layers.items.length-1)el('layer-later').disabled=true;
  if(layers?.items.some(entry=>entry.locked))el('layer-bake').disabled=true;
  el('layer-static-copy').disabled=appBusy||!viewport.canCopyVisibleSculpt();
  const canExportLayerShape=viewport.canExportSculptLayerShape(),canExportLayerFbx=viewport.canExportSculptLayerShape('fbx');
  el('layer-shape-scope').disabled=el('layer-shape-export').disabled=appBusy||!canExportLayerShape;
  el('layer-shape-fbx').disabled=appBusy||!canExportLayerFbx;
  el('layer-shape-fbx').title=canExportLayerShape&&!canExportLayerFbx?'Use GLB for textures on UV1 or later.':'';
  el('layer-hint').textContent=levelPreview?'Fine layers are unchanged by coarse sculpting. Return to the highest level to edit them.':lowerLevel?'Switch to the highest subdivision level to add layers.':locked?'Locked layer. Visibility and opacity still work.':opacity===1?'Sculpt at opacity 1. Bake keeps the visible shape and clears the layers.':'Set opacity to 1 or add a new layer to sculpt.';
  if(canExportLayerShape&&!canExportLayerFbx)el('layer-hint').textContent+=' Use GLB for textures on UV1 or later.';
  renderLevels(canSculpt);
  renderRegions(viewport,appBusy || !active);
  el('remesh-open').disabled = appBusy || !canSculpt || Boolean(viewport.sculptStroke) || levelsFor.has(viewport.selectedObject);
  const lastEdit = viewport.editHistory.at(-1);
  el('remesh-undo').disabled = appBusy || Boolean(viewport.sculptStroke) || lastEdit?.kind !== 'remesh' || levelsFor.has(lastEdit.output);
  el('sculpt-mode-toggle').disabled = appBusy || (!canSculpt && !active);
  el('sculpt-mode-toggle').textContent = active ? 'Exit Sculpt Mode' : 'Enter Sculpt Mode';
  el('sculpt-status').textContent = levelPreview&&active ? 'COARSE SCULPT' : active ? 'SCULPT ACTIVE' : canSculpt ? 'READY' : hasModifiers ? 'APPLY MODIFIERS FIRST' : 'SELECT A MESH';
  for (const controlId of ['sculpt-preset', 'sculpt-radius', 'sculpt-strength', 'sculpt-falloff', 'sculpt-brush', 'sculpt-symmetry-x', 'sculpt-symmetry-y', 'sculpt-symmetry-z', 'sculpt-mode', 'sculpt-mask-invert', 'sculpt-mask-clear']) el(controlId).disabled = appBusy || !active;
  el('sculpt-undo').disabled = appBusy || !viewport.sculptUndoHistory.length;
  el('sculpt-redo').disabled = appBusy || !viewport.sculptRedoHistory.length;
  el('sculpt-adaptive').disabled=appBusy||!active||!viewport.adaptiveAnchor||!!viewport.sculptStroke||!!viewport.adaptiveJob||
    viewport.sculptSettings.mode!=='sculpt';
  el('sculpt-adaptive-cancel').disabled=!viewport.adaptiveJob;
  el('sculpt-adaptive-detail').disabled=appBusy||!active||!!viewport.adaptiveJob;
  el('sculpt-adaptive-auto').disabled=appBusy||!active||viewport.sculptSettings.mode!=='sculpt';
  el('sculpt-cancel').disabled = appBusy || !viewport.sculptStroke;
  el('sculpt-hint').textContent = levelPreview&&active ? 'Coarse brush edits preserve fine detail. Masks apply only at the current level.' : active && viewport.sculptSettings.mode !== 'sculpt' && ['box','lasso'].includes(viewport.maskShape)
    ? 'Drag to select through the mesh. Enabled symmetry axes mirror the selection. A second finger cancels it.'
    : active
    ? (viewport.sculptSettings.mode === 'sculpt' ? 'Choose a brush and optional mirror axes. Drag on the surface to sculpt.' : 'Paint red to protect surface regions; switch to Mask Erase to remove protection. Masked regions resist sculpt deformation.') + ' Two fingers navigate the camera.'
    : hasModifiers ? 'Apply or remove this mesh modifier stack before sculpting.'
      : 'Select a mesh in Object mode, then enter Sculpt Mode. Sculpt history is separate from object/edit history.';
}

function renderModifierStack() {
  const list = el('modifier-stack-list');
  if (!list || !viewport) return;
  const stack = viewport.selectedModifierStack();
  el('modifier-count').textContent = `${stack.length} MODIFIER${stack.length === 1 ? '' : 'S'}`;
  el('add-bevel-modifier').disabled = appBusy || viewport.selectedObject?.isSkinnedMesh || !viewport.selectedObject?.isMesh || viewport.componentMode !== 'object';
  el('add-mirror-modifier').disabled = appBusy || viewport.selectedObject?.isSkinnedMesh || !viewport.selectedObject?.isMesh || viewport.componentMode !== 'object';
  el('apply-modifiers').disabled = appBusy || !stack.length;
  const picker=el('mod-target'), prior=picker.value;
  const targets=viewport.sceneItems.filter(item=>item.type==='Mesh' && item.id!==viewport.selectedObject?.uuid);
  picker.replaceChildren(...(targets.length?targets.map((item,i)=>new Option((i+1)+' · '+item.name,item.id)):[new Option('No other mesh','')]));
  if(targets.some(t=>t.id===prior)) picker.value=prior;
  for(const button of document.querySelectorAll('[data-add-mod]'))
    button.disabled=el('add-mirror-modifier').disabled || (!targets.length && ['boolean','shrinkwrap'].includes(button.dataset.addMod));
  const triangles=viewport.selectedObject?.geometry?.index?.count/3;
  el('mod-triangles').textContent=triangles?triangles+' triangles':'';
  list.replaceChildren();
  if (!stack.length) {
    const empty = document.createElement('p');
    empty.className = 'scene-empty';
    empty.textContent = viewport.selectedObject?.isSkinnedMesh ? 'Skin weights require fixed topology.' : viewport.selectedObject?.isMesh ? 'Choose a modifier to preview it.' : 'Select a mesh in Object mode to add modifiers.';
    list.append(empty);
    return;
  }
  for (const modifier of stack) {
    const card = document.createElement('div');
    card.className = 'modifier-card';
    card.dataset.modifierId = modifier.id;
    const head = document.createElement('div');
    head.className = 'modifier-card-head';
    const name = document.createElement('strong');
    name.textContent = modifier.type.toUpperCase()+(modifier.target?' · '+modifier.target.name:'');
    const actions = document.createElement('div');
    actions.className = 'modifier-card-actions';
    for (const [action, label] of [['toggle', modifier.enabled ? 'On' : 'Off'], ['up', '↑'], ['down', '↓'], ['remove', '×']]) {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.modifierAction = action; button.textContent = label;
      actions.append(button);
    }
    head.append(name, actions); card.append(head);
    if(modifier.target){
      const refresh=document.createElement('button');
      refresh.dataset.modifierAction='refresh';
      refresh.textContent='Recapture selected target mesh';
      const link=document.createElement('button');
      link.dataset.modifierAction='link';
      link.textContent=modifier.live?'Freeze target':'Follow target transforms';
      card.append(refresh,link);
    }
    const addField = (labelText, prop, value, type = 'number', options = null) => {
      const label = document.createElement('label');
      label.append(document.createTextNode(labelText));
      const input = document.createElement(type === 'select' ? 'select' : 'input');
      if (type === 'select') {
        for (const optionValue of options) {
          const option = document.createElement('option'); option.value = optionValue; option.textContent = optionValue==='add'?'UNION':optionValue.toUpperCase(); input.append(option);
        }
      } else if (type === 'checkbox') input.type = 'checkbox';
      else { input.type = 'number'; input.step = '0.01'; input.min = '0'; }
      if(['offset','angle','amount'].includes(prop)) input.removeAttribute('min');
      if(['levels','iterations','count','seed','angle','sharp'].includes(prop)) input.step='1';
      input.dataset.modifierProp = prop;
      if (type === 'checkbox') input.checked = Boolean(value); else input.value = String(value);
      label.append(input); card.append(label);
    };
    if (modifier.type === 'bevel') {
      addField('Width', 'width', modifier.width);
      addField('Angle °', 'angle', modifier.angle);
      addField('Segments', 'segments', modifier.segments);
    } else if(modifier.type==='mirror') {
      addField('Axis', 'axis', modifier.axis, 'select', ['x','y','z']);
      addField('Merge seam', 'merge', modifier.merge, 'checkbox');
      addField('Merge tolerance', 'mergeThreshold', modifier.mergeThreshold);
    } else {
      const fields={subdivision:['levels'],solidify:['thickness'],array:['axis','count','offset'],
        smooth:['strength','iterations'],shrinkwrap:['strength'],decimate:['ratio'],boolean:['operation'],
        ...Object.fromEntries(Object.entries(deformDefaults).map(([type,values])=>[type,Object.keys(values)]))};
      for(const field of fields[modifier.type]) {
        const choices={axis:['x','y','z'],operation:['subtract','add','intersect']}[field];
        addField(field[0].toUpperCase()+field.slice(1),field,modifier[field],choices?'select':'number',choices);
      }
    }
    list.append(card);
  }
}


function renderMaterialPanel() {
  const selected = Boolean(viewport?.selectedObject?.isMesh && viewport.componentMode === 'object');
  const settings = selected ? viewport.describeMaterial() : null;
  const ids = ['material-preset', 'material-color', 'material-metalness', 'material-roughness', 'material-opacity', 'material-emissive', 'material-emissive-intensity', 'material-texture-button', 'material-clear-texture'];
  for (const id of ids) el(id).disabled = appBusy || !selected;
  const traceMat=selected&&!Array.isArray(viewport.selectedObject.material)?viewport.selectedObject.material:null;
  el('trace-apply').disabled=appBusy||!traceMat;el('trace-clear').disabled=appBusy||!traceMat;
  if(traceMat){const t=traceMat.userData?.pathtraceMaterial??{};for(const [id,v] of Object.entries({'trace-transmission':t.transmission??traceMat.transmission??0,'trace-ior':t.ior??traceMat.ior??1.5,'trace-roughness':t.roughness??traceMat.roughness??.65,'trace-sss':t.subsurface??0,'trace-radius':t.subsurfaceRadius??.05,'trace-abs-r':t.absorption?.[0]??0,'trace-abs-g':t.absorption?.[1]??0,'trace-abs-b':t.absorption?.[2]??0}))if(document.activeElement!==el(id))el(id).value=String(v);}
  el('material-state').textContent = selected ? 'EDITING SELECTED MESH' : 'NO MESH SELECTED';
  if (!settings) {
    el('material-texture-name').textContent = 'No image texture';
    return;
  }
  el('material-preset').value = '';
  el('material-color').value = settings.color;
  el('material-metalness').value = String(settings.metalness);
  el('material-roughness').value = String(settings.roughness);
  el('material-opacity').value = String(settings.opacity);
  el('material-emissive').value = settings.emissive;
  el('material-emissive-intensity').value = String(settings.emissiveIntensity);
  el('material-metalness-value').textContent = settings.metalness.toFixed(2);
  el('material-roughness-value').textContent = settings.roughness.toFixed(2);
  el('material-opacity-value').textContent = settings.opacity.toFixed(2);
  const material=viewport.selectedObject.material;
  const texture=(Array.isArray(material)?material[0]:material)?.[el('material-slot').value];
  el('material-clear-texture').disabled = appBusy || !selected || !texture;
  el('material-texture-name').textContent = texture ? (texture.name || 'Image texture applied') : 'No image texture';
}

function updateEditState(state) {
  if (!meshEditStatus || !meshEditHint) return;
  const mode = state?.mode || 'object';
  const count = Number(state?.selectionCount || 0);
  meshEditStatus.textContent = count
    ? `${mode[0].toUpperCase() + mode.slice(1)} · ${count} selected`
    : `${mode[0].toUpperCase() + mode.slice(1)} mode`;
  for (const button of document.querySelectorAll('[data-component-mode]')) {
    button.classList.toggle('active', button.dataset.componentMode === mode);
  }
  el('apply-transform').disabled = appBusy || !session || count === 0;
  updateHistoryButtons();
  el('undo-edit-button').disabled = appBusy || !session || !state?.canUndo;
  for (const button of document.querySelectorAll('[data-component-mode]')) {
    button.disabled = appBusy || !session || (button.dataset.componentMode!=='object' && !!viewport?.selectedObject?.isSkinnedMesh);
  }
  const canEditFaces = Boolean(!appBusy && session && mode === 'face' && count > 0);
  el('extrude-face-button').disabled = !canEditFaces;
  el('inset-face-button').disabled = !canEditFaces;
  el('bevel-edge-button').disabled = appBusy || !session || mode !== 'edge' || count === 0;
  renderModifierStack();
  renderMaterialPanel();
  renderSculptPanel();
  meshEditHint.textContent = state?.hasEdits
    ? 'Mesh changed in the live viewport. Export as GLB to preserve these edits; rebuild to return to the script version.'
    : mode === 'object'
      ? 'Tap a part or choose it in the hierarchy. Move, rotate, or scale the whole object.'
      : mode === 'face'
        ? 'Tap a triangle to select it. Use Extrude or Inset for real mesh geometry changes; use Multi-select or Shift.'
        : `Tap the model to select ${mode}s. Use Multi-select or Shift to add or remove components.`;
}

function renderRigPanel() {
  syncWardrobe(viewport); listMotionBones?.();
  if (!viewport) return;
  const state = viewport.describeRig();
  const canRig = Boolean(viewport.selectedObject?.isMesh && !viewport.selectedObject.isSkinnedMesh && viewport.componentMode === 'object');
  el('rig-auto').disabled = appBusy || !canRig;
  refreshCustomRigPreview(viewport.selectedObject, canRig && !appBusy);
  el('rig-bone').disabled = appBusy || !state.isRigged;
  el('rig-keyframe').disabled = appBusy || !state.isRigged;
  el('rig-apply-rotation').disabled = appBusy || !state.isRigged;
  el('rigging-status').textContent = state.isRigged ? `${state.bones.length} BONES · ${state.activeBoneId}`.toUpperCase() : 'NO RIG';
  const selected = state.activeBoneId || '';
  const current = el('rig-bone').value;
  el('rig-bone').replaceChildren(...(state.isRigged
    ? state.bones.map(bone=>new Option(bone.name,bone.id))
    : [new Option('No bones','')]));
  if(state.isRigged) el('rig-bone').value=selected;
  refreshCharacter(viewport);
  motionEventsPanel?.refresh();
}

let listedClips, listedReleased, cinematic, refreshNla;
el('imported-clip').onchange = event => {
  try { viewport.selectImportedClip(Number(event.target.value)); }
  catch (error) { notify(error.message, true); }
};

function updateAnimationPanel(state = viewport?.describeAnimation()) {
  refreshMotion();
  el('clip-graph')?.refreshGraph?.();
  el('animation-file')?.refresh?.();
  cinematic?.refresh();
  refreshNla?.(state);
  syncFace(viewport);
  if (!state || !el('animation-time')) return;
  const picker = el('imported-clip');
  const clips = viewport?.importedClips;
  const released = clips?.length > 0 && viewport.importedClip === clips.length;
  if (clips !== listedClips || released !== listedReleased) {
    listedClips = clips;
    listedReleased = released;
    picker.parentElement.hidden = !clips?.length;
    // Clips that travel say how fast, so a game can move the character without sliding feet.
    picker.replaceChildren(...(clips || []).map((clip, index) =>
      new Option(`${index + 1}. ${clip.name || 'Untitled'} · ${clip.duration.toFixed(2)}s${clip.userData.speed > 0 ? ` · WalkSpeed ${(clip.userData.speed / stud).toFixed(1)}` : ''}`, index)));
    // A key bake let go of the baked clip that was pausing authored keys.
    if (released) picker.add(new Option('Authored keys (no baked clip)', clips.length));
  }
  picker.disabled = appBusy || picker.options.length < 2;
  if (clips?.length && picker.selectedIndex !== viewport.importedClip) picker.selectedIndex = viewport.importedClip;
  const duration = animationTimelineEnd(state.duration || 0);
  el('animation-time').max = String(duration);
  el('animation-time').value = String(Math.min(state.currentTime || 0, duration));
  el('animation-time-readout').textContent = (state.currentTime || 0).toFixed(2) + 's / ' + (state.duration || 0).toFixed(2) + 's';
  el('animation-keyframe-count').textContent = (state.selectedKeyframeCount || 0) + ' KEYFRAMES ON SELECTED OBJECT';
  el('animation-play').disabled = appBusy || !state.canPlay || Boolean(state.clothPreparing);
  el('animation-stop').disabled = appBusy || !(state.playing || state.clothPreparing);
  el('animation-keyframe').disabled = appBusy || !viewport?.selectedObject || viewport.componentMode !== 'object';
  el('animation-time').disabled = appBusy || !state.keyframeCount;
  const playbackStatus = state.clothPreparing ? `PREPARING CLOTH ${Math.round((state.clothProgress || 0) * 100)}%` : state.playing ? 'PLAYING' : state.canPlay ? 'READY' : 'ADD TWO KEYFRAMES';
  if (el('animation-status').textContent !== playbackStatus) el('animation-status').textContent = playbackStatus;
  renderRigPanel();
}

async function ensureViewport() {
  if (viewport) return viewport;
  if (viewportLoadError) return null;
  try {
    const { ScultaViewport } = await import('./viewport.mjs');
    viewport = new ScultaViewport({
      container: el('viewport'),
      canvas: viewportCanvas,
      onSceneChange: updateSceneList,
      onSelectionChange: (selection) => { document.body.classList.toggle('has-selection',Boolean(selection)); updateSelectedObject(selection); renderModifierStack(); renderMaterialPanel(); renderSculptPanel(); renderRigPanel(); updateAnimationPanel(viewport?.describeAnimation()); },
      onEditChange: updateEditState,
      onAnimationChange: updateAnimationPanel
    });
    bindPerformance(viewport);
    mountFileScenePanel(viewport,{container:document.querySelector('.preview-panel'),notify,busy:()=>appBusy,setBusy,protect:protectScene});
    bindWorkspaces(viewport,notify);
    viewport.onLevelChange = scheduleCheckpoint;
    viewport.onLayerWarning=message=>notify(message,true);
    viewport.onHistoryChange = updateHistoryButtons;
    viewport.onAdaptiveStrokeReady = maybeAutoRefine;
    applyCarriedBrush();
    return viewport;
  } catch (error) {
    viewportLoadError = error;
    viewportCanvas.hidden = true;
    console.warn('Interactive viewport unavailable; using the static renderer:', error);
    return null;
  }
}

function clearPreview() {
  pgEditor?.cancel();clearPgPreview();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  previewImage.removeAttribute('src');
  previewImage.hidden = true;
  viewport?.clearModel();
  viewportCanvas.hidden = !viewport;
  previewPlaceholder.hidden = false;
  previewState.textContent = 'AWAITING BUILD';
  buildTime.textContent = 'No build yet';
}

async function renderCurrent(sceneBytes,animation) {
  clearPgPreview();
  const activeViewport = await ensureViewport();
  if (activeViewport) {
    try {
      const glb = sceneBytes ?? session.exportSceneBytes('glb');
      await activeViewport.setModel(glb, { imported: !!sceneBytes,animation });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      previewImage.removeAttribute('src');
      previewImage.hidden = true;
      previewPlaceholder.hidden = true;
      viewportCanvas.hidden = false;
      previewState.textContent = 'LIVE VIEWPORT';
      return;
    } catch (error) {
      if (sceneBytes) throw error;
      console.warn('Could not load the scene into the interactive viewport:', error);
      activeViewport.clearModel();
    }
  }

  if (sceneBytes) throw Error('GLB scenes require the interactive viewport.');
  const png = session.exportScenePngBytes(720, 'quad');
  if (typeof session.markRendered === 'function') session.markRendered();
  setPreview(png);
  previewState.textContent = 'STATIC PREVIEW';
}

async function evaluateScene(code) {
  // A standalone GLB can contain overlapping parts, skins and motion.
  // Compound scripts still use the strict solid engine.
  const scene = /^\w+\s*=\s*load\s*\(\s*"([\w.-]+\.glb)"\s*\)\s*;?$/i.exec(code);
  let result;
  if (scene) {
    const db = await openAssetStore();
    const data = await idbRequest(db.transaction('meshes').objectStore('meshes').get(scene[1]));
    if (!data) throw Error('Import ' + scene[1] + ' again before building.');
    await renderCurrent(new Uint8Array(data));
    session.tx('reset');
    result = { text: 'GLB scene · ' + scene[1] };
  } else {
    try { result = session.eval(code, { strict: true }); }
    catch (error) {
      if (!(error instanceof WebAssembly.RuntimeError || error instanceof RangeError)) throw error;
      // A crashed WASM instance fails every later call, so replace it before the next build.
      await loadEngine();
      throw Error('This script was too heavy for the engine. The engine restarted. Use fewer parts, then build again.');
    }
    await renderCurrent();
  }
  return {result,scene};
}

async function buildModel() {
  if (!session) return;
  const code = editor.value.trim();
  if (!code) return notify('Add a Sculta-Pipe script before building.', true);
  setBusy(true);
  const start = performance.now();
  previewState.textContent = 'BUILDING…';
  try {
    await protectScene();
    const {result,scene}=await evaluateScene(code);
    if (el('preflight').open) checkExport();
    currentRevision += 1;
    buildTime.textContent = `${(performance.now() - start).toFixed(1)} ms · REV ${currentRevision}`;
    previewState.textContent = 'BUILD SUCCESS';
    const loaded = viewport?.importedClips?.length ? 'GLB loaded. Find imported clips in the animation timeline.' : 'GLB scene loaded.';
    notify(scene ? loaded : 'Model built and rendered on this device.');
    inspectorOutput.textContent = result.text || JSON.stringify(result, null, 2);
  } catch (error) {
    if (!viewport?.modelRoot) clearPreview();
    previewState.textContent = 'BUILD FAILED';
    notify(error instanceof Error ? error.message : String(error), true);
    inspectorOutput.textContent = error instanceof Error ? error.stack || error.message : String(error);
  } finally {
    setBusy(false);
  }
}

function updateHistoryButtons() {
  const redo = viewport && nextAction(viewport,'redo');
  el('redo-button').disabled = appBusy || !redo;
  el('redo-button').title = redo ? 'Redo ' + redo.scope : 'No edit to redo';
}

async function changeHistory(direction) {
  if (!session || appBusy) throw Error('Wait for the engine to be ready.');
  let scope = viewport?.stepHistory(direction);
  if (!scope) {
    if (direction==='redo') throw Error('No viewport edit to redo.');
    if (viewport && hasUndoFloor(viewport)) throw Error('Undo limit reached. Earlier edits are no longer in history.');
    if (viewport && nextAction(viewport,'redo')) throw Error('No earlier viewport edit. Redo is still available.');
    if (viewport?.hasEdits || viewport?.organizationChanged || viewport?.paint || viewport?.retopo || viewport?.weights) {
      throw Error('No earlier reversible edit. Save before rebuilding the script.');
    }
    session.tx('undo');
    await renderCurrent();
    scope='script';
  }
  currentRevision++;
  updateHistoryButtons();
  renderSculptPanel();
  const verb = direction==='undo' ? 'Undid' : 'Redid';
  notify(verb+' '+scope+' edit.');
  return {success:true,revision:currentRevision,scope};
}

async function resetModel() {
  if (!session || appBusy) return;
  setBusy(true);
  try {
    await protectScene();
    session.tx('reset');
    carriedBrush=null;showCarriedBrush();activeProjectIdentity=undefined;
    editor.value = '';
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* Reset still succeeds without storage. */ }
    updateLineCount();
    clearPreview();
    productionHost?.restoreProject();productionRender?.setSettings?.({});productionSequence?.refresh();
    pgDraft=null;pgEditor?.loadGraph(pgPresets[0].graph);
    currentRevision += 1;
    inspector.hidden = true;
    notify('Scene reset. Your script editor is clear.');
  } catch (error) {
    notify(error.message || String(error), true);
  } finally {
    setBusy(false);
  }
}

function showInspector() {
  if (!session) return;
  try {
    const report = mcpContext.inspect();
    inspectorOutput.textContent = [
      report.source === 'viewport' ? 'LIVE VIEWPORT' : 'SCRIPT ENGINE',
      report.observation, '', report.source === 'viewport' ? 'GLB CHECKS' : 'CRAFTSMANSHIP LINT',
      report.craftsmanshipLint
    ].join('\n');
    inspector.hidden = false;
  } catch (error) {
    inspectorOutput.textContent = error.message || String(error);
    inspector.hidden = false;
  }
}

const sceneHasWork=()=>!!viewport?.modelRoot && !!(viewport.hasEdits || viewport.organizationChanged || viewport.riggedMeshes.size || viewport.allAnimationTracks().some(t=>t.keyframes.length));
const confirmReplace=action=>!(sceneHasWork() || (editor.value.trim() && editor.value!==DEFAULT_FLANGE)) ||
  window.confirm(action+'\nThis replaces the current scene and script. Work you have not saved as a project will be lost. Continue?');
let mcpCalls=0; // MCP keeps its own rollback backup, so an empty script must not block its edits.
async function protectScene(interactive=true) {
  const root=viewport?.modelRoot;
  if (!root) return;
  if(viewport.fileScenePage){if(viewport.hasEdits||viewport.organizationChanged)throw Error('Commit the open archive page before replacing the scene.');return;}
  if (viewport.sculptStroke || viewport.paint?.drawing || viewport.weights?.drawing)
    throw Error('Finish the stroke first.');
  if (!sceneHasWork()) return;
  const selected=viewport.selectedObject;
  try {
    await snapshotProject(true,true,mcpCalls>0);
  } catch(error) {
    if (root!==viewport?.modelRoot || !interactive) throw error;
    if (!window.confirm(error.message+'\nThe current scene cannot be saved as a project. Continue and risk losing edits?'))
      throw Error('Cancelled. Current scene kept.');
  }
  if(root!==viewport?.modelRoot || selected!==viewport.selectedObject) throw Error('Scene changed. Try again.');
}

async function projectFile(allowBlank=false) {
  const {project,packageBytes}=await snapshotProject(false,false,allowBlank);
  const bytes=packageBytes ?? new TextEncoder().encode(serializeProject(project));
  if(bytes.length>FILE_LIMIT) throw Error('Project exceeds 25 MiB.');
  return bytes;
}

async function snapshotProject(checkpoint = false, measureOnly = false, allowBlank = false) {
  if(viewport?.fileScenePage)throw Error('Archive page only. Commit and restore the full archive before saving a project.');
  if(viewport?.sculptStroke) throw Error('Finish the stroke before saving.');
  const root = viewport?.modelRoot, sculptBrush=carriedBrush;
  const draft = root ? viewport.captureStripDraft() : null;
  // Scene preview is never a project object. Temporarily restore authored visibility
  // while capturing the real model root; preview cleanup may run while export awaits.
  if(root===pgHiddenRoot&&root) root.visible=pgHiddenVisibility;
  // Before the GLB: this assigns mesh animation IDs that the scene extras must carry for the rigs to reopen.
  const animation = viewport?.exportAnimationState() || { tracks: [], currentTime: 0 };
  let scene;
  const resumePhysics=gap7Physics?.host?.park?.();
  try{scene=root?await viewport.exportEditedGlb({project:true,stripSources:draft.clips}):null;}
  finally{resumePhysics?.();if(root&&root===pgHiddenRoot)root.visible=false;}
  if (root !== viewport?.modelRoot) throw Error('Scene changed while saving. Retry.');
  const packed = scene && (checkpoint || scene.length > 12 * 1024 * 1024);
  const sceneSnapshot = scene && !packed ? {format:'glb',data:bytesToBase64(scene)} : null;
  const project = createProject({
    name: el('project-name').value || 'Untitled Project',
    script: allowBlank && !editor.value.trim() ? '# empty' : editor.value,
    sceneSnapshot,
    animationTracks: scene ? animation.tracks : [],
    workspace: scene ? {
      effects:effectsFor(viewport.modelRoot), vfx:vfxAsset(), vfxSheets:vfxSheets(), flipbook:flipbookData(), render:viewport.studio.options, mode:el('workspace').value, position: viewport.camera.position.toArray(), target: viewport.controls.target.toArray(), ...cinematic.savedView()
    } : undefined,
    importedClip: scene ? viewport.importedClip : 0,
    graphDraft: scene ? viewport.graphDraft : null,
    procedural: scene ? viewport.procedural : null,
    cinematic: scene ? viewport.cinematic : null,
    stripDraft: draft?.metadata,
    nlaDraft: scene ? viewport.nlaDraft : null,
    sculptBrush, proceduralGraph:pgDraft,
    // A dropped model is a preview tied to live parts, so it is not saved.
    ...(gap7Physics?.host?.getScene?.() && !gap7Physics.host.hasModel ? { physicsScene: gap7Physics.host.getScene() } : {}),
    production:productionHost?.getProject(),
    animationTime: scene ? animation.currentTime : 0,
    rigs: scene ? animation.rigs : []
  }, {id:activeProjectIdentity});
  if(!measureOnly) activeProjectIdentity=project.id;
  if (measureOnly) return packageSize(project,scene?.length??0);
  return {project, packageBytes: packed ? packProject(project, scene) : null};
}

async function openProject(project, bytes) {
  await protectScene();
  pgEditor?.cancel();clearPgPreview();
  if (bytes || project.sceneSnapshot) {
    const activeViewport = await ensureViewport();
    if (!activeViewport) throw new Error('The interactive viewport is unavailable; this project scene cannot be restored on this device.');
    await activeViewport.setModel(bytes ?? base64ToBytes(project.sceneSnapshot.data), { project: true, importedClip: project.importedClip, animation: project });
    previewPlaceholder.hidden = true;
    previewImage.hidden = true;
    previewState.textContent = 'LIVE VIEWPORT';
    const restoredTracks = activeViewport.allAnimationTracks().filter(track => track.keyframes.length).length;
    loadEffects(activeViewport.modelRoot,project.workspace?.effects);
    await loadVfx(project.workspace?.vfx, project.workspace?.vfxSheets);
    loadFlipbook(project.workspace?.flipbook);
    restoreStudio(activeViewport,project.workspace?.render);
    if (project.workspace) {
      el('workspace').value=project.workspace.mode || 'all';
      el('workspace').dispatchEvent(new Event('change'));
      activeViewport.camera.position.fromArray(project.workspace.position);
      activeViewport.controls.target.fromArray(project.workspace.target);
      activeViewport.controls.update();
    }
    notify(`Opened project: ${project.name}. Scene, materials, and rigging restored; ${restoredTracks} animation track(s) loaded.`);
  } else {
    clearPreview();
    notify(project.proceduralGraph?`Opened procedural graph: ${project.name}. Preview or bake the graph.`:`Opened script-only project: ${project.name}. Tap Build to recreate its scene.`);
  }
  productionHost?.restoreProject(project.production);productionRender?.setSettings?.(project.production?.render??{});productionSequence?.refresh();
  pgDraft=project.proceduralGraph??null;pgEditor?.loadGraph(pgDraft??pgPresets[0].graph);
  activeProjectIdentity=project.id;
  carriedBrush=project.sculptBrush??null;showCarriedBrush();applyCarriedBrush();
  if (project.physicsScene) {
    if (typeof gap7Physics?.host?.loadScene === 'function') gap7Physics.host.loadScene(project.physicsScene);
    else gap7Physics?.host?.setScene?.(project.physicsScene);
  } else {
    try { gap7Physics?.host?.reset?.(); } catch {}
  }
  editor.value = project.script;
  el('project-name').value = project.name;
  updateLineCount();
  persistDraft();
}

function checkExport(show=true) {
  const format=el('export-format').value;
  const clip=el('studio-clip');
  const studio=format==='roblox';
  const binary=format==='binaryfbx';
  el('studio-clip-row').hidden=!studio&&!binary;
  el('face-bones-row').hidden=!studio&&!binary||!viewport?.facesForBones().length;
  el('binary-options').hidden=!binary;
  el('preflight').open=show;
  const out=el('export-report');
  if(format==='scultaproject') {
    out.textContent='Tap Check current scene to measure the project file.';
    return;
  }
  if(format==='quadobj'){
    out.textContent='Selected static quad mesh only. Exports one UV map; materials, rigs and animations are not included.';
    return;
  }
  if(!['glb','fbx','binaryfbx','roblox'].includes(format)) {
    const lost={step:'Millimeters. Keeps solids and colors; textures, rigs and animations are not included.',
      '3mf':'Millimeters. Keeps shapes and object names; colors, textures, rigs and animations are not included.',
      stl:'Triangles only, no unit in the file: numbers are millimeters, so scale by 0.001 in an app that uses meters. Object names, colors, textures, rigs and animations are not included.',
      obj:'Triangles and object names, no unit in the file: numbers are millimeters, so scale by 0.001 in an app that uses meters. Colors, textures, rigs and animations are not included.',
      svg:'Flat blueprint drawing, not a 3D model.'}[format];
    out.textContent=lost&&viewport?.hasEdits?'Export blocked\n'+SCRIPT_ONLY:lost??'Scene checks cover 3D model formats.';
    if(lost&&show)el('preflight').open=true;
    return;
  }
  const report=preflight(viewport,format,(studio||binary)?clip.value:'',!el('face-bones-row').hidden&&el('face-bones').checked);
  const previous=clip.value;
  clip.replaceChildren(new Option('All clips',''),...(report.animations||[]).map(a=>new Option(a.name,a.name)));
  if([...clip.options].some(o=>o.value===previous)) clip.value=previous;
  // Studio takes one clip. With ready-made clips only, that is the one on screen; clips made by hand are for the user to choose from.
  const open=viewport?.importedClips?.[viewport.importedClip]?.name;
  if(studio&&!clip.value&&open&&report.animations.length>1&&report.animations.length===viewport.importedClips.length){clip.value=open;return checkExport(show);}
  out.textContent=[report.errors.length?'Export blocked':'No blocking errors',
    ...report.errors,...report.rows,...report.warnings.map(w=>'Note · '+w)].join('\n');
  if(report.errors.length) el('preflight').open=true;
  return report;
}
el('check-export').onclick=async()=>{
  if(el('export-format').value!=='scultaproject') return checkExport();
  const out=el('export-report');
  el('check-export').disabled=true;
  out.textContent='Measuring project…';
  try {
    const bytes=await projectFile();
    if(el('export-format').value==='scultaproject')
      out.textContent=bytes.length+' bytes · '+(FILE_LIMIT-bytes.length)+' bytes free of 25 MiB';
  } catch(error) {
    if(el('export-format').value==='scultaproject') out.textContent=error.message;
  } finally { el('check-export').disabled=false; }
};
el('studio-clip').onchange=()=>checkExport();
el('export-format').addEventListener('change',()=>{
  // Shape keys stay the default for FBX, which also goes to Blender and other tools.
  el('face-bones').checked=el('export-format').value==='roblox';
  checkExport(['fbx','binaryfbx','roblox','step','3mf','stl','obj','svg','quadobj'].includes(el('export-format').value));
});
el('face-bones').onchange=()=>checkExport();

const SCRIPT_ONLY='This scene has live mesh edits. Export as GLB or PNG to preserve the current viewport; script and other CAD exports still reflect the last Sculta build.';
async function exportModel() {
  if (!session) return;
  clearPgPreview();
  if(viewport?.fileScenePage){notify('Archive page only. Commit and restore the full archive before exporting.',true);return;}
  const studio=el('export-format').value==='roblox';
  const binary=el('export-format').value==='binaryfbx';
  const quadObj=el('export-format').value==='quadobj';
  const format = binary?'fbx':studio?'glb':quadObj?'obj':extensionForFormat(el('export-format').value);
  try {
    let bytes;
    let checked;
    viewport?.finishWeightPaint();
    const faceBones=el('face-bones').checked&&Boolean(viewport?.facesForBones().length);
    if(['glb','fbx'].includes(format)&&viewport?.modelRoot) {
      checked=checkExport(studio||format==='fbx'||el('preflight').open);
      if(checked.errors.length) throw Error(checked.errors[0]);
    }
    if(quadObj){
      if(!viewport?.modelRoot)throw Error('Build or import a scene before exporting a quad mesh.');
      bytes=viewport.exportSelectedQuadObj();
    }else if(studio || (format==='glb'&&viewport?.modelRoot)) {
      if(!viewport?.modelRoot) throw Error('Build a scene to use Studio checks.');
      bytes=await viewport.exportEditedGlb({studio,selected:studio?el('studio-clip').value:'',faceBones:studio&&faceBones});
    } else if (format === 'fbx') {
      if (!viewport?.modelRoot) throw new Error('Build or import a model in the 3D viewport before exporting FBX.');
      const write=clips=>binaryFbx(viewport.modelRoot,clips,{
        axis:el('fbx-axis').value,scale:el('fbx-scale').valueAsNumber,
        selected:el('studio-clip').value,rename:el('fbx-name').value
      });
      bytes = !binary?viewport.exportFbxBytes():await viewport.atRest(()=>faceBones?viewport.withFaceBones(checked.animations,write):write(checked.animations));
    } else if (format === 'scultaproject') {
      bytes = await projectFile();
    } else if (viewport?.hasEdits) {
      if (format === 'glb') bytes = await viewport.exportEditedGlb();
      else if (format === 'png') bytes = await viewport.exportPngBytes();
      else throw new Error(SCRIPT_ONLY);
    } else if (format === 'sculta' || format === 'txt') {
      bytes = new TextEncoder().encode(editor.value);
    } else if (format === 'svg') {
      bytes = new TextEncoder().encode(session.exportSceneSvg());
    } else if (format === 'png') {
      bytes = session.exportScenePngBytes(1024, 'quad');
    } else {
      bytes = writeScene(session, format);
    }
    if(format==='glb'&&!viewport?.modelRoot) verifyBytes(bytes,'glb');
    if (bytes.byteLength > 25 * 1024 * 1024) throw new Error('This mobile build limits individual exports to 25 MB.');
    const baseName = safeFilename(el('project-name').value || 'sculta-project', 'sculta-project');
    const filename = safeFilename(format === 'scultaproject' ? `${baseName}.scultaproject` : format === 'sculta' ? 'sculta-model.sculta' : `sculta-model.${format}`);
    const binaryProject = format === 'scultaproject' && bytes[0] === 83;
    const mime = binaryProject ? "application/octet-stream" : mimeForFormat(format);
    if (format === "scultaproject" && NativeBridge.startProject) {
      const { sendProject } = await import("./project-transfer.mjs");
      await sendProject(NativeBridge, filename, mime, bytes);
    } else NativeBridge.saveExport(filename, mime, bytesToBase64(bytes));
    notify(`Preparing ${format.toUpperCase()} export…`);
  } catch (error) {
    notify(error.message || String(error), true);
  }
}

function importMesh() {
  if (!session) return;
  NativeBridge.chooseImport();
}


const mcpContext = {
  aiAssetHost:()=>assetHost, aiProcedural:()=>pgEditor, aiMediaHost:()=>productionHost, aiRenderPanel:()=>productionRender, aiVfxEditor:vfxReviewedEditor,
  aiLoadProcedural:graph=>{if(!pgEditor)throw Error("Procedural editor unavailable.");pgDraft=graph;pgEditor.loadGraph(graph);clearPgPreview();scheduleCheckpoint();},
  checkpoint:()=>scheduleCheckpoint(),
  // The phone review dialog replaces the usual overwrite prompt.
  async blockyCharacter(args) {
    const {root,animation}=blocky(args);
    try{
      if(!await createBase(root,animation,undefined,true)) throw Error('The character was not created.');
      return {success:true,name:root.name,revision:currentRevision,...inspectR15(viewport.modelRoot)};
    }finally{disposeStarter(root);}
  },
  unwrap(args) {
    const result=quickUnwrap(viewport,args);
    scheduleCheckpoint();
    return {success:true,...result};
  },
  surfaceDetail(args) {
    const result=addDetail(viewport,args);
    scheduleCheckpoint();
    return {success:true,...result};
  },
  clothing(args) {
    const result=dress(viewport,args);
    scheduleCheckpoint();
    return {success:true,...result};
  },
  async monster(args) {
    const {root,animation,clips}=await monster(args);
    try{
      if(!await createBase(root,animation,clips,true)) throw Error('The monster was not created.');
      return {success:true,name:root.name,revision:currentRevision,rig:viewport.describeRig(),clips:clips.map(c=>({name:c.name,seconds:c.duration,...c.userData}))};
    }finally{disposeStarter(root);}
  },
  getStatus() {
    return {
      ready: Boolean(engine && session),
      engine: engine ? 'Sculta WASM' : 'unavailable',
      revision: currentRevision,
      buildState: previewState.textContent,
      buildTime: buildTime.textContent
    };
  },
  getScript() {
    return editor.value;
  },
  setScript(script) {
    editor.value = script;
    updateLineCount();
    persistDraft();
    notify('Script updated by MCP. Tap Build or ask the agent to build it.');
    return { success: true, characters: script.length };
  },
  async build(script) {
    if (!session) throw new Error('Sculta engine is not ready.');
    if (appBusy) throw Error('Another operation is in progress.');
    setBusy(true);
    previewState.textContent = 'BUILDING…';
    const started = performance.now();
    try {
      await protectScene(false);
      const {result}=await evaluateScene(script.trim());
      editor.value = script;
      updateLineCount();
      persistDraft();
      currentRevision += 1;
      previewState.textContent = 'BUILD SUCCESS';
      buildTime.textContent = `${(performance.now() - started).toFixed(1)} ms · REV ${currentRevision}`;
      inspectorOutput.textContent = result.text || JSON.stringify(result, null, 2);
      messageText.textContent = 'Geometry generated by an MCP request and rendered locally.';
      notify('Model built through Sculta MCP.');
      return {
        success: true,
        revision: currentRevision,
        elapsedMs: Number((performance.now() - started).toFixed(1)),
        output: result.text || JSON.stringify(result, null, 2)
      };
    } catch (error) {
      if (!viewport?.modelRoot) clearPreview();
      previewState.textContent = 'BUILD FAILED';
      inspectorOutput.textContent = error instanceof Error ? error.stack || error.message : String(error);
      notify(error.message || String(error), true);
      throw error;
    } finally {
      setBusy(false);
    }
  },
  inspect() {
    if (!session) throw new Error('Sculta engine is not ready.');
    if (viewport?.modelRoot && viewport.hasEdits) {
      const report = preflight(viewport, 'glb');
      return {
        source: 'viewport',
        observation: report.rows.join('\n'),
        craftsmanshipLint: [...report.errors, ...report.warnings].join('\n'),
        clips: report.animations.map(clip => clip.name)
      };
    }
    const observation = session.inspect();
    const lint = session.lint();
    return {
      source: 'script',
      observation: observation.text || observation,
      craftsmanshipLint: lint.text || lint
    };
  },
  async render() {
    if (!session) throw new Error('Sculta engine is not ready.');
    if (viewport?.modelRoot) return viewport.exportPngBytes();
    const png = session.exportScenePngBytes(720, 'quad');
    if (typeof session.markRendered === 'function') session.markRendered();
    return png;
  },
  async export(format,clip) {
    if(viewport?.fileScenePage)throw Error('Archive page only. Commit and restore the full archive before exporting.');
    if(format==='scultaproject') return projectFile();
    if(format==='glb'&&viewport?.modelRoot) return viewport.exportEditedGlb();
    if(format==='fbx'&&viewport?.modelRoot){
      const checked=preflight(viewport,'binaryfbx');
      if(checked.errors.length) throw Error(checked.errors[0]);
      return binaryFbx(viewport.modelRoot,checked.animations,{selected:clip});
    }
    if (!session) throw new Error('Sculta engine is not ready.');
    if (viewport?.hasEdits) {
      if (format === 'glb') return viewport.exportEditedGlb();
      if (format === 'png') return viewport.exportPngBytes();
      throw new Error('Live mesh edits can currently be exported as GLB or PNG. Rebuild the Sculta script before exporting CAD formats.');
    }
    if (format === 'sculta' || format === 'txt') return new TextEncoder().encode(editor.value);
    if (format === 'svg') return new TextEncoder().encode(session.exportSceneSvg());
    if (format === 'png') {
      const png = session.exportScenePngBytes(1024, 'quad');
      if (typeof session.markRendered === 'function') session.markRendered();
      return png;
    }
    return writeScene(session, format);
  },
  getMaterial() {
    if (!viewport) throw new Error('The interactive viewport is unavailable.');
    const material = viewport.describeMaterial();
    if (!material) throw new Error('Select a mesh in Object mode before reading its material.');
    return material;
  },
  setMaterial(changes) {
    if (!viewport) throw new Error('The interactive viewport is unavailable.');
    const material = viewport.updateMaterial(changes);
    renderMaterialPanel();
    notify('Material updated through Sculta MCP.');
    return material;
  },
  applyMaterialPreset(name) {
    if (!viewport) throw new Error('The interactive viewport is unavailable.');
    const material = viewport.applyMaterialPreset(name);
    renderMaterialPanel();
    notify(`${name} material applied through Sculta MCP.`);
    return material;
  },
  undo: () => changeHistory('undo'),
  redo: () => changeHistory('redo')
};

const dispatchMcp=bindMcpEditor({
  async prepareSurface(args,verify){
    const result=await prepareSurface(args,verify);
    if(result.ready){
      el('workspace').value='uv';
      el('workspace').dispatchEvent(new Event('change'));
    }
    updateTextureMode();
    return result;
  },
  view:()=>viewport,context:mcpContext,busy:()=>appBusy,
  project:()=>({name:el('project-name').value,workspace:el('workspace').value,
    selected:viewport?.selectedObject?.uuid??null,time:viewport?.animationCurrentTime??0}),
  snapshot:async()=>{const script=editor.value;return {script,data:await projectFile(true)};},
  proceduralGraph:()=>pgEditor?.getGraph()??pgDraft,
  parts:()=>({script:editor.value,proceduralGraph:pgDraft,production:productionHost?.getProject(),physicsScene:gap7Physics?.host?.hasModel?null:gap7Physics?.host?.getScene?.(),
    ...(viewport?.modelRoot?{effects:effectsFor(viewport.modelRoot),vfx:vfxAsset(),flipbook:flipbookState(),render:viewport.studio.options,graphDraft:viewport.graphDraft,procedural:viewport.procedural,cinematic:viewport.cinematic,animationLayers:viewport.nlaDraft}:{})}),
  restore:async({script,data})=>{
    const {project,bytes}=unpackProject(data);
    mcpCalls++;
    try{await openProject({...project,script},bytes);}finally{mcpCalls--;}
    currentRevision++;
  },
  refresh:()=>{
    renderRigPanel();renderSculptPanel();renderAnimationPanelSafe();updateHistoryButtons();
  }
});
window.__scultaMcpDispatch = async (toolName, args, requestId) => {
  mcpCalls++;
  try {
    const result = await dispatchMcp(toolName, args ?? {});
    NativeBridge.completeMcpRequest(String(requestId), JSON.stringify({ ok: true, result }));
  } catch (error) {
    NativeBridge.completeMcpRequest(String(requestId), JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      code: typeof error?.code==='string'?error.code:'EDITOR_ERROR'
    }));
  } finally { mcpCalls--; }
};

function applyExample(name) {
  editor.value = EXAMPLES[name] || DEFAULT_FLANGE;
  updateLineCount();
  persistDraft();
  notify(`${name[0].toUpperCase()}${name.slice(1)} example loaded into the editor.`);
}

let importPortableBrush;
let activeImportController=null;
el('gap15-import-cancel').onclick=()=>activeImportController?.abort();
window.addEventListener('sculta-native-pause',()=>activeImportController?.abort());
window.onNativeImport = async (name, mime, encoded) => {
  let acquired=false;
  try {
    if (pendingReset) await pendingReset;
    if (!session || appBusy) throw Error('Wait for the current operation before importing.');
    setBusy(true); acquired=true;
    const safeName = safeFilename(name, 'imported-mesh.stl');
    const ext = safeName.split('.').pop().toLowerCase();
    let projectData;
    if (encoded?.token && ['scultaproject','scultabundle'].includes(ext)) {
      const { receiveProject } = await import('./project-transfer.mjs');
      projectData = await receiveProject(NativeBridge, encoded);
    } else {
      if(typeof encoded!=='string'||encoded.length>Math.ceil(FILE_LIMIT/3)*4) throw Error('Import exceeds the 25 MiB file limit.');
    }
    if(ext==='bvh'){
      if(encoded.length>12*1024*1024) throw Error('BVH exceeds 9 MiB.');
      if(await motionStudio.offer(safeName,base64ToBytes(encoded))){
        el('workspace').value='animate';el('workspace').dispatchEvent(new Event('change'));
        return;
      }
      const {importBVH}=await import('./import-bvh.mjs');
      const bytes=await importBVH(base64ToBytes(encoded));
      if(bytes){
        setBusy(false);acquired=false; // the converted GLB re-enters this handler and takes the lock itself
        return window.onNativeImport(safeName.slice(0,-4)+'-motion.glb','model/gltf-binary',bytesToBase64(bytes));
      }
      return;
    }
    if(ext==='fbx'){
      if(await motionStudio.offer(safeName,base64ToBytes(encoded))){
        el('workspace').value='animate';el('workspace').dispatchEvent(new Event('change'));
        return;
      }
      throw Error('FBX import brings in motion only. Rig a character first, then import the file.');
    }
    if(ext==='c3d') await (await import('./motion-import.mjs')).loadMotion(safeName,base64ToBytes(encoded)); // throws the reason
    if(ext==='scultapg'){
      if(!pgEditor||typeof encoded!=='string'||encoded.length>5592408)throw Error('Invalid procedural preset file.');
      pgEditor.importPreset(new TextDecoder('utf-8',{fatal:true}).decode(base64ToBytes(encoded)));
      el('procedural').open=true;return;
    }
    if(ext==='scultaasset'){
      if(!assetHost||typeof encoded!=='string'||encoded.length>35000000)throw Error('Invalid portable asset package.');
      await assetHost.importBytes(base64ToBytes(encoded));el('complete-library').open=true;
      await completeLibrary?.refresh();notify('Asset package imported. Open the assembly from the library.');return;
    }
    if(ext==='scultacache'){
      const data=base64ToBytes(encoded);await gap15CachePanel.openCache(new Blob([data],{type:'application/octet-stream'}));return;
    }
    if(ext==='scultabundle'){
      const data=projectData ?? base64ToBytes(encoded);
      if(data.byteLength>FILE_LIMIT)throw Error('Project bundle exceeds 25 MiB.');
      await gap16Panel.onBundleImport(data);
      return;
    }
    if(ext==='scultaaddon'){
      if(encoded.length>349528) throw Error('Addon exceeds the 256 KiB limit.');
      const data=base64ToBytes(encoded);
      if(data.byteLength>262144)throw Error('Addon exceeds the 256 KiB limit.');
      await gap19Panel.prepareImport(new TextDecoder('utf-8',{fatal:true}).decode(data));
      return;
    }
    if(ext==='scultabrush'){
      if(!importPortableBrush||typeof encoded!=='string'||encoded.length>12000)throw Error('Invalid Sculta brush file.');
      importPortableBrush(new TextDecoder('utf-8',{fatal:true}).decode(base64ToBytes(encoded)));
      return;
    }
    if (ext === 'scultaproject') {
      const prefix = projectData ? String.fromCharCode(...projectData.subarray(0,4)) : atob(encoded.slice(0,8));
      if (prefix.startsWith('SCPM')) {
        const { readPortable } = await import('./quality-portable.mjs');
        const {project,bytes,media,bundle} = await readPortable(projectData ?? base64ToBytes(encoded));
        if (!confirmReplace('Open '+safeName+'?')) return;
        if (media.length) {
          const {openProductionMediaStore} = await import('./production-media-store.mjs');
          const store = await openProductionMediaStore();
          try { await store.importVerified(media); } finally { store.close(); }
        }
        if (bundle) { await gap16Panel.restoreBundle(bundle); return; }
        await openProject(project, bytes);
        return;
      }
      const {project,bytes} = projectData ? unpackProject(projectData) : unpackProject(base64ToBytes(encoded));
      if (!confirmReplace('Open '+safeName+'?')) return;
      await openProject(project, bytes);
      return;
    }
    if (ext === 'sculta' || ext === 'txt') {
      editor.value = new TextDecoder().decode(base64ToBytes(encoded));
      updateLineCount();
      persistDraft();
      notify(`Opened script ${safeName}. Tap Build to run it.`);
      return;
    }
    if (!['glb', 'obj', 'stl'].includes(ext)) throw new Error('Supported files: .scultaproject, .scultapg, .scultaasset, .sculta, .scultabrush, .scultaaddon, .scultabundle, .scultacache, .txt, .bvh, .glb, .obj, and .stl.');
    const assetBytes = base64ToBytes(encoded);
    if (ext === 'glb' && assetBytes.length > 12 * 1024 * 1024 &&
        !window.confirm('Large GLB. Project files including edits must fit within 25 MiB. Save your current work before continuing. Import now?')) return;
    if (!assetBytes.length || assetBytes.byteLength>FILE_LIMIT) throw Error('Empty or oversized mesh.');
    const controller=activeImportController=new AbortController();
    const cancel=el('gap15-import-cancel'),progress=el('gap15-import-progress');
    cancel.hidden=false;progress.hidden=false;progress.value=0;
    let importReport;
    try { importReport=await validateImportAsync(assetBytes,safeName,{signal:controller.signal,onProgress:({percent})=>{if(activeImportController===controller)progress.value=percent;}}); }
    finally {if(activeImportController===controller){activeImportController=null;cancel.hidden=true;progress.hidden=true;}}
    if(controller.signal.aborted)throw new DOMException('Import cancelled.','AbortError');
    if(importReport.mode==='desktop-bridge') throw Error(importReport.warnings.join(' '));
    const db=await openAssetStore();
    const names=await idbRequest(db.transaction('meshes').objectStore('meshes').getAllKeys());
    const assetName=uniqueAssetName(safeName,names);
    // Persist before publishing a script reference; old same-name assets stay unchanged.
    await persistMesh(assetName, assetBytes, true);
    try { session.insertAsset(assetName, assetBytes); }
    catch(error) {
      const tx=db.transaction('meshes','readwrite');
      const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('Mesh rollback interrupted.'));});
      const store=tx.objectStore('meshes');
      const current=await idbRequest(store.get(assetName));
      const bytes=current?new Uint8Array(current):null;
      if(bytes?.length===assetBytes.length&&bytes.every((value,index)=>value===assetBytes[index]))store.delete(assetName);
      await done;
      throw error;
    }
    const variable = assetName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_') || 'imported_mesh';
    const safeVariable = /^[A-Za-z_]/.test(variable) ? variable : `mesh_${variable}`;
    const existing = editor.value.trim();
    const standalone = ext === 'glb' && (!existing || window.confirm(
      'Open GLB as a scene with materials and animation? This replaces the current script. Cancel to append as CAD geometry instead.'
    ));
    editor.value = `${standalone || !existing ? '' : existing + "\n\n"}${safeVariable} = load(${JSON.stringify(assetName)})\n`;
    updateLineCount();
    persistDraft();
    const notes=[...importReport.warnings,...(['obj','stl'].includes(ext)?['The file has no unit; numbers are read as millimeters.']:[])].map(w=>' Note: '+w).join('');
    if (standalone) return notify('Tap Build to open the GLB scene.'+notes);
    notify((ext==='glb'?'Script import uses mesh geometry. Open a Sculta project to restore editable animation.':`Imported ${assetName}. Build the script to add it to the scene.`)+notes);
  } catch (error) {
    notify(error.message || String(error), true);
  } finally {
    if(acquired) setBusy(false);
    if (encoded?.token) NativeBridge.releaseProject(encoded.token);
  }
};

window.onNativeImportError = (_success, message) => notify(message || 'Mesh import failed.', true);
window.onNativeAssetResource = async encoded=>{const pending=pendingAssetRelink;pendingAssetRelink=null;if(!pending)return;try{if(typeof encoded!=='string'||encoded.length>35000000)throw Error('Invalid resource.');await assetHost.relink(pending.item,base64ToBytes(encoded),pending.hash);await completeLibrary?.refresh();notify('Verified missing resource restored.');}catch(e){notify(e.message,true);}};
window.onNativeAssetResourceError = (_success,message)=>{pendingAssetRelink=null;notify(message||'Resource selection failed.',true);};
// Dedicated external source picker stages data only; normal project import
// still follows its original restore path.
window.onNativeExternalProjectImport = async(name,encoded) => {
  let acquired=false;
  try {
    if(pendingReset)await pendingReset;
    if(!session||appBusy)throw Error('Wait for the current operation before importing.');
    setBusy(true);acquired=true;
    if(!encoded?.token && (typeof encoded!=='string'||encoded.length>Math.ceil(FILE_LIMIT/3)*4))throw Error('External source exceeds the 25 MiB limit.');
    const bytes = encoded?.token ? await (await import('./project-transfer.mjs')).receiveProject(NativeBridge,encoded) : base64ToBytes(encoded);
    if(bytes.length>FILE_LIMIT)throw Error('External source exceeds the 25 MiB limit.');
    await gap16Panel.onExternalProjectImport(name,bytes);
    notify('External project source staged. Review and link explicitly.');
  } catch(error){notify(error.message||String(error),true);}
  finally {
    if(acquired)setBusy(false);
    if (encoded?.token) NativeBridge.releaseProject(encoded.token);
  }
};
window.onNativeExternalProjectImportError=(_success,message)=>notify(message||'External source import failed.',true);
window.onNativeSaveComplete = (success, message) => notify(message, !success);

el('sculpt-mode-toggle').addEventListener('click', () => {
  if (!viewport) return;
  try {
    const active = viewport.setSculptMode(!viewport.sculptMode);
    renderSculptPanel();
    notify(active ? 'Sculpt Mode enabled. Drag on the selected mesh.' : 'Sculpt Mode disabled.');
  } catch (error) { notify(error.message || String(error), true); }
});
let adaptiveRequest=0, adaptiveAutomatic=false;
function maybeAutoRefine(){
  const control=el('sculpt-adaptive-auto');
  if(!control.checked||control.disabled||!viewport?.adaptiveAnchor||viewport.adaptiveJob)return;
  const g=viewport.selectedObject?.geometry;
  if(!g?.index||g.attributes.position.count>2000||g.index.count>12000){
    el('sculpt-adaptive-status').textContent='Auto-refine limit: 2,000 vertices and 4,000 triangles. Manual refine is still available on supported meshes.';
    return;
  }
  void performAdaptiveRefine(true);
}
async function performAdaptiveRefine(automatic=false){
  const status=el('sculpt-adaptive-status'), request=++adaptiveRequest;
  adaptiveAutomatic=automatic;
  status.textContent='Refining around the last stroke…';
  try{
    const pending=viewport.refineLastSculptStroke(el('sculpt-adaptive-detail').value);renderSculptPanel();
    const {operations,budgetLimited,splitOnly}=await pending;
    if(request!==adaptiveRequest)return;
    status.textContent=operations?'Applied '+operations+(splitOnly?' local splits. Sculpt layers kept.':' local topology edits. Undo restores the prior mesh.'):
      budgetLimited?'Mesh limit reached. Try a coarser detail setting or a smaller mesh.':
      splitOnly?'No safe local splits at this detail setting. Try finer detail.':'No safe local topology edits at this detail setting.';
    if(operations)scheduleCheckpoint();
  }catch(error){
    if(request===adaptiveRequest)status.textContent=error.name==='AbortError'?'Refine cancelled.':error.message;
  }finally{
    if(request===adaptiveRequest)adaptiveAutomatic=false;
    renderSculptPanel();
  }
}
el('sculpt-adaptive').addEventListener('click',()=>performAdaptiveRefine());
el('sculpt-adaptive-auto').addEventListener('change',({target})=>{
  if(!target.checked&&adaptiveAutomatic&&viewport?.adaptiveJob){
    viewport.cancelAdaptiveRefine();renderSculptPanel();
  }
});
el('sculpt-adaptive-cancel').addEventListener('click',()=>{
  viewport?.clearAdaptiveTopology();renderSculptPanel();
});
for (const [controlId, property] of [['sculpt-radius', 'radius'], ['sculpt-strength', 'strength'], ['sculpt-falloff', 'falloff']]) {
  el(controlId).addEventListener('input', (event) => {
    const value = event.target.type === 'range' ? Number(event.target.value) : event.target.value;
    try {
      viewport?.updateSculptSettings({ [property]: value });
      const output = el(controlId + '-value');
      if (output) output.textContent = Number(value).toFixed(2);
    } catch (error) { notify(error.message || String(error), true); }
  });
}
for(const [id,prop] of [['alpha','alpha'],['pressure','curve'],['spacing','spacing'],['rotation','rotation']]) {
  const field=el('sculpt-'+id);
  field.onchange=()=>{
    try {
      if(prop==='alpha') el('stamp-tools').hidden=field.value!=='stamp';
      viewport.updateSculptSettings({[prop]:['spacing','rotation'].includes(prop)?Number(field.value):field.value});
    } catch(error) {
      field.value=viewport.sculptSettings[prop]??.12;
      notify(error.message,true);
    }
  };
}
function bindAlphaPad() {
  const pad=el('stamp-map'),ctx=pad.getContext('2d',{willReadFrequently:true});
  let pointer=null,prior;
  const slot=()=>'sculta.brush.v1.'+el('brush-slot').value;
  function applyBrush(values,stamp){
    viewport.updateSculptSettings(values);
    viewport.alphaStamp=stamp.length?Uint8Array.from(stamp):null;
    const image=ctx.createImageData(32,32);
    stamp.forEach((a,i)=>image.data.set([101,239,197,a],4*i));
    ctx.putImageData(image,0,0);
    for(const [key,value] of Object.entries(values))el('sculpt-'+(key==='curve'?'pressure':key)).value=value;
    for(const key of ['radius','strength'])el('sculpt-'+key+'-value').textContent=Number(values[key]).toFixed(2);
    el('stamp-tools').hidden=values.alpha!=='stamp';
    el('sculpt-preset').value='custom';
  }
  el('brush-trial-run').onclick=async()=>{
    const button=el('brush-trial-run'),status=el('brush-trial-status'),view=viewport;
    const field=el('brush-trial-pressure');
    if(!field.reportValidity())return;
    if(!view?.sculptMode||view.sculptStroke||appBusy){notify('Finish the current sculpt stroke first.',true);return;}
    button.disabled=true;
    try{
      const {previewSculptBrush}=await import('./sculpt-brush-preview.mjs');
      if(view!==viewport||view.sculptStroke||appBusy)return;
      const {size,height,lateral,changed,peak}=previewSculptBrush(view.sculptSettings,view.alphaStamp??[],field.valueAsNumber);
      const target=el('brush-trial-canvas'),context=target.getContext('2d'),frame=context.createImageData(size,size);
      for(let i=0;i<height.length;i++){
        const z=height[i],side=lateral[i],alpha=peak?Math.sqrt(Math.max(Math.abs(z),side)/peak):0;
        const hue=side>Math.abs(z)?[88,225,165]:z>=0?[98,161,247]:[250,148,83];
        const color=hue.map(c=>Math.round(20+alpha*(c-20)));
        frame.data.set([...color,255],i*4);
      }
      context.putImageData(frame,0,0);
      target.hidden=false;
      status.textContent=changed?changed+' sample points moved. Blue rises, orange sinks, green moves sideways. Your mesh is unchanged.':
        'No sample points moved at this pressure. Your mesh is unchanged.';
    }catch(error){status.textContent=error.message;el('brush-trial-canvas').hidden=true;}
    finally{button.disabled=false;}
  };
  const pick=el('custom-brush-pick'),namedInput=el('custom-brush-name');
  showCarriedBrush=()=>{
    el('custom-brush-project-status').textContent=carriedBrush
      ?'Project carries a snapshot of '+carriedBrush.name+'. Your other saved brushes stay on this device.'
      :'No brush carried in this project.';
    el('custom-brush-project-remove').disabled=!carriedBrush;
  };
  applyCarriedBrush=()=>{
    if(!carriedBrush||!viewport)return;
    applyBrush(carriedBrush.settings,carriedBrush.stamp);
    namedInput.value=carriedBrush.name;
  };
  el('custom-brush-project-use').onclick=()=>{
    try{
      if(!viewport?.sculptMode||viewport.sculptStroke||appBusy)throw Error('Enter Sculpt Mode and finish any stroke first.');
      carriedBrush=createCustomBrush(namedInput.value.trim()||'Project brush',viewport.sculptSettings,viewport.alphaStamp??[]);
      showCarriedBrush();viewport.hasEdits=true;scheduleCheckpoint();
      notify(carriedBrush.name+' will travel with this project.');
    }catch(error){notify(error.message,true);}
  };
  el('custom-brush-project-remove').onclick=()=>{
    if(viewport?.sculptStroke||appBusy){notify('Finish the current edit first.',true);return;}
    carriedBrush=null;showCarriedBrush();
    if(viewport)viewport.hasEdits=true;
    scheduleCheckpoint();notify('Brush removed from this project, not the local library.');
  };
  const getLibrary=()=>decodeCustomBrushes(localStorage.getItem(CUSTOM_BRUSH_STORAGE));
  function setNamedActions(){
    for(const action of ['use','update','delete','export'])el('custom-brush-'+action).disabled=!pick.value;
  }
  function refreshNamed(entries,key=''){
    pick.replaceChildren(new Option('Choose a saved brush',''),...entries.map(brush=>new Option(brush.name,customBrushNameKey(brush.name))));
    pick.value=entries.some(brush=>customBrushNameKey(brush.name)===key)?key:'';
    setNamedActions();
  }
  function writeNamed(entries,key){
    localStorage.setItem(CUSTOM_BRUSH_STORAGE,encodeCustomBrushes(entries));
    refreshNamed(entries,key);
  }
  importPortableBrush=raw=>{
    if(viewport?.sculptStroke||appBusy)throw Error('Finish the current edit before importing a brush.');
    const entries=addPortableBrush(getLibrary(),raw),brush=entries.at(-1);
    writeNamed(entries,customBrushNameKey(brush.name));
    namedInput.value=brush.name;
    notify(brush.name+' imported. Tap Use brush to apply it.');
  };
  el('custom-brush-import').onclick=()=>{
    if(globalThis.NativeBridge?.chooseImport)NativeBridge.chooseImport();
    else el('custom-brush-file').click();
  };
  el('custom-brush-file').onchange=async event=>{
    const file=event.target.files[0];event.target.value='';
    if(file)try{
      if(file.size>8192)throw Error('Invalid Sculta brush file.');
      importPortableBrush(await file.text());
    }catch(error){notify(error.message,true);}
  };
  function namedAction(action){
    try{
      if(!viewport?.sculptMode||viewport.sculptStroke||appBusy)throw Error('Enter Sculpt Mode and finish any stroke first.');
      const entries=getLibrary(),picked=entries.findIndex(brush=>customBrushNameKey(brush.name)===pick.value);
      if(action==='export'){
        if(picked<0)throw Error('Choose a saved brush.');
        const brush=entries[picked],name=safeFilename(brush.name,'sculta-brush')+'.scultabrush';
        const bytes=new TextEncoder().encode(encodePortableBrush(brush));
        if(globalThis.NativeBridge?.saveExport)NativeBridge.saveExport(name,'application/json',bytesToBase64(bytes));
        else {
          const url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));
          const link=document.createElement('a');link.href=url;link.download=name;link.click();
          setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
        return;
      }
      if(action==='use'){
        if(picked<0)throw Error('Choose a saved brush.');
        const {name,settings,stamp}=entries[picked];
        applyBrush(settings,stamp);namedInput.value=name;
        notify(name+' applied.');
        return;
      }
      if(action==='delete'){
        if(picked<0)throw Error('Choose a saved brush.');
        if(!window.confirm('Remove "'+entries[picked].name+'" from this device?'))return;
        entries.splice(picked,1);writeNamed(entries,'');namedInput.value='';
        notify('Custom brush removed.');
        return;
      }
      const brush=createCustomBrush(namedInput.value,viewport.sculptSettings,viewport.alphaStamp??[]);
      const key=customBrushNameKey(brush.name),sameName=entries.findIndex(other=>customBrushNameKey(other.name)===key);
      if(action==='update'&&picked<0)throw Error('Choose a saved brush to update.');
      if(sameName>=0&&(action==='save'||sameName!==picked))
        throw Error('That name is already saved. Use a different name or Update selected.');
      if(action==='update')entries[picked]=brush;
      else entries.push(brush);
      writeNamed(entries,key);namedInput.value=brush.name;
      notify(brush.name+' saved on this device.');
    }catch(error){notify(error.message,true);}
  }
  pick.onchange=()=>{
    const current=pick.selectedOptions[0];
    namedInput.value=pick.value?(current?.textContent??''):'';
    setNamedActions();
  };
  for(const action of ['save','use','update','delete','export'])el('custom-brush-'+action).onclick=()=>namedAction(action);
  try{refreshNamed(getLibrary());}catch{refreshNamed([]);}

  el('brush-save').onclick=()=>{
    try{
      const {brush,radius,strength,falloff,alpha='round',curve='linear',spacing=.12,rotation=1}=viewport.sculptSettings;
      const stamp=Array.from(viewport.alphaStamp??[]);
      if(alpha==='stamp'&&!stamp.some(Boolean)) throw Error('Draw a stamp first.');
      localStorage.setItem(slot(),JSON.stringify({brush,radius,strength,falloff,alpha,curve,spacing,rotation,stamp}));
      notify('Saved brush on this device.');
    }catch(error){notify(error.message,true);}
  };
  el('brush-load').onclick=()=>{
    try{
      const saved=JSON.parse(localStorage.getItem(slot()));
      if(!saved) throw Error('This brush slot is empty.');
      const {stamp,brush,radius,strength,falloff,alpha,curve,spacing,rotation}=saved;
      if(!Array.isArray(stamp)||![0,1024].includes(stamp.length)||
         stamp.some(v=>!Number.isInteger(v)||v<0||v>255)||(alpha==='stamp'&&!stamp.some(Boolean)))
        throw Error('Invalid brush stamp.');
      const values={brush,radius,strength,falloff,alpha,curve,spacing,rotation};
      applyBrush(values,stamp);
      notify('Brush restored.');
    }catch(error){notify(error.message,true);}
  };
  ctx.strokeStyle='#65efc5';
  ctx.fillStyle=ctx.strokeStyle;
  ctx.lineWidth=3;
  ctx.lineCap='round';
  function draw(event) {
    if(pointer!==event.pointerId) return;
    const rect=pad.getBoundingClientRect();
    const x=(event.clientX-rect.left)*32/rect.width,y=(event.clientY-rect.top)*32/rect.height;
    if(event.type==='pointerdown') {
      ctx.arc(x,y,ctx.lineWidth/2,0,2*Math.PI);
      ctx.fill();
    } else {
      ctx.lineTo(x,y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x,y);
    const pixels=ctx.getImageData(0,0,32,32).data;
    viewport.alphaStamp=Uint8Array.from({length:1024},(_,i)=>pixels[i*4+3]);
  }
  pad.onpointerdown=event=>{
    if(pointer!==null) return;
    if(!viewport) return;
    prior={image:ctx.getImageData(0,0,32,32),stamp:viewport.alphaStamp};
    pointer=event.pointerId;
    pad.setPointerCapture(pointer);
    ctx.beginPath();
    draw(event);
  };
  pad.onpointermove=draw;
  pad.onpointercancel=event=>{
    if(pointer!==event.pointerId) return;
    ctx.putImageData(prior.image,0,0);
    viewport.alphaStamp=prior.stamp;
    pointer=null;
  };
  pad.onlostpointercapture=event=>{if(event.pointerId===pointer) pointer=null;};
  el('stamp-clear').onclick=()=>{
    ctx.clearRect(0,0,32,32);
    viewport.alphaStamp=null;
  };
}
bindAlphaPad();

function editLayer(action,value) {
  try { viewport.editLayer(action,value); }
  catch(error) { notify(error.message,true); }
  renderSculptPanel();
}
for(const action of ['add','remove','bake','duplicate','merge']) el('layer-'+action).onclick=()=>editLayer(action);
el('layer-split-mask').onclick=()=>editLayer('splitMask');
el('layer-earlier').onclick=()=>editLayer('move',-1);
el('layer-mirror').onclick=()=>editLayer('mirrorX');
el('layer-later').onclick=()=>editLayer('move',1);
el('layer-index').onchange=e=>editLayer('select',Number(e.target.value));
el('layer-rename').onclick=()=>editLayer('rename',el('layer-name').value);
el('layer-lock').onclick=()=>{
  const layer=layersFor.get(viewport?.selectedObject);
  if(layer)editLayer('lock',!layer.items[layer.active].locked);
};
el('layer-opacity').onchange=e=>editLayer('opacity',e.target.valueAsNumber);
el('layer-toggle').onclick=()=>editLayer('toggleVisibility');
el('layer-static-copy').onclick=()=>{
  try{
    if(appBusy)throw Error('Finish the current edit first.');
    const name=viewport.copyVisibleSculpt();
    scheduleCheckpoint();
    notify('Added '+name+'. The original layers and levels are unchanged.');
  }catch(error){notify(error.message,true);}
};
async function saveSculptLayerShape(format){
  if(appBusy||el(format==='fbx'?'layer-shape-fbx':'layer-shape-export').disabled)return;
  const scope=el('layer-shape-scope').value;
  el('layer-shape-scope').disabled=el('layer-shape-export').disabled=el('layer-shape-fbx').disabled=true;
  try{
    const {name,bytes,count}=await viewport.exportSculptLayerShape(format,scope);
    const filename=safeFilename(name,'sculpt-shape')+'-shape.'+format;
    const type=format==='glb'?'model/gltf-binary':'application/octet-stream';
    if(globalThis.NativeBridge?.saveExport){
      NativeBridge.saveExport(filename,type,bytesToBase64(bytes));
    }else{
      const url=URL.createObjectURL(new Blob([bytes],{type}));
      const link=document.createElement('a');link.href=url;link.download=filename;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    notify(scope==='all'?'Exported '+count+' sculpt shape'+(count===1?'':'s')+' with a preview animation.':
      'Exported '+name+' as a '+format.toUpperCase()+' shape with a preview animation.');
  }catch(error){notify(error.message,true);}
  finally{renderSculptPanel();}
}
el('layer-shape-export').onclick=()=>saveSculptLayerShape('glb');
el('layer-shape-fbx').onclick=()=>saveSculptLayerShape('fbx');
el('sculpt-preset').addEventListener('change', (event) => {
  if (!viewport || event.target.value === 'custom') return;
  try {
    const settings = viewport.applySculptPreset(event.target.value);
    el('sculpt-brush').value = settings.brush;
    el('sculpt-radius').value = settings.radius;
    el('sculpt-radius-value').textContent = settings.radius.toFixed(2);
    el('sculpt-strength').value = settings.strength;
    el('sculpt-strength-value').textContent = settings.strength.toFixed(2);
    el('sculpt-falloff').value = settings.falloff;
    notify('Sculpt preset applied. Adjust any setting to customize it.');
  } catch (error) { notify(error.message || String(error), true); event.target.value = 'custom'; }
});
el('sculpt-mode').addEventListener('change', (event) => {
  try { viewport?.updateSculptSettings({ mode: event.target.value }); renderSculptPanel(); }
  catch (error) { notify(error.message || String(error), true); }
});
el('sculpt-mask-invert').addEventListener('click', () => {
  try { viewport?.invertSculptMask(); renderSculptPanel(); notify('Mask inverted.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('sculpt-mask-clear').addEventListener('click', () => {
  try { viewport?.clearSculptMask(); renderSculptPanel(); notify('Mask cleared.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('sculpt-brush').replaceChildren(...SCULPT_BRUSH_LIBRARY.map(({id,label})=>new Option(label,id)));
el('sculpt-brush').addEventListener('change', (event) => {
  try { viewport?.updateSculptSettings({ brush: event.target.value }); }
  catch (error) { notify(error.message || String(error), true); }
});
for (const axis of ['x', 'y', 'z']) {
  el(`sculpt-symmetry-${axis}`).addEventListener('change', () => {
    if (!viewport) return;
    const symmetry = ['x', 'y', 'z'].filter((item) => el(`sculpt-symmetry-${item}`).checked);
    try { viewport.updateSculptSettings({ symmetry }); renderSculptPanel(); }
    catch (error) { notify(error.message || String(error), true); }
  });
}

el('sculpt-undo').addEventListener('click', () => {
  if (!viewport) return;
  try { if (viewport.stepHistory('undo','sculpt')) notify('Sculpt edit undone.'); }
  catch (error) { notify(error.message,true); }
  renderSculptPanel();
});
el('sculpt-redo').addEventListener('click', () => {
  if (!viewport) return;
  try { if (viewport.stepHistory('redo','sculpt')) notify('Sculpt edit redone.'); }
  catch (error) { notify(error.message,true); }
  renderSculptPanel();
});
el('sculpt-cancel').addEventListener('click', () => {
  if (!viewport) return;
  viewport.cancelActiveSculptStroke();
  renderSculptPanel();
  notify('Active sculpt stroke cancelled.');
});
el('rig-auto').addEventListener('click', () => {
  if (!viewport) return;
  try {
    const rig = viewport.createAutoRig(3,el('rig-kind').value);
    renderRigPanel();
    renderAnimationPanelSafe();
    notify(`Bound ${rig.bones.length} bones with automatic vertex weights.`);
  } catch (error) { notify(error.message || String(error), true); }
});
function renderAnimationPanelSafe() { updateAnimationPanel(viewport?.describeAnimation()); }
el('rig-bone').addEventListener('change', () => {
  if (!viewport) return;
  try { viewport.setActiveRigBone(el('rig-bone').value); renderRigPanel(); }
  catch (error) { notify(error.message || String(error), true); }
});
el('rig-apply-rotation').addEventListener('click', () => {
  if (!viewport) return;
  try {
    const degrees = ['x', 'y', 'z'].map((axis) => Number(el(`rig-rotate-${axis}`).value));
    viewport.setActiveRigBoneRotation(degrees);
    const rig=viewport.riggedMeshes.get(viewport.selectedObject);
    rig.ik=false;
    if(viewport.selectedObject.userData.scultaControl) viewport.selectedObject.userData.scultaControl.ik=false;
    renderRigPanel();
    scheduleCheckpoint();
    notify('Bone rotation applied. Add a keyframe to animate it.');
  } catch (error) { notify(error.message || String(error), true); }
});
el('rig-keyframe').addEventListener('click', () => {
  if (!viewport) return;
  try {
    viewport.setRigBoneKeyframe(Number(el('animation-time').value));
    updateAnimationPanel(viewport.describeAnimation());
    notify('Skeletal keyframe recorded.');
  } catch (error) { notify(error.message || String(error), true); }
});

el('animation-keyframe').addEventListener('click', () => {
  if (!viewport) return;
  try { viewport.setAnimationKeyframe(Number(el('animation-time').value)); notify('Transform keyframe recorded.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('animation-play').addEventListener('click', () => {
  try { viewport.playAnimation(el('face-loop').checked); notify(viewport.describeAnimation().clothPreparing ? 'Preparing cloth. Stop to cancel.' : 'Animation playback started.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('animation-stop').addEventListener('click', () => { viewport?.stopAnimation(); notify('Animation playback stopped.'); });
el('animation-time').addEventListener('input', () => {
  if (!viewport) return;
  const requestedTime = Number(el('animation-time').value);
  try { viewport.stopAnimation(); viewport.seekAnimation(requestedTime); }
  catch (error) { notify(error.message || String(error), true); }
});

el('run-button').addEventListener('click', buildModel);
for (const direction of ['undo','redo']) {
  el(direction+'-button').onclick = () => changeHistory(direction).catch(error => notify(error.message,true));
}
el('reset-button').addEventListener('click', () => {
  if (!session || appBusy || !confirmReplace('Reset?')) return;
  pendingReset=resetModel().finally(()=>{ pendingReset=null; });
});
el('import-button').addEventListener('click', importMesh);
el('export-button').addEventListener('click', exportModel);
for (const button of document.querySelectorAll('[data-component-mode]')) {
  button.addEventListener('click', () => {
    if (!viewport) return;
    try { viewport.setComponentMode(button.dataset.componentMode); }
    catch (error) { notify(error.message || String(error), true); }
  });
}
el('transform-operation').addEventListener('change', () => {
  const isScale = el('transform-operation').value === 'scale';
  for (const axis of ['x', 'y', 'z']) el(`transform-${axis}`).value = isScale ? '1' : '0';
});
el('multi-pick').onclick=()=>{
  if(!viewport) return;
  viewport.multiPick=!viewport.multiPick;
  el('multi-pick').setAttribute('aria-pressed',String(viewport.multiPick));
};
el('clear-picks').onclick=()=>{
  if(!viewport) return;
  if(viewport.componentMode==='object') viewport.selectObject(null);
  else viewport.setComponentMode(viewport.componentMode);
};
for(const button of document.querySelectorAll('[data-mesh-tool]')) {
  button.onclick=()=>{
    if(!viewport || appBusy) return;
    const report=el('tool-report');
    try {
      const preview=el('preview-mesh').checked;
      const count=viewport.applyModelTool(button.dataset.meshTool,{
        preview,
        minEdge:el('refine-length').valueAsNumber,
        distance:el('mesh-distance').valueAsNumber,
        axis:Number(el('slice-axis').value),
        fraction:el('cut-factor').valueAsNumber/100,
        delta:['x','y','z'].map(axis=>el('transform-'+axis).valueAsNumber)
      });
      if(preview){
        report.textContent='Preview · '+count+' triangles. Clear Preview counts only to apply.';
        return;
      }
      currentRevision++;
      report.textContent=button.textContent+' · '+count+' triangles. Undo edit to restore.';
      notify(report.textContent);
    } catch(error) { report.textContent=error.message; notify(error.message,true); }
  };
}
el('apply-transform').addEventListener('click', () => {
  if (!viewport) return;
  try {
    const operation = el('transform-operation').value;
    const values = ['x', 'y', 'z'].map((axis) => Number(el(`transform-${axis}`).value));
    viewport.applyTransform({ operation, values });
    if(viewport.componentMode==='object')gap19Panel.recordApplied?.({op:operation,values});
    currentRevision += 1;
    notify(`${operation[0].toUpperCase() + operation.slice(1)} applied to the selected ${viewport.componentMode}.`);
  } catch (error) { notify(error.message || String(error), true); }
});
el('undo-edit-button').addEventListener('click', () => {
  if (!viewport) return;
  try {
    if (viewport.stepHistory('undo','viewport')) notify('Last viewport mesh edit undone.');
    else notify('There is no viewport mesh edit to undo.', true);
  } catch(error) { notify(error.message,true); }
});
for (const [id, operation] of [['extrude-face-button', 'extrude'], ['inset-face-button', 'inset']]) {
  el(id).addEventListener('click', () => {
    if (!viewport) return;
    try {
      const distance = Number(el('face-operation-distance').value);
      const result = viewport.applyFaceOperation(operation, distance);
      currentRevision += 1;
      notify(`${operation[0].toUpperCase() + operation.slice(1)} completed on ${result.selectedFaces} face${result.selectedFaces === 1 ? '' : 's'}.`);
    } catch (error) { notify(error.message || String(error), true); }
  });
}
el('inspect-button').addEventListener('click', showInspector);
el('close-inspector').addEventListener('click', () => { inspector.hidden = true; });
el('example-flange').addEventListener('click', () => applyExample('flange'));
el('example-enclosure').addEventListener('click', () => applyExample('enclosure'));
el('example-gear').addEventListener('click', () => applyExample('gear'));
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    if (!viewport) return;
    const view = button.dataset.view;
    if (view === 'fit') viewport.fit();
    else viewport.setView(view);
  });
}
el('bevel-edge-button').addEventListener('click', () => {
  if (!viewport) return;
  try {
    const width = Number(el('edge-bevel-width').value);
    const result = viewport.applyEdgeBevel(width);
    currentRevision += 1;
    notify(`Bevel created ${result.bevelFaces} face segments.`);
  } catch (error) { notify(error.message || String(error), true); }
});

for(const button of document.querySelectorAll('[data-add-mod]')) {
  button.onclick=()=>{
    try {
      viewport.addModifier(button.dataset.addMod,el('mod-target').value,el('mod-operation').value);
      renderModifierStack();
      el('modifier-stack-list').lastElementChild.scrollIntoView({block:'nearest'});
    } catch(error) { notify(error.message,true); }
  };
}
el('add-bevel-modifier').addEventListener('click', () => {
  try { viewport.addModifier('bevel'); renderModifierStack(); notify('Bevel modifier added.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('add-mirror-modifier').addEventListener('click', () => {
  try { viewport.addModifier('mirror'); renderModifierStack(); notify('Mirror modifier added.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('apply-modifiers').addEventListener('click', async () => {
  try { await protectScene(); viewport.applyModifiers(); renderModifierStack(); notify('Modifier stack applied permanently to the mesh.'); }
  catch (error) { notify(error.message || String(error), true); }
});
el('modifier-stack-list').addEventListener('click', (event) => {
  const button = event.target.closest('[data-modifier-action]');
  const card = event.target.closest('[data-modifier-id]');
  if (!button || !card || !viewport) return;
  try {
    const id = card.dataset.modifierId;
    const action = button.dataset.modifierAction;
    if (action === 'toggle') {
      const modifier = viewport.selectedModifierStack().find((item) => item.id === id);
      viewport.changeModifier(id, { enabled: !modifier.enabled });
    } else if(action==='link'){
      const m=viewport.selectedModifierStack().find(item=>item.id===id);
      viewport.changeModifier(id,{live:!m.live});
      scheduleCheckpoint();
    } else if(action==='refresh'){
      const target=viewport.captureTarget(viewport.selectedObject,el('mod-target').value);
      viewport.changeModifier(id,{target});
      scheduleCheckpoint();
    } else if (action === 'up') viewport.reorderModifier(id, -1);
    else if (action === 'down') viewport.reorderModifier(id, 1);
    else if (action === 'remove') viewport.deleteModifier(id);
    renderModifierStack();
  } catch (error) { notify(error.message || String(error), true); }
});
el('modifier-stack-list').addEventListener('change', (event) => {
  const input = event.target.closest('[data-modifier-prop]');
  const card = event.target.closest('[data-modifier-id]');
  if (!input || !card || !viewport) return;
  const prop = input.dataset.modifierProp;
  const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
  try { viewport.changeModifier(card.dataset.modifierId, { [prop]: value }); renderModifierStack(); }
  catch (error) { notify(error.message || String(error), true); renderModifierStack(); }
});

el('material-preset').addEventListener('change', (event) => {
  if (!event.target.value || !viewport) return;
  try { const preset=event.target.value; viewport.applyMaterialPreset(preset); gap19Panel.recordApplied?.({op:'material',changes:MATERIAL_PRESETS[preset]}); renderMaterialPanel(); notify(`${preset} material applied.`); }
  catch (error) { notify(error.message || String(error), true); }
});
for (const [id, property] of [
  ['material-color', 'color'],
  ['material-metalness', 'metalness'],
  ['material-roughness', 'roughness'],
  ['material-opacity', 'opacity'],
  ['material-emissive', 'emissive'],
  ['material-emissive-intensity', 'emissiveIntensity']
]) {
  el(id).addEventListener('input', (event) => {
    const output = el(`${id}-value`);
    if (output) output.textContent = Number(event.target.value).toFixed(2);
  });
  el(id).addEventListener('change', (event) => {
    if (!viewport) return;
    const value = event.target.type === 'number' || event.target.type === 'range' ? Number(event.target.value) : event.target.value;
    try { viewport.updateMaterial({ [property]: value }); gap19Panel.recordApplied?.({op:'material',changes:{[property]:value}}); renderMaterialPanel(); }
    catch (error) { notify(error.message || String(error), true); renderMaterialPanel(); }
  });
}
for(const clear of [false,true])el(clear?'trace-clear':'trace-apply').onclick=async()=>{try{const mesh=viewport?.selectedObject;if(appBusy||!mesh?.isMesh||Array.isArray(mesh.material)||viewport.componentMode!=='object')throw Error('Select single-slot mesh in Object mode.');
 const {validatePathtraceMaterial,setPathtraceMaterialOverride}=await import('./pathtrace-scene.mjs');const v=id=>el(id).valueAsNumber,change=clear?null:validatePathtraceMaterial({transmission:v('trace-transmission'),ior:v('trace-ior'),roughness:v('trace-roughness'),subsurface:v('trace-sss'),subsurfaceRadius:v('trace-radius'),absorption:[v('trace-abs-r'),v('trace-abs-g'),v('trace-abs-b')]});
 viewport.recordMaterialHistory(mesh);const mat=viewport.standardMaterials(mesh)[0];setPathtraceMaterialOverride(mat,change);viewport.hasEdits=true;renderMaterialPanel();scheduleCheckpoint();notify(clear?'CPU material override cleared.':'CPU material override applied.');
 }catch(e){notify(e.message,true);}};
el('material-slot').addEventListener('change',renderMaterialPanel);
el('material-texture-button').addEventListener('click', () => {
  try { NativeBridge.chooseTexture(); }
  catch (error) { notify(error.message || String(error), true); }
});
window.onNativeTextureImport = async (name, mime, encoded) => {
  if (!viewport) return;
  try {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) throw new Error('Choose a PNG, JPEG, or WebP image.');
    await viewport.setMaterialTexture(`data:${mime};base64,${encoded}`, name, el('material-slot').value);
    renderMaterialPanel();
    notify(viewport.selectedObject.geometry.attributes.uv ? 'Image texture applied to the selected mesh.' : 'Image loaded. Use Edit texture → Unwrap + pack to add UV coordinates.');
  } catch (error) { notify(error.message || String(error), true); }
};
window.onNativeTextureImportError = (_success, message) => notify(message || 'Texture import failed.', true);
el('material-clear-texture').addEventListener('click', () => {
  try { viewport?.clearMaterialTexture(el('material-slot').value); renderMaterialPanel(); notify('Image texture removed.'); }
  catch (error) { notify(error.message || String(error), true); }
});

el('spec-button').addEventListener('click', () => {
  if (!session) return;
  try {
    inspectorOutput.textContent = engine.spec({ dialect: 'pipe' });
    inspector.hidden = false;
    notify('Use the Sculta-Pipe reference in the report panel.');
  } catch (error) { notify(error.message || String(error), true); }
});
el('code-editor').addEventListener('input', () => {
  updateLineCount();
  persistDraft();
});
el('code-editor').addEventListener('keydown', (event) => {
  if (event.key === 'Tab') {
    event.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    editor.setRangeText('  ', start, end, 'end');
    updateLineCount();
    persistDraft();
  }
});

async function loadEngine() {
  const response = await fetch('./engine/sculta.wasm');
  if (!response.ok) throw new Error(`WASM asset unavailable (${response.status}). Run scripts/prepare-engine.sh before building.`);
  engine = await loadSculta(response);
  session = engine.createSession();
  return restoreMeshes();
}

async function startEngine() {
  try {
    const restoredMeshes = await loadEngine();
    await ensureViewport();
    setStatus('ready', 'Local engine ready');
    setBusy(false);
    messageText.textContent = restoredMeshes
      ? `Sculta is ready. Restored ${restoredMeshes} imported mesh asset${restoredMeshes === 1 ? '' : 's'} from this device.`
      : 'Sculta WASM is loaded locally. Models and exports stay on this device.';
    await buildModel();
  } catch (error) {
    setStatus('error', 'Engine failed to load');
    notify(error.message || String(error), true);
    messageText.textContent = 'The app shell loaded, but the Sculta engine asset could not start.';
  }
}

function renderLevels(canSculpt) {
  const mesh=viewport.selectedObject;
  const state=levelsFor.get(mesh);
  const index=state?.active ?? 0;
  const highest=(state?.levels.length ?? 1)-1;
  const triangles=(mesh?.geometry?.index?.count || 0)/3;
  const busy=appBusy || !canSculpt || !viewport.sculptMode || Boolean(viewport.sculptStroke);
  const select=el('level-select');
  if (select.options.length!==highest+1) {
    select.replaceChildren();
    for(let i=0;i<=highest;i++) select.add(new Option(i ? 'Level '+i : 'Base',String(i)));
  }
  select.value=String(index);
  const layered=layersFor.has(mesh);
  select.disabled=busy||!highest;
  el('level-stats').textContent=triangles ? triangles.toLocaleString()+' TRIANGLES' : 'SELECT A MESH';
  const budget=levelTriangleLimit(state);
  const limit=index>=MAX_LEVEL || triangles*4>budget;
  el('level-add').disabled=busy||!triangles||index!==highest||limit;
  el('level-method').disabled=el('level-add').disabled;
  el('level-next').textContent=!triangles ? 'Select an indexed mesh in Object mode.'
    : !viewport.sculptMode ? 'Enter Sculpt Mode to work with levels.'
    : layered ? (index===highest?'Subdivision carries editable layers to the new level.':'Brush edits carry forward; fine layers stay on Level '+highest+'.')
    : index!==highest ? 'Choose the highest level to subdivide again.'
    : limit ? 'Limit reached · no further subdivision available.'
    : 'Next level · '+(triangles*4).toLocaleString()+' triangles of '+budget.toLocaleString();
}

el('level-select').onchange=event=>{
  try { viewport.chooseSculptLevel(Number(event.target.value)); }
  catch(error) { notify(error.message,true); renderSculptPanel(); }
};
el('level-add').onclick=()=>{
  try { viewport.addSculptLevel(undefined,true,el('level-method').value); }
  catch(error) { notify(error.message,true); }
};

let checkpointTimer, checkpointGeneration=0, checkpointBusy=false;
// Store the index and payloads in one transaction. Quota failures roll back pruning.
async function checkpointHistory(store) {
  const history = await idbRequest(store.get('history'));
  if (history) return history;
  const old = await idbRequest(store.get('sculpt'));
  return old ? [{id:'sculpt', name:old.project?.name || 'Legacy checkpoint', time:old.time}] : [];
}

async function listCheckpoints() {
  const db = await openAssetStore();
  return checkpointHistory(db.transaction('checkpoints').objectStore('checkpoints'));
}

async function saveCheckpoint(snapshot, current) {
  const db = await openAssetStore();
  const tx = db.transaction('checkpoints','readwrite');
  const store = tx.objectStore('checkpoints');
  const history = await checkpointHistory(store);
  if (!current()) return;
  const entry = {id:crypto.randomUUID(), time:Date.now(), name:snapshot.project.name};
  await new Promise((resolve,reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Storage unavailable.'));
    try {
      store.add(snapshot.packageBytes,entry.id);
      for (const expired of history.slice(2)) store.delete(expired.id);
      store.put([entry,...history.slice(0,2)],'history');
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
  return entry;
}

function displayCheckpoint(saved) {
  el('level-recover').disabled=!saved;
  el('level-save').textContent=saved ? 'Saved locally · '+new Date(saved.time).toLocaleTimeString() : 'No checkpoint yet';
}

function scheduleCheckpoint(immediate = false) {
  if(viewport?.fileScenePage){el('level-save').textContent='Archive page · use Commit edited page';return;}
  if (!viewport?.modelRoot) return notify('Build or open a scene before saving.', true);
  const generation=++checkpointGeneration;
  const root=viewport.modelRoot;
  clearTimeout(checkpointTimer);
  el('level-save').textContent='Checkpoint pending…';
  async function save() {
    if(generation!==checkpointGeneration) return;
    if(root!==viewport.modelRoot) {
      el('level-save').textContent='Scene changed before autosave';
      return;
    }
    if(checkpointBusy || viewport.sculptStroke || viewport.paint?.drawing || viewport.weights || appBusy) {
      checkpointTimer=setTimeout(save,500);
      return;
    }
    checkpointBusy=true;
    try {
      const snapshot = await snapshotProject(true);
      const current = () => root === viewport.modelRoot && generation === checkpointGeneration;
      if (!current()) return;
      if (viewport.sculptStroke || viewport.paint?.drawing || viewport.weights) {
        checkpointTimer=setTimeout(save,500);
        return;
      }
      const saved = await saveCheckpoint(snapshot,current);
      if (saved && current()) displayCheckpoint(saved);
    } catch(error) {
      // A slow texture snapshot may finish after a different project opens.
      // Its result has no bearing on the replacement scene or a newer save.
      if (generation!==checkpointGeneration) return;
      if (root!==viewport?.modelRoot) {
        el('level-save').textContent='Scene changed before autosave';
        return;
      }
      el('level-save').textContent='Local save failed · export a copy';
      notify(error.message,true);
    } finally { checkpointBusy=false; }
  }
  checkpointTimer=setTimeout(save,immediate === true ? 0 : 900);
}

const checkpointChoice = el('checkpoint-choice');
const checkpointDialog = el('level-dialog');
let recovery = [];
el('checkpoint-save').onclick = () => {
  try { viewport?.finishWeightPaint(); scheduleCheckpoint(true); }
  catch(error) { notify(error.message,true); }
};
el('level-recover').onclick = async () => {
  try {
    recovery = await listCheckpoints();
    if (!recovery.length) throw Error('No saved checkpoint.');
    checkpointChoice.replaceChildren(...recovery.map((item,index) =>
      new Option(item.name + ' · ' + new Date(item.time).toLocaleString(),index)));
    el('level-description').textContent = 'Choose the scene you want to restore.';
    el('level-confirm').disabled = false;
    checkpointDialog.showModal();
  } catch(error) { notify(error.message,true); }
};
el('level-cancel').onclick = () => checkpointDialog.close();
checkpointDialog.oncancel = event => {
  if (checkpointChoice.disabled) event.preventDefault();
};
el('level-confirm').onclick = async () => {
  const entry = recovery[checkpointChoice.selectedIndex];
  if (!entry || appBusy || checkpointBusy) {
    el('level-description').textContent = 'Wait for saving or building to finish, then retry.';
    return;
  }
  el('level-confirm').disabled = checkpointChoice.disabled = el('level-cancel').disabled = true;
  try {
    const db = await openAssetStore();
    const saved = await idbRequest(db.transaction('checkpoints').objectStore('checkpoints').get(entry.id));
    let decoded;
    try {
      if (!saved) throw Error('Missing checkpoint.');
      decoded = entry.id !== 'sculpt' ? unpackProject(saved)
        : saved.packageBytes ? unpackProject(saved.packageBytes) : {project:parseProject(saved.project)};
      if (!decoded.bytes && !decoded.project.sceneSnapshot) throw Error('Missing scene.');
    } catch {
      checkpointChoice.selectedOptions[0].disabled = true;
      const next = Array.from(checkpointChoice.options).findIndex(option => !option.disabled);
      checkpointChoice.selectedIndex = next;
      el('level-description').textContent = next < 0 ? 'No readable checkpoints remain.'
        : 'That copy is missing or damaged. Check the alternative above before restoring.';
      return;
    }
    clearTimeout(checkpointTimer);
    checkpointGeneration++;
    await openProject(decoded.project,decoded.bytes);
    checkpointDialog.close();
    el('level-save').textContent = 'Restored · ' + new Date(entry.time).toLocaleString();
  } catch(error) {
    el('level-description').textContent = error.message;
  } finally {
    checkpointChoice.disabled = el('level-cancel').disabled = false;
    el('level-confirm').disabled = checkpointChoice.selectedIndex < 0;
  }
};
listCheckpoints().then(items=>displayCheckpoint(items[0])).catch(()=>{ el('level-save').textContent='Local storage unavailable'; });

const gap15CachePanel=mountGap15CachePanel({container:document.querySelector('.preview-panel'),requestImport:typeof NativeBridge!=='undefined'&&NativeBridge.chooseImport?()=>NativeBridge.chooseImport():null,saveFrame:(name,bytes)=>NativeBridge.saveExport(name,'model/gltf-binary',bytesToBase64(bytes))});
const gap19Panel=mountGap19Panel({container:document.querySelector('.preview-panel'),view:()=>viewport,notify,canEdit:()=>!appBusy,requestExport:format=>{el('export-format').value=format;return exportModel();},requestImport:()=>importMesh(),requestProjectVersion:(note,guard,signal)=>gap16Panel.saveAddonVersion(note,guard,signal),fileContext:()=>({root:viewport?.modelRoot?.uuid??null,project:el('project-name').value||'Untitled Project',revision:currentRevision}),changed:()=>{currentRevision++;scheduleCheckpoint();updateHistoryButtons();}});
bindRegions(() => viewport,notify,renderSculptPanel);
const gap16Panel=bindGap16Panel({view:()=>viewport,snapshot:projectFile,restore:async data=>{const {project,bytes}=unpackProject(data);await openProject(project,bytes);},notify,checkpoint:()=>scheduleCheckpoint(),projectId:()=>activeProjectIdentity,busy:()=>appBusy,save:(name,bytes)=>NativeBridge.saveExport(name,'application/octet-stream',bytesToBase64(bytes)),chooseImport:()=>NativeBridge.chooseImport(),chooseExternalProject:()=>{if(!NativeBridge?.chooseExternalProject)throw Error('External source picker unavailable.');NativeBridge.chooseExternalProject();},validateSources:async rows=>{const temp=engine.createSession();try{for(const {name,bytes} of rows)temp.insertAsset(name,bytes);}finally{temp.free();}},activateSources:async rows=>{for(const {name,bytes} of rows)session.insertAsset(name,bytes);}});
startEngine();
bindRemeshPanel(() => viewport, notify,protectScene);

import {bindCage} from './cage-editor.mjs';
bindCage(()=>viewport,notify,scheduleCheckpoint,createBase);
el('cage-rest-copy').onclick=()=>{
  if(appBusy||!viewport)return;
  try{
    viewport.makeRetopoRestCopy();
    renderSculptPanel();scheduleCheckpoint();
    notify('Rest-pose copy added beside the rig. Select Build cage to retopologize it.');
  }catch(error){notify(error.message,true);}
};

import {bindTexture} from './texture-editor.mjs';
import {addDetail,bindUvTools,quickUnwrap} from './uv-tools.mjs';
const prepareSurface=bindTexture(()=>viewport,notify,scheduleCheckpoint,protectScene);
bindUvTools(()=>viewport,scheduleCheckpoint,notify);
el('uv-open').addEventListener('click',updateTextureMode);
function updateTextureMode(){
  if(viewport?.paint && ['clay','solid'].includes(el('studio-mode').value)) {
    el('studio-mode').value='material';
    viewport.studio.update({mode:'material'});
    el('studio-info').textContent='';
  }
  renderMaterialPanel();
}

el('studio').addEventListener('input',event=>{
  const input=event.target;
  if(!viewport?.studio || !input.id.startsWith('studio-')) return;
  if(input.nextElementSibling?.tagName==='OUTPUT') input.nextElementSibling.value=input.value;
  const value=input.type==='range'||['studio-size','studio-fps'].includes(input.id)?Number(input.value):input.type==='checkbox'?input.checked:input.value;
  el('studio-info').textContent=viewport.studio.update({[input.id.slice(7)]:value});
});

import {bindCharacter,refreshCharacter} from './character-editor.mjs';
bindCharacter(()=>viewport,notify,renderRigPanel,scheduleCheckpoint,protectScene);
bindCustomRigPreview(()=>viewport,notify,()=>{
  renderRigPanel();
  renderAnimationPanelSafe();
  scheduleCheckpoint();
});

import {bindFace,syncFace} from './face-editor.mjs';
bindFace(()=>viewport,notify,scheduleCheckpoint);

import {bindVessel} from './vessel-editor.mjs';
import {bindBases} from './base-editor.mjs';
import {bindR15,disposeStarter} from './r15-editor.mjs';
import {blocky} from './blocky.mjs';
import {monster} from './monster.mjs';
import {bindMonster} from './monster-editor.mjs';
import {bindGarments,dress} from './garment-editor.mjs';
import {inspectR15,stud} from './r15.mjs';
async function createBase(base,animation,clips,reviewed=false){
  if(appBusy||!session) throw Error('Wait for the current build.');
  if(!reviewed&&(viewport?.modelRoot||editor.value.trim())&&!window.confirm('Replace the current scene and script with '+base.name+'? Save your project first to keep it.')) return;
  setBusy(true);
  try{
    await protectScene(false);
    const view=await ensureViewport();
    if(!view) throw Error('The interactive viewport is unavailable.');
    const data=new Uint8Array(await view.gltfExporter.parseAsync(base,{binary:true,animations:clips??[]}));
    const procedural=base.userData.scultaProcedural;
    const patch=base.userData.scultaSurface;
    const landscape=base.userData.scultaLandscape;
    const vessel=base.userData.scultaLathe;
    const panels=base.userData.scultaQuadPanels;
    const creature=!!base.userData.scultaMonster,person=clips&&!creature;
    const filename=procedural||patch||landscape||vessel||panels||person?base.name+'-'+base.uuid+'.glb':
      [base.name,...Object.values(base.userData.scultaBase??base.userData.scultaBlocky??base.userData.scultaMonster??{scale:base.userData.r15Percent})].join('-').replaceAll('#','')+'.glb';
    await persistMesh(filename,data);
    await renderCurrent(data,animation);
    activeProjectIdentity=undefined;
    session.tx('reset');
    editor.value=base.name+' = load("'+filename+'")\n';
    if(person) el('project-name').value='Original Character';
    updateLineCount();
    persistDraft();
    if(procedural){
      view.selectObject(view.sceneItems.find(item=>item.type==='Mesh')?.id);
      buildTime.textContent=base.name+' · REV '+(++currentRevision);
      inspectorOutput.textContent=base.name+' · '+procedural.triangles+' triangles';
      if(el('preflight').open)checkExport();
      scheduleCheckpoint();notify('Procedural meshes baked. Save the project to retain your graph.');return true;
    }
    if(patch||landscape||vessel||panels){
      view.selectObject(view.modelRoot.getObjectByName(base.name).uuid);
      buildTime.textContent=base.name+' · REV '+(++currentRevision);
      inspectorOutput.textContent=base.name+' · '+base.geometry.index.count/3+' triangles';
      if(el('preflight').open) checkExport();
      scheduleCheckpoint();
      notify(patch?'Surface ready.':landscape?'Landscape ready.':panels?'Quad cage ready. Select an edge to cut a loop.':'Vessel created. Save a project to keep the shape and recipe.');
      return true;
    }
    if(person){
      const [{name,duration}]=clips;
      view.selectObject(view.modelRoot.getObjectByName('Body').uuid);
      buildTime.textContent='Original character · REV '+(++currentRevision);
      inspectorOutput.textContent='Rigged body and hair · '+name+', '+duration.toFixed(1)+' seconds';
      el('original-character').open=false;
      if(el('preflight').open) checkExport();
      scheduleCheckpoint();
      notify('Character ready. Play the '+name+', save a Sculta project, or export Binary FBX.');
      return true;
    }
    if(animation){
      view.selectObject(view.modelRoot.getObjectByName(creature?'Body':'LowerTorso_Geo').uuid);
      buildTime.textContent=(creature?'Monster':'R15 starter')+' · REV '+(++currentRevision);
      inspectorOutput.textContent=base.name+(creature?' · rigged skin, teeth and eyes':' · 15 body parts');
      if(el('preflight').open) checkExport();
      scheduleCheckpoint();
      notify(base.name+(creature?' created. Play a clip, or select a bone to pose it.':' created. Select a bone to pose the character.'));
      return true;
    }
    el('rig-kind').value=base.userData.scultaBase.kind==='creature'?'quad':'human';
    currentRevision++;
    buildTime.textContent='Character base · REV '+currentRevision;
    inspectorOutput.textContent=base.name+' · '+base.geometry.index.count/3+' triangles';
    el('base-studio').open=false;
    if(el('preflight').open) checkExport();
    scheduleCheckpoint();
    notify(base.name+' created. Select the mesh and tap Auto rig for fitted joints.');
  }finally{setBusy(false);}
}
bindBases(createBase,notify);
bindOriginalCharacter(createBase,notify,()=>viewport?.selectedObject);

bindVessel(()=>viewport,createBase);
bindLandscape(()=>viewport,createBase);
pgEditor=mountPgEditor(el('pg-root'),{
 registry:pgRegistry,initialGraph:pgPresets[0].graph,presets:pgPresets,
 validate:g=>normalizePg(g,pgRegistry,{allowIncomplete:true}),
 onChange:g=>{pgDraft=g;clearPgPreview();if(viewport?.modelRoot)scheduleCheckpoint();else if(session)el('export-button').disabled=false;},
 evaluate:evaluateInWorker,
 onImportRequest:globalThis.NativeBridge?.chooseImport?()=>NativeBridge.chooseImport():undefined,
 onExportPreset:globalThis.NativeBridge?.saveExport?(name,text)=>NativeBridge.saveExport(name,'application/json',bytesToBase64(new TextEncoder().encode(text))):undefined,
 onPreview:async(geometry,graph,signal)=>{
  const view=await ensureViewport();if(!view)throw Error('Interactive viewport unavailable.');
  const THREE=await import('../vendor/three/build/three.module.js');
  if(signal.aborted)return;
  const group=geometry.groups?instancesToGroup(THREE,geometry,{name:'Procedural preview',graph}):geometryToGroup(THREE,geometry,{name:'Procedural preview'});
  if(signal.aborted){if(group.userData.scultaProcedural?.instancePreview)disposeInstanceGroup(group);else disposePgGroup(group);return;}
  clearPgPreview();pgPreview=group;view.scene.add(group);
  if(group.userData.scultaProcedural?.instancePreview){
   const lod=el('pg-instance-lod'),wind=el('pg-instance-wind');
   view.onProceduralFrame=now=>{if(pgPreview===group)updateInstancePreview(group,view.camera,now/1000,{lod:lod.checked,wind:wind.valueAsNumber});};
  }
  if(view.modelRoot){pgHiddenRoot=view.modelRoot;pgHiddenVisibility=pgHiddenRoot.visible;pgHiddenRoot.visible=false;}
  const bounds=new THREE.Box3().setFromObject(group),sphere=bounds.getBoundingSphere(new THREE.Sphere());
  if(!bounds.isEmpty()){
   const r=Math.max(.01,sphere.radius),distance=r/Math.sin(THREE.MathUtils.degToRad(view.camera.fov*.5))*1.4;
   view.controls.target.copy(sphere.center);view.camera.position.copy(sphere.center).add(new THREE.Vector3(1,.78,1).normalize().multiplyScalar(distance));
   view.camera.near=Math.max(.001,r/1000);view.camera.far=Math.max(1000,r*1000);view.camera.updateProjectionMatrix();view.controls.minDistance=r/100;view.controls.maxDistance=r*100;view.controls.update();
  }
  previewPlaceholder.hidden=true;previewImage.hidden=true;viewportCanvas.hidden=false;previewState.textContent='PROCEDURAL PREVIEW';
 },
 onBake:async(geometry,graph,signal)=>{
  const THREE=await import('../vendor/three/build/three.module.js');if(signal.aborted)return;
  const group=geometryToGroup(THREE,splitForStudio(geometry),{name:'Procedural',graph});
  try{clearPgPreview();pgDraft=graph;const made=await createBase(group);if(!made)throw Error('Bake cancelled; current scene kept.');}
  finally{disposePgGroup(group);}
 }
});
el('pg-clear-preview').onclick=()=>{pgEditor.cancel();clearPgPreview();if(viewport?.modelRoot){viewport.fit();previewState.textContent='LIVE VIEWPORT';}else{previewPlaceholder.hidden=false;previewState.textContent='AWAITING BUILD';}};
el('pg-export-roblox').onclick=async()=>{
 if(pgEditor?.busy||appBusy){notify('Wait for the current procedural preview or bake to finish.',true);return;}
 const button=el('pg-export-roblox');button.disabled=true;
 try{
  pgEditor.cancel();clearPgPreview();
  const graph=pgEditor.getGraph(), result=await evaluateInWorker(graph,{quality:'final'});
  const {bytes,manifest}=createProceduralRobloxPackage(result,{name:el('project-name').value||'Procedural',graph,studsPerUnit:el('pg-stud-scale').valueAsNumber});
  NativeBridge.saveExport('Sculta-Procedural-Roblox.zip','application/zip',bytesToBase64(bytes));
  notify('Static Roblox package prepared. Import Procedural.glb in Studio and read Manifest.json.');
 }catch(error){notify(error.message,true);}finally{button.disabled=false;}
};
el('pg-read-legacy').onclick=()=>{try{
 const spec=viewport?.modelRoot?.getObjectByName('Landscape')?.userData.scultaLandscape;
 if(!spec)throw Error('Open a legacy landscape first.');
 const graph=legacyToGeometryGraph(spec);pgEditor.loadGraph(graph);pgDraft=graph;scheduleCheckpoint();notify('Legacy landscape recipe migrated without modifying the scene.');
 }catch(e){notify(e.message,true);}};
el('pg-read-baked').onclick=()=>{try{
 let graph;viewport?.modelRoot?.traverse(o=>{graph??=o.userData.scultaProcedural?.graph;});
 if(!graph)throw Error('No baked procedural recipe in this scene.');
 pgDraft=normalizePg(graph,pgRegistry,{allowIncomplete:true});pgEditor.loadGraph(pgDraft);scheduleCheckpoint();
 }catch(e){notify(e.message,true);}};
el('procedural').addEventListener('toggle',()=>{if(!el('procedural').open){pgEditor.cancel();clearPgPreview();if(viewport?.modelRoot)viewport.fit();}});
window.addEventListener('sculta-native-pause',()=>{pgEditor?.cancel();disposePgWorker();clearPgPreview();});

bindSurface(()=>viewport,createBase,scheduleCheckpoint,()=>appBusy);
bindLibrary(()=>viewport,()=>appBusy,scheduleCheckpoint,renderMaterialPanel);
bindStarterModels(()=>viewport,()=>appBusy,scheduleCheckpoint,renderMaterialPanel);
bindMakeTools(()=>viewport,()=>appBusy,scheduleCheckpoint,renderMaterialPanel);
listMotionBones=bindQuickMotion(()=>viewport,()=>appBusy,scheduleCheckpoint);
motionEventsPanel=mountMotionEvents(el('rig-motion-events-root'),{getState:()=>viewport?.riggedMeshes.get(viewport.selectedObject),playhead:()=>viewport?.animationCurrentTime??0,onChange:()=>{if(viewport){viewport.hasEdits=true;scheduleCheckpoint();}}});
assetHost=createAssetHost({
 captureMotion:async(kind,name)=>{const {captureMotionFromViewport}=await import('./asset-library-motion.mjs');return captureMotionFromViewport(viewport,{kind,name});},
 restoreMotion:async(motion,options)=>{const {applyMotionToRigState}=await import('./asset-library-motion.mjs');const view=viewport,mesh=view?.selectedObject,state=view?.riggedMeshes.get(mesh);if(!state||view.animationPlaying||view.componentMode!=='object'||view.weights||view.sculptStroke)throw Error('Select an editable rig in Object mode and pause playback.');if(!confirm('Apply '+motion.name+' to the selected rig? The current matching '+(motion.kind==='pose'?'pose':'keyed tracks')+' will be replaced.'))return false;const backup=await snapshotProject(true);await saveCheckpoint(backup,()=>view===viewport&&mesh===view.selectedObject);if(view!==viewport||mesh!==view.selectedObject||state!==view.riggedMeshes.get(mesh))throw Error('Rig selection changed. Retry.');const result=applyMotionToRigState(motion,state,options);if(motion.kind==='animation')view.applyAnimationPose(0);else view.updateRigPose(mesh,state);view.hasEdits=true;view.onAnimationChange(view.describeAnimation());view.onEditChange(view.describeEditState());motionEventsPanel?.refresh();scheduleCheckpoint();return result;},

 snapshot:async()=>{if(!viewport?.modelRoot||viewport.sculptStroke||viewport.paint?.drawing||viewport.weights||viewport.animationPlaying)throw Error('Open a scene in Object mode and pause editing/playback.');return snapshotProject(true);},
 thumbnail:async()=>{const source=viewport?.canvas;if(!source)return null;const canvas=document.createElement('canvas');canvas.width=224;canvas.height=224;const data=await viewport.exportPngBytes();const image=await createImageBitmap(new Blob([data],{type:'image/png'}));try{const ctx=canvas.getContext('2d');const f=Math.min(224/image.width,224/image.height);ctx.fillStyle='#182329';ctx.fillRect(0,0,224,224);ctx.drawImage(image,(224-image.width*f)/2,(224-image.height*f)/2,image.width*f,image.height*f);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));return new Uint8Array(await blob.arrayBuffer());}finally{image.close();}},
 restore:async({project,scene,skipped},manifest)=>{await openProject(project,scene);if(skipped?.length)notify('Inserted. Not added: '+skipped.join('; ')+'. The library copy still has them.');const stable=manifest.metadata?.effectTarget;
   if(stable&&project.workspace?.effects&&viewport?.modelRoot){let target,index=0;viewport.modelRoot.traverse(o=>{if(o.isMesh&&!o.userData.componentOverlay){index++;if(o.userData.scultaAnimationId===stable)target=index+' · '+(o.name||'Mesh').slice(0,200);}});if(target)loadEffects(viewport.modelRoot,{...project.workspace.effects,target});}
  },
 restoreLegacy:async(bytes,m)=>{await protectScene();const name='Legacy-'+m.assetId.replace(/[^A-Za-z0-9_-]/g,'_')+'.glb';await persistMesh(name,bytes);await renderCurrent(bytes);editor.value='asset = load("'+name+'")\n';el('project-name').value=m.name;persistDraft();updateLineCount();},
 confirmReplace:name=>window.confirm('Open '+name+' and replace the current scene? Save your current project first.'),
 busy:()=>appBusy,
 saveFile:(name,mime,bytes)=>NativeBridge.saveExport(safeFilename(name),mime,bytesToBase64(bytes)),
 chooseFile:()=>NativeBridge.chooseImport(),
 benchmark:async id=>{
  const {materializeBenchmark,renderBenchmarkThumbnail}=await import('./asset-library-benchmarks.mjs');
  const {root,clips,descriptor,recipe,extras,motion}=await materializeBenchmark(id);
  const view=await ensureViewport();if(!view)throw Error('Interactive viewport unavailable.');
  try{const scene=new Uint8Array(await view.gltfExporter.parseAsync(root,{binary:true,animations:clips??[],onlyVisible:false}));
   const project=createProject({name:descriptor.name,script:'// Editable benchmark assembly. Open from the asset library.',rigs:extras?.rigs??[],workspace:{position:[4,3,4],target:[0,0,0],mode:'all',...(extras?.effects?{effects:extras.effects}:{})}});
   const entry=captureAssembly(project,scene);entry.fields={name:descriptor.name,kind:({prop:'mesh',environment:'scene',effects:'effect',animation:'animation',character:'character',procedural:'procedural'})[descriptor.category]??'assembly',collection:'Benchmarks',tags:[descriptor.category??'benchmark'],license:'See bundled notices',provenance:{source:'Sculta original benchmark',recipe:recipe??descriptor.id,notice:descriptor.provenance??'original'}};entry.motion=motion;entry.summary={...entry.summary,benchmark:descriptor.id,...(extras?.effectTarget?{effectTarget:extras.effectTarget}:{})};try{entry.thumbnail=await renderBenchmarkThumbnail(root,clips);}catch{}return entry;
  }finally{root.traverse(o=>{o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m?.dispose();});}
 }
});
completeLibrary=mountAssetLibrary(el('complete-library-root'),{
 ...assetHost,appendAssembly:item=>assetHost.insert(item,{additive:true}),makeUnique:item=>assetHost.insert(item,{makeUnique:true}),createRevision:item=>assetHost.saveRevision(item),
 fork:(item,revisionId,name)=>assetHost.fork({...item,revisionId:typeof revisionId==='string'?revisionId:revisionId?.revisionId},name||item.name+' copy'),
 rollback:(item,revision)=>assetHost.rollback(item,typeof revision==='string'?revision:revision.revisionId),
 ...(globalThis.NativeBridge?.chooseAssetResource?{requestRelink:(item,{hash})=>{if(pendingAssetRelink)throw Error('Finish resource selection first.');pendingAssetRelink={item,hash};try{NativeBridge.chooseAssetResource();}catch(e){pendingAssetRelink=null;throw e;}}}:{}),
 actionLabel:'Open assembly'
});

window.addEventListener('sculta-native-pause',()=>completeLibrary?.nativePause());
el('al-migrate-legacy').onclick=async()=>{try{const r=await assetHost.migrate();el('al-bridge-status').textContent=r.migrated+' copied, '+r.skipped+' already copied. Legacy originals preserved.';await completeLibrary.refresh();}catch(e){notify(e.message,true);}};
el('al-collect').onclick=async()=>{try{const r=await assetHost.garbageCollect({dryRun:true});el('al-bridge-status').textContent=r.count+' unreferenced cache objects · '+r.bytes+' bytes. Revisions retained.';if(r.count&&confirm('Remove only these unreferenced cache objects?'))await assetHost.garbageCollect({dryRun:false});}catch(e){notify(e.message,true);}};
el('al-benchmarks').addEventListener('toggle',async()=>{if(!el('al-benchmarks').open||el('al-benchmark-select').options.length)return;try{const {benchmarkAssets}=await import('./asset-library-benchmarks.mjs');el('al-benchmark-select').replaceChildren(...benchmarkAssets.map(a=>new Option(a.name,a.id)));}catch(e){notify(e.message,true);}});
el('al-benchmark-create').onclick=async()=>{try{const a=await assetHost.createBenchmark(el('al-benchmark-select').value);notify(a.name+' generated into library.');await completeLibrary.refresh();}catch(e){notify(e.message,true);}};

bindR15(()=>viewport,createBase,scheduleCheckpoint);
bindMonster(createBase);
bindGarments(()=>viewport,scheduleCheckpoint);
bindMotion(()=>viewport,scheduleCheckpoint);
bindClipGraph(()=>viewport,scheduleCheckpoint);
installAnimationFile({after:el('clip-graph'),view:()=>viewport,save:scheduleCheckpoint});
const motionStudio=installMotionStudio({root:el('clip-graph'),getView:()=>viewport,save:scheduleCheckpoint});
installProceduralPanel({view:()=>viewport,save:scheduleCheckpoint});
cinematic=installCinematic({getView:()=>viewport,save:scheduleCheckpoint,notify,dialog:el('render-progress'),
  saveFile(name,mime,bytes){
    if(!globalThis.NativeBridge?.saveExport) throw Error('Saving files needs the Android app.');
    NativeBridge.saveExport(safeFilename(el('project-name').value)+'-'+name,mime,bytesToBase64(bytes));
  }});
refreshNla=installNla({after:el('motion-panel'),view:()=>viewport,save:scheduleCheckpoint,
  saveFile(name,type,bytes){
    if(globalThis.NativeBridge?.saveExport) return NativeBridge.saveExport(name,type,bytesToBase64(bytes));
    const url=URL.createObjectURL(new Blob([bytes],{type}));
    const link=document.createElement('a');link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }});
bindWardrobe(()=>viewport,scheduleCheckpoint);
bindGap5RigPanel(()=>viewport,scheduleCheckpoint);
function findPhysicsBakeTarget(root, targetId) {
  if (!root || !targetId) return null;
  let match = null;
  root.traverse?.((obj) => {
    if (match) return;
    const animId = viewport?.animationObjectId?.(obj, false);
    if (animId === targetId || obj.name === targetId || obj.uuid === targetId || obj.userData?.physicsBodyId === targetId) {
      match = obj;
    }
  });
  return match;
}

function addBakedPhysicsClip(tracks, contract = null) {
  const rawTracks = Array.isArray(tracks)
    ? tracks
    : Array.isArray(tracks?.tracks)
      ? tracks.tracks
      : Array.isArray(tracks?.keyframes)
        ? [tracks]
        : Array.isArray(contract?.tracks)
          ? contract.tracks
          : [];
  const applied = [];
  const preserved = [];
  const skipped = [];
  const host = gap7Physics?.host;
  if (host) {
    if (!Array.isArray(host.bakedClips)) host.bakedClips = [];
    const baseId = String(contract?.targetId || rawTracks[0]?.objectId || 'physics-bake');
    let clipId = `bake-${baseId}`;
    let suffix = 2;
    while (host.bakedClips.some((c) => c?.id === clipId)) clipId = `bake-${baseId}-${suffix++}`;
    host.bakedClips.push({
      id: clipId,
      contract: contract ? structuredClone(contract) : null,
      tracks: structuredClone(rawTracks)
    });
  }
  if (viewport?.modelRoot && viewport.animationTracks instanceof Map) {
    for (const track of rawTracks) {
      if (!track?.objectId || !Array.isArray(track.keyframes) || !track.keyframes.length) {
        skipped.push(track?.objectId ?? null);
        continue;
      }
      const target = findPhysicsBakeTarget(viewport.modelRoot, track.objectId);
      if (!target) {
        skipped.push(track.objectId);
        continue;
      }
      const animId = viewport.animationObjectId(target, true);
      const existing = viewport.animationTracks.get(animId);
      if (existing?.keyframes?.length) {
        preserved.push(animId);
        continue;
      }
      const bakedTrack = createAnimationTrack(animId, structuredClone(track.keyframes), Boolean(track.step));
      viewport.animationTracks.set(animId, bakedTrack);
      applied.push(animId);
    }
    if (applied.length) {
      viewport.hasEdits = true;
      renderAnimationPanelSafe();
      scheduleCheckpoint();
    }
  }
  return { ok: true, applied, preserved, skipped };
}

const gap7Physics = bindGap7PhysicsPanel(() => viewport, scheduleCheckpoint, {
  onBake: addBakedPhysicsClip,
  addBakedClip: addBakedPhysicsClip
});
if (gap7Physics?.host && typeof gap7Physics.host.addBakedClip !== 'function') {
  gap7Physics.host.addBakedClip = addBakedPhysicsClip;
}
window.__gap7Physics = gap7Physics;
window.__gap14=bindAiPanel({view:()=>viewport,notify,checkpoint:()=>scheduleCheckpoint(),busy:()=>appBusy,context:mcpContext,
  project:()=>{activeProjectIdentity??='project-'+crypto.randomUUID();return activeProjectIdentity;},
  createCharacterScene:(root,animation,clips)=>createBase(root,animation,clips,true),
  exportFile:(name,mime,bytes)=>{
    if(globalThis.NativeBridge?.saveExport)return NativeBridge.saveExport(safeFilename(name),mime,bytesToBase64(bytes));
    const url=URL.createObjectURL(new Blob([bytes],{type:mime}));
    const link=document.createElement('a');link.href=url;link.download=safeFilename(name);link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }});
mountQuality({host:window.__gap14,links:()=>gap16Panel,savePortable:(name,data)=>saveProduction(name,'application/octet-stream',data),write:format=>mcpContext.export(format),restore:async data=>{const {project,bytes}=unpackProject(data);await openProject(project,bytes);},busy:()=>appBusy,changed:()=>{currentRevision++;scheduleCheckpoint();updateHistoryButtons();}});
const saveExport=(name,type,text)=>{
  const bytes=typeof text==='string'?new TextEncoder().encode(text):text;
  if(globalThis.NativeBridge?.saveExport) NativeBridge.saveExport(name,type,bytesToBase64(bytes));
  else{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
};
bindVfxPanel(()=>viewport,scheduleCheckpoint,saveExport);
bindFlipbook({view:()=>viewport,busy:()=>appBusy,checkpoint:()=>scheduleCheckpoint(),refresh:renderMaterialPanel,save:saveExport,render:()=>mcpContext.render()});
bindEffects(()=>viewport,scheduleCheckpoint,()=>appBusy,setBusy,bytes=>{
  NativeBridge.saveExport(safeFilename(el('project-name').value)+'.avi','video/x-msvideo',bytesToBase64(bytes));
});

const saveProduction=async(name,mime,bytes)=>{if(bytes.length>25*1024*1024)throw Error('Media exceeds native 25 MiB export limit.');NativeBridge.saveExport(safeFilename(name),mime,bytesToBase64(bytes));};
const chooseProductionMedia=()=>new Promise((resolve,reject)=>{if(!globalThis.NativeBridge?.chooseProductionMedia)return reject(Error('Use browser file picker.'));if(pendingProductionMedia)return reject(Error('Complete current media selection.'));pendingProductionMedia={resolve,reject};try{NativeBridge.chooseProductionMedia();}catch(e){pendingProductionMedia=null;reject(e);}});
window.onNativeProductionMedia=(name,encoded)=>{const pending=pendingProductionMedia;pendingProductionMedia=null;if(!pending)return;try{if(typeof encoded!=='string'||encoded.length>35000000)throw Error('Media exceeds import limit.');pending.resolve(new File([base64ToBytes(encoded)],safeFilename(name)));}catch(e){pending.reject(e);}};
window.onNativeProductionMediaError=(_ok,message)=>{const pending=pendingProductionMedia;pendingProductionMedia=null;pending?.reject(Error(message||'Media selection failed.'));};
productionHost=createProductionMediaHost({getViewport:()=>viewport,saveFile:saveProduction,chooseMedia:chooseProductionMedia,notify,change:()=>{if(viewport?.modelRoot)scheduleCheckpoint();}});
productionRender=mountRenderProduction(el('production-render-root'),{probe:()=>renderCapabilities(viewport),getSettings:productionHost.getSettings,onSettings:productionHost.setSettings,
 render:async options=>{if(appBusy)throw Error('Wait for current operation.');setBusy(true);try{return await renderProduction(viewport,options.settings,options);}finally{setBusy(false);}},
 onExport:async({canvas})=>{const blob=await new Promise((res,rej)=>canvas.toBlob(b=>b?res(b):rej(Error('PNG encode failed.'))));await saveProduction('Sculta-render.png','image/png',new Uint8Array(await blob.arrayBuffer()));},
 onExportHDR:async({image,result})=>saveProduction('Sculta-linear.hdr','application/octet-stream',encodeRadianceHDR(image,result.width,result.height)),
 onTiledHDR:async opts=>{if(appBusy)throw Error('Wait for current operation.');setBusy(true);try{const bytes=await renderTiledHDR(viewport,opts.settings,opts);await saveProduction('Sculta-tiled.hdr','application/octet-stream',bytes);}finally{setBusy(false);}},
 onExportAOV:async({result,pass})=>saveProduction('Sculta-'+pass+'.scultaaov','application/octet-stream',encodeAOV(result,pass)),
 onAddRender:async opts=>{await productionHost.addDisplayed(opts);productionSequence?.refresh();},
 renderAnimation:async opts=>{if(appBusy)throw Error('Wait for current operation.');setBusy(true);try{const out=await productionHost.renderAnimation(opts);productionSequence?.refresh();return out;}finally{setBusy(false);}}
});
productionSequence=mountMediaSequence(el('media-sequencer-root'),productionHost);
window.addEventListener('sculta-native-pause',()=>productionHost.abort());
for(const film of [false,true]){
  el(film?'render-film':'render-still').onclick=async()=>{
    if(appBusy) return;
    try{
      setBusy(true);
      const blob=await renderOutput(viewport,film,el('render-progress'));
      if(blob.size>FILE_LIMIT) throw Error('Render exceeds 25 MiB.');
      const bytes=new Uint8Array(await blob.arrayBuffer());
      NativeBridge.saveExport(safeFilename(el('project-name').value)+(film?'-animated.png':'.png'),'image/png',bytesToBase64(bytes));
      el('studio-info').textContent='Rendered '+(bytes.length/1024).toFixed(0)+' KiB.';
    }catch(error){el('studio-info').textContent=error.message;}
    finally{setBusy(false);}
  };
}
