import {swapQuality} from './quality-edit.mjs';
import {swapAiMotionHistory} from './ai-motion.mjs';
import {validateMotionEvents} from './asset-library-motion.mjs';
import {PickContactGesture} from './gap17-edit-contacts.mjs';
import {prepareHuman} from './human.mjs';
import {bindFollowers,driveFollowers,validFollowers} from './followers.mjs';
import {bindSprings,playSprings,settleSprings,validSprings} from './springs.mjs';
import {splitSkinForGlb} from './character-skin-uv.mjs';
import {binaryFbx} from './binary-fbx.mjs';
import {captureProjectMaterialGroups,projectMaterialIds,restoreProjectMaterialGroups} from './project-material-groups.mjs';
import {packMeshRenderIndices,prepareMeshRenderData,enclosesMeshPositions,refitPackedGeometryBounds} from './mesh-render-data.mjs';
import {sculptBrushDefinition} from './sculpt-brush-library.mjs';
import {quadMeshObj} from './quad-tools.mjs';
import { validateTopologyWorkerResult } from './sculpt-topology-worker.mjs';
import { SculptTopologyWorker } from './sculpt-topology-client.mjs';
import { createSculptTopologyDelta, applySculptTopologyDelta, validateSculptPositionWinding, MAX_ADAPTIVE_CENTERS } from './sculpt-dyntopo.mjs';
import { SculptSpatialCache } from './sculpt-spatial.mjs';
import { SculptNormalCache } from './sculpt-normals.mjs';
import { SculptUploadQueue } from './sculpt-upload-queue.mjs';
import { SculptMaskRayCache } from './sculpt-mask-ray.mjs';
import { bindSkeleton, rigPositions, startRigSession } from './autorig.mjs';
import {captureStripDraft,restoreStripDraft} from './strip-draft.mjs';
import { isSequenceClip } from './strip-composer.mjs';
import {outfit,rebindOutfit,isFabric,fit as fitOutfit,advance as simulateOutfit,skinOutfits} from './wardrobe.mjs';
import {pickLandmark} from './acting.mjs';
import {driveVolume,validVolumeAxis,validVolumeSpread,validAutoVolume} from './limb.mjs';
import {keepFilePictures,keepPictures,sparseMorphs,rootlessSkins} from './sparse-morphs.mjs';
import {firstCopies,joinedNormals,withCopies} from './seams.mjs';
import {canMoveOnBones,faceToBones} from './person-face.mjs';
import {transferSkinWeights} from './region-transfer.mjs';
import {baseBinding} from './bases.mjs';
import {layersFor,sculptLayerShapeBlock,sculptLayerShape,sculptLayerTargetSet,changeLayers,compose,composeLayerVertices,remapLayerSplits,recordLayerStroke,captureLayerDab,applyLayerDab,captureLayerBasePatch,applyLayerBasePatch,packLayers,restoreLayers,requireBaked} from './sculpt-layers.mjs';
import {SCULPT_FALLOFFS,pressureValue,strokeDabs,sculptPointerSamples,prepareStrokeProtection} from './sculpt-core.mjs';
import {editMesh} from './model-tools.mjs';
import {organization,visibleInScene} from './outliner.mjs';
import {visibleBounds} from './visible-bounds.mjs';
import {profile,preview,frameDue,sceneCost} from './performance.mjs';
import {FrameDiagnostics,PreviewGovernor,readCapabilities,geometryResources} from './gap18-performance.mjs';
import {PreviewLodCache} from './gap18-preview-lod.mjs';
import {PreviewInstances} from './gap18-instances.mjs';
import {PreviewTextureCache} from './gap18-preview-textures.mjs';
import {ScenePageIndex} from './gap18-spatial-pages.mjs';
import {TextureLifetime} from './gap18-resources.mjs';
import {stamp,nextAction,newerThan,toolOwners,evictUndo,canUndoEntry,resetUndoFloor} from './history.mjs';
import {preflight,verifyBytes} from './preflight.mjs';
import {ImportPreflight} from './gap15-import-async.mjs';
import {rejectUnsupportedSkinSets} from './import-skin-limits.mjs';
import {sceneMetadataFor,restoreSceneMetadata,validateSceneManagement,sceneGraphFromObjects,updateSceneMetadata,validateLinkedProject} from './gap16-scene.mjs';
import {undoManagedSceneEdit} from './gap16-panel.mjs';
import {swapRigDocHistory} from './gap5-rig-host.mjs';
import {undoBatch,swapReviewedRigHistory,swapReviewedWeightHistory} from './ai-mcp-automation.mjs';
import {swapAddonHistory,swapAddonAnimationHistory,retireAddonHistory} from './gap19-host.mjs';
import {swapAddonEffectsHistory} from './effects.mjs';
import {syncOriginalFaceDetails} from './original-face-motion.mjs';
import {faces,active as facialClip,sample as sampleFace,validate as validateFace} from './morph.mjs';
import {template,autoWeights} from './character.mjs';
import {Studio} from './studio.mjs';
const slots=['map','roughnessMap','metalnessMap','normalMap','emissiveMap','aoMap'];
import {paintings,validatePaint,decodePaintLayer} from './uv.mjs';
import {cages, inspect, retargetCageClips} from './retopo.mjs';
import {safeStep,bindSeams,regions,changeRegion,lockedVertices,saveRegions,restoreRegions,captureRegionHistory,restoreRegionHistory,clearRegions,filterMask,containsPoint,faceAllowed,renderRegion} from './regions.mjs';
import {refreshGeometry, levelsFor, startLevels, subdivide, commitDetail, rebaseCoarseLayers, packLevels, unpackLevels, renderCoarse} from './multires.mjs';
import * as THREE from '../vendor/three/build/three.module.js';
// Interleaved and normalized buffers hold more than plain coordinates, so read them item by item.
const plainValues=(attribute,size)=>Array.from({length:attribute.count*size},(_,i)=>attribute.getComponent(Math.floor(i/size),i%size));
import { OrbitControls } from '../vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { collectSceneItems, toArrayBuffer } from './scene-tree.mjs';
import { mergeVertices } from '../vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFExporter } from '../vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { restoreModifiers, createModifier, evaluateModifierStack, updateModifier, moveModifier, removeModifier } from './modifier-core.mjs';
import {exportCloth,playCloth,prepareClothPlayback,cancelClothPreparation} from './cloth-bake.mjs';
import { MATERIAL_PRESETS, createMaterialSettings, updateMaterialSettings } from './material-core.mjs';
import { buildMeshTopology, selectedVerticesForComponents, transformMeshVertices, extrudeSelectedFaces, insetSelectedFaces, bevelSelectedEdges, shouldShowObjectBounds, screenSpaceMarkerRadius } from './mesh-edit-core.mjs';
import { createAnimationTrack, upsertKeyframe, compileAnimationTrack, animationDuration, animationTimelineEnd } from './animation-core.mjs';
import { createRig, createVerticalRig, buildVerticalSkinInfluences, normalizeSkinWeights, validateRigAnimationTracks, sampleRigPose, matchesOriginalRig } from './rigging-core.mjs';
import {createPlaybackWatch} from './animation-lod.mjs';
import { exportAsciiFbx } from './fbx-export-core.mjs';
import { beginSculptStroke, applySculptBrushSample, commitSculptStroke, cancelSculptStroke, applySculptHistoryEntry, applySculptMaskSample, commitSculptMaskStroke, applySculptMaskHistory, resolveSculptBrushPreset, resolveSculptBrushRadius, shouldApplySculptDab, clampSculptCameraDistance } from './sculpt-core.mjs';

function packedFloatData(attribute){
  const values=new Float32Array(attribute.count*attribute.itemSize);
  for(let i=0;i<attribute.count;i++)for(let c=0;c<attribute.itemSize;c++)
    values[i*attribute.itemSize+c]=attribute.getComponent(i,c);
  return values;
}
function isPackedFloat(attribute){
  return attribute?.array instanceof Float32Array&&!attribute.isInterleavedBufferAttribute&&!attribute.normalized;
}

// Build a private index for triangle lists. Preserve attribute seams and
// the original corner order for history. Never weld by proximity.
function indexAdaptiveCorners(data){
  const count=data.positions.length/3,indices=new Uint16Array(count);
  // Face normals diverge after a dab. Rebuild them from the new faces and
  // retain the original corner normals only for exact undo.
  const fields=Object.keys(data).filter(key=>key!=='indices'&&key!=='cornerNormals');
  const buffers=fields.map(key=>[key,data[key],data[key].length/count]);
  const first=[],ids=new Map();
  for(let i=0;i<count;i++){
    let key='';
    for(const [,values,width] of buffers){
      for(let k=0;k<width;k++)key+=values[i*width+k]+',';
    }
    if(!ids.has(key)){ids.set(key,first.length);first.push(i);}
    indices[i]=ids.get(key);
  }
  const result={indices};
  for(const [key,values,width] of buffers){
    const packed=new Float32Array(first.length*width);
    for(let i=0;i<first.length;i++)
      for(let k=0;k<width;k++)packed[i*width+k]=values[first[i]*width+k];
    result[key]=packed;
  }
  return result;
}

function validateAdaptiveTangents(values,count){
  if(!(values instanceof Float32Array)||values.length!==count*4)
    throw new Error('Invalid adaptive tangent count.');
  for(let i=0;i<values.length;i+=4){
    const x=values[i],y=values[i+1],z=values[i+2];
    if(!(Math.abs(x*x+y*y+z*z-1)<.002)||Math.abs(values[i+3])!==1)
      throw new Error('Adaptive refinement needs valid tangent frames and noncollapsed UVs.');
  }
}

function buildAdaptiveTangents(data,prepared){
  // Generate in isolation so a degenerate chart cannot damage live geometry.
  const temp=new THREE.BufferGeometry();
  temp.setAttribute('position',new THREE.BufferAttribute(data.positions,3));
  temp.setAttribute('uv',new THREE.BufferAttribute(data.uv,2));
  temp.setIndex(new THREE.BufferAttribute(data.indices,1));
  if(prepared)temp.setAttribute('normal',new THREE.BufferAttribute(prepared.normals,3));
  else temp.computeVertexNormals();
  temp.computeTangents();
  const tangents=temp.attributes.tangent.array;
  validateAdaptiveTangents(tangents,data.positions.length/3);
  return tangents;
}

function rememberAdaptiveDab(stroke,center){
  stroke.adaptiveLastCenter=center;
  const samples=stroke.adaptiveCenters??=[];
  const last=samples.at(-1),spacing=stroke.adaptiveSpacing??stroke.brushRadius*.5;
  if(last&&Math.hypot(center[0]-last[0],center[1]-last[1],center[2]-last[2])<spacing)return;
  // Retain the start and progressively thin earlier samples on long strokes.
  if(samples.length===MAX_ADAPTIVE_CENTERS){
    stroke.adaptiveCenters=samples.filter((_,i)=>i%2===0);
    stroke.adaptiveSpacing=spacing*2;
  }
  stroke.adaptiveCenters.push(center);
}

function copyRetopoMaterials(material){
  const textures=new Map();
  const clone=source=>{
    const copy=source.clone();
    for(const [slot,texture] of Object.entries(source))if(texture?.isTexture){
      if(!textures.has(texture))textures.set(texture,texture.clone());
      copy[slot]=textures.get(texture);
    }
    return copy;
  };
  return Array.isArray(material)?material.map(clone):clone(material);
}

function remeshMaterialSettings(material){
  const m=material??{};
  return [material,m.version,m.color?.r,m.color?.g,m.color?.b,m.roughness,m.metalness,
    m.emissive?.r,m.emissive?.g,m.emissive?.b,m.emissiveIntensity,m.normalScale?.x,m.normalScale?.y,
    m.normalMapType,m.aoMapIntensity,m.transparent,m.opacity,m.alphaTest,m.side,m.vertexColors];
}

function assignTriangleMaterialGroups(geometry,ids){
  geometry.clearGroups();
  for(let start=0,i=1;i<=ids.length;i++){
    if(i!==ids.length&&ids[i]===ids[start])continue;
    geometry.addGroup(start*3,(i-start)*3,ids[start]);start=i;
  }
}
function quadMaterialGroups(geometry,ids,materials){
  if(!Array.isArray(materials)||!(ids instanceof Uint8Array)||ids.length!==geometry.index.count/3||
    ids.some((id,i)=>id>=materials.length||id!==ids[i^1]))
    throw Error('Quad material groups do not match intact panels.');
  assignTriangleMaterialGroups(geometry,ids);
}

function disposeObject(root,retain=null,textureLifetime=null) {
  if (!root) return;
  const protectedGeometry=new Set(),protectedMaterial=new Set(),protectedTexture=new Set();
  const keep=object=>{
    if(object.geometry)protectedGeometry.add(object.geometry);
    for(const level of levelsFor.get(object)?.levels??[])protectedGeometry.add(level.geometry);
    for(const m of [object.material].flat())if(m){protectedMaterial.add(m);
      for(const v of Object.values(m))if(v?.isTexture)protectedTexture.add(v);}
  };
  retain?.traverse?.(keep);
  const geometries=new Set(),materials=new Set(),textures=new Set();
  root.traverse((object)=>{
    if(object.geometry)geometries.add(object.geometry);
    for(const level of levelsFor.get(object)?.levels??[])geometries.add(level.geometry);
    for(const material of [object.material].flat())if(material){
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
    }
  });
  for(const geometry of geometries)if(!protectedGeometry.has(geometry)){clearRegions(geometry);geometry.dispose?.();}
  for(const material of materials)if(!protectedMaterial.has(material))material.dispose?.();
  for(const texture of textures)if(!protectedTexture.has(texture)){
    if(textureLifetime)textureLifetime.release(texture);else texture.dispose?.();
  }
}

const maskPreviews = new WeakMap();

const MAX_SCULPT_BUFFER_HISTORY_BYTES=8*1024*1024;
function* sculptHistoryBuffers(entry){
  for(const data of [entry.vertexIndices,entry.before,entry.after])
    if(ArrayBuffer.isView(data))yield data.buffer;
  for(const [,field] of entry.adaptiveDelta??[])for(const run of field.runs){
    yield run.before.buffer;
    yield run.after.buffer;
  }
  if(entry.adaptiveSplitParents)yield entry.adaptiveSplitParents.buffer;
  if(entry.subdivisionLayers){
    yield entry.subdivisionLayers.base.buffer;
    for(const item of entry.subdivisionLayers.items)yield item.delta.buffer;
  }
  if(entry.layerEdit){
    for(const state of [entry.before,entry.after])if(state){
      yield state.base.buffer;
      for(const item of state.items)yield item.delta.buffer;
    }
    if(entry.layerVertices)yield entry.layerVertices.buffer;
  }
  const patch=entry.layerDab??entry.coarseLayerBase;
  if(patch){
    yield patch.before.buffer;
    yield patch.after.buffer;
    if(patch.vertices)yield patch.vertices.buffer;
  }
}

function trimSculptHistory(view){
  const stack=view.sculptUndoHistory,refs=new Map();
  let bytes=0;
  // One dense snapshot is usually also the following edit's input. Count the
  // backing allocation once, and release its charge only after the last entry.
  for(const entry of stack)for(const buffer of sculptHistoryBuffers(entry)){
    const count=refs.get(buffer)??0;
    if(!count)bytes+=buffer.byteLength;
    refs.set(buffer,count+1);
  }
  while(stack.length>30||bytes>MAX_SCULPT_BUFFER_HISTORY_BYTES){
    for(const buffer of sculptHistoryBuffers(evictUndo(view,stack))){
      const count=refs.get(buffer);
      if(count===1){refs.delete(buffer);bytes-=buffer.byteLength;}
      else refs.set(buffer,count-1);
    }
  }
}

export class ScultaViewport {
  constructor({ container, canvas, onSceneChange = () => {}, onSelectionChange = () => {}, onEditChange = () => {}, onAnimationChange = () => {} }) {
    if (!container || !canvas) throw new TypeError('A viewport container and canvas are required.');

    this.container = container;
    this.canvas = canvas;
    this.onSceneChange = onSceneChange;
    this.onSelectionChange = onSelectionChange;
    this.onEditChange = onEditChange;
    this.onAnimationChange = onAnimationChange;
    this.animationTracks = new Map();
    this.objectSamplers = new WeakMap();
    this.riggedMeshes = new Map();
    this.animationPlaying = false;
    this.animationLoop = true;
    this.animationCurrentTime = 0;
    this.animationStartedAt = 0;
    this.loader = new GLTFLoader(new THREE.LoadingManager().setURLModifier(url => {
      if (/^(blob:|data:)/i.test(url)) return url;
      throw Error('Use a self-contained GLB without external files.');
    })).register(keepFilePictures);
    // gltfExporter builds meshes the app loads back, so only fileExporter adds tangent frames.
    const glb=()=>new GLTFExporter().register(sparseMorphs).register(rootlessSkins).register(keepPictures);
    this.gltfExporter = glb();
    this.fileExporter = glb().register(writer=>({
      writeMesh(mesh,definition){
        const g=mesh.geometry,mapped=[mesh.material].flat().find(material=>material?.normalMap);
        if(!g.index||g.attributes.tangent||!g.attributes.normal||!g.attributes.uv||!mapped) return;
        const temp=new THREE.BufferGeometry();
        temp.setIndex(g.index);
        for(const name of ['position','normal','uv']) temp.setAttribute(name,g.attributes[name]);
        temp.computeTangents();
        const tangent=temp.attributes.tangent,normal=g.attributes.normal,n=new THREE.Vector3(),t=new THREE.Vector3();
        // A file keeps one normal scale, so a map that points up the picture needs the other handedness to look as here.
        const flip=Math.sign(mapped.normalScale.x*mapped.normalScale.y)||1;
        for(let i=0;i<tangent.count;i++){
          t.fromBufferAttribute(tangent,i);
          // Hidden skin and collapsed UVs give no frame. Any unit vector across the normal keeps the file valid.
          if(Math.abs(t.length()-1)<1e-4) tangent.setW(i,tangent.getW(i)*flip);
          else{
            n.fromBufferAttribute(normal,i).normalize();
            t.set(Math.abs(n.x)<.9?1:0,Math.abs(n.x)<.9?0:1,0).addScaledVector(n,-n.dot(t)).normalize();
            tangent.setXYZW(i,t.x,t.y,t.z,1);
          }
        }
        const accessor=writer.processAccessor(tangent,g);
        for(const primitive of definition.primitives) primitive.attributes.TANGENT=accessor;
      }
    }));
    this.projectOutfits=new WeakMap();
    this.projectExporter = new GLTFExporter().register(sparseMorphs).register(keepPictures).register(() => ({
      writeNode: (object, node) => {
        if(!object.visible)node.extras={...node.extras,scultaHidden:true};
        const sceneMeta=sceneMetadataFor(object);
        if(sceneMeta)node.extras={...node.extras,scultaSceneManagement:sceneMeta};
        const wardrobe=this.projectOutfits.get(object);
        if(wardrobe) node.extras={...node.extras,scultaWardrobe:wardrobe.settings};
        if(organization.has(object)) node.extras={...node.extras,scultaOrganization:organization.get(object)};
        if (object === this.selectedObject) node.extras = {...node.extras, scultaSelected:true};
        const grouped=captureProjectMaterialGroups(object);
        if(grouped)node.extras={...node.extras,scultaMaterialGroups:grouped};
        const stack = this.modifierStacks.get(object.uuid);
        if (stack?.length) {
          const base = this.baseMeshesByObject.get(object.uuid);
          node.extras = {...node.extras, scultaModifiers:{
            stack, positions:Array.from(base.positions), indices:Array.from(base.indices),
            uv:base.uv && Array.from(base.uv)
          }};
        }
        if(faces.has(object)) node.extras={...node.extras,scultaFace:faces.get(object)};
        if (paintings.has(object.material?.map)) node.extras = {...node.extras, scultaPaint:paintings.get(object.material.map)};
        if (cages.has(object)) node.extras = {...node.extras, scultaCage:cages.get(object)};
        if(layersFor.has(object)) node.extras={...node.extras,scultaLayers:packLayers(layersFor.get(object))};
        const state = levelsFor.get(object);
        if (state) {
          const saved=packLevels(state,{compactDetail:true,compactMasks:true});
          if(this.isCoarseLayerLevel(object)){
            saved.layerPreview=state.active;
            saved.active=state.levels.length-1; // Older readers reopen the authored level.
          }
          node.extras = { ...node.extras, scultaLevels:saved };
          return;
        }
        const sets = object.isMesh && saveRegions(object.geometry);
        if (sets) node.extras = {...node.extras,scultaRegions:sets};
        const mask = object.userData.scultaMask;
        if (object.isMesh && mask instanceof Float32Array && mask.some(Boolean)) {
          node.extras = { ...node.extras, scultaMask: Array.from(mask) };
        }
      }
    }));
    this.textureLoader = new THREE.TextureLoader();
    this.retiredMaterials = new Set();
    this.textureLifetime=new TextureLifetime();
    this.raycaster = new THREE.Raycaster();
    this.pickContacts=new PickContactGesture();
    this.sculptMode = false;
    this.sculptSettings = { radius: 0.35, strength: 0.35, falloff: 'smooth', brush: 'draw', symmetry: [], mode: 'sculpt' };
    this.sculptStroke = null;
    this.sculptPointerId = null;
    this.activePointers = new Map();
    this.sculptGesture = null;
    this.sculptContactProfile = null;
    this.sculptOneNavigationId = null;
    this.sculptUndoHistory = [];
    this.sculptRedoHistory = [];
    this.modelRoot = null;
    this.graphDraft = null;
    this.procedural = null;
    this.cinematic = null;
    this.stripDraft = null;
    this.nlaDraft = this.nlaHistory = null;
    this.importedClips = [];
    this.importedClip = 0;
    this.selectedObject = null;
    this.selectionBox = null;
    this.sceneItems = [];
    this.componentMode = 'object';
    this.componentSelections = { vertex: new Set(), edge: new Set(), face: new Set() };
    this.topologyByObject = new Map();
    this.baseMeshesByObject = new Map();
    this.modifierStacks = new Map();
    this.modifierSequence = 0;
    this.componentOverlay = null;
    this.editHistory = [];
    this.hasEdits = false;
    this.organizationChanged = false;
    this.disposed = false;

    this.scene = new THREE.Scene();
    this.sculptCursor = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 48),
      new THREE.MeshBasicMaterial({ color: 0xff7a59, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 })
    );
    this.sculptCursor.visible = false;
    this.sculptCursor.renderOrder = 40;
    this.scene.add(this.sculptCursor);
    this.scene.background = new THREE.Color(0x1b1a22);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.001, 10000);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(6, 5, 7);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.frameDiagnostics=new FrameDiagnostics();
    this.previewGovernor=new PreviewGovernor();
    this.performanceCapabilities=readCapabilities(window,this.renderer.getContext());
    this.previewLods=new PreviewLodCache(THREE,{size:Math.min(2,this.performanceCapabilities.recommendedWorkers)});
    this.previewInstances=new PreviewInstances(THREE);
    this.previewTextures=new PreviewTextureCache(THREE);
    // Three installs its own context-loss recovery before these listeners.
    // The derivative cache must independently fence in-flight async jobs.
    this.textureContextLost=()=>this.previewTextures.suspend('context');
    this.textureContextRestored=()=>{
      this.performanceCapabilities=readCapabilities(window,this.renderer.getContext());
      this.previewTextures.resume('context');this.sampleStart=null;
    };
    this.textureNativePause=()=>this.previewTextures.suspend('pause');
    this.textureNativeResume=()=>{this.previewTextures.resume('pause');this.sampleStart=null;};
    this.textureVisibility=()=>{if(document.hidden)this.previewTextures.suspend('hidden');else{this.previewTextures.resume('hidden');this.sampleStart=null;}};
    canvas.addEventListener('webglcontextlost',this.textureContextLost);
    canvas.addEventListener('webglcontextrestored',this.textureContextRestored);
    window.addEventListener('sculta-native-pause',this.textureNativePause);
    window.addEventListener('sculta-native-resume',this.textureNativeResume);
    document.addEventListener('visibilitychange',this.textureVisibility);
    this.previewPages=new ScenePageIndex(THREE);this.scenePagingEnabled=false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setClearColor(0x1b1a22, 1);

    this.grid = new THREE.GridHelper(10, 20, 0x45414f, 0x2b2934);
    this.grid.position.y = -0.001;
    this.scene.add(this.grid);
    this.studio=new Studio(this);
    // Pictures of a kept film that wait for their turn are only tiny, so files keep them. Do not spend a draw on them.
    const draw=this.studio.render.bind(this.studio);
    this.studio.render=(...args)=>{ const hidden=(this.unseen??[]).filter(o=>o.visible&&o.scale.x<1e-4); for(const o of hidden) o.visible=false; try { return draw(...args); } finally { for(const o of hidden) o.visible=true; } };
    this.axes = new THREE.AxesHelper(1.25);this.axes.material.transparent=true;this.axes.material.opacity=.4;
    this.scene.add(this.axes);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.01;
    this.controls.maxDistance = 100000;
    this.controls.touches.ONE = THREE.TOUCH.ROTATE;
    this.controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    this.controls.target.set(0, 0, 0);

    this.resizeObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => this.resize())
      : null;
    this.resizeObserver?.observe(container);
    // Drawing a view that is scrolled away only costs battery and starves the rest of the page.
    this.screenObserver = 'IntersectionObserver' in window
      ? new IntersectionObserver(entries => { this.offScreen = !entries.at(-1).isIntersecting; })
      : null;
    this.screenObserver?.observe(canvas);
    this.handleResize = () => this.resize();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('blur',this.handleSculptInterrupted);
    window.addEventListener('sculta-native-pause',this.handleSculptInterrupted);
    document.addEventListener('visibilitychange',this.handleSculptVisibility);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerleave',this.handleSculptHoverLeave);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.addEventListener('lostpointercapture',this.handleSculptCaptureLost);

    this.frameId = 0;
    this.animate();
    this.resize();
  }

  handleResize = () => this.resize();

  handlePointerDown = (event) => {
    if (this.disposed) return;
    if(this.sculptMode){
      const pen=[...this.activePointers].find(([,p])=>p.type==='pen');
      if(pen&&pen[0]!==event.pointerId)return;
      if(event.pointerType==='mouse'&&event.button!==0)return;
      // Mouse and touch are also mutually exclusive during an edit. A
      // hybrid touch cannot interrupt an intentional mouse stroke.
      const activeMouse=[...this.activePointers].find(([,p])=>p.type==='mouse');
      if((activeMouse&&event.pointerType==='touch')||
        (event.pointerType==='mouse'&&this.activePointers.size&&activeMouse?.[0]!==event.pointerId))return;
      if(activeMouse?.[0]===event.pointerId&&event.pointerType==='mouse')this.handlePointerCancel(event);
      if(event.pointerType==='pen'){
        if(event.button!==0)return;
        // A new primary contact can reuse a pen ID after a missing up/cancel.
        if(pen)this.handlePointerCancel(event);
        if(!pen&&this.activePointers.size){
          // Undo any palm-first edit, and require a fresh finger-down after the pen.
          this.cancelShape();
          this.cancelActiveSculptStroke();
          this.clearSculptContacts();
        }
      }
      // Capture settings once per sequence; a profile cannot switch pointer
      // ownership partway through a stroke or camera gesture.
      if(!this.activePointers.size)this.sculptContactProfile=this.resolveSculptGestureProfile?.()||{one:'brush',two:'zoom-pan-twist',speed:1};
    }
    this.activePointers.set(event.pointerId, { x:event.clientX, y:event.clientY, type:event.pointerType });
    if (this.sculptMode) {
      this.pickContacts.clear();
      if (this.activePointers.size > 1) {
        this.cancelShape();
        this.cancelActiveSculptStroke();
        this.sculptOneNavigationId=null;
        this.sculptCursor.visible=false;
        this.controls.enabled = false;
        try { this.canvas.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional in older WebViews. */ }
        this.sculptGesture = this.measureSculptGesture();
        return;
      }
      if (event.pointerType==='pen'||event.isPrimary !== false) {
        if(event.pointerType==='touch'&&this.sculptContactProfile.one!=='brush'){
          this.sculptOneNavigationId=event.pointerId;
          this.sculptCursor.visible=false;
          try{this.canvas.setPointerCapture(event.pointerId);}catch{/* Optional on older WebViews. */}
        }else if (this.sculptSettings.mode !== 'sculpt' && ['box','lasso'].includes(this.maskShape)) this.startShape(event);
        else this.beginSculptPointer(event);
      }
      return;
    }
    const tool=this.pickGestureTool();
    this.pickContacts.down(event,tool,this.resolvePickGestureProfile?.(tool)?.tap);
  };

  handlePointerMove = (event) => {
    if (!this.sculptMode) {this.pickContacts.move(event);return;}
    const active=this.activePointers.get(event.pointerId);
    if(active?.type==='pen'&&event.pointerType==='pen'&&(event.buttons&1)===0&&event.pressure===0){
      // A hover after lost contact may arrive without pointerup/cancel.
      // Roll back only this active pen, not unrelated hover or palm events.
      this.handlePointerCancel(event);
      try{if(this.canvas.hasPointerCapture(event.pointerId))this.canvas.releasePointerCapture(event.pointerId);}
      catch{/* The platform may have released capture already. */}
      this.sculptCursor.visible=false;
      return;
    }
    if(active){
      const dx=event.clientX-active.x,dy=event.clientY-active.y;
      active.x=event.clientX;active.y=event.clientY;
      if(this.activePointers.size===1&&this.sculptOneNavigationId===event.pointerId){
        this.navigateSculptMidpoint(this.sculptContactProfile.one,dx,dy,this.sculptContactProfile.speed);
        this.controls.update();
        return;
      }
    }
    if (!active) {
      // A contact-free pen hover is visual only; never accept an uncaptured
      // pen with pressure, rejected palm or interrupted finger as a new edit.
      if(event.pointerType==='pen'&&!event.buttons&&!event.pressure&&!this.activePointers.size){
        const found=this.sculptHitFromEvent(event);
        if(found&&this.sculptSettings.mode==='sculpt'){
          if(!found.mesh.geometry.boundingSphere)found.mesh.geometry.computeBoundingSphere();
          const radius=found.mesh.geometry.boundingSphere?.radius;
          if(Number.isFinite(radius)&&radius>0)this.showSculptCursor(found,resolveSculptBrushRadius(this.sculptSettings.radius,radius));
          else this.sculptCursor.visible=false;
        }else this.sculptCursor.visible=false;
      }
      return;
    }
    if (this.activePointers.size > 1) {
      this.updateSculptNavigation();
      return;
    }
    if (this.shapeDrag?.id === event.pointerId) return this.traceShape(event);
    if (this.sculptStroke && this.sculptPointerId === event.pointerId)
      for(const sample of sculptPointerSamples(event))this.applySculptPointer(sample);
  };

  handleSculptHoverLeave = () => {
    if(this.sculptMode&&!this.activePointers.size)this.sculptCursor.visible=false;
  };

  handleSculptVisibility = () => {
    if(document.hidden)this.handleSculptInterrupted();
  };

  handleSculptInterrupted = () => {
    if(this.disposed)return;
    this.pickContacts.clear();
    if(!this.sculptMode){this.activePointers.clear();return;}
    this.clearSculptContacts();
    this.cancelShape();
    this.cancelActiveSculptStroke();
    this.sculptCursor.visible=false;
  };

  clearSculptContacts(){
    const pointers=[...this.activePointers.keys()];
    this.activePointers.clear();
    this.sculptContactProfile=null;
    this.sculptOneNavigationId=null;
    this.sculptGesture=null;
    for(const id of pointers){
      try{if(this.canvas.hasPointerCapture(id))this.canvas.releasePointerCapture(id);}
      catch{/* A platform cancel may have released the capture already. */}
    }
  }

  releaseSculptContact(id){
    const wasActive=this.activePointers.delete(id);
    if(!wasActive)return; // A rejected palm must not invalidate a live pen.
    if(this.sculptOneNavigationId===id)this.sculptOneNavigationId=null;
    this.sculptGesture=this.activePointers.size>1?this.measureSculptGesture():null;
    if(!this.activePointers.size)this.sculptContactProfile=null;
  }

  handleSculptCaptureLost = (event) => {
    if(this.activePointers.has(event.pointerId))this.handlePointerCancel(event);
  };

  handlePointerCancel = (event) => {
    if (this.shapeDrag?.id === event.pointerId) this.cancelShape();
    if(this.sculptMode)this.releaseSculptContact(event.pointerId);
    else {this.activePointers.delete(event.pointerId);this.pickContacts.cancel(event);}
    if (this.sculptPointerId === event.pointerId) this.cancelActiveSculptStroke();
  };

  handlePointerUp = (event) => {
    if(this.sculptMode)this.releaseSculptContact(event.pointerId);
    else this.activePointers.delete(event.pointerId);
    if (this.shapeDrag?.id === event.pointerId) return this.finishShape(event);
    if (this.sculptPointerId === event.pointerId) {
      this.finishSculptPointer();
      if (this.activePointers.size < 2) this.sculptGesture = null;
      return;
    }
    if (this.sculptMode && this.activePointers.size < 2) {
      this.sculptGesture = null;
    }
    if (this.sculptMode || this.disposed) return;
    if (!this.pickContacts.up(event,this.pickGestureTool()) || !this.modelRoot) return;

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    if (this.paint) return;
    if (this.retopo) return this.retopo.tap(pointer,rect);
    const hits = this.raycaster.intersectObject(this.modelRoot, true)
      .filter((hit) => !hit.object.userData.componentOverlay && hit.object.isMesh && visibleInScene(hit.object));
    const hit = hits[0];
    if(organization.get(hit?.object)?.locked) return;
    if(pickLandmark(this,hits)) return;
    if (!hit) {
      if (this.componentMode === 'object') this.selectObject(null);
      else this.clearComponentSelection();
      return;
    }
    if (this.componentMode === 'object') this.selectObject(hit.object.uuid);
    else this.selectComponentFromHit(hit, event);
  };

  pickGestureTool(){
    if(this.retopo)return this.retopo.gestureTool?.()||'cage-points';
    return this.componentMode;
  }
  editGestureTool(){return this.paint?.gestureTool?.()||this.weights?.gestureTool?.();}
  editGestureNavigationActive(){return !!(this.weights?.activeContact||this.paint?.activeContact);}

  measureSculptGesture() {
    const points = [...this.activePointers.values()];
    if (points.length < 2) return null;
    const a = points[0], b = points[1];
    return {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      midpoint: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }
    };
  }

  updateSculptNavigation() {
    const current = this.measureSculptGesture();
    if (!current) return;
    if (!this.sculptGesture) {
      this.sculptGesture = current;
      return;
    }
    const previous = this.sculptGesture;
    this.navigateEditPair(previous,current,this.sculptContactProfile||{});
    this.sculptGesture=current;
  }

  navigateEditPair(previous,current,{two='zoom-pan-twist',speed=1}={}){
    if(two==='none')return;
    const zoom = THREE.MathUtils.clamp(Math.pow(previous.distance/current.distance,speed), 0.85, 1.18);
    const offset = this.camera.position.clone().sub(this.controls.target);
    const safeDistance = clampSculptCameraDistance(offset.length(), zoom,
      Math.max(this.controls.minDistance, 0.01),
      Math.max(this.controls.maxDistance, this.controls.minDistance));
    offset.setLength(safeDistance);
    const angleDelta = Math.atan2(
      Math.sin(current.angle - previous.angle),
      Math.cos(current.angle - previous.angle)
    );
    if(two==='zoom-pan-twist')offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), -angleDelta*speed);
    this.camera.position.copy(this.controls.target).add(offset);
    const dx=current.midpoint.x-previous.midpoint.x,dy=current.midpoint.y-previous.midpoint.y;
    if(two==='zoom-pan'||two==='zoom-pan-twist')this.navigateSculptMidpoint('pan',dx,dy,speed);
    else if(two==='zoom-orbit')this.navigateSculptMidpoint('orbit',dx,dy,speed);
    this.controls.update();
  }

  nudgeCamera(action){
    if(this.disposed||typeof action!=='string'||!this.modelRoot||this.activePointers.size||this.sculptStroke||this.shapeDrag||this.paint?.drawing||this.weights?.drawing||this.editGestureNavigationActive?.())return false;
    if(action==='zoom-in'||action==='zoom-out'){
      const offset=this.camera.position.clone().sub(this.controls.target);
      const distance=clampSculptCameraDistance(offset.length(),action==='zoom-in' ? .85 : 1.18,
        Math.max(this.controls.minDistance,.01),Math.max(this.controls.maxDistance,this.controls.minDistance));
      this.camera.position.copy(this.controls.target).add(offset.setLength(distance));
    }else{
      const [kind,direction]=action.split('-');
      if(!['pan','orbit'].includes(kind)||!['left','right','up','down'].includes(direction))return false;
      const step=Math.max(1,this.container.clientHeight)*(kind==='orbit'?1/24:.05);
      const dx=direction==='left'?-step:direction==='right'?step:0,dy=direction==='up'?-step:direction==='down'?step:0;
      this.navigateSculptMidpoint(kind,dx,dy,1);
    }
    this.controls.update();return true;
  }

  navigateSculptMidpoint(action,dx,dy,speed){
    const height = Math.max(1, this.container.clientHeight);
    if(action==='orbit'){
      const offset=this.camera.position.clone().sub(this.controls.target);
      const toY=new THREE.Quaternion().setFromUnitVectors(this.camera.up.clone().normalize(),new THREE.Vector3(0,1,0));
      const spherical=new THREE.Spherical().setFromVector3(offset.applyQuaternion(toY));
      spherical.theta-=dx*2*Math.PI/height*speed;
      spherical.phi-=dy*2*Math.PI/height*speed;
      spherical.makeSafe();
      this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(spherical).applyQuaternion(toY.invert()));
      return;
    }
    if(action!=='pan')return;
    const worldPerPixel = 2 * this.camera.position.distanceTo(this.controls.target) *
      Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) / height;
    this.camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 1).normalize();
    const pan = right.multiplyScalar(-dx * worldPerPixel*speed)
      .addScaledVector(up,dy * worldPerPixel*speed);
    this.camera.position.add(pan);
    this.controls.target.add(pan);
  }

  setSculptMode(enabled) {
    if (enabled) this.retopo?.close();
    if (enabled) this.paint?.close();
    if(enabled&&faces.has(this.selectedObject)) throw Error('Shape keys lock the basis mesh.');
    const next = Boolean(enabled);
    if (next && (!this.selectedObject?.isMesh || this.selectedObject.isSkinnedMesh || this.componentMode !== 'object')) {
      throw new Error('Select a non-skinned mesh in Object mode before entering Sculpt mode.');
    }
    if (next && (this.modifierStacks.get(this.selectedObject.uuid) || []).length) {
      throw new Error('Apply or remove the selected mesh modifiers before sculpting.');
    }
    if (this.sculptStroke) this.cancelActiveSculptStroke();
    this.cancelShape();
    if(next)this.prepareSculptAttributes(this.selectedObject);
    this.sculptMode = next;
    if(next){
      this.sculptMaskRays ??= new SculptMaskRayCache();
      this.sculptMaskRays.warm(this.selectedObject);
    }else{
      this.sculptMaskRays?.clear();
      this.sculptSpatialCache?.clear();this.sculptNormalCache=null;this.clearAdaptiveTopology();
    }
    this.controls.enabled = !next;
    this.sculptCursor.visible = false;
    this.clearSculptContacts();
    this.pickContacts?.clear();
    return this.sculptMode;
  }

  prepareSculptAttributes(mesh){
    this.detachSharedGeometry(mesh);
    const g=mesh.geometry,{position,normal}=g.attributes;
    if(position?.itemSize!==3||normal&&(normal.itemSize!==3||normal.count!==position.count))
      throw new Error('Sculpt needs matching three-component position and normal attributes.');
    // The brush writes a contiguous position array and reads vertex normals by index.
    // Preserve other channels in shared interleaved GLB buffers.
    const needsPosition=!isPackedFloat(position),needsNormal=normal&&!isPackedFloat(normal);
    if(!needsPosition&&!needsNormal)return;
    const p=needsPosition?new THREE.BufferAttribute(packedFloatData(position),3):position;
    const n=needsNormal?new THREE.BufferAttribute(packedFloatData(normal),3):normal;
    if(needsPosition){
      g.setAttribute('position',p);
      this.topologyByObject.delete(mesh.uuid);
      this.sculptSpatialCache?.clear();
      this.updateSculptMaskDisplay(mesh);
    }
    if(needsNormal)g.setAttribute('normal',n);
  }

  applySculptPreset(name) {
    const settings = resolveSculptBrushPreset(name);
    this.updateSculptSettings(settings);
    return { ...this.sculptSettings };
  }

  updateSculptSettings(changes = {}) {
    const radius = changes.radius === undefined ? this.sculptSettings.radius : Number(changes.radius);
    const strength = changes.strength === undefined ? this.sculptSettings.strength : Number(changes.strength);
    const falloff = changes.falloff === undefined ? this.sculptSettings.falloff : String(changes.falloff);
    const brush = changes.brush === undefined ? this.sculptSettings.brush : String(changes.brush);
    const symmetry = changes.symmetry === undefined ? this.sculptSettings.symmetry : [...changes.symmetry];
    const mode = changes.mode === undefined ? this.sculptSettings.mode : String(changes.mode);
    if (!Number.isFinite(radius) || radius < 0.01 || radius > 100) throw new RangeError('Brush radius must be between 0.01 and 100 scene units.');
    if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
    if (!SCULPT_FALLOFFS.includes(falloff)) throw new TypeError('Choose a listed falloff.');
    if(!sculptBrushDefinition(brush))throw new TypeError('Choose a supported sculpt brush.');
    if (!['sculpt', 'paint', 'erase'].includes(mode)) throw new TypeError('Choose Sculpt, Mask Paint, or Mask Erase mode.');
    if (!Array.isArray(symmetry) || symmetry.some((axis) => !['x', 'y', 'z'].includes(axis)) || new Set(symmetry).size !== symmetry.length) throw new TypeError('Symmetry axes must be unique X, Y, or Z values.');
    const {alpha='round',curve='linear',spacing=.12,rotation=1}={...this.sculptSettings,...changes};
    if(!['round','ring','ridges','soft','stamp'].includes(alpha) || !['soft','linear','firm','smooth'].includes(curve) ||
       !Number.isFinite(spacing) || spacing<.05 || spacing>1 || ![-1,1].includes(rotation))
      throw Error('Invalid alpha, pressure curve, spacing or rotation.');
    const previousSymmetry=this.sculptSettings.symmetry;
    if(mode!==this.sculptSettings.mode||symmetry.length!==previousSymmetry.length||
      symmetry.some(axis=>!previousSymmetry.includes(axis))){
      if(this.sculptStroke||this.shapeDrag)this.handleSculptInterrupted();
      this.clearAdaptiveTopology();
    }else if(brush!==this.sculptSettings.brush&&this.sculptStroke&&!this.sculptStroke.maskMode){
      // Neighbor data and other brush inputs were prepared at pointerdown.
      this.handleSculptInterrupted();
    }
    if(mode!=='sculpt'&&mode!==this.sculptSettings.mode&&this.sculptMode){
      this.sculptMaskRays ??= new SculptMaskRayCache();
      this.sculptMaskRays.warm(this.selectedObject);
    }
    this.sculptSettings = { radius, strength, falloff, brush, symmetry, mode,alpha,curve,spacing,rotation };
    return { ...this.sculptSettings };
  }

  updateSculptMaskDisplay(mesh,changedVertices) {
    const mask = mesh?.userData?.scultaMask;
    const sourceGeometry = mesh?.geometry;
    const position = sourceGeometry?.getAttribute('position');
    const valid = mesh?.isMesh && position && mask?.length === position.count;
    const preview = maskPreviews.get(mesh);
    let overlay = preview?.overlay;
    if (overlay && !valid) {
      overlay.removeFromParent();
      overlay.geometry.dispose();
      overlay.material.dispose();
      maskPreviews.delete(mesh);
      overlay = null;
    }
    if (!valid) {
      if (mask) {
        delete mesh.userData.scultaMask;
        this.sculptUndoHistory = this.sculptUndoHistory.filter(entry => entry.mesh !== mesh);
        this.sculptRedoHistory = this.sculptRedoHistory.filter(entry => entry.mesh !== mesh);
      }
      return false;
    }
    // Keep runtime weights out of ordinary GLB extras and Three.js clones.
    Object.defineProperty(mesh.userData, 'scultaMask', { enumerable: false });
    if (overlay && (preview.source !== sourceGeometry ||
        overlay.geometry.getAttribute('position') !== position || overlay.geometry.index !== sourceGeometry.index)) {
      // Rebind a still-valid mask without throwing away the drawn shader.
      // Only the previous GPU geometry buffers need to be released.
      const g=overlay.geometry;
      g.dispose();
      g.setIndex(sourceGeometry.index);
      g.setAttribute('position',position);
      if (g.getAttribute('scultaMask').count !== mask.length)
        g.setAttribute('scultaMask',new THREE.Float32BufferAttribute(new Float32Array(mask.length),1));
      preview.source=sourceGeometry;
      preview.mask=null;
    }
    if (!overlay) {
      const overlayGeometry = new THREE.BufferGeometry();
      overlayGeometry.setIndex(sourceGeometry.index);
      // Share the live position buffer so sculpt deformation and undo/redo are
      // reflected without copying geometry or introducing a second mesh state.
      overlayGeometry.setAttribute('position', position);
      overlayGeometry.setAttribute('scultaMask', new THREE.Float32BufferAttribute(new Float32Array(mask.length), 1));
      const overlayMaterial = new THREE.ShaderMaterial({
        uniforms: {},
        vertexShader: `
          attribute float scultaMask;
          varying float vScultaMask;
          void main() {
            vScultaMask = clamp(scultaMask, 0.0, 1.0);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying float vScultaMask;
          void main() {
            if (vScultaMask < 0.015) discard;
            gl_FragColor = vec4(1.0, 0.025, 0.015, 0.78 * vScultaMask);
          }
        `,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
        toneMapped: false
      });
      overlay = new THREE.Mesh(overlayGeometry, overlayMaterial);
      overlay.name = 'Sculta Sculpt Mask Preview';
      overlay.userData.componentOverlay = true;
      overlay.raycast = () => {};
      overlay.frustumCulled = false;
      overlay.renderOrder = 5;
      mesh.add(overlay);
      maskPreviews.set(mesh, { source: sourceGeometry, overlay });
    }

    const maskAttribute = overlay.geometry.getAttribute('scultaMask'),record=maskPreviews.get(mesh);
    const local=changedVertices&&record.mask===mask&&changedVertices.size<mask.length/4;
    if(local){
      for(const i of changedVertices){
        record.visibleCount+=Number(mask[i]>.015)-Number(maskAttribute.array[i]>.015);
        maskAttribute.array[i]=mask[i];
      }
      maskAttribute.needsUpdate=true;
      this.sculptUploads ??= new SculptUploadQueue();
      this.sculptUploads.mark(maskAttribute,changedVertices);
    }else{
      maskAttribute.array.set(mask);maskAttribute.needsUpdate=true;
      record.mask=mask;record.visibleCount=0;
      for(let i=0;i<mask.length;i++)if(mask[i]>.015)record.visibleCount++;
      overlay.geometry.boundingBox = sourceGeometry.boundingBox?.clone?.() || null;
      overlay.geometry.boundingSphere = sourceGeometry.boundingSphere?.clone?.() || null;
    }
    overlay.visible=record.visibleCount>0;
    return true;
  }

  replaceMask(next) {
    const mesh=this.selectedObject;
    const current=mesh.userData.scultaMask,hadMask=Boolean(current);
    const locked=lockedVertices(mesh.geometry);
    let count=0;
    for(let i=0;i<next.length;i++){
      const prior=current?.[i]??0;
      if(locked?.[i])next[i]=prior;
      if(next[i]!==prior)count++;
    }
    if(!count)return false;
    const vertexIndices=new Uint32Array(count),before=new Float32Array(count),after=new Float32Array(count);
    for(let i=0,j=0;i<next.length;i++){
      const prior=current?.[i]??0;
      if(next[i]===prior)continue;
      vertexIndices[j]=i;before[j]=prior;after[j++]=next[i];
    }
    mesh.userData.scultaMask=next;
    this.updateSculptMaskDisplay(mesh);
    this.recordSculptEdit({mesh,maskEdit:true,hadMask,before,after,vertexIndices});
    this.hasEdits=true;
    this.onEditChange(this.describeEditState());
    return true;
  }

  filterSculptMask(operation) {
    if(this.sculptStroke||this.shapeDrag)this.handleSculptInterrupted();
    const mesh=this.selectedObject;
    if(!mesh?.geometry?.index) throw Error('Select an indexed mesh.');
    const mask=mesh.userData.scultaMask || new Float32Array(mesh.geometry.attributes.position.count);
    return this.replaceMask(filterMask(mesh.geometry,mask,operation));
  }

  invertSculptMask() { return this.filterSculptMask('invert'); }
  clearSculptMask() { return this.filterSculptMask('clear'); }

  editRegion(operation,value) {
    const mesh=this.selectedObject;
    const before=captureRegionHistory(mesh.geometry);
    changeRegion(mesh.geometry,operation,mesh.userData.scultaMask,value);
    this.recordSculptEdit({mesh,regionEdit:true,before,after:captureRegionHistory(mesh.geometry)});
    this.hasEdits=true;
    this.onEditChange(this.describeEditState());
  }

  moveRegion(axis,sign) {
    const blocked=this.isCoarseLayerLevel()?'':sculptLayerShapeBlock(layersFor.get(this.selectedObject));
    if(blocked)throw Error(blocked);
    const mesh=this.selectedObject, g=mesh.geometry;
    const state=regions.get(g);
    if(!state || !['x','y','z'].includes(axis) || ![1,-1].includes(sign)) throw Error('Choose a face set and axis.');
    const locked=lockedVertices(g), position=g.attributes.position;
    const protection=mesh.userData.scultaMask?.slice() || new Float32Array(position.count);
    g.index.array.forEach((id,i)=>{
      if(state.ids[Math.floor(i/3)]!==state.selected || locked?.[id]) protection[id]=1;
    });
    g.computeBoundingSphere();
    bindSeams(position,protection);
    const step=sign*safeStep(g,protection), offset="xyz".indexOf(axis);
    const stroke=beginSculptStroke(mesh.uuid);
    protection.forEach((weight,i)=>{
      const delta=step*(1-weight);
      if(!delta) return;
      const start=3*i;
      stroke.before.set(i,Array.from(position.array.subarray(start,start+3)));
      position.array[start+offset]+=delta;
    });
    const entry=commitSculptStroke(stroke,position.array);
    if(!entry) throw Error('No movable vertices. Clear the mask or select a larger set.');
    refreshGeometry(g);
    if(this.recordSculptEdit({...entry,mesh})===false)return false;
    this.hasEdits=true;
    this.selectionBox?.update();
    this.onEditChange(this.describeEditState());
  }

  startShape(event) {
    const mesh=this.selectedObject,geometry=mesh?.geometry;
    if(!geometry?.attributes.position)return;
    if(!geometry.boundingBox)geometry.computeBoundingBox();
    const rect=this.canvas.getBoundingClientRect();
    const layer=document.createElement('canvas');
    layer.className='mask-outline';
    layer.width=rect.width;
    layer.height=rect.height;
    this.container.append(layer);
    const start=[event.clientX-rect.left,event.clientY-rect.top];
    this.shapeDrag={layer,rect,points:[start,start],id:event.pointerId,mesh,geometry,
      shape:this.maskShape,mode:this.sculptSettings.mode,axes:this.sculptSettings.symmetry.slice(),
      origin:geometry.boundingBox.getCenter(new THREE.Vector3()).toArray()};
    try { this.canvas.setPointerCapture(event.pointerId); } catch {}
  }

  cancelShape() {
    this.shapeDrag?.layer.remove();
    this.shapeDrag=null;
  }

  traceShape(event) {
    const {layer,rect,points,shape}=this.shapeDrag;
    const end=[event.clientX-rect.left,event.clientY-rect.top];
    if(shape==='box') points[1]=end;
    else {
      const last=points.at(-1);
      if(Math.hypot(end[0]-last[0],end[1]-last[1])<3) return;
      if(points.length>=256) points.splice(0,points.length,...points.filter((_,i)=>i%2===0));
      points.push(end);
    }
    const ctx=layer.getContext('2d');
    ctx.clearRect(0,0,layer.width,layer.height);
    ctx.strokeStyle='#ffa99c';
    ctx.fillStyle='rgba(255,70,52,0.17)';
    ctx.lineWidth=2;
    ctx.beginPath();
    const [x,y]=points[0];
    if(shape==='box') ctx.rect(x,y,end[0]-x,end[1]-y);
    else {
      ctx.moveTo(x,y);
      for(const point of points) ctx.lineTo(...point);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  }

  finishShape(event) {
    this.traceShape(event);
    const {mesh,geometry,rect,points,shape,mode,axes,origin}=this.shapeDrag;
    this.cancelShape();
    if(mesh!==this.selectedObject || geometry!==mesh.geometry || !this.sculptMode) return;
    const position=mesh.geometry.attributes.position;
    const mask=mesh.userData.scultaMask?.slice() || new Float32Array(position.count);
    mesh.updateWorldMatrix(true,false);
    this.camera.updateMatrixWorld();
    const project=new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    const projections=[project],lanes=['x','y','z'];
    for(const axis of axes){
      const lane=lanes.indexOf(axis),scale=[1,1,1],offset=[0,0,0];
      scale[lane]=-1;offset[lane]=2*origin[lane];
      const reflect=new THREE.Matrix4().makeScale(...scale).setPosition(...offset);
      projections.push(...projections.map(transform=>transform.clone().multiply(reflect)));
    }
    const point=new THREE.Vector3(),local=new THREE.Vector3(),value=mode==='paint'?1:0;
    for(let i=0;i<position.count;i++){
      if(mask[i]===value)continue;
      local.fromBufferAttribute(position,i);
      for(const transform of projections){
        point.copy(local).applyMatrix4(transform);
        if(point.z>=-1&&point.z<=1&&containsPoint(shape,points,(1+point.x)*rect.width/2,(1-point.y)*rect.height/2)){
          mask[i]=value;break;
        }
      }
    }
    this.replaceMask(mask);
  }

  sculptHitFromEvent(event) {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || !visibleInScene(mesh) || !mesh.geometry?.getAttribute('position')) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const set = regions.get(mesh.geometry),allowed=index=>!set?.hidden.has(set.ids[index]);
    let hit;
    if(this.sculptMode){
      this.sculptMaskRays ??= new SculptMaskRayCache();
      mesh.updateWorldMatrix(true,false);
      hit=this.sculptMaskRays.find(mesh,this.raycaster,allowed);
      if(hit===undefined)this.sculptMaskRays.warm(mesh);
    }
    if(hit===undefined)hit=this.raycaster.intersectObject(mesh,false).find(candidate=>allowed(candidate.faceIndex));
    if (hit && !faceAllowed(set,hit.faceIndex)) return null;
    if (!hit?.face) return null;
    mesh.updateMatrixWorld(true);
    const localPoint = mesh.worldToLocal(hit.point.clone());
    const localNormal = hit.face.normal.clone().normalize();
    const worldNormal = hit.face.normal.clone()
      .applyMatrix3(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)).normalize();
    return { mesh, hit, localPoint, localNormal, worldNormal };
  }

  beginSculptPointer(event) {
    const coarse=this.isCoarseLayerLevel();
    this.clearAdaptiveTopology();
    const found = this.sculptHitFromEvent(event);
    if (!found) return;
    if(this.sculptSettings.alpha==='stamp' && !this.alphaStamp?.some(Boolean) && this.sculptSettings.mode==='sculpt') {
      this.onLayerWarning?.('Draw a custom alpha first.');
      return;
    }
    if(this.sculptSettings.mode==='sculpt'){
      const blocked=coarse?'':sculptLayerShapeBlock(layersFor.get(found.mesh));
      if(blocked){this.onLayerWarning?.(blocked);return;}
    }
    const stroke = beginSculptStroke(found.mesh.uuid);
    const locked=lockedVertices(found.mesh.geometry);
    if (locked) {
      stroke.locked=locked;
      stroke.protection=Float32Array.from(locked,(value,i)=>value || found.mesh.userData.scultaMask?.[i] || 0);
    }
    if (this.sculptSettings.mode !== 'sculpt') {
      const count = found.mesh.geometry.getAttribute('position').count;
      const mask=found.mesh.userData.scultaMask;
      stroke.hadMask=mask instanceof Float32Array && mask.length===count;
      if(!stroke.hadMask)found.mesh.userData.scultaMask=new Float32Array(count);
      stroke.maskMode = this.sculptSettings.mode;
    } else {
      const mask=stroke.protection??found.mesh.userData.scultaMask?.slice();
      if(mask){
        prepareStrokeProtection(stroke,mask,found.mesh.geometry.attributes.position.count);
        stroke.protection=mask;
      }
    }
    this.sculptPointerId = event.pointerId;
    this.sculptStroke = stroke;
    if (!found.mesh.geometry.boundingSphere) found.mesh.geometry.computeBoundingSphere();
    const geometryRadius = found.mesh.geometry.boundingSphere?.radius || 0;
    this.sculptStroke.geometryRadius = geometryRadius;
    this.sculptStroke.brushRadius = resolveSculptBrushRadius(this.sculptSettings.radius, geometryRadius);
    this.sculptStroke.brushStrength = this.sculptSettings.strength;
    this.sculptStroke.lastDabCenter = null;
    found.mesh.geometry.computeBoundingBox();
    this.sculptStroke.symmetryOrigin = found.mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).toArray();
    const brushDefinition=sculptBrushDefinition(this.sculptSettings.brush);
    const needsNeighbors=brushDefinition?.needsNeighbors;
    const geometry = found.mesh.geometry;
    if(brushDefinition?.featureAware&&!geometry.attributes.normal)geometry.computeVertexNormals();
    const vertexCount = geometry.getAttribute('position').count;
    // Reuse the active attribute only while its buffer and version remain current.
    if (vertexCount >= 4096) {
      this.sculptSpatialCache ??= new SculptSpatialCache();
      this.sculptStroke.spatialIndex = this.sculptSpatialCache.acquire(geometry.getAttribute('position'), this.sculptStroke.brushRadius);
    }
    if(needsNeighbors)this.sculptStroke.neighbors=this.getSculptNeighbors(found.mesh);
    try { this.canvas.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional in older WebViews. */ }
    this.applySculptHit(found, event);
    this.onEditChange(this.describeEditState());
  }

  getSculptNeighbors(mesh){
    const geometry=mesh.geometry,index=geometry.index,count=geometry.attributes.position.count;
    const array=index?.array,version=index?.version;
    this.sculptNeighbors??=new WeakMap();
    const saved=this.sculptNeighbors.get(geometry);
    if(saved&&saved.index===index&&saved.array===array&&saved.version===version&&saved.count===count)return saved.rows;
    const neighbors=Array.from({length:count},()=>new Set());
    const connect=(a,b)=>{
      if(a<count&&b<count){neighbors[a].add(b);neighbors[b].add(a);}
    };
    // Copies of a point along a seam share its neighbors on both sides, so they stay together.
    const first=array?firstCopies(geometry.attributes.position.array):null,one=v=>first?first[v]:v;
    // Visit the original triangle order to keep neighbor sums deterministic.
    if(array){
      const seen=new Set(),numeric=Number.isSafeInteger(count*count);
      const pair=(x,y)=>{
        const a=Math.min(x,y),b=Math.max(x,y),key=numeric?a*count+b:a+':'+b;
        if(!seen.has(key)){seen.add(key);connect(a,b);}
      };
      for(let i=0;i+2<array.length;i+=3){
        const a=one(array[i]),b=one(array[i+1]),c=one(array[i+2]);
        if(a!==b)pair(a,b);if(b!==c)pair(b,c);if(c!==a)pair(c,a);
      }
    }else for(let i=0;i+2<count;i+=3){
      connect(i,i+1);connect(i+1,i+2);connect(i+2,i);
    }
    const rows=neighbors.map(items=>[...items]);
    if(first)for(let i=0;i<count;i++)rows[i]=rows[first[i]];
    this.sculptNeighbors.set(geometry,{index,array,version,count,rows});
    return rows;
  }

  applySculptPointer(event) {
    const found = this.sculptHitFromEvent(event);
    if (found) this.applySculptHit(found, event);
    else {
      this.sculptCursor.visible=false;
      if(this.sculptStroke){
        this.sculptStroke.lastDabCenter=null;
        this.sculptStroke.lastMaskScreen=null;
        this.sculptStroke.lastShapeScreen=null;
        this.sculptStroke.lastShapePressure=null;
      }
    }
  }

  applySculptHit(found, event) {
    if (!this.sculptStroke || found.mesh.uuid !== this.sculptStroke.meshId) return;
    const position = found.mesh.geometry.getAttribute('position');
    const pressure=pressureValue(event.pointerType,event.pressure,this.sculptSettings.curve);
    if(pressure===0)return; // Do not consume this dab before the pen develops pressure.
    const localBrushRadius = this.sculptStroke.brushRadius;
    const center = found.localPoint.toArray();
    const previousCenter = this.sculptStroke.lastDabCenter;
    const step=localBrushRadius*(this.sculptSettings.spacing??.12);
    if (!shouldApplySculptDab(previousCenter,center,step)) return;
    this.sculptStroke.lastDabCenter=center;
    if (this.sculptStroke.maskMode) {
      const stroke=this.sculptStroke,screen=[event.clientX,event.clientY],prior=stroke.lastMaskScreen;
      const previousPressure=stroke.lastMaskPressure??pressure;
      const changedVertices=new Set(),distance=previousCenter&&Math.hypot(...center.map((v,i)=>v-previousCenter[i]));
      // Verify intermediate mouse/pen positions with real ray hits. Skip
      // long jumps and stop at a miss rather than painting through a gap.
      const between=prior&&distance?Math.min(8,Math.max(0,Math.ceil(distance/Math.max(step,localBrushRadius*.5))-1)):0;
      const apply=(sample,force)=>applySculptMaskSample({
        mask:found.mesh.userData.scultaMask,face:sample.hit.face,
        symmetry:this.sculptSettings.symmetry,symmetryOrigin:stroke.symmetryOrigin,locked:stroke.locked,
        positions:position.array,stroke,center:sample.localPoint.toArray(),radius:localBrushRadius,
        strength:stroke.brushStrength,pressure:force,falloff:this.sculptSettings.falloff,
        mode:stroke.maskMode,spatialIndex:stroke.spatialIndex,onMaskChanged:vertex=>changedVertices.add(vertex)
      });
      if(between&&distance<=localBrushRadius*5){
        for(let i=1;i<=between;i++){
          const t=i/(between+1);
          const hit=this.sculptHitFromEvent({clientX:prior[0]+(screen[0]-prior[0])*t,
            clientY:prior[1]+(screen[1]-prior[1])*t});
          if(!hit||hit.mesh!==found.mesh)break;
          // Folded surfaces can give a ray hit on the same object far from
          // both brush samples. Do not let it trigger the tiny-face fallback.
          const dx=hit.localPoint.x-(previousCenter[0]+(center[0]-previousCenter[0])*t);
          const dy=hit.localPoint.y-(previousCenter[1]+(center[1]-previousCenter[1])*t);
          const dz=hit.localPoint.z-(previousCenter[2]+(center[2]-previousCenter[2])*t);
          if(Math.hypot(dx,dy,dz)>localBrushRadius*2)break;
          apply(hit,previousPressure+(pressure-previousPressure)*t);
        }
      }
      apply(found,pressure);
      stroke.lastMaskScreen=screen;
      stroke.lastMaskPressure=pressure;
      if(changedVertices.size)this.updateSculptMaskDisplay(found.mesh,changedVertices);
      this.showSculptCursor(found,localBrushRadius);
      return;
    }
    const geometry=found.mesh.geometry,normalAttribute=geometry.getAttribute('normal');
    const boundsPoint=new THREE.Vector3(),box=geometry.boundingBox,sphere=geometry.boundingSphere;
    const moved=new Set();
    // Ray picking and culling need containment during a drag, not a tight full-mesh scan per dab.
    const expandBounds=vertex=>{
      moved.add(vertex);
      boundsPoint.fromBufferAttribute(position,vertex);
      box.expandByPoint(boundsPoint);
      const distance2=sphere.center.distanceToSquared(boundsPoint);
      if(distance2>sphere.radius*sphere.radius)sphere.radius=Math.sqrt(distance2);
    };
    const screen=[event.clientX,event.clientY],priorScreen=this.sculptStroke.lastShapeScreen;
    const priorPressure=this.sculptStroke.lastShapePressure??pressure;
    const distance=previousCenter?Math.hypot(...center.map((v,i)=>v-previousCenter[i])):0;
    let dabs=strokeDabs(previousCenter,center,step),last=previousCenter,changed=false,breakAt=-1,lastT=1;
    const intermediateHits=[];
    if(priorScreen&&previousCenter){
      if(distance>8*step){dabs=[center];breakAt=0;}
      else for(let i=0;i<dabs.length;i++){
        const t=(i+1)*step/distance;
        if(t>=1-1e-8)break;
        const hit=this.sculptHitFromEvent({clientX:priorScreen[0]+(screen[0]-priorScreen[0])*t,
          clientY:priorScreen[1]+(screen[1]-priorScreen[1])*t});
        if(!hit||hit.mesh!==found.mesh||Math.hypot(hit.localPoint.x-dabs[i][0],
           hit.localPoint.y-dabs[i][1],hit.localPoint.z-dabs[i][2])>localBrushRadius*2){
          // A missed or unrelated ray breaks the bridge, not the real input.
          dabs=dabs.slice(0,i).concat([center]);breakAt=i;break;
        }
        intermediateHits.push(hit);
      }
    }
    for(const [i,point] of dabs.entries()) {
      if(i===breakAt)last=null;
      const hit=intermediateHits[i]??found;
      const center=intermediateHits[i]?hit.localPoint.toArray():point;
      // Only real endpoints apply after a gap; a continuous bridge eases
      // between the last applied pressure and the new input.
      lastT=last&&distance?Math.min(1,(i+1)*step/distance):1;
      const dabPressure=priorPressure+(pressure-priorPressure)*lastT;
      const grabDelta = last ? center.map((value, axis) => value - last[axis]) : [0, 0, 0];
      const {changedCount}=applySculptBrushSample({
        positions: position.array,
        stroke: this.sculptStroke,
        center,
        normal: hit.localNormal.toArray(),
        radius: localBrushRadius,
        strength: this.sculptStroke.brushStrength,
        geometryRadius: this.sculptStroke.geometryRadius,
        pressure:dabPressure,
        falloff: this.sculptSettings.falloff,
        brush: this.sculptSettings.brush,
        alpha:this.sculptSettings.alpha,stamp:this.alphaStamp,rotation:this.sculptSettings.rotation,
        symmetry: this.sculptSettings.symmetry,
        symmetryOrigin: this.sculptStroke.symmetryOrigin,
        vertexNormals: normalAttribute?.array || null,
        neighbors: this.sculptStroke.neighbors || null,
        vertexMask: this.sculptStroke.protection || found.mesh.userData.scultaMask || null,
        grabDelta,
        spatialIndex: this.sculptStroke.spatialIndex,onVertexMoved:expandBounds
      });
      if(changedCount){changed=true;rememberAdaptiveDab(this.sculptStroke,center);}
      last=center;
    }
    this.sculptStroke.lastDabCenter=last;
    this.sculptStroke.lastShapePressure=priorPressure+(pressure-priorPressure)*lastT;
    this.sculptStroke.lastShapeScreen=priorScreen&&lastT<1?[
      priorScreen[0]+(screen[0]-priorScreen[0])*lastT,priorScreen[1]+(screen[1]-priorScreen[1])*lastT
    ]:screen;
    if(changed){
      position.needsUpdate = true;
      this.sculptMaskRays?.refit(found.mesh,moved);
      this.sculptSpatialCache?.markCurrent(position,this.sculptStroke.spatialIndex);
      this.sculptUploads ??= new SculptUploadQueue();
      this.sculptUploads.mark(position,moved);
      this.sculptNormalCache ??= new SculptNormalCache();
      this.sculptNormalCache.update(geometry,moved,this.sculptUploads);
      this.sculptStroke.boundsDirty=true;
      found.mesh.updateMatrixWorld(true);
      this.selectionBox?.update();
    }
    this.showSculptCursor(found,localBrushRadius);
  }

  showSculptCursor(found,localBrushRadius){
    this.sculptCursor.position.copy(found.hit.point).addScaledVector(found.worldNormal,0.002);
    this.sculptCursor.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),found.worldNormal);
    const worldScale=found.mesh.getWorldScale(new THREE.Vector3());
    this.sculptCursor.scale.setScalar(localBrushRadius*Math.max(worldScale.x,worldScale.y,worldScale.z));
    this.sculptCursor.visible=true;
  }

  finishSculptPointer() {
    if (!this.sculptStroke) return false;
    const mesh = this.selectedObject?.uuid === this.sculptStroke.meshId
      ? this.selectedObject
      : this.findMeshById(this.sculptStroke.meshId);
    const stroke = this.sculptStroke;
    this.sculptStroke = null;
    this.sculptPointerId = null;
    if (!mesh?.geometry?.getAttribute('position')) {
      stroke.closed = true;
      return false;
    }
    if(stroke.boundsDirty){
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      this.selectionBox?.update();
    }
    const entry = stroke.maskMode
      ? commitSculptMaskStroke(stroke, mesh.userData.scultaMask)
      : commitSculptStroke(stroke, mesh.geometry.getAttribute('position').array);
    if (!entry) {
      if(stroke.maskMode&&!stroke.hadMask){
        delete mesh.userData.scultaMask;
        this.updateSculptMaskDisplay(mesh);
      }
      this.onEditChange(this.describeEditState());
      return false;
    }
    if(this.recordSculptEdit({ ...entry, mesh, maskEdit: Boolean(stroke.maskMode), hadMask:stroke.hadMask })===false){
      this.onEditChange(this.describeEditState());return false;
    }
    if(!stroke.maskMode&&!levelsFor.has(mesh)&&stroke.adaptiveLastCenter){
      const axes=this.sculptSettings.symmetry.map(axis=>({axis,offset:stroke.symmetryOrigin[['x','y','z'].indexOf(axis)]}));
      const mirror=axes.length>1?{axes}:axes[0];
      const position=stroke.adaptiveLastCenter,centers=stroke.adaptiveCenters.slice(0,MAX_ADAPTIVE_CENTERS-1);
      if(centers.at(-1)!==position)centers.push(position);
      this.adaptiveAnchor={mesh,position,centers,radius:stroke.brushRadius,mirror};
    }
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    if(!stroke.maskMode&&this.adaptiveAnchor){
      const anchor=this.adaptiveAnchor;
      const warm=()=>{
        if(this.disposed||!this.sculptMode||this.adaptiveAnchor!==anchor||this.adaptiveJob||
           this.sculptStroke||this.selectedObject!==mesh)return;
        try{this.requireAdaptiveMesh(mesh);}
        catch{return;}
        if(mesh.geometry.attributes.position.count>20000||mesh.geometry.index?.count>120000)return;
        this.adaptiveWorker??=new SculptTopologyWorker();
        this.adaptiveWorker.prewarm?.();
      };
      if(typeof requestIdleCallback==='function')requestIdleCallback(warm,{timeout:500});
      else setTimeout(warm,100);
      this.onAdaptiveStrokeReady?.();
    }
    return true;
  }

  clearAdaptiveTopology(){
    this.adaptiveAnchor=null;
    this.cancelAdaptiveRefine();
  }

  cancelAdaptiveRefine(){
    if(this.adaptiveJob){this.adaptiveJob=null;this.adaptiveWorker?.cancel();}
  }

  adaptiveMeshData(mesh,{packed=false}={}){
    const g=mesh.geometry, mask=mesh.userData.scultaMask;
    // Borrow standard render buffers for synchronous reads. The worker client
    // makes its own transfer copies; version checks guard the eventual apply.
    const indices=g.index?.array??new Uint32Array(0);
    const faceIds=regions.get(g)?.ids,materialIds=projectMaterialIds(mesh);
    const data={positions:g.attributes.position.array,
      indices:indices instanceof Uint32Array||packed&&indices instanceof Uint16Array?indices:new Uint32Array(indices),...(mask?{mask}:{}),
      ...(faceIds?{faceIds}:{}),...(materialIds?{materialIds}:{})};
    for(const [attribute,key] of [['color','colors'],['uv','uv'],['uv1','uv1'],['uv2','uv2'],['uv3','uv3']]){
      const input=g.attributes[attribute];
      if(!input)continue;
      data[key]=isPackedFloat(input)?input.array:packedFloatData(input);
    }
    if(!g.index&&g.attributes.normal)data.cornerNormals=g.attributes.normal.array;
    if(!packed&&g.attributes.tangent)data.tangents=g.attributes.tangent.array;
    return data;
  }

  requireAdaptiveMesh(mesh){
    const g=mesh?.geometry;
    if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||!g||
      !isPackedFloat(g.attributes.position)||g.attributes.position.itemSize!==3||
      Object.keys(g.attributes).some(k=>!['position','normal','tangent','color','uv','uv1','uv2','uv3'].includes(k))||
      g.attributes.color&&(![3,4].includes(g.attributes.color.itemSize)||g.attributes.color.count!==g.attributes.position.count)||
      [g.attributes.uv,g.attributes.uv1,g.attributes.uv2,g.attributes.uv3].some(v=>v&&(v.itemSize!==2||v.count!==g.attributes.position.count))||
      g.attributes.uv1&&!g.attributes.uv||g.attributes.uv2&&!g.attributes.uv1||g.attributes.uv3&&!g.attributes.uv2||
      Object.keys(g.morphAttributes).length||
      this.modifierStacks.get(mesh.uuid)?.length||faces.has(mesh)||
      levelsFor.has(mesh))
      throw new Error('Adaptive refine needs an indexed static mesh with up to four consecutive UV sets and no subdivision levels or modifiers.');
    if(!g.index){
      const {position,normal,tangent}=g.attributes;
      if(!position.count||position.count%3||position.count>20000||
        tangent||Array.isArray(mesh.material)||regions.has(g)||layersFor.has(mesh)||
        normal&&(!isPackedFloat(normal)||normal.itemSize!==3||normal.count!==position.count)||
        mesh.userData.scultaMask&&mesh.userData.scultaMask.length!==position.count)
        throw new Error('Unindexed refinement needs complete triangles, at most 20,000 corners, one material and no tangent, layer or face sets.');
    }
    const blocked=sculptLayerShapeBlock(layersFor.get(mesh));
    if(blocked)throw new Error(blocked);
    projectMaterialIds(mesh);
    const channels=[g.attributes.uv,g.attributes.uv1,g.attributes.uv2,g.attributes.uv3];
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    const tangent=g.attributes.tangent;
    if(tangent){
      if(!channels[0]||!isPackedFloat(tangent)||tangent.itemSize!==4||
        materials.some(m=>m?.normalMap?.channel>0||m?.clearcoatNormalMap?.channel>0))
        throw new Error('Adaptive tangent frames require packed float tangents and UV0 normal maps.');
      validateAdaptiveTangents(tangent.array,g.attributes.position.count);
    }
    if(materials.some(material=>Object.values(material??{}).some(value=>value?.isTexture&&(!Number.isInteger(value.channel??0)||(value.channel??0)<0||(value.channel??0)>3||!channels[value.channel??0]))))
      throw new Error('Adaptive refine supports textures on available UV sets 0 through 3 only.');
  }

  getEditableTopology(mesh){
    const cached=this.topologyByObject.get(mesh.uuid);
    if(cached||!this.adaptiveDirtyTopology?.has(mesh))return cached;
    const g=mesh.geometry, topology=buildMeshTopology(g.attributes.position.array,g.index.array);
    this.topologyByObject.set(mesh.uuid,topology);
    this.adaptiveDirtyTopology.delete(mesh);
    return topology;
  }

  applyAdaptiveMesh(mesh,data,prepared){
    const colors=data.colors,width=colors?.length/(data.positions.length/3);
    const normalized=v=>Number.isFinite(v)&&v>=0&&v<=1;
    if(colors&&(!(colors instanceof Float32Array)||![3,4].includes(width)||!colors.every(normalized)))
      throw new TypeError('Invalid adaptive color buffers.');
    if(data.mask&&(!(data.mask instanceof Float32Array)||data.mask.length!==data.positions.length/3||!data.mask.every(normalized)))
      throw new TypeError('Invalid adaptive mask buffers.');
    const {uv,uv1,uv2,uv3}=data;
    if(uv1&&!uv||uv2&&!uv1||uv3&&!uv2||[uv,uv1,uv2,uv3].some(v=>v&&(!(v instanceof Float32Array)||v.length!==data.positions.length/3*2||!v.every(Number.isFinite))))
      throw new TypeError('Invalid adaptive UV buffers.');
    if(data.tangents)validateAdaptiveTangents(data.tangents,data.positions.length/3);
    const region=regions.get(mesh.geometry),faceIds=data.faceIds,materialIds=data.materialIds;
    const grouped=Array.isArray(mesh.material);
    if(grouped!==Boolean(materialIds)||grouped&&(!(materialIds instanceof Uint8Array)||
      materialIds.length!==data.indices.length/3||materialIds.some(id=>id>=mesh.material.length)))
      throw new Error('Invalid material groups for adaptive refine.');
    if(faceIds&&(!(faceIds instanceof Uint8Array)||faceIds.length!==data.indices.length/3||
      region&&!faceIds.includes(region.selected)))throw new Error('Invalid face sets for adaptive refine.');
    if(region)clearRegions(mesh.geometry);
    this.replaceMeshBuffers(mesh,data.positions,data.indices.length?packMeshRenderIndices(data.indices,data.positions.length/3):null,uv,prepared,{adaptive:true});
    if(!data.indices.length){
      if(data.cornerNormals)mesh.geometry.setAttribute('normal',new THREE.BufferAttribute(data.cornerNormals,3));
      else mesh.geometry.deleteAttribute('normal');
    }
    if(grouped)assignTriangleMaterialGroups(mesh.geometry,materialIds);
    if(faceIds)regions.set(mesh.geometry,{ids:faceIds,selected:region?.selected??faceIds[0],
      hidden:new Set(region?.hidden),only:region?.only??false});
    if(!uv)mesh.geometry.deleteAttribute('uv');
    if(uv1)mesh.geometry.setAttribute('uv1',new THREE.BufferAttribute(uv1,2));
    else mesh.geometry.deleteAttribute('uv1');
    if(uv2)mesh.geometry.setAttribute('uv2',new THREE.BufferAttribute(uv2,2));
    else mesh.geometry.deleteAttribute('uv2');
    if(uv3)mesh.geometry.setAttribute('uv3',new THREE.BufferAttribute(uv3,2));
    else mesh.geometry.deleteAttribute('uv3');
    if(data.tangents)mesh.geometry.setAttribute('tangent',new THREE.BufferAttribute(data.tangents,4));
    else mesh.geometry.deleteAttribute('tangent');
    if(colors)mesh.geometry.setAttribute('color',new THREE.BufferAttribute(colors,width));
    else mesh.geometry.deleteAttribute('color');
    if(data.mask)mesh.userData.scultaMask=data.mask;
    else delete mesh.userData.scultaMask;
    this.updateSculptMaskDisplay(mesh);
    this.topologyByObject.delete(mesh.uuid);
    if(mesh.geometry.index)(this.adaptiveDirtyTopology??=new WeakSet()).add(mesh);
    else this.adaptiveDirtyTopology?.delete(mesh);
    this.sculptSpatialCache?.clear();
    this.sculptNormalCache=null;
    this.selectionBox?.update();
  }

  async refineLastSculptStroke(detail='balanced'){
    const targets={fine:.34,balanced:.55,coarse:.85};
    if(!Object.hasOwn(targets,detail))throw new RangeError('Choose Fine, Balanced or Coarse edge detail.');
    const ratio=targets[detail];
    const anchor=this.adaptiveAnchor,mesh=this.selectedObject;
    if(!this.sculptMode||this.sculptSettings.mode!=='sculpt'||this.sculptStroke||anchor?.mesh!==mesh)
      throw new Error('Finish a brush stroke on the selected mesh first.');
    if(this.adaptiveJob)throw new Error('A topology job is already running.');
    this.requireAdaptiveMesh(mesh);
    const axes=this.sculptSettings.symmetry, captured=anchor.mirror?.axes??(anchor.mirror?[anchor.mirror]:[]);
    if(axes.length!==captured.length||captured.some(({axis})=>!axes.includes(axis)))
      throw new Error('Make a new stroke with the current mirror settings first.');
    const g=mesh.geometry,p=g.attributes.position,i=g.index,c=g.attributes.color,u=g.attributes.uv,u1=g.attributes.uv1,u2=g.attributes.uv2,u3=g.attributes.uv3;
    const version=attr=>attr?.version??attr?.data?.version;
    const pv=p.version,iv=i?.version,cv=version(c),uv=version(u),uv1=version(u1),uv2=version(u2),uv3=version(u3);
    const tangent=g.attributes.tangent,savedTangents=tangent?.array.slice();
    const raw=this.adaptiveMeshData(mesh,{packed:true}),mask=raw.mask?.slice(),region=regions.get(g);
    const corners=i?null:structuredClone(raw);
    const source=i?raw:indexAdaptiveCorners(corners);
    const sourceMaterials=Array.isArray(mesh.material)?mesh.material.slice():null,layerState=layersFor.get(mesh);
    const faceIds=source.faceIds?.slice(),hidden=region?[...region.hidden]:[];
    const selected=region?.selected,only=region?.only;
    const protectedFaceIds=faceIds?[...new Set(faceIds)].filter(id=>hidden.includes(id)||only&&id!==selected):[];
    if(faceIds)source.faceIds=faceIds;
    const job={};this.adaptiveJob=job;
    this.adaptiveWorker??=new SculptTopologyWorker();
    try{
      const options={center:anchor.position,radius:anchor.radius,
        ...(anchor.centers?.length>1?{centers:anchor.centers}:{}),
        targetLength:anchor.radius*ratio,maxOperations:axes.length===3?8:4,
        ...(layerState?{onlySplits:true}:{}),...(protectedFaceIds.length?{protectedFaceIds}:{}),...(anchor.mirror?{mirror:anchor.mirror}:{})};
      const result=await this.adaptiveWorker.run(source,options);
      if(this.adaptiveJob!==job||this.selectedObject!==mesh||!this.sculptMode||this.sculptStroke||
        this.sculptSettings.mode!=='sculpt'||mesh.geometry!==g||g.attributes.position!==p||
        g.index!==i||p.version!==pv||i?.version!==iv||g.attributes.color!==c||version(c)!==cv||g.attributes.uv!==u||version(u)!==uv||g.attributes.uv1!==u1||version(u1)!==uv1||g.attributes.uv2!==u2||version(u2)!==uv2||g.attributes.uv3!==u3||version(u3)!==uv3)
        throw new DOMException('Sculpting state changed.','AbortError');
      if(tangent!==g.attributes.tangent||savedTangents?.some((v,j)=>!Object.is(v,tangent.array[j])))
        throw new DOMException('Sculpt tangents changed.','AbortError');
      const liveMask=mesh.userData.scultaMask;
      if(liveMask?.length!==mask?.length||mask?.some((v,j)=>v!==liveMask[j]))
        throw new DOMException('Mask changed.','AbortError');
      const liveRegion=regions.get(g);
      if(liveRegion!==region||faceIds&&(faceIds.length!==liveRegion.ids.length||faceIds.some((id,j)=>id!==liveRegion.ids[j])||
        liveRegion.selected!==selected||liveRegion.only!==only||liveRegion.hidden.size!==hidden.length||hidden.some(id=>!liveRegion.hidden.has(id))))
        throw new DOMException('Face sets changed.','AbortError');
      if(layersFor.get(mesh)!==layerState)throw new DOMException('Sculpt layers changed.','AbortError');
      this.requireAdaptiveMesh(mesh);
      const currentMaterials=projectMaterialIds(mesh);
      if(Boolean(currentMaterials)!==Boolean(source.materialIds)||source.materialIds&&
         (source.materialIds.length!==currentMaterials.length||source.materialIds.some((slot,i)=>slot!==currentMaterials[i])||
          sourceMaterials.length!==mesh.material.length||sourceMaterials.some((m,i)=>m!==mesh.material[i])))
        throw new DOMException('Material groups changed.','AbortError');
      validateTopologyWorkerResult(result,source,options);
      const outcome={operations:result.operations,budgetLimited:result.budgetLimited,splitOnly:!!layerState};
      if(!result.operations)return outcome;
      // Attribute versions only track edits that set needsUpdate. Re-read
      // normalized/interleaved channels as well as borrowed render buffers.
      const live=this.adaptiveMeshData(mesh,{packed:true});
      for(const key of ['positions','indices','colors','uv','uv1','uv2','uv3','cornerNormals']){
        const expected=(corners??result.input)?.[key],current=live[key];
        if(!expected&&!current)continue;
        if(!expected||!current||expected.length!==current.length)
          throw new DOMException('Sculpt buffers changed.','AbortError');
        for(let j=0;j<expected.length;j++){
          if(!Object.is(expected[j],current[j]))
            throw new DOMException('Sculpt buffers changed.','AbortError');
        }
      }
      // Up to 30 sculpt history entries may be retained. Refuse an adaptive
      // edit that cannot keep a bounded undo entry before touching the mesh.
      let data=result.mesh,prepared=result.render,nextLayers;
      if(layerState){
        nextLayers=remapLayerSplits(layerState,result.splitParents,data.positions.length,'redo');
        const positions=compose(nextLayers);
        if(source.positions.some((v,i)=>!Object.is(v,positions[i]))||
           positions.some((v,i)=>Math.abs(v-data.positions[i])>2e-7*Math.max(1e-20,Math.abs(data.positions[i]))))
          throw new Error('Cannot refine this layer stack without changing its visible shape.');
        if(positions.some((v,i)=>!Object.is(v,data.positions[i]))){
          validateSculptPositionWinding(data.positions,positions,data.indices,source.positions.length/3);
          data={...data,positions};
          prepared=undefined;
        }
      }
      if(savedTangents){
        source.tangents=savedTangents;
        data={...data,tangents:buildAdaptiveTangents(data,prepared)};
      }
      const delta=createSculptTopologyDelta(corners??source,data,{maxBytes:1024*1024});
      this.applyAdaptiveMesh(mesh,data,prepared);
      if(nextLayers)layersFor.set(mesh,nextLayers);
      this.recordSculptEdit({mesh,adaptiveDelta:delta,...(nextLayers?{adaptiveSplitParents:result.splitParents}:{})});
      this.hasEdits=true;
      this.onEditChange(this.describeEditState());
      return outcome;
    }finally{if(this.adaptiveJob===job)this.adaptiveJob=null;}
  }

  findMeshById(id) {
    let match = null;
    this.modelRoot?.traverse((object) => { if (object.uuid === id && object.isMesh) match = object; });
    return match;
  }

  cancelActiveSculptStroke() {
    if (!this.sculptStroke) return false;
    const mesh = this.findMeshById(this.sculptStroke.meshId);
    if (mesh?.geometry?.getAttribute('position')) {
      if (this.sculptStroke.maskMode) {
        if(!this.sculptStroke.hadMask)delete mesh.userData.scultaMask;
        else for (const [vertex, value] of this.sculptStroke.before) mesh.userData.scultaMask[vertex] = value;
        this.updateSculptMaskDisplay(mesh);
      } else {
        cancelSculptStroke(mesh.geometry.getAttribute('position').array, this.sculptStroke, this.sculptStroke.spatialIndex);
        mesh.geometry.getAttribute('position').needsUpdate = true;
        if(this.sculptMaskRays?.entry?.mesh===mesh)
          this.sculptMaskRays.refit(mesh,new Set(this.sculptStroke.before.keys()));
        this.sculptSpatialCache?.markCurrent(mesh.geometry.getAttribute('position'),this.sculptStroke.spatialIndex);
        joinedNormals(mesh.geometry);
      }
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    } else this.sculptStroke.closed = true;
    this.sculptStroke = null;
    this.sculptPointerId = null;
    this.sculptCursor.visible = false;
    this.onEditChange(this.describeEditState());
    return true;
  }

  refreshSculptVertices(mesh,vertices) {
    const geometry=mesh.geometry,position=geometry.attributes.position,moved=new Set(vertices);
    position.needsUpdate=true;
    this.sculptSpatialCache?.refit(position,moved);
    this.sculptMaskRays?.refit(mesh,moved);
    this.sculptUploads ??= new SculptUploadQueue();
    this.sculptUploads.mark(position,moved);
    this.sculptNormalCache ??= new SculptNormalCache();
    this.sculptNormalCache.update(geometry,moved,this.sculptUploads);
    if(!refitPackedGeometryBounds(geometry)){
      geometry.computeBoundingBox();geometry.computeBoundingSphere();
    }
  }

  setLayerState(mesh,state,metadataOnly=false,vertices) {
    const pos=mesh.geometry.attributes.position.array;
    if(state) {
      if(state.base.length!==pos.length) throw Error('Sculpt layer topology changed.');
      if(!metadataOnly){
        if(vertices){
          composeLayerVertices(pos,state,vertices);
          this.refreshSculptVertices(mesh,vertices);
        }else{
          pos.set(compose(state));refreshGeometry(mesh.geometry);
        }
        this.selectionBox?.update();
      }
    }
    if(state?.items.length) layersFor.set(mesh,state);
    else layersFor.delete(mesh);
  }

  editLayer(action,value) {
    const mesh=this.selectedObject;
    if(!this.sculptMode || !mesh?.isMesh || this.sculptStroke || mesh.isSkinnedMesh || mesh.isInstancedMesh ||
       !mesh.geometry.index || mesh.morphTargetInfluences?.length)
      throw Error('Finish the stroke and select an indexed mesh in Sculpt mode.');
    const levelState=levelsFor.get(mesh);
    if(levelState&&levelState.active!==levelState.levels.length-1)
      throw Error('Choose the highest subdivision level to edit sculpt layers.');
    const before=layersFor.get(mesh);
    if(!before && action==='add') {
      let shared=false;
      this.modelRoot.traverse(other=>{
        if(other!==mesh && other.isMesh && other.geometry===mesh.geometry && !other.userData.componentOverlay) shared=true;
      });
      if(shared) {
        if(levelState||regions.has(mesh.geometry)) throw Error('Separate the shared mesh before adding layers.');
        mesh.geometry=mesh.geometry.clone();
        this.updateSculptMaskDisplay(mesh);
      }
    }
    if(action==='bake' && !before) throw Error('No layers to bake.');
    if(action==='bake'&&before.items.some(item=>item.locked))throw Error('Unlock sculpt layers before baking them.');
    const parameter=action==='splitMask'?mesh.userData.scultaMask:
      action==='mirrorX'?Uint32Array.from(mesh.geometry.index.array):value;
    const after=action==='bake'?null:changeLayers(before,mesh.geometry.attributes.position.array,action,parameter);
    // Hidden copies and hidden removals change the stack, not its display.
    const active=before?.items[before.active];
    let metadataOnly=['select','rename','lock','duplicate','mirrorX'].includes(action)||
      action==='remove'&&active?.opacity===0;
    let layerVertices;
    if(!levelState&&(action==='opacity'||action==='toggleVisibility')){
      if(active.opacity===after.items[after.active].opacity)metadataOnly=true;
      else {
        const limit=Math.floor(active.delta.length/24),local=[];
        for(let i=0;i<active.delta.length;i+=3){
          if(active.delta[i]||active.delta[i+1]||active.delta[i+2])local.push(i/3);
          if(local.length>limit)break;
        }
        if(!local.length)metadataOnly=true;
        else if(local.length<=limit)layerVertices=Uint32Array.from(local);
      }
    }
    this.setLayerState(mesh,after,metadataOnly,layerVertices);
    if(action!=='select') {
      this.recordSculptEdit({mesh,layerEdit:true,layerMetadataOnly:metadataOnly,layerVertices,before,after});
      this.hasEdits=true;
      this.onLevelChange?.();
    }
    this.onEditChange(this.describeEditState());
  }

  addSculptLevel(mesh = this.selectedObject, record = true, method='linear') {
    const subdivisionLayers=layersFor.get(mesh);
    if (!mesh?.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.morphTargetInfluences?.length ||
        this.riggedMeshes.has(mesh.uuid) || this.componentMode !== 'object' ||
        this.modifierStacks.get(mesh.uuid)?.length || this.sculptStroke)
      throw Error('Finish the stroke and use an unrigged static mesh without modifiers.');
    const materialCount=Array.isArray(mesh.material)?mesh.material.length:0;
    if(Array.isArray(mesh.material)&&!captureProjectMaterialGroups(mesh))
      throw Error('Subdivision needs complete ordered material groups across at most eight slots.');
    const state = levelsFor.get(mesh) || startLevels(mesh.geometry,mesh.userData.scultaMask,{
      materialCount,characterRest:mesh.userData.scultaRetopoRigSource==='original-character-body'
    });
    if((state.materialCount??0)!==materialCount)
      throw Error('Subdivision material groups do not match the existing levels.');
    const next = mesh.geometry.index.count/3*4;
    let total = next;
    this.modelRoot.traverse(object => {
      const other = levelsFor.get(object);
      if (other && object !== mesh) total += other.levels.at(-1).geometry.index.count/3;
    });
    if (total > 60000) throw Error('Project limit of 60,000 multiresolution triangles exceeded.');
    const refined=subdivide(state,method,subdivisionLayers);
    if(refined)layersFor.set(mesh,refined);
    levelsFor.set(mesh,state);
    this.showSculptLevel(mesh,state.active);
    if (record) {
      this.recordSculptEdit({mesh,subdivision:true,method,subdivisionLayers});
      this.onEditChange(this.describeEditState());
    }
  }

  isCoarseLayerLevel(mesh=this.selectedObject){
    const state=levelsFor.get(mesh);
    return layersFor.has(mesh)&&!!state&&state.active<state.levels.length-1;
  }

  showSculptLevel(mesh,index) {
    const state = levelsFor.get(mesh);
    const level = state?.levels[index];
    if (!Number.isInteger(index) || !level || this.sculptStroke) throw Error('Finish your stroke and choose a valid level.');
    const geometry = level.geometry;
    const topology = buildMeshTopology(geometry.attributes.position.array,geometry.index.array);
    state.active = index;
    mesh.geometry = geometry;
    if (level.mask) mesh.userData.scultaMask = level.mask;
    else delete mesh.userData.scultaMask;
    this.updateSculptMaskDisplay(mesh);
    this.topologyByObject.set(mesh.uuid,topology);
    this.selectionBox?.update();
    this.hasEdits = true;
  }

  chooseSculptLevel(index) {
    this.cancelShape();
    this.clearAdaptiveTopology();
    this.showSculptLevel(this.selectedObject,index);
    this.onEditChange(this.describeEditState());
    this.onLevelChange?.();
  }

  restoreSubdivision(mesh,direction,method) {
    if (direction === 'redo') {
      this.addSculptLevel(mesh,false,method);
      return;
    }
    const state = levelsFor.get(mesh);
    this.showSculptLevel(mesh,state.levels.length-2);
    clearRegions(state.levels.at(-1).geometry);
    state.levels.pop().geometry.dispose();
    if (state.levels.length === 1) levelsFor.delete(mesh);
  }

  forgetMesh(mesh) {
    this.topologyByObject.delete(mesh.uuid);
    this.baseMeshesByObject.delete(mesh.uuid);
    this.modifierStacks.delete(mesh.uuid);
    disposeObject(mesh,this.modelRoot,this.textureLifetime);
  }

  discardRedo() {
    if(this.nlaHistory) this.nlaHistory.redo.length=0;
    for (const entry of this.editRedoHistory || []) {
      if (entry.kind === 'remesh') disposeObject(entry.output,this.modelRoot,this.textureLifetime);
      retireAddonHistory(this,entry);
      if (entry.kind === 'swap') for (const mesh of entry.added) this.forgetMesh(mesh);
      if (entry.kind === 'insert') {
        const id=entry.mesh.uuid;
        this.topologyByObject.delete(id);
        this.baseMeshesByObject.delete(id);
        this.modifierStacks.delete(id);
        if(entry.rig){disposeObject(entry.rig.helper);entry.rig.skeleton.dispose();}
        disposeObject(entry.mesh,this.modelRoot,this.textureLifetime);
      }
    }
    this.editRedoHistory = [];
    if (this.sculptRedoHistory) this.sculptRedoHistory.length = 0;
    for (const state of this.riggedMeshes?.values() ?? []) {
      if (state.redo) state.redo.length = 0;
    }
    for (const tool of toolOwners(this)) {
      if (tool?.history) tool.history.redo.length = 0;
    }
  }

  recordAction(entry) {
    this.discardRedo();
    stamp(entry);
    this.onHistoryChange?.();
  }

  stepHistory(direction, expected) {
    if (!['undo','redo'].includes(direction)) throw Error('Unknown history direction.');
    if (this.sculptStroke || this.paint?.drawing || this.weights?.drawing) throw Error('Finish the stroke first.');
    this.clearAdaptiveTopology();
    const action = nextAction(this,direction);
    if (!action) return null;
    if (action.scope === 'viewport' && (this.paint || this.retopo) &&
        (direction === 'undo' ? this.editHistory : this.editRedoHistory).at(-1)?.kind !== 'object') {
      throw Error('Close texture or cage editing before restoring this edit.');
    }
    if (expected && action.scope !== expected) throw Error('Use the main ' + direction + ' button for the ' + action.scope + ' edit first.');
    if (!action.apply()) throw Error('Cannot restore that edit.');
    this.onHistoryChange?.();
    return action.scope;
  }

  recordSculptEdit(entry) {
    if(!entry.adaptiveDelta)this.clearAdaptiveTopology();
    const before=layersFor.get(entry.mesh);
    const state=levelsFor.get(entry.mesh);
    if(before && entry.vertexIndices && !entry.maskEdit && !entry.regionEdit) {
      if(this.isCoarseLayerLevel(entry.mesh)){
        try{
          const after=rebaseCoarseLayers(state,state.active,before);
          layersFor.set(entry.mesh,after);
          entry.coarseLayerBase=captureLayerBasePatch(before.base,after.base);
        }catch(error){
          const geometry=entry.mesh.geometry;
          applySculptHistoryEntry(geometry.attributes.position.array,entry,'undo');
          refreshGeometry(geometry);
          this.onLayerWarning?.(error.message);
          return false;
        }
      }else{
        const after=recordLayerStroke(before,entry),layerDab=captureLayerDab(before,after,entry.vertexIndices);
        this.setLayerState(entry.mesh,after,false,!state?layerDab?.vertices:undefined);
        entry=layerDab?{mesh:entry.mesh,layerDab}:{mesh:entry.mesh,layerEdit:true,before,after};
        this.onLevelChange?.();
      }
    }
    if (state) {
      entry.level = state.active;
      if (entry.maskEdit) state.levels[state.active].mask = entry.mesh.userData.scultaMask;
      else if (!entry.subdivision && !entry.regionEdit && !entry.coarseLayerBase) commitDetail(state,state.active);
      this.onLevelChange?.();
    }
    this.recordAction(entry);
    this.sculptUndoHistory.push(entry);
    trimSculptHistory(this);
    this.sculptRedoHistory.length = 0;
    return true;
  }

  undoSculptStroke() {
    if (nextAction(this,'undo')?.scope !== 'sculpt') return false;
    return this.restoreSculptEdit('undo', this.sculptUndoHistory, this.sculptRedoHistory);
  }

  redoSculptStroke() {
    if (nextAction(this,'redo')?.scope !== 'sculpt') return false;
    return this.restoreSculptEdit('redo', this.sculptRedoHistory, this.sculptUndoHistory);
  }

  restoreSculptEdit(direction, source, destination) {
    const entry = source[source.length - 1];
    if (!entry) return false;
    if (this.sculptStroke) return false;
    const { mesh } = entry;
    if(entry.adaptiveDelta)this.requireAdaptiveMesh(mesh);
    const state = levelsFor.get(mesh);
    const restoredLayer=entry.layerDab?applyLayerDab(layersFor.get(mesh),entry.layerDab,direction):null;
    const restoredBase=entry.coarseLayerBase?applyLayerBasePatch(layersFor.get(mesh)?.base,entry.coarseLayerBase,direction):null;
    if (!entry.subdivision && state && state.active !== entry.level)
      this.showSculptLevel(mesh,entry.level ?? 0);
    if(entry.layerEdit||entry.layerDab) {
      this.setLayerState(mesh,restoredLayer??(direction==='undo'?entry.before:entry.after),
        entry.layerMetadataOnly,!state?(entry.layerVertices??entry.layerDab?.vertices):undefined);
      this.onLevelChange?.();
    } else if (entry.subdivision) {
      this.restoreSubdivision(mesh,direction,entry.method);
      if(direction==='undo'&&entry.subdivisionLayers)layersFor.set(mesh,entry.subdivisionLayers);
    }
    else if (entry.adaptiveDelta) {
      const data=applySculptTopologyDelta(this.adaptiveMeshData(mesh),entry.adaptiveDelta,direction==='undo'?'before':'after');
      const nextLayers=entry.adaptiveSplitParents&&
        remapLayerSplits(layersFor.get(mesh),entry.adaptiveSplitParents,data.positions.length,direction);
      if(nextLayers&&compose(nextLayers).some((v,i)=>!Object.is(v,data.positions[i])))
        throw new Error('Cannot restore sculpt layers on a mismatched mesh.');
      this.applyAdaptiveMesh(mesh,data,data.indices.length?prepareMeshRenderData(data):undefined);
      if(nextLayers)layersFor.set(mesh,nextLayers);
    }
    else if (entry.regionEdit) restoreRegionHistory(mesh.geometry,direction === 'undo' ? entry.before : entry.after);
    else if (entry.maskEdit) {
      if(direction==='undo'&&entry.hadMask===false)delete mesh.userData.scultaMask;
      else {
        // Redo can recreate a level that had no mask before its first stroke.
        if(!mesh.userData.scultaMask)
          mesh.userData.scultaMask=new Float32Array(mesh.geometry.attributes.position.count);
        applySculptMaskHistory(mesh.userData.scultaMask,entry,direction);
      }
      if (state) state.levels[state.active].mask = mesh.userData.scultaMask;
      this.updateSculptMaskDisplay(mesh);
    } else {
      const position = mesh.geometry.getAttribute('position');
      applySculptHistoryEntry(position.array, entry, direction);
      this.refreshSculptVertices(mesh,entry.vertexIndices);
      this.selectionBox?.update();
    }
    if(entry.coarseLayerBase){
      const layers=layersFor.get(mesh);
      layersFor.set(mesh,rebaseCoarseLayers(state,state.active,layers,restoredBase));
    }else if (state && !entry.maskEdit && !entry.subdivision && !entry.regionEdit && !entry.layerMetadataOnly) commitDetail(state,state.active);
    if (state || entry.subdivision) this.onLevelChange?.();
    destination.push(source.pop());
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return true;
  }

  setPerformance(settings) {
    this.performanceProfile=profile(settings);
    this.lastPreviewFrame=null;
    this.sampleStart=null;
    this.lastDiagnosticFrame=null;this.frameDiagnostics?.reset();this.previewGovernor?.reset();
  }

  setScenePaging(enabled) {
    this.scenePagingEnabled=enabled===true;
    if(!this.scenePagingEnabled)this.previewPages?.clear();
    else if(this.modelRoot)void this.previewPages?.prepare(this.modelRoot);
  }

  updatePerformance(now,navigating) {
    const p=this.performanceProfile;
    if(this.lastDiagnosticFrame!=null){
      const elapsed=now-this.lastDiagnosticFrame;
      this.frameDiagnostics?.record(elapsed);
      this.previewGovernor?.record(elapsed,p.fps,p.adaptive);
    }
    this.lastDiagnosticFrame=now;
    // Slow playback must not leave the still preview at reduced resolution.
    const playing=!!(this.animationPlaying||this.cinematicPlaying);
    if(this.wasPlaying&&!playing)this.previewGovernor?.reset();
    this.wasPlaying=playing;
    const sample=this.sampleStart==null || now-this.sampleStart>=1000;
    if(sample) {
      this.cost=sceneCost(this.modelRoot);
      this.resourceCost=geometryResources(this.modelRoot);
      this.previewLods?.prune(this.modelRoot);
      this.previewFps=this.sampleStart==null ? null : Math.round(this.frames*1000/(now-this.sampleStart));
      this.frames=0;
      this.sampleStart=now;
    }
    this.frames++;
    const state=preview(p,window.devicePixelRatio,navigating,this.cost.triangles,this.cost.texture);
    // Playback that keeps running late gets the same lower resolution as navigating, if the profile adapts.
    this.playbackWatch??=createPlaybackWatch();
    if(this.playbackWatch(now,this.animationPlaying||this.cinematicPlaying,p.fps))
      state.ratio=preview(p,window.devicePixelRatio,true,this.cost.triangles,this.cost.texture).ratio;
    state.governorScale=this.previewGovernor?.scale??1;
    state.ratio*=state.governorScale;
    if(state.governorScale<1)state.shadows=false;
    if(sample&&p.adaptive&&(state.over||state.governorScale<1))this.previewLods?.schedule(this.modelRoot,this.selectedObject);
    // Preview texture residency is opt-in via adaptive rendering and only
    // applies under sustained budget pressure, never the explicit Quality tier.
    this.usePreviewTextures=p.adaptive&&(this.cost.texture>p.texture||state.governorScale<1)&&
      !this.uvChecker&&['material','rendered'].includes(this.studio.options.mode)&&!this.sculptMode&&this.componentMode==='object'&&!this.paint&&!this.weights&&!this.retopo&&!this.savingWardrobe;
    this.usePreviewPages=this.scenePagingEnabled&&p.adaptive&&this.cost.triangles>p.triangles&&!this.sculptMode&&this.componentMode==='object'&&!this.paint&&!this.weights&&!this.retopo&&!this.savingWardrobe&&!this.animationPlaying&&!this.uvChecker&&!(state.shadows&&this.studio.options.shadows);
    if(sample&&this.usePreviewPages)void this.previewPages?.prepare(this.modelRoot);
    if(sample){if(this.usePreviewTextures)void this.previewTextures?.schedule(this.modelRoot,this.selectedObject,{maxDimension:p.name==='battery'?256:512,camera:this.camera,viewportHeight:this.canvas.height,compression:!!globalThis.NativeBridge?.compressSurface&&this.performanceCapabilities.compressed.includes('WEBGL_compressed_texture_etc')});else this.previewTextures?.clear();}
    const changed=state.ratio!==this.renderer.getPixelRatio();
    if(changed) this.renderer.setPixelRatio(state.ratio);
    this.renderer.shadowMap.enabled=state.shadows && this.studio.options.shadows;
    this.usePreviewLods=p.adaptive&&(state.over||state.governorScale<1);
    if(sample || changed) this.onDiagnostics?.({...state,...this.cost,...this.resourceCost,
      timing:this.frameDiagnostics?.report(),capabilities:this.performanceCapabilities,lods:this.previewLods?.stats(),instancesPreview:this.previewInstances?.stats(),texturePreview:this.previewTextures?.stats(),pagesPreview:this.scenePagingEnabled?this.previewPages?.stats():null,fps:this.previewFps,
      width:this.canvas.width,height:this.canvas.height,shadows:this.renderer.shadowMap.enabled});
  }

  renderInteractiveScene() {
    if(this.offScreen)return;
    if(this.fileScenePage&&this.archiveContext&&!this.renderingFilm&&!this.sculptMode&&!this.paint&&!this.weights&&!this.retopo)
      return this.archiveContext.render(this.scene,()=>this.studio.render());
    return this.studio.render();
  }

  animate = () => {
    if (this.disposed) return;
    this.frameId = requestAnimationFrame(this.animate);
    if(this.renderingFilm){this.previewTextures?.resetEviction();return;}
    const now=performance.now();
    if(this.performanceProfile&&!this.clothPreparing&&!this.cinematicPreparing) {
      const next=frameDue(this.lastPreviewFrame,now,this.performanceProfile.fps);
      if(next===null) return;
      this.lastPreviewFrame=next;
    }
    const probe=this.qualityFrameProbe;
    probe?.begin();
    const cameraChanged=this.controls.update();
    this.onProceduralFrame?.(now);
    // A cold or edited cloth clip prepares a small deterministic slice per frame.
    // Hold timeline time while preparing rather than skipping over part of the animation.
    let clothPending=false,playbackNow=now;
    const requestingCloth=this.hasWardrobe&&!this.savingWardrobe&&this.animationPlaying;
    if(requestingCloth){
      const wasPreparing=this.clothPreparing;
      try{
        const {pending,progress}=prepareClothPlayback(this);
        clothPending=this.clothPreparing=pending;this.clothProgress=progress;
        if(pending||wasPreparing){
          playbackNow=performance.now();this.animationStartedAt=playbackNow-this.animationCurrentTime*1000;
        }
        // UI updates need not rebuild all animation panels on every solver slice.
        if(pending&&(!wasPreparing||now-(this.clothNoticeAt??-Infinity)>=200)||wasPreparing&&!pending){
          this.clothNoticeAt=now;this.onAnimationChange(this.describeAnimation());
        }
      }catch(error){
        this.clothPreparing=false;this.clothProgress=0;this.stopAnimation();
        console.error('Cloth preparation failed:',error);
      }
    }else if(this.clothPreparing){
      // Project export temporarily detaches garments, so retain private bake snapshots.
      if(this.savingWardrobe&&this.animationPlaying){
        clothPending=true;this.animationStartedAt=now-this.animationCurrentTime*1000;
      }else{
        cancelClothPreparation(this);this.clothPreparing=false;this.clothProgress=0;
        this.onAnimationChange(this.describeAnimation());
      }
    }
    probe?.mark('controlsAndPreparation');
    if(!clothPending)this.updateAnimationPlayback(playbackNow);
    probe?.mark('rigPlayback');
    this.limbHandles?.sync();
    if(this.hasWardrobe&&!this.savingWardrobe){
      const seconds=Math.max(0,(now-(this.fabricFrame??now))/1000);
      this.fabricFrame=now;
      // A playing clip shows cloth baked at a fixed rate, the same at any frame rate. Stopping leaves it at the playhead.
      const playing=this.animationPlaying||this.cinematicPlaying;
      const baked=playing||this.clothPlayed?playCloth(this,false):null;
      this.clothPlayed=playing;
      this.modelRoot?.traverse(object=>{
        const state=outfit(object);
        // A pending clip owns a private checkpoint. Do not advance a second live simulation
        // for its garments while waiting for the complete, atomically published bake.
        if(state&&!baked?.has(object)&&(!(clothPending||this.cinematicPreparing)||state.playing||!this.riggedMeshes?.has(object)))
          simulateOutfit(object,state,seconds,state.playing||this.animationPlaying);
      });
    }
    probe?.mark('handlesAndCloth');
    // The authored pose stays frozen while preparation works. Avoid flooding the GPU
    // with identical frames while still drawing camera gestures and periodic editor updates.
    if(clothPending||this.cinematicPreparing){
      if(this.clothLastDraw!=null&&!cameraChanged&&!this.activePointers?.size&&now-this.clothLastDraw<200)return;
      this.clothLastDraw=now;
    }else this.clothLastDraw=null;
    this.retopo?.sync();
    this.poseMarks?.sync();
    this.updateVertexMarkerSizes();
    const navigating = this.sculptMode ? this.activePointers.size > 1||this.sculptOneNavigationId!==null : this.activePointers.size > 0;
    if(this.performanceProfile) this.updatePerformance(now,navigating);
    probe?.mark('editorAndBudget');
    const clearUploads=this.sculptUploads?.begin();
    try{
      if (this.sculptMode && regions.has(this.selectedObject?.geometry)) {
        this.previewTextures?.resetEviction();renderRegion(this.selectedObject,()=>this.studio.render(),maskPreviews.get(this.selectedObject)?.overlay);
      } else if (navigating && levelsFor.get(this.selectedObject)?.active) {
        this.previewTextures?.resetEviction();renderCoarse(this.selectedObject, () => this.studio.render());
      } else if(this.performanceProfile?.adaptive&&!this.sculptMode&&this.componentMode==='object'&&!this.paint&&!this.weights&&!this.retopo&&!this.savingWardrobe) {
        const render=()=>this.previewInstances.render(this.modelRoot,this.selectedObject,()=>this.renderInteractiveScene());
        const draw=()=>this.usePreviewTextures?this.previewTextures.render(this.modelRoot,this.selectedObject,render,{evictSource:true}):render();
        if(!this.usePreviewTextures)this.previewTextures?.resetEviction();
        const drawLods=()=>this.usePreviewLods?this.previewLods.render(this.modelRoot,this.selectedObject,draw):draw();
        if(this.usePreviewPages)this.previewPages.render(this.modelRoot,this.camera,this.selectedObject,{triangles:this.performanceProfile.triangles},drawLods);
        else drawLods();
      } else {this.previewTextures?.resetEviction();this.renderInteractiveScene();}
    }finally{clearUploads?.();}
    probe?.mark('geometryPreview');
    probe?.end();
  };

  updateVertexMarkerSizes() {
    if (!this.componentOverlay) return;
    const viewportHeight = Math.max(1, this.container.clientHeight);
    const cameraPosition = this.camera.getWorldPosition(new THREE.Vector3());
    const worldPosition = new THREE.Vector3();
    const worldScale = new THREE.Vector3();
    this.componentOverlay.traverse((marker) => {
      if (!marker.userData.vertexMarker) return;
      marker.getWorldPosition(worldPosition);
      marker.getWorldScale(worldScale);
      const distance = cameraPosition.distanceTo(worldPosition);
      const worldRadius = screenSpaceMarkerRadius(
        Math.max(distance, 0.0001),
        this.camera.fov,
        viewportHeight,
        2
      );
      const parentScale = Math.max(worldScale.x, worldScale.y, worldScale.z, 0.0001);
      marker.scale.setScalar(worldRadius / parentScale);
    });
  }

  resize() {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  async setModel(bytes, options = {}) {
    if (this.disposed) throw new Error('The viewport has been disposed.');
    const data = toArrayBuffer(bytes);
    rejectUnsupportedSkinSets(data);
    const request = this.pendingLoad = Symbol();
    const validator=this.importValidator??=new ImportPreflight();
    await validator.check(data,'scene.glb');
    if(this.disposed||request!==this.pendingLoad)throw Error('Scene load cancelled.');
    const gltf = await new Promise((resolve, reject) => {
      this.loader.parse(data, '', resolve, reject);
    });
    const importedLifetime=new TextureLifetime();
    importedLifetime.registerImported(gltf.scene,gltf.parser?.associations);
    if (this.disposed || request !== this.pendingLoad) {
      disposeObject(gltf.scene,null,importedLifetime);
      importedLifetime.dispose();
      throw Error('Scene load cancelled.');
    }

    // Prepare with isolated maps and no renderer, DOM callbacks or live undo state.
    // Only the resulting model fields cross the commit boundary.
    const candidate = Object.assign(Object.create(ScultaViewport.prototype), {
      modelRoot: gltf.scene, modifierSequence: this.modifierSequence,
      topologyByObject: new Map(), baseMeshesByObject: new Map(), modifierStacks: new Map(),
      riggedMeshes: new Map(), animationTracks: new Map(), objectSamplers: new WeakMap(),
      importedAction: null, importedMixer: null, importedClip: 0
    });
    let selection;
    try {
      selection = await candidate.prepareModel(gltf, options);
      if (request !== this.pendingLoad || this.disposed) throw Error('Scene load cancelled.');
    } catch (error) {
      candidate.importedMixer?.stopAllAction();
      for (const state of candidate.riggedMeshes.values()) disposeObject(state.helper);
      disposeObject(gltf.scene,null,importedLifetime);
      importedLifetime.dispose();
      throw error;
    }
    this.clearModel();
    Object.assign(this, candidate);
    this.textureLifetime=importedLifetime;
    this.scene.add(this.modelRoot);
    this.textureLifetime.observe(this.modelRoot);
    for (const state of this.riggedMeshes.values()) this.scene.add(state.helper);
    this.onAnimationChange(this.describeAnimation());
    this.onSceneChange(this.sceneItems);
    this.canvas.hidden = false;
    this.fit();
    if (selection && this.sceneItems.some(item => item.id === selection.uuid)) this.setSelection(selection);
    return this.sceneItems;
  }

  async prepareModel(gltf, { project = false, imported = false, importedClip = 0, animation } = {}) {
    // Validate all detail data before replacing the currently open scene.
    restoreProjectMaterialGroups(gltf.scene,gltf.parser?.associations,project);
    const people=[];
    gltf.scene.traverse(mesh=>{const spec=mesh.userData.scultaRecipe?.spec;if(spec?.base==='human') people.push(spec);});
    // Their texture map and expressions come from the base files.
    for(const spec of people) await prepareHuman(spec);
    const modifiers = new Map();
    const paintData = [],outfits=[],originalRigs=[];
    let selection;
    let levelTriangles = 0;
    gltf.scene.traverse(mesh => {
      restoreSceneMetadata(mesh,project);
      if(project&&mesh.userData.scultaHidden===true)mesh.visible=false;
      delete mesh.userData.scultaHidden;
      const originalRig=mesh.userData.scultaOriginalRig;
      delete mesh.userData.scultaOriginalRig;
      if(imported&&!animation&&mesh.isSkinnedMesh&&mesh.userData.scultaAnimationId==='original-character-body'&&
         matchesOriginalRig(originalRig,mesh.skeleton.bones)){
        originalRigs.push({meshObjectId:mesh.userData.scultaAnimationId,bones:originalRig,tracks:[]});
      }
      if(Object.hasOwn(mesh.userData,'scultaWardrobe')){
        if(project&&mesh.isMesh) outfits.push([mesh,mesh.userData.scultaWardrobe]);
        delete mesh.userData.scultaWardrobe;
      }
      if(mesh.userData.scultaFollowers!==undefined&&!(mesh.isSkinnedMesh&&validFollowers(mesh.userData.scultaFollowers,mesh.skeleton.bones))){
        if(project) throw Error('Invalid follower bones.');
        delete mesh.userData.scultaFollowers;
      }
      if(mesh.userData.scultaSprings!==undefined&&!(mesh.isSkinnedMesh&&validSprings(mesh.userData.scultaSprings,mesh.skeleton.bones))){
        if(project) throw Error('Invalid loose bones.');
        delete mesh.userData.scultaSprings;
      }
      const control=mesh.userData.scultaControl;
      if(!project||typeof control?.end!=='string'||typeof control.ik!=='boolean') delete mesh.userData.scultaControl;
      const volumes=mesh.userData.scultaVolumes;
      if(!project) delete mesh.userData.scultaVolumes;
      else if(volumes!==undefined&&(!mesh.isSkinnedMesh||!Array.isArray(volumes)||!volumes.length||volumes.length>4||
        mesh.userData.scultaVolume!==undefined||new Set(volumes.map(c=>c?.id)).size!==volumes.length||
        volumes.some(c=>!validAutoVolume(c,mesh)))) throw Error('Invalid joint corrective.');
      const volume=mesh.userData.scultaVolume;
      if(!project) delete mesh.userData.scultaVolume;
      else if(volume!==undefined&&(!mesh.isSkinnedMesh||mesh.morphTargetDictionary?.Joint_volume!==0||
        mesh.morphTargetInfluences.length!==1||mesh.userData.scultaFace||typeof volume?.id!=='string'||
        !Number.isFinite(volume.amount)||volume.amount<0||volume.amount>1||
        volume.axis!==undefined&&!validVolumeAxis(volume.axis)||
        volume.spread!==undefined&&!validVolumeSpread(volume.spread))) throw Error('Invalid joint corrective.');
      const org=mesh.userData.scultaOrganization;
      delete mesh.userData.scultaOrganization;
      if(project && mesh.isMesh && org) organization.set(mesh,{
        group:typeof org.group==='string'?org.group.trim().slice(0,40):'', locked:org.locked===true
      });
      if (project && mesh.userData.scultaSelected === true) selection = mesh;
      delete mesh.userData.scultaSelected;
      if (project && mesh.isMesh && mesh.userData.scultaModifiers) {
        if (mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length) throw Error('Incompatible modifier stack.');
        modifiers.set(mesh, restoreModifiers(mesh.userData.scultaModifiers));
      }
      delete mesh.userData.scultaModifiers;
      if(mesh.isMesh && Object.hasOwn(mesh.userData,'scultaFace')) {
        const saved=mesh.userData.scultaFace;
        delete mesh.userData.scultaFace;
        if(project) faces.set(mesh,validateFace(saved,mesh.morphTargetInfluences?.length||0));
      }
      if (mesh.isMesh && Object.hasOwn(mesh.userData,'scultaPaint')) {
        const data=mesh.userData.scultaPaint;
        delete mesh.userData.scultaPaint;
        if (project) {
          if (!mesh.material?.map || !mesh.geometry.attributes.uv) throw Error('Missing paint texture or UVs.');
          validatePaint(data);
          paintData.push(data);
          paintings.set(mesh.material.map,data);
        }
      }
      if (mesh.isMesh && Object.hasOwn(mesh.userData,'scultaCage')) {
        const saved = mesh.userData.scultaCage;
        delete mesh.userData.scultaCage;
        if (project) {
          const cage = {points:saved.points,edges:saved.edges,faces:saved.faces,bands:saved.bands};
          inspect(cage);
          cages.set(mesh,cage);
        }
      }
      if (mesh.isMesh && Object.hasOwn(mesh.userData,'scultaRegions')) {
        const saved = mesh.userData.scultaRegions;
        delete mesh.userData.scultaRegions;
        if (project) restoreRegions(mesh.geometry,saved);
      }
      if(!mesh.isMesh)return;
      let layerPreview;
      if(Object.hasOwn(mesh.userData,'scultaLevels')){
        const saved=mesh.userData.scultaLevels;
        delete mesh.userData.scultaLevels;
        if(project){
          const state=unpackLevels(saved,{
            materialCount:Array.isArray(mesh.material)?mesh.material.length:0,
            characterRest:mesh.userData.scultaRetopoRigSource==='original-character-body'
          });
          if(Object.hasOwn(saved,'layerPreview')){
            layerPreview=saved.layerPreview;
            if(!Object.hasOwn(mesh.userData,'scultaLayers')||!Number.isInteger(layerPreview)||
               layerPreview<0||layerPreview>=state.levels.length-1||state.active!==state.levels.length-1)
              throw Error('Invalid sculpt layer preview level.');
          }
          if(state.materialCount){
            const expected=state.levels[layerPreview??state.active].geometry.groups,actual=mesh.geometry.groups;
            if(expected.length!==actual.length||expected.some((group,i)=>group.start!==actual[i].start||
               group.count!==actual[i].count||group.materialIndex!==actual[i].materialIndex))
              throw Error('Subdivision material groups do not match the displayed mesh.');
          }
          levelTriangles+=state.levels.at(-1).geometry.index.count/3;
          if(levelTriangles>60000)throw Error('Project exceeds the multiresolution triangle limit.');
          levelsFor.set(mesh,state);
          mesh.geometry.dispose();
          mesh.geometry=state.levels[state.active].geometry;
        }
      }
      if(Object.hasOwn(mesh.userData,'scultaLayers')){
        const data=mesh.userData.scultaLayers;
        delete mesh.userData.scultaLayers;
        if(project){
          const state=levelsFor.get(mesh);
          if(mesh.isSkinnedMesh||mesh.isInstancedMesh||modifiers.has(mesh)||mesh.morphTargetInfluences?.length||
             state&&state.active!==state.levels.length-1||!mesh.geometry.index)throw Error('Incompatible sculpt layers.');
          layersFor.set(mesh,restoreLayers(data,mesh.geometry.attributes.position.array));
          if(layerPreview!==undefined){
            state.active=layerPreview;
            mesh.geometry=state.levels[layerPreview].geometry;
          }
        }
      }
    });
    if(project)validateSceneManagement(gltf.scene);
    // Decode one image at a time to bound temporary memory on the phone.
    for (const paint of paintData) {
      for (const stack of [paint.layers,...Object.values(paint.channels??{})])
        for (const layer of stack) await decodePaintLayer(layer,paint.size);
    }
    // Bind before editing can rename nodes. The exporter also resolves UUIDs.
    for (const clip of gltf.animations) for (const track of clip.tracks) {
      const binding = THREE.PropertyBinding.parseTrackName(track.name);
      const node = THREE.PropertyBinding.findNode(gltf.scene, binding.nodeName);
      if (!node) throw Error('Missing animation target in ' + clip.name);
      track.name = node.uuid + '.' + binding.propertyName;
    }
    const draftCount=animation?.stripDraft?.items.length??0;
    if(draftCount>gltf.animations.length) throw Error('A project strip source is missing.');
    const clipCount=gltf.animations.length-draftCount;
    this.graphDraft=animation?.graphDraft??null;
    this.procedural=animation?.procedural??null;
    this.cinematic=animation?.cinematic??null;
    this.stripDraft=restoreStripDraft(THREE,animation?.stripDraft,gltf.animations.slice(clipCount));
    this.nlaDraft=animation?.nlaDraft??null;
    this.nlaHistory=null;
    this.importedClips = gltf.animations.slice(0,clipCount);
    if (this.importedClips.length) {
      this.importedMixer = new THREE.AnimationMixer(this.modelRoot);
      this.bindImportedClip(importedClip <= this.importedClips.length ? importedClip : 0);
    }
    this.prepareEditableMeshes();
    for (const [mesh, saved] of modifiers) {
      this.baseMeshesByObject.set(mesh.uuid, saved.base);
      this.modifierStacks.set(mesh.uuid, saved.stack.map(item => ({
        ...item, id: 'modifier-' + (++this.modifierSequence)
      })));
    }
    this.componentMode = 'object';
    this.editHistory = [];
    this.hasEdits = imported || project || levelTriangles > 0;
    this.animationCurrentTime = 0;
    this.animationPlaying = false;
    this.sceneItems = collectSceneItems(this.modelRoot);
    const maskedMeshes = [];
    this.modelRoot.traverse(mesh => {
      const state = levelsFor.get(mesh);
      if (state) {
        delete mesh.userData.scultaMask;
        const mask = state.levels[state.active].mask;
        if (mask) {
          mesh.userData.scultaMask = mask;
          maskedMeshes.push(mesh);
        }
        return;
      }
      if (!mesh.isMesh || !Object.hasOwn(mesh.userData, 'scultaMask')) return;
      const saved = mesh.userData.scultaMask;
      delete mesh.userData.scultaMask;
      if (!project || saved == null) return;
      if (typeof saved !== 'object') throw Error('Invalid saved sculpt mask.');
      // Older snapshots stored Float32Array weights as numeric JSON keys.
      const values = Array.isArray(saved) ? saved : Object.values(saved);
      if (values.length !== mesh.geometry.getAttribute('position')?.count ||
          !values.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) throw Error('Invalid saved sculpt mask.');
      mesh.userData.scultaMask = new Float32Array(values);
      maskedMeshes.push(mesh);
    });
    for (const mesh of maskedMeshes) {
      if(mesh.isSkinnedMesh) Object.defineProperty(mesh.userData,'scultaMask',{enumerable:false});
      else this.updateSculptMaskDisplay(mesh);
    }
    if (project && !this.sceneItems.some(item => item.type === 'Mesh')) {
      throw Error('Project snapshot contains no mesh.');
    }
    if (animation) this.prepareAnimationState(animation.animationTracks, animation.animationTime, animation.rigs);
    else if(originalRigs.length){
      this.prepareAnimationState([],0,originalRigs);
    }
    if(outfits.length>8) throw Error('Mobile limit of eight outfits per scene.');
    for(const [mesh,settings] of outfits) fitOutfit(mesh,settings);
    this.hasWardrobe=outfits.length>0;
    return selection;
  }

  installFileScenePage(root,page,{preserveCamera=false}={}) {
    // Page payload has already been validated and staged. No geometry proxies
    // enter modelRoot; only genuine resident page meshes can be edited.
    if(!root?.isGroup||!root.children.length||root.children.some(o=>!o.isMesh&&!o.isGroup))throw Error('Invalid static scene page.');
    this.clearModel();this.modelRoot=root;this.fileScenePage=page;
    this.scene.add(root);this.textureLifetime.observe(root);this.prepareEditableMeshes();
    this.componentMode='object';this.sceneItems=collectSceneItems(root);this.canvas.hidden=false;
    this.onSceneChange(this.sceneItems);if(preserveCamera){this.studio.update({});this.controls.update();}else this.fit();this.setSelection(null);
    this.hasEdits=!page;this.organizationChanged=false;this.onEditChange(this.describeEditState());
  }

  clearModel() {
    this.modelSim?.stop();
    cancelClothPreparation(this);this.clothPreparing=false;this.clothProgress=0;this.cinematicPreparing=false;
    this.archiveContext?.clear();
    this.fileScenePage=null;
    this.importValidator?.cancel();
    this.previewLods?.clear();this.previewInstances?.clear();this.previewTextures?.clear();this.previewPages?.clear();
    resetUndoFloor(this);
    this.hasWardrobe=false;
    this.fabricFrame=null;
    this.discardRedo();
    this.pendingLoad = null;
    this.importedMixer?.stopAllAction();
    this.importedMixer = this.importedAction = null;
    this.graphDraft = null;
    this.procedural = null;
    this.cinematic = null;
    this.stripDraft = null;
    this.nlaDraft = this.nlaHistory = null;
    this.importedClips = [];
    this.importedClip = 0;
    this.weights?.close();
    this.retopo?.close();
    this.paint?.close();
    this.closedCage = this.closedPaint = null;
    this.setSculptMode(false);
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      this.selectionBox.material.dispose();
      this.selectionBox = null;
    }
    if (this.modelRoot) {
      this.scene.remove(this.modelRoot);
      disposeObject(this.modelRoot,null,this.textureLifetime);
      this.modelRoot = null;
    }
    this.sculptUndoHistory.length = 0;
    this.sculptRedoHistory.length = 0;
    this.clearComponentSelection();
    for (const rigState of this.riggedMeshes.values()) {
      if (rigState.helper) { this.scene.remove(rigState.helper); disposeObject(rigState.helper); }
    }
    this.riggedMeshes.clear();
    this.topologyByObject.clear();
    this.baseMeshesByObject.clear();
    this.modifierStacks.clear();
    for (const material of this.retiredMaterials) material.dispose?.();
    this.retiredMaterials.clear();
    for (const entry of this.editHistory) {
      retireAddonHistory(this,entry);
      if (entry.kind === 'remesh') for (const {mesh} of entry.sources) disposeObject(mesh,null,this.textureLifetime);
    }
    this.editHistory = [];
    this.textureLifetime?.dispose();
    this.hasEdits = false;
    this.organizationChanged = false;
    this.animationTracks.clear();
    this.animationCurrentTime = 0;
    this.animationPlaying = false;
    this.onAnimationChange(this.describeAnimation());
    this.selectedObject = null;
    this.sceneItems = [];
    this.onSceneChange([]);
    this.onSelectionChange(null);
  }

  selectObject(id) {
    if (!id || !this.modelRoot) {
      this.setSelection(null);
      return false;
    }
    let match = null;
    this.modelRoot.traverse((object) => {
      if (object.uuid === id) match = object;
    });
    if (!match || organization.get(match)?.locked || !visibleInScene(match)) return false;
    this.setSelection(match);
    return true;
  }

  toggleObjectVisibility(object){
    if(!object||this.modelRoot?.getObjectById(object.id)!==object||!visibleInScene(object.parent)||
       this.sculptStroke||this.weights?.drawing||this.paint?.drawing)return false;
    this.editHistory.push({mesh:object,kind:'visibility',visible:object.visible,hadEdits:this.hasEdits});
    this.applyObjectVisibility(object,!object.visible,true);
    this.trimEditHistory();
    return true;
  }

  applyObjectVisibility(object,visible,dirty){
    object.visible=visible;
    this.studio?.update({});
    for(const [mesh,state] of this.riggedMeshes)state.helper.visible=visibleInScene(mesh);
    this.hasEdits=dirty;
    if(!visibleInScene(this.selectedObject))this.setSelection(null);
    this.onSceneChange(this.sceneItems);
    this.onEditChange(this.describeEditState());
  }

  setSelection(object, preserveComponents = false) {
    if(organization.get(object)?.locked||!visibleInScene(object)) object=null;
    if(object!==this.selectedObject) this.weights?.close();
    if (object !== this.selectedObject) this.retopo?.close();
    if (object !== this.selectedObject) this.paint?.close();
    if (this.sculptStroke && object !== this.selectedObject) this.cancelActiveSculptStroke();
    if (object !== this.selectedObject && this.sculptMode) {
      this.cancelShape();
      this.clearSculptContacts();
      this.sculptMode = false;
      this.controls.enabled = true;
      this.sculptCursor.visible = false;
    }
    if(object!==this.selectedObject)this.clearAdaptiveTopology();
    if (!preserveComponents) this.clearComponentSelection();
    this.selectedObject = object;
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      this.selectionBox.material.dispose();
      this.selectionBox = null;
    }
    this.refreshSelectionBox();
    this.onSelectionChange(object ? {
      id: object.uuid,
      name: object.name || (object.isMesh ? 'Mesh' : 'Group'),
      type: object.isMesh ? 'Mesh' : 'Group',
      mode: this.componentMode,
      componentCount: this.selectedComponentCount()
    } : null);
    this.onEditChange(this.describeEditState());
  }

  refreshSelectionBox() {
    if (this.selectionBox) {
      this.scene.remove(this.selectionBox);
      this.selectionBox.geometry.dispose();
      this.selectionBox.material.dispose();
      this.selectionBox = null;
    }
    if (!shouldShowObjectBounds(this.componentMode, this.selectedObject)) return;
    this.selectionBox = new THREE.BoxHelper(this.selectedObject, 0xff7a59);
    this.scene.add(this.selectionBox);
    this.selectionBox.update();
  }

  // Swap whole geometry and material pairs as one undo step. Prior buffers stay alive in history.
  swapSurfaces(next,record=true) {
    // External project pins travel with the geometry through the same undo entry.
    for(const row of next)if(Object.hasOwn(row,'linkedProject')&&row.linkedProject!==null)validateLinkedProject(row.linkedProject);
    const entry={kind:'surface',hadEdits:this.hasEdits,items:next.map(row=>({mesh:row.mesh,geometry:row.mesh.geometry,material:row.mesh.material,...(Object.hasOwn(row,'linkedProject')?{linkedProject:sceneMetadataFor(row.mesh)?.linkedProject??null}:{})}))};
    for(const row of next){
      const {mesh,geometry,material}=row;
      if(geometry!==mesh.geometry&&!mesh.isSkinnedMesh){
        const positions=geometry.attributes.position.array,indices=geometry.index.array;
        this.topologyByObject.set(mesh.uuid,buildMeshTopology(positions,indices));
        this.baseMeshesByObject.set(mesh.uuid,{positions:new Float32Array(positions),indices:new Uint32Array(indices)});
      }
      mesh.geometry=geometry;
      mesh.material=material;
      if(Object.hasOwn(row,'linkedProject'))updateSceneMetadata(mesh,{linkedProject:row.linkedProject});
    }
    if(record){this.editHistory.push(entry);this.trimEditHistory();}
    this.hasEdits=true;
    this.selectionBox?.update();
    this.onEditChange(this.describeEditState());
    return entry;
  }

  // A shared atlas has one texture on several parts. Replace it everywhere it is used.
  replaceSharedMap(texture) {
    const map=this.selectedObject.material.map,users=[];
    this.modelRoot.traverse(m=>{if(m.isMesh&&!Array.isArray(m.material)&&m.material.map===map)users.push(m);});
    if(users.length<2) return false;
    const copies=new Map();
    this.swapSurfaces(users.map(mesh=>{
      if(!copies.has(mesh.material)){const m=mesh.material.clone();m.map=texture;copies.set(mesh.material,m);}
      return {mesh,geometry:mesh.geometry,material:copies.get(mesh.material)};
    }));
    return true;
  }

  installUV(mesh,uv) {
    requireBaked(mesh);
    const old=mesh.geometry;
    const raw=old.toNonIndexed();
    raw.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    raw.deleteAttribute('tangent');
    // Split UV seams without welding unrelated coincident vertices.
    raw.setAttribute('sourceIndex',new THREE.Float32BufferAttribute(old.index.array,1));
    const g=mergeVertices(raw,1e-7);
    g.deleteAttribute('sourceIndex');
    raw.dispose();
    const positions=g.attributes.position.array, indices=g.index.array;
    this.topologyByObject.set(mesh.uuid,buildMeshTopology(positions,indices));
    this.baseMeshesByObject.set(mesh.uuid,{positions:new Float32Array(positions),indices:new Uint32Array(indices)});
    // UV seams can split and reorder vertices. Old indices must never hit the new mesh.
    this.discardRedo();
    this.sculptUndoHistory = this.sculptUndoHistory.filter(entry => entry.mesh !== mesh);
    this.editHistory = this.editHistory.filter(entry =>
      entry.mesh !== mesh || !['components','modifier'].includes(entry.kind));
    mesh.geometry=g;
    if(!this.geometryShared(mesh,old))old.dispose();
    this.onHistoryChange?.();
  }

  geometryShared(mesh,g=mesh?.geometry){
    let shared=false;this.modelRoot?.traverse(o=>{if(o!==mesh&&o.isMesh&&o.geometry===g&&!o.userData.componentOverlay)shared=true;});
    return shared;
  }

  detachSharedGeometry(mesh){
    if(mesh?.isMesh&&this.geometryShared(mesh)){
      const original=mesh.geometry;
      if(regions.has(original)||levelsFor.has(mesh))throw Error('Use an independent copy for shared geometry with face sets or subdivision.');
      mesh.geometry=original.clone();
      this.previewLods?.prune(this.modelRoot);
      this.updateSculptMaskDisplay(mesh);
    }
  }

  prepareEditableMeshes() {
    this.topologyByObject.clear();
    if (!this.modelRoot) return;
    this.modelRoot.traverse(object=>this.prepareEditableMeshesFor(object));
  }

  prepareEditableMeshesFor(object) {
    if (!object.isMesh || object.isSkinnedMesh || !object.geometry?.getAttribute('position')) return;
    let geometry = object.geometry;
    if (!geometry.index) {
      const indexed = mergeVertices(geometry, 1e-5);
      if (indexed !== geometry) {
        object.geometry = indexed;
        geometry.dispose();
        geometry = indexed;
      }
    }
    if (!geometry.index) return;
    try {
      const positions = geometry.getAttribute('position').array;
      const indices = geometry.index.array;
      this.topologyByObject.set(object.uuid, buildMeshTopology(positions, indices));
      this.baseMeshesByObject.set(object.uuid, { positions: new Float32Array(positions), indices: new Uint32Array(indices) });
      this.modifierStacks.set(object.uuid, []);
      joinedNormals(geometry);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    } catch (error) {
      console.warn('Mesh component editing is unavailable for this geometry:', error);
    }
  }

  clearComponentSelection() {
    for (const selection of Object.values(this.componentSelections)) selection.clear();
    if (this.componentOverlay) {
      const parent = this.componentOverlay.parent;
      parent?.remove(this.componentOverlay);
      disposeObject(this.componentOverlay);
      this.componentOverlay = null;
    }
  }

  setComponentMode(mode) {
    if (mode !== 'object') this.retopo?.close();
    if (mode !== 'object') this.paint?.close();
    if(mode!=='object') requireBaked(this.selectedObject);
    if(mode!=='object' && this.modifierStacks?.get(this.selectedObject?.uuid)?.length) throw Error('Apply modifiers before editing components.');
    if(mode!=='object'&&faces.has(this.selectedObject)) throw Error('Finish component edits before adding shape keys.');
    if (mode !== 'object' && this.selectedObject?.isSkinnedMesh) throw Error('Component editing would invalidate skin weights.');
    if (mode !== 'object' && regions.has(this.selectedObject?.geometry)) throw Error('Clear face sets before editing components.');
    if (mode !== 'object' && levelsFor.has(this.selectedObject)) throw Error('Export the active level as GLB and import a copy before changing topology or rigging.');
    if (!['object', 'vertex', 'edge', 'face'].includes(mode)) {
      throw new TypeError(`Unsupported mesh selection mode: ${String(mode)}.`);
    }
    if (this.sculptMode && mode !== 'object') this.setSculptMode(false);
    if(mode!=='object')this.detachSharedGeometry(this.selectedObject);
    this.pickContacts?.clear();
    this.componentMode = mode;
    this.clearComponentSelection();
    this.refreshSelectionBox();
    this.updateSelectionMetadata();
    this.onEditChange(this.describeEditState());
  }

  selectedComponentCount() {
    if (this.componentMode === 'object') return this.selectedObject ? 1 : 0;
    return this.componentSelections[this.componentMode]?.size ?? 0;
  }

  describeEditState() {
    return {
      hasEdits: this.hasEdits,
      mode: this.componentMode,
      selectionCount: this.selectedComponentCount(),
      canUndo: canUndoEntry(this,this.editHistory.at(-1)),
      objectName: this.selectedObject?.name || 'Mesh'
    };
  }

  updateSelectionMetadata() {
    if (!this.selectedObject) return;
    this.onSelectionChange({
      id: this.selectedObject.uuid,
      name: this.selectedObject.name || (this.selectedObject.isMesh ? 'Mesh' : 'Group'),
      type: this.selectedObject.isMesh ? 'Mesh' : 'Group',
      mode: this.componentMode,
      componentCount: this.selectedComponentCount()
    });
  }

  selectComponentFromHit(hit, event) {
    const mesh = hit.object;
    const topology = this.getEditableTopology(mesh);
    if (!topology || !Number.isInteger(hit.faceIndex) || !topology.faces[hit.faceIndex]) return;
    if (this.selectedObject !== mesh) this.setSelection(mesh);
    const mode = this.componentMode;
    const face = topology.faces[hit.faceIndex];
    const positions = mesh.geometry.getAttribute('position').array;
    const localPoint = mesh.worldToLocal(hit.point.clone());
    let componentId;

    if (mode === 'vertex') {
      componentId = face.reduce((closest, vertex) => {
        const offset = vertex * 3;
        const dx = positions[offset] - localPoint.x;
        const dy = positions[offset + 1] - localPoint.y;
        const dz = positions[offset + 2] - localPoint.z;
        const distance = dx * dx + dy * dy + dz * dz;
        return !closest || distance < closest.distance ? { id: vertex, distance } : closest;
      }, null).id;
    } else if (mode === 'edge') {
      const edgeIds = topology.faceEdges[hit.faceIndex];
      const distanceToSegment = (edge) => {
        const ax = positions[edge.a * 3], ay = positions[edge.a * 3 + 1], az = positions[edge.a * 3 + 2];
        const bx = positions[edge.b * 3], by = positions[edge.b * 3 + 1], bz = positions[edge.b * 3 + 2];
        const vx = bx - ax, vy = by - ay, vz = bz - az;
        const lengthSq = vx * vx + vy * vy + vz * vz;
        const t = lengthSq > 0 ? THREE.MathUtils.clamp(((localPoint.x - ax) * vx + (localPoint.y - ay) * vy + (localPoint.z - az) * vz) / lengthSq, 0, 1) : 0;
        const dx = localPoint.x - (ax + vx * t), dy = localPoint.y - (ay + vy * t), dz = localPoint.z - (az + vz * t);
        return dx * dx + dy * dy + dz * dz;
      };
      componentId = edgeIds.reduce((best, id) => {
        const distance = distanceToSegment(topology.edges[id]);
        return !best || distance < best.distance ? { id, distance } : best;
      }, null).id;
    } else {
      componentId = hit.faceIndex;
    }

    const selection = this.componentSelections[mode];
    const additive=event.shiftKey || this.multiPick;
    if (!additive) selection.clear();
    if (additive && selection.has(componentId)) selection.delete(componentId);
    else selection.add(componentId);
    this.refreshComponentOverlay();
    this.updateSelectionMetadata();
    this.onEditChange(this.describeEditState());
  }

  refreshComponentOverlay() {
    if (this.componentOverlay) {
      this.componentOverlay.parent?.remove(this.componentOverlay);
      disposeObject(this.componentOverlay);
      this.componentOverlay = null;
    }
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode === 'object') return;
    const topology = this.getEditableTopology(mesh);
    if(!topology)return;

    const geometry = mesh.geometry;
    const positions = geometry.getAttribute('position').array;
    const selection = this.componentSelections[this.componentMode];
    if (!selection.size) return;
    const overlay = new THREE.Group();
    overlay.userData.componentOverlay = true;
    const readVertex = (id) => [positions[id * 3], positions[id * 3 + 1], positions[id * 3 + 2]];

    if (this.componentMode === 'vertex') {
      // Unit spheres are resized every frame from camera distance and viewport
      // height, keeping the marker about 7 CSS pixels across zoom levels.
      const markerGeometry = new THREE.SphereGeometry(1, 10, 8);
      const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffca65, depthTest: false });
      for (const vertexId of selection) {
        const marker = new THREE.Mesh(markerGeometry, markerMaterial);
        marker.position.fromArray(readVertex(vertexId));
        marker.userData.componentOverlay = true;
        marker.userData.vertexMarker = true;
        marker.renderOrder = 20;
        overlay.add(marker);
      }
    } else if (this.componentMode === 'edge') {
      const points = [...selection].flatMap((id) => {
        const edge = topology.edges[id];
        return [...readVertex(edge.a), ...readVertex(edge.b)];
      });
      const edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      const lines = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ color: 0xffca65, depthTest: false }));
      lines.userData.componentOverlay = true;
      lines.renderOrder = 20;
      overlay.add(lines);
    } else if (this.componentMode === 'face') {
      const points = [...selection].flatMap((id) => topology.faces[id].flatMap(readVertex));
      const faceGeometry = new THREE.BufferGeometry();
      faceGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      faceGeometry.computeVertexNormals();
      const faces = new THREE.Mesh(faceGeometry, new THREE.MeshBasicMaterial({ color: 0xffca65, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthTest: false }));
      faces.userData.componentOverlay = true;
      faces.renderOrder = 19;
      overlay.add(faces);
    }

    mesh.add(overlay);
    this.componentOverlay = overlay;
  }

  replaceMeshBuffers(mesh, positions, indices, uv, prepared, {adaptive=false}={}) {
    const geometry = mesh.geometry;
    const count = positions.length / 3;
    if(prepared&&(!(prepared.normals instanceof Float32Array)||prepared.normals.length!==positions.length||
      ![prepared.min,prepared.max,prepared.center].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||
      !Number.isFinite(prepared.radius)||prepared.radius<0))throw new TypeError('Invalid worker render buffers.');
    // WebGL frees the attributes currently attached at disposal. Release the
    // previous topology before detaching its buffers (including normals/UVs).
    if(adaptive)geometry.dispose();
    if(uv) geometry.setAttribute('uv',prepared||adaptive?new THREE.BufferAttribute(uv,2):new THREE.Float32BufferAttribute(uv,2));
    else if(geometry.attributes.uv?.count!==count) geometry.deleteAttribute('uv');
    if (geometry.getAttribute('position').count !== count || geometry.index?.count !== indices?.length) {
      // Three.js reuses an existing normal buffer even when its size is stale.
      geometry.deleteAttribute('normal');
      // Earlier strokes are reachable only after their original topology is restored.
      if (mesh.userData.scultaMask?.length !== count) delete mesh.userData.scultaMask;
    }
    geometry.setAttribute('position', prepared||adaptive?new THREE.BufferAttribute(positions,3):new THREE.Float32BufferAttribute(positions,3));
    geometry.setIndex(indices ? new THREE.BufferAttribute(indices, 1) : null);
    if(!adaptive)this.updateSculptMaskDisplay(mesh);
    if(prepared){
      geometry.setAttribute('normal',new THREE.BufferAttribute(prepared.normals,3));
      geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...prepared.min),new THREE.Vector3(...prepared.max));
      geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(...prepared.center),prepared.radius);
    }else{
      joinedNormals(geometry);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    if(mesh===this.selectedObject) this.selectionBox?.update();
  }

  captureEditHistory(mesh, kind) {
    return kind === 'object'
      ? { mesh, kind, hadEdits:this.hasEdits, position: mesh.position.clone(), quaternion: mesh.quaternion.clone(), scale: mesh.scale.clone() }
      : {
          mesh,
          kind,
          uv: mesh.geometry.attributes.uv?.array.slice(), mask: mesh.userData.scultaMask?.slice(),
          hadEdits: this.hasEdits,
          positions: new Float32Array(mesh.geometry.getAttribute('position').array),
          indices: mesh.geometry.index ? new Uint32Array(mesh.geometry.index.array) : null,
          componentMode: this.componentMode,
          selection: Object.fromEntries(Object.entries(this.componentSelections).map(([mode, ids]) => [mode, [...ids]]))
        };
  }

  recordEditHistory(mesh, kind) {
    this.editHistory.push(this.captureEditHistory(mesh, kind));
    this.trimEditHistory();
  }

  // Stage all affected evaluations before changing geometry or undo history.
  commitPose(object,change,record=true){
    const prior=this.captureEditHistory(object,'object');
    const updates=[];
    try{
      change();
      object.updateMatrixWorld(true);
      const targets=new Map(),moved=new Set();
      object.traverse(o=>moved.add(o));
      this.modelRoot?.traverse(o=>{
        const id=o.userData.scultaTargetId;
        if(id) targets.set(id,targets.has(id)?null:o);
      });
      this.modelRoot?.traverse(mesh=>{
        const stack=this.modifierStacks?.get(mesh.uuid);
        if(!stack?.some(m=>m.live&&(moved.has(mesh)||moved.has(targets.get(m.target?.link))))) return;
        const next=stack.map(m=>{
          if(!m.live) return m;
          const target=targets.get(m.target?.link);
          if(!target) throw Error('Missing or ambiguous modifier target. Recapture it first.');
          return {...m,target:this.captureTarget(mesh,target.uuid)};
        });
        const data=evaluateModifierStack(this.baseMeshesByObject.get(mesh.uuid),next);
        updates.push({mesh,next,data,topology:buildMeshTopology(data.positions,data.indices)});
      });
    }catch(error){
      object.position.copy(prior.position);object.scale.copy(prior.scale);object.quaternion.copy(prior.quaternion);
      object.updateMatrixWorld(true);
      throw error;
    }
    if(record){this.editHistory.push(prior);this.trimEditHistory();}
    for(const {mesh,next,data,topology} of updates){
      this.replaceMeshBuffers(mesh,data.positions,data.indices,data.uv);
      this.topologyByObject.set(mesh.uuid,topology);
      this.modifierStacks.set(mesh.uuid,next);
    }
    this.selectionBox?.update();
  }

  applyTransform({ operation = 'move', values = [0, 0, 0] } = {}) {
    if (!this.selectedObject) throw new Error('Select a mesh in the viewport or scene hierarchy first.');
    if (!['move', 'rotate', 'scale'].includes(operation)) throw new TypeError('Transform must be move, rotate, or scale.');
    const vector = new THREE.Vector3(...values.map(Number));
    if (![vector.x, vector.y, vector.z].every(Number.isFinite)) throw new TypeError('Transform values must be finite numbers.');

    if (this.componentMode === 'object') {
      const object = this.selectedObject;
      if(operation==='scale'&&object.scale.clone().multiply(vector).toArray().some(x=>!Math.fround(x)||!Number.isFinite(Math.fround(x))))
        throw Error('Scale must keep all dimensions finite and nonzero.');
      this.commitPose(object,()=>{
      if (operation === 'move') object.position.add(vector);
      else if (operation === 'rotate') object.rotation.set(
        object.rotation.x + THREE.MathUtils.degToRad(vector.x),
        object.rotation.y + THREE.MathUtils.degToRad(vector.y),
        object.rotation.z + THREE.MathUtils.degToRad(vector.z)
      );
      else object.scale.multiply(vector);
      });
    } else {
      const mesh = this.selectedObject;
      const topology = this.getEditableTopology(mesh);
      const selection = this.componentSelections[this.componentMode];
      if (!topology || !selection.size) throw new Error(`Select at least one ${this.componentMode} before transforming.`);
      const attribute = mesh.geometry.getAttribute('position');
      const {vertexIds,pivot} = withCopies(attribute.array,
        selectedVerticesForComponents(topology, this.componentMode, selection));
      this.recordEditHistory(mesh, 'components');
      const transform = operation === 'move' ? { translate: values }
        : operation === 'rotate' ? { rotate: values }
          : { scale: values };
      const changed = transformMeshVertices(attribute.array, vertexIds, {...transform,pivot});
      attribute.array.set(changed);
      attribute.needsUpdate = true;
      joinedNormals(mesh.geometry);
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
      this.refreshComponentOverlay();
      this.selectionBox?.update();
    }

    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return true;
  }

  applyModelTool(operation,options={}) {
    requireBaked(this.selectedObject);
    const mesh=this.selectedObject, g=mesh?.geometry;
    const mode=this.componentMode;
    if(!mesh?.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || !g.index ||
       Array.isArray(mesh.material) || g.morphAttributes.position?.length ||
       Object.keys(g.attributes).some(k=>!['position','normal','uv'].includes(k)) ||
       g.attributes.position.isInterleavedBufferAttribute || g.attributes.uv?.isInterleavedBufferAttribute ||
       g.attributes.position.normalized || g.attributes.uv?.normalized)
      throw Error('Choose an indexed static mesh with positions, normals and optional UVs.');
    if(this.sculptMode || this.paint || this.retopo || this.weights || this.modifierStacks.get(mesh.uuid)?.length ||
       levelsFor.has(mesh) || regions.has(g) || faces.has(mesh) || (operation!=='refine' && mesh.userData.scultaMask?.some(Boolean)))
      throw Error('Finish active tools and clear modifiers, masks, levels, face sets and shape keys first.');
    const required={ring:'edge',slide:'edge',refine:'face',loop:'edge',knife:'edge',dissolve:'vertex',merge:'vertex',bridge:'edge',fill:'edge'}[operation];
    if(required && mode!==required) throw Error('Switch to '+required+' mode first.');
    if(mode==='object' && !['normals','cleanup','separate'].includes(operation)) throw Error('Select vertices, edges or faces first.');
    const ids=[...(this.componentSelections[mode]??[])];
    if(operation==='loop' && options.axis===-1 && ids.length) {
      const edge=this.getEditableTopology(mesh).edges[ids[0]];
      const diff=[0,1,2].map(i=>Math.abs(g.attributes.position.array[3*edge.a+i]-g.attributes.position.array[3*edge.b+i]));
      options={...options,axis:diff.indexOf(Math.max(...diff))};
    }
    let shared=false;
    this.modelRoot.traverse(o=>{if(o!==mesh && o.isMesh && o.geometry===g && !o.userData.componentOverlay) shared=true;});
    if(shared) throw Error('This mesh shares geometry. Use an independent copy.');
    const result=editMesh({mask:mesh.userData.scultaMask,positions:g.attributes.position.array,indices:g.index.array,uv:g.attributes.uv?.array},
      {...options,operation,mode,ids});
    if(options.preview) return result.topology.faceCount;
    this.recordEditHistory(mesh,'components');
    if(result.mask) mesh.userData.scultaMask=result.mask;
    this.replaceMeshBuffers(mesh,result.positions,result.indices,result.uv);
    this.topologyByObject.set(mesh.uuid,result.topology);
    this.clearComponentSelection();
    this.updateSelectionMetadata();
    this.selectionBox?.update();
    this.hasEdits=true;
    this.onEditChange(this.describeEditState());
    return result.topology.faceCount;
  }

  applyFaceOperation(operation, distance) {
    if (this.componentMode !== 'face') throw new Error('Switch to Face mode and select one or more faces first.');
    const mesh = this.selectedObject;
    const topology = mesh && this.getEditableTopology(mesh);
    const selectedFaces = this.componentSelections.face;
    if (!mesh?.isMesh || !topology || !selectedFaces.size) throw new Error('Select one or more triangular faces first.');
    if (!['extrude', 'inset'].includes(operation)) throw new TypeError('Face operation must be extrude or inset.');

    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    const index = geometry.index;
    if (!index) throw new Error('This mesh is not indexed and cannot be edited safely.');
    const result = operation === 'extrude'
      ? extrudeSelectedFaces(position.array, index.array, selectedFaces, distance, geometry.attributes.uv?.array)
      : insetSelectedFaces(position.array, index.array, selectedFaces, distance, geometry.attributes.uv?.array);

    this.recordEditHistory(mesh, 'components');
    this.replaceMeshBuffers(mesh, result.positions, result.indices,result.uv);
    this.topologyByObject.set(mesh.uuid, buildMeshTopology(
      geometry.getAttribute('position').array,
      geometry.index.array
    ));

    selectedFaces.clear();
    const nextFaces = operation === 'extrude' ? result.topFaceIndices : result.innerFaceIndices;
    for (const faceId of nextFaces) selectedFaces.add(faceId);
    this.refreshComponentOverlay();
    this.selectionBox?.update();
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return { selectedFaces: nextFaces.length };
  }

  applyEdgeBevel(width) {
    if (this.componentMode !== 'edge') throw new Error('Switch to Edge mode and select one or more edges first.');
    const mesh = this.selectedObject;
    const topology = mesh && this.getEditableTopology(mesh);
    const selectedEdges = this.componentSelections.edge;
    if (!mesh?.isMesh || !topology || !selectedEdges.size) throw new Error('Select one or more edges first.');

    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    const index = geometry.index;
    if (!index) throw new Error('This mesh is not indexed and cannot be beveled safely.');
    const result = bevelSelectedEdges(position.array, index.array, selectedEdges, width, geometry.attributes.uv?.array);

    this.recordEditHistory(mesh, 'components');
    this.replaceMeshBuffers(mesh, result.positions, result.indices,result.uv);
    this.topologyByObject.set(mesh.uuid, buildMeshTopology(
      geometry.getAttribute('position').array,
      geometry.index.array
    ));

    this.componentSelections.edge.clear();
    this.componentMode = 'face';
    this.componentSelections.face = new Set(
      result.bevelFaceIndices.flatMap((faceId) => [faceId, faceId + 1])
    );
    this.refreshComponentOverlay();
    this.selectionBox?.update();
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return { bevelFaces: this.componentSelections.face.size };
  }

  describeMaterial() {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh) return null;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!material) return createMaterialSettings();
    return {
      color: `#${(material.color?.getHexString?.() || 'b7c6c2').toLowerCase()}`,
      metalness: Number.isFinite(material.metalness) ? material.metalness : 0,
      roughness: Number.isFinite(material.roughness) ? material.roughness : 0.65,
      opacity: Number.isFinite(material.opacity) ? material.opacity : 1,
      transparent: Boolean(material.transparent),
      emissive: `#${(material.emissive?.getHexString?.() || '000000').toLowerCase()}`,
      emissiveIntensity: Number.isFinite(material.emissiveIntensity) ? material.emissiveIntensity : 0,
      hasTexture: Boolean(material.map),
      textureName: material.map?.name || ''
    };
  }

  captureMaterialHistory(mesh) {
    const source = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    return {
      mesh, kind: 'material', hadEdits:this.hasEdits,
      materials: source.map((material) => material?.clone?.() || material),
      wasArray: Array.isArray(mesh.material)
    };
  }

  recordMaterialHistory(mesh) {
    this.editHistory.push(this.captureMaterialHistory(mesh));
    this.trimEditHistory();
  }

  standardMaterials(mesh) {
    const wasArray = Array.isArray(mesh.material);
    const source = wasArray ? mesh.material : [mesh.material];
    const materials = source.map((material) => {
      if (material?.isMeshStandardMaterial || material?.isMeshPhysicalMaterial) {
        let shared=false;
        this.modelRoot?.traverse(other=>{
          if(other!==mesh && (other.material===material || (Array.isArray(other.material)&&other.material.includes(material)))) shared=true;
        });
        return shared?material.clone():material;
      }
      const converted = new THREE.MeshStandardMaterial({
        name: material?.name || '',
        color: material?.color?.clone?.() || new THREE.Color(0xb7c6c2),
        map: material?.map || null,
        alphaMap: material?.alphaMap || null,
        aoMap: material?.aoMap || null,
        bumpMap: material?.bumpMap || null,
        emissiveMap: material?.emissiveMap || null,
        lightMap: material?.lightMap || null,
        normalMap: material?.normalMap || null,
        displacementMap: material?.displacementMap || null,
        side: material?.side,
        transparent: material?.transparent || false,
        opacity: material?.opacity ?? 1,
        vertexColors: material?.vertexColors || false,
        wireframe: material?.wireframe || false,
        flatShading: material?.flatShading || false
      });
      if (material) this.retiredMaterials.add(material);
      return converted;
    });
    mesh.material = wasArray ? materials : materials[0];
    return materials;
  }

  updateMaterial(changes) {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode !== 'object') throw new Error('Select a mesh in Object mode to edit its material.');
    const current = this.describeMaterial();
    const settings = updateMaterialSettings(current, changes);
    this.recordMaterialHistory(mesh);
    for (const material of this.standardMaterials(mesh)) {
      material.color.set(settings.color);
      material.metalness = settings.metalness;
      material.roughness = settings.roughness;
      material.opacity = settings.opacity;
      material.transparent = settings.transparent;
      material.emissive.set(settings.emissive);
      material.emissiveIntensity = settings.emissiveIntensity;
      material.needsUpdate = true;
    }
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return this.describeMaterial();
  }

  applyMaterialPreset(name) {
    const preset = MATERIAL_PRESETS[name];
    if (!preset) throw new TypeError(`Unsupported material preset: ${String(name)}.`);
    return this.updateMaterial(preset);
  }

  async setMaterialTexture(dataUrl, filename = 'texture', slot='map') {
    if(!slots.includes(slot)) throw Error('Unknown texture slot');
    this.paint?.close();
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode !== 'object') throw new Error('Select a mesh in Object mode before adding a texture.');
    if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl) || dataUrl.length > 17 * 1024 * 1024) {
      throw new TypeError('Choose a PNG, JPEG, or WebP image under 12 MB.');
    }
    const texture = await new Promise((resolve, reject) => {
      this.textureLoader.load(dataUrl, resolve, undefined, () => reject(new Error('The selected image could not be decoded.')));
    });
    texture.name = String(filename).slice(0, 120);
    if(mesh!==this.selectedObject || this.disposed) {
      texture.dispose();
      throw Error('Selection changed during image loading.');
    }
    texture.colorSpace = ['map','emissiveMap'].includes(slot)?THREE.SRGBColorSpace:THREE.NoColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    if(slot==='map'&&mesh.material.map&&this.replaceSharedMap(texture)) return this.describeMaterial();
    this.recordMaterialHistory(mesh);
    for (const material of this.standardMaterials(mesh)) {
      material[slot] = texture;
      if(slot==='emissiveMap' && !material.emissive.getHex()) material.emissive.set(0xffffff);
      if(slot==='emissiveMap' && !material.emissiveIntensity) material.emissiveIntensity=1;
      if(slot==='metalnessMap' && !material.metalness) material.metalness=1;
      if(slot==='roughnessMap' && !material.roughness) material.roughness=1;
      material.needsUpdate = true;
    }
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return this.describeMaterial();
  }

  clearMaterialTexture(slot='map') {
    if(!slots.includes(slot)) throw Error('Unknown texture slot');
    this.paint?.close();
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode !== 'object') throw new Error('Select a mesh in Object mode before removing its texture.');
    const current = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!current.some((material) => material?.[slot])) return false;
    this.recordMaterialHistory(mesh);
    const materials = this.standardMaterials(mesh);
    for (const material of materials) {
      material[slot] = null;
      material.needsUpdate = true;
    }
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return true;
  }

  selectedModifierStack() {
    return this.selectedObject ? (this.modifierStacks.get(this.selectedObject.uuid) || []).map((item) => ({ ...item })) : [];
  }

  captureModifierHistory(mesh) {
    return {
      mesh, kind: 'modifier',
      uv: mesh.geometry.attributes.uv?.array.slice(), mask: mesh.userData.scultaMask?.slice(),
      hadEdits: this.hasEdits,
      positions: new Float32Array(mesh.geometry.getAttribute('position').array),
      indices: new Uint32Array(mesh.geometry.index.array),
      base: this.baseMeshesByObject.get(mesh.uuid),
      stack: (this.modifierStacks.get(mesh.uuid) || []).map(item => ({...item}))
    };
  }

  recordModifierHistory(mesh) {
    this.editHistory.push(this.captureModifierHistory(mesh));
    this.trimEditHistory();
  }

  refreshModifierGeometry(mesh, stack) {
    const base = this.baseMeshesByObject.get(mesh.uuid);
    if (!base) throw new Error('The selected mesh has no editable base geometry.');
    const evaluated = evaluateModifierStack(base, stack);
    const topology=buildMeshTopology(evaluated.positions,evaluated.indices);
    this.recordModifierHistory(mesh);
    // GLB instances can share buffers. Detach only after validation succeeds.
    let shared=false;
    this.modelRoot.traverse(o=>{
      if(o!==mesh && o.isMesh && o.geometry===mesh.geometry && !o.userData.componentOverlay) shared=true;
    });
    if(shared) mesh.geometry=mesh.geometry.clone();
    this.replaceMeshBuffers(mesh, evaluated.positions, evaluated.indices,evaluated.uv);
    this.topologyByObject.set(mesh.uuid,topology);
    this.modifierStacks.set(mesh.uuid, stack.map((item) => ({ ...item })));
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
  }

  captureTarget(mesh,id) {
    const other=this.modelRoot.getObjectByProperty('uuid',id);
    if(!other?.isMesh || mesh===other || other.isSkinnedMesh || other.isInstancedMesh ||
       other.morphTargetInfluences?.length || !other.geometry.index)
      throw Error('Choose a different static target mesh.');
    const g=other.geometry;
    if(g.index.count>90000 || g.attributes.position.count>30000) throw Error('Target exceeds 30,000 vertices or triangles.');
    this.modelRoot.updateWorldMatrix(true,true);
    const transform=mesh.matrixWorld.clone().invert().multiply(other.matrixWorld);
    const positions=[],indices=Array.from(g.index.array);
    const point=new THREE.Vector3();
    for(let i=0;i<g.attributes.position.count;i++)
      positions.push(...point.fromBufferAttribute(g.attributes.position,i).applyMatrix4(transform).toArray());
    if(transform.determinant()<0) for(let i=0;i<indices.length;i+=3)
      [indices[i],indices[i+1]]=[indices[i+1],indices[i]];
    const uv=[];
    if(g.attributes.uv) for(let i=0;i<g.attributes.uv.count;i++) uv.push(g.attributes.uv.getX(i),g.attributes.uv.getY(i));
    other.userData.scultaTargetId??=other.uuid;
    return {link:other.userData.scultaTargetId,positions,indices,uv:uv.length?uv:undefined,name:other.name || 'Mesh'};
  }

  addModifier(type,targetId,operation) {
    requireBaked(this.selectedObject);
    if(this.selectedObject?.morphTargetInfluences?.length || faces.has(this.selectedObject)) throw Error('Modifiers would invalidate shape keys.');
    if(this.selectedObject?.isSkinnedMesh) throw Error('Modifiers would invalidate skin weights.');
    if (regions.has(this.selectedObject?.geometry)) throw Error('Clear face sets before adding modifiers or a rig.');
    if (levelsFor.has(this.selectedObject)) throw Error('Export the active level as GLB and import a copy before changing topology or rigging.');
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode !== 'object') throw new Error('Select a mesh in Object mode to add modifiers.');
    const stack = this.selectedModifierStack();
    if (stack.length >= 64) throw Error('Apply the stack before adding more modifiers.');
    const g=mesh.geometry;
    if(!g.index || mesh.isInstancedMesh || Array.isArray(mesh.material) ||
        Object.keys(g.attributes).some(k=>!['position','normal','uv'].includes(k)) ||
        g.attributes.position.isInterleavedBufferAttribute || g.attributes.uv?.isInterleavedBufferAttribute ||
        g.attributes.position.normalized || g.attributes.uv?.normalized ||
        (!['mirror','bevel'].includes(type) && mesh.userData.scultaMask?.some(Boolean)))
      throw Error('Use a static single-material mesh with positions, normals, optional UVs and no active mask.');
    const modifier = createModifier(type, 'modifier-'+(++this.modifierSequence));
    if(type==='boolean' || type==='shrinkwrap') modifier.target=this.captureTarget(mesh,targetId);
    if(type==='boolean' && operation) modifier.operation=operation;
    if(['twist','bend','taper','bulge','stretch','shear'].includes(type)) {
      g.computeBoundingBox();
      const size=g.boundingBox.getSize(new THREE.Vector3()).toArray();
      modifier.axis='xyz'[size.indexOf(Math.max(...size))];
    }
    if (this.sculptMode) this.setSculptMode(false);
    this.paint?.close();
    this.retopo?.close();
    if (!stack.length && mesh.geometry.index) {
      // The first modifier must start from current sculpt and component edits.
      this.baseMeshesByObject.set(mesh.uuid, {
        uv: mesh.geometry.attributes.uv?.array.slice(),
        positions: mesh.geometry.getAttribute('position').array.slice(),
        indices: new Uint32Array(mesh.geometry.index.array)
      });
    }
    this.refreshModifierGeometry(mesh, [...stack, modifier]);
    return modifier;
  }

  changeModifier(id, changes) {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh) throw new Error('Select a mesh first.');
    const stack = this.selectedModifierStack();
    const next = updateModifier(stack, id, changes);
    const edited=next.find(m=>m.id===id);
    if(edited.live){
      const matches=[];
      this.modelRoot.traverse(o=>{if(o.userData.scultaTargetId&&o.userData.scultaTargetId===edited.target?.link) matches.push(o);});
      if(matches.length!==1) throw Error('Recapture a unique target first.');
      const other=matches[0];
      if(this.modifierStacks.get(other.uuid)?.some(m=>m.live)||
        [...this.modifierStacks.values()].some(list=>list.some(m=>m.live&&m.target?.link===mesh.userData.scultaTargetId)))
        throw Error('Live links support one level. Freeze the other link first.');
      edited.target=this.captureTarget(mesh,other.uuid);
    }
    this.refreshModifierGeometry(mesh, next);
    return next;
  }

  reorderModifier(id, offset) {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh) throw new Error('Select a mesh first.');
    const stack = moveModifier(this.selectedModifierStack(), id, offset);
    this.refreshModifierGeometry(mesh, stack);
    return stack;
  }

  applyModifiers() {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh) throw new Error('Select a mesh first.');
    const stack = this.selectedModifierStack();
    if (!stack.length) throw new Error('There are no modifiers to apply.');
    this.recordModifierHistory(mesh);
    this.baseMeshesByObject.set(mesh.uuid, {
      uv:mesh.geometry.attributes.uv?.array.slice(),
      positions: new Float32Array(mesh.geometry.getAttribute('position').array),
      indices: new Uint32Array(mesh.geometry.index.array)
    });
    this.modifierStacks.set(mesh.uuid, []);
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
    return true;
  }

  deleteModifier(id) {
    const mesh = this.selectedObject;
    if (!mesh?.isMesh) throw new Error('Select a mesh first.');
    const stack = removeModifier(this.selectedModifierStack(), id);
    this.refreshModifierGeometry(mesh, stack);
    return stack;
  }

  captureRemesh(fuse = false, {vertexColors=false,baseTexture=false}={}) {
    const selected = this.selectedObject;
    if (!this.modelRoot || !selected?.isMesh || this.componentMode !== 'object' || this.sculptStroke)
      throw Error('Select a mesh in Object mode and finish any stroke.');
    if (this.riggedMeshes.size || this.animationTracks.size || this.animationPlaying)
      throw Error('Use a static project without rigs or keyframes.');
    this.modelRoot.updateMatrixWorld(true);
    const meshes = [selected];
    if (fuse) this.modelRoot.traverseVisible(m => {
      if (m.isMesh && m !== selected && !m.userData.componentOverlay) meshes.push(m);
    });
    if (fuse && meshes.length < 2) throw Error('Fusion needs at least two visible meshes.');
    if (meshes.length > 8) throw Error('Fusion supports up to eight parts.');
    const inverse = selected.matrixWorld.clone().invert();
    let triangles = 0, vertices = 0;
    const sources = meshes.map(mesh => {
      requireBaked(mesh);
      if (levelsFor.has(mesh)) throw Error('Export a single level as GLB before voxel remeshing.');
      const geometry = mesh.geometry;
      const position = geometry.getAttribute('position');
      if (mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.morphTargetInfluences?.length ||
          mesh.children.some(child => !child.userData.componentOverlay) ||
          !geometry.index || !position || !mesh.parent || !mesh.matrixWorld.determinant() ||
          this.modifierStacks.get(mesh.uuid)?.length)
        throw Error('Use indexed, static leaf meshes. Apply modifiers first.');
      triangles += geometry.index.count/3;
      vertices += position.count;
      if (triangles > (baseTexture?40000:80000) || vertices > 120000) throw Error('Input exceeds the mobile mesh limit.');
      const slots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap','alphaMap'];
      let materials,materialIds;
      if(baseTexture&&Array.isArray(mesh.material)){
        materials=mesh.material.slice();
        if(materials.length<2||materials.length>8||materials.some(m=>!m?.isMaterial))
          throw Error('Sparse preview supports two to eight untextured material slots.');
        if(materials.some(m=>Object.entries(m).some(([name,value])=>value?.isTexture&&!slots.includes(name))))
          throw Error('A material slot uses an unsupported texture map.');
        materialIds=new Uint8Array(geometry.index.count/3).fill(255);
        for(const {start,count,materialIndex} of geometry.groups){
          if(!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<1||start%3||count%3||
             start+count>geometry.index.count||!Number.isInteger(materialIndex)||materialIndex<0||materialIndex>=materials.length)
            throw Error('Invalid source material groups.');
          for(let i=start/3;i<(start+count)/3;i++){
            if(materialIds[i]!==255)throw Error('Source material groups overlap.');
            materialIds[i]=materialIndex;
          }
        }
        if(materialIds.includes(255))throw Error('Source material groups must cover every face.');
      }
      const textures=baseTexture?(materials??[mesh.material]).flatMap((material,slotIndex)=>slots.flatMap(slot=>{
        const texture=material?.[slot];
        return texture?[{slot,slotIndex,texture,channel:texture.channel??0,version:texture.version}]:[];
      })):[];
      const primary=textures[0],texture=primary?.texture??null,uvChannel=primary?.channel??null;
      const uv=texture&&geometry.getAttribute(uvChannel===1?'uv1':'uv');
      const uvAlt=texture&&geometry.getAttribute(uvChannel===1?'uv':'uv1');
      if(textures.some(({channel})=>{
        const attr=geometry.getAttribute(channel===1?'uv1':'uv');
        return ![0,1].includes(channel)||attr?.itemSize!==2||attr.count!==position.count;
      }))throw Error('Sparse preview needs each base texture or material map on UV0 or UV1 with matching coordinates.');
      if(uvAlt&&(uvAlt.itemSize!==2||uvAlt.count!==position.count))
        throw Error('The secondary UV set does not match the source mesh.');
      const materialSettings=baseTexture?(materials??[mesh.material]).flatMap(remeshMaterialSettings):undefined;
      return {mesh, parent:mesh.parent, order:mesh.parent.children.indexOf(mesh),
        matrix:mesh.matrixWorld.clone(),position,version:position.version??position.data?.version,uv,uvAlt,uvChannel,
        index:geometry.index,indexVersion:geometry.index.version,texture,textures,materials,materialIds,materialSettings};
    });
    const parts=sources.map(({mesh,matrix,position,index,uv,uvAlt,materials,materialIds})=>{
      const transform = inverse.clone().multiply(matrix);
      const positions = new Float32Array(position.count*3);
      const point = new THREE.Vector3();
      for (let i=0;i<position.count;i++) point.fromBufferAttribute(position,i).applyMatrix4(transform).toArray(positions,3*i);
      const indices = new Uint32Array(index.array);
      if (transform.determinant()<0) {
        for (let i=0;i<indices.length;i+=3) [indices[i],indices[i+1]] = [indices[i+1],indices[i]];
      }
      const color=vertexColors&&(materials?materials.some(m=>m.vertexColors):mesh.material?.vertexColors)&&mesh.geometry.getAttribute('color');
      if(color&&(![3,4].includes(color.itemSize)||color.count!==position.count))
        throw Error('Sparse preview needs a valid RGB or RGBA vertex color buffer.');
      const colors=color&&(isPackedFloat(color)?color.array.slice():packedFloatData(color));
      return {positions,indices,mask:mesh.userData.scultaMask?.slice(),
        faceIds:regions.get(mesh.geometry)?.ids.slice(),...(colors?{colors}:{}),
        ...(materialIds?{materialIds,materialCount:materials.length}:{}),
        ...(uv?{uv:isPackedFloat(uv)?uv.array.slice():packedFloatData(uv)}:{}),
        ...(uvAlt?{uvAlt:isPackedFloat(uvAlt)?uvAlt.array.slice():packedFloatData(uvAlt)}:{})};
    });
    return {sources,parts,fuse,vertexColors,baseTexture};
  }

  /** New vertex positions for one mesh, as one undo step. */
  commitGeometry(mesh, positions) {
    this.setSculptMode(false);
    this.detachSharedGeometry(mesh);
    this.recordEditHistory(mesh, 'components');
    const {index} = mesh.geometry;
    this.replaceMeshBuffers(mesh, positions, index && new Uint32Array(index.array));
    if (index) {
      this.topologyByObject.set(mesh.uuid, buildMeshTopology(positions, mesh.geometry.index.array));
      this.baseMeshesByObject.set(mesh.uuid, {positions:positions.slice(),indices:new Uint32Array(mesh.geometry.index.array)});
    }
    this.refreshComponentOverlay();
    this.selectionBox?.update();
    this.hasEdits = true;
    this.onEditChange(this.describeEditState());
  }

  /** Replace whole parts by others, as one undo step. */
  swapMeshes(removed, added, tracks = []) {
    this.setSculptMode(false);
    for (const mesh of added) this.prepareEditableMeshesFor(mesh);
    const entry = {kind:'swap', hadEdits:this.hasEdits, previous:this.selectedObject, added, tracks,
      removed:removed.map(mesh => ({mesh,parent:mesh.parent,order:mesh.parent.children.indexOf(mesh)}))};
    this.installSwap(entry, true);
    this.editHistory.push(entry);
    this.trimEditHistory();
    this.hasEdits = true;
    this.refreshRemeshSelection(added[0], false);
  }

  /** Give a part a whole new track, as one undo step. `make` gets the part in its first pose. */
  setQuickMotion(object, make) {
    const id = this.animationObjectId(object, true), before = this.animationTracks.get(id) ?? null;
    const pose = () => ({position:object.position.toArray(), quaternion:object.quaternion.toArray(), scale:object.scale.toArray()});
    const old = pose(), first = before?.keyframes[0]?.transform;
    let after;
    try {
      if (first) this.setPose(object, first);
      after = make(object);
    } catch (error) { this.setPose(object, old); throw error; }
    const entry = {kind:'quick-motion', hadEdits:this.hasEdits, object, id, before, after, old, pose:after.keyframes[0].transform, time:this.animationCurrentTime};
    this.installQuickMotion(entry, true);
    this.editHistory.push(entry);
    this.trimEditHistory();
    this.hasEdits = true;
    this.setSelection(object);
    this.onEditChange(this.describeEditState());
  }

  setPose(object, {position, quaternion, scale}) {
    object.position.fromArray(position); object.quaternion.fromArray(quaternion); object.scale.fromArray(scale);
    object.updateMatrixWorld(true);
  }

  installQuickMotion({object, id, before, after, old, pose, time}, forward) {
    const track = forward ? after : before;
    if (track) this.animationTracks.set(id, track); else this.animationTracks.delete(id);
    this.setPose(object, forward ? pose : old);
    this.seekAnimation(forward ? 0 : time);
    this.selectionBox?.update();
  }

  installSwap({removed, added, tracks = []}, forward) {
    for (const track of tracks) {
      if (forward) this.animationTracks.set(track.objectId, track);
      else this.animationTracks.delete(track.objectId);
    }
    if (forward) {
      for (const {mesh} of removed) mesh.removeFromParent();
      for (const mesh of added) this.modelRoot.add(mesh);
    } else {
      for (const mesh of added) mesh.removeFromParent();
      for (const {mesh,parent,order} of [...removed].sort((a,b) => a.order-b.order)) {
        parent.add(mesh);
        parent.children.splice(order,0,parent.children.pop());
      }
    }
  }

  refreshRemeshSelection(mesh, sculpt) {
    this.sceneItems = collectSceneItems(this.modelRoot);
    this.onSceneChange(this.sceneItems);
    this.setSelection(mesh);
    if (sculpt) this.setSculptMode(true);
    this.onEditChange(this.describeEditState());
  }

  applyRemesh(job, result) {
    const {sources} = job;
    const {sources:current,parts}=this.captureRemesh(job.fuse,{vertexColors:job.vertexColors,baseTexture:job.baseTexture});
    if (current.length !== sources.length || current.some((s,i) => {
      const old = sources[i];
      return s.mesh !== old.mesh || s.parent !== old.parent || s.order !== old.order ||
        !s.matrix.equals(old.matrix) || s.position !== old.position || s.version !== old.version ||
        s.index !== old.index || s.indexVersion !== old.indexVersion;
    })) throw Error('Scene changed. Preview again.');
    const same=(a,b)=>a?.length===b?.length&&(!a||a.every((value,i)=>value===b[i]));
    const snapshots=result.previewInputs??job.parts;
    if(!Array.isArray(snapshots)||snapshots.length!==parts.length)
      throw Error('Remesh returned invalid source snapshots.');
    for(let i=0;i<parts.length;i++){
      const original=snapshots[i];
      if(!(original?.positions instanceof Float32Array)||!same(parts[i].positions,original.positions))
        throw Error('Source positions changed. Preview again.');
      if(!(original?.indices instanceof Uint32Array)||!same(parts[i].indices,original.indices))
        throw Error('Source triangle indices changed. Preview again.');
      if(!same(parts[i].mask,job.parts[i].mask))throw Error('Sculpt mask changed. Preview again.');
      if(!same(parts[i].faceIds,job.parts[i].faceIds))throw Error('Face sets changed. Preview again.');
      if(!same(parts[i].colors,job.parts[i].colors))throw Error('Vertex colors changed. Preview again.');
      if(!same(parts[i].materialIds,job.parts[i].materialIds)||!same(sources[i].materials,current[i].materials))
        throw Error('Material slots or groups changed. Preview again.');
      if(!same(sources[i].materialSettings,current[i].materialSettings))
        throw Error('Material settings changed. Preview again.');
      const previous=sources[i].textures,next=current[i].textures;
      if(!same(parts[i].uv,job.parts[i].uv)||!same(parts[i].uvAlt,job.parts[i].uvAlt)||
         next.length!==previous.length||next.some((entry,j)=>{
           const old=previous[j];
           return entry.slot!==old.slot||entry.slotIndex!==old.slotIndex||entry.texture!==old.texture||entry.channel!==old.channel||entry.version!==old.version;
         }))throw Error('Base texture, material maps or UV0/UV1 coordinates changed. Preview again.');
    }
    const {positions,colors,uv,uvAlt,normals,renderBounds,materialIds} = result;
    let {indices,faceIds}=result;
    const mask=result.mask;
    if(mask!==undefined&&(!(mask instanceof Float32Array)||mask.length!==positions.length/3||
      !mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Remesh returned an invalid sculpt mask.');
    if(faceIds!==undefined&&(!(faceIds instanceof Uint8Array)||faceIds.length!==indices.length/3))
      throw Error('Remesh returned invalid face sets.');
    const width=colors?.length/(positions.length/3);
    if(colors!==undefined&&(!(colors instanceof Float32Array)||![3,4].includes(width)||
      !colors.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))throw Error('Remesh returned invalid vertex colors.');
    if(normals!==undefined&&(!(normals instanceof Float32Array)||normals.length!==positions.length||
      !normals.every(Number.isFinite)))throw Error('Remesh returned invalid normal buffers.');
    const validUv=buffer=>buffer instanceof Float32Array&&buffer.length===2*positions.length/3&&buffer.every(Number.isFinite);
    if(uv!==undefined&&(!validUv(uv)||!normals||!sources[0].texture)||
       uvAlt!==undefined&&(!uv||!validUv(uvAlt)||!sources[0].uvAlt))throw Error('Remesh returned invalid UV data.');
    const uvChannel=sources[0].uvChannel;
    if(renderBounds!==undefined&&!enclosesMeshPositions(renderBounds,positions))
      throw Error('Remesh returned invalid render bounds.');
    const {materials}=sources[0],groups=[];
    if(materials||materialIds){
      if(!materials||!(materialIds instanceof Uint8Array)||materialIds.length!==indices.length/3||
         !materialIds.every(id=>id<materials.length))throw Error('Remesh returned invalid material IDs.');
      const counts=new Uint32Array(materials.length),starts=new Uint32Array(materials.length);
      for(const id of materialIds)counts[id]++;
      let offset=0;
      for(let id=0;id<materials.length;id++){
        starts[id]=offset;
        if(counts[id])groups.push({start:3*offset,count:3*counts[id],id});
        offset+=counts[id];
      }
      const sorted=new indices.constructor(indices.length),sortedFaces=faceIds&&new Uint8Array(faceIds.length);
      for(let i=0;i<materialIds.length;i++){
        const j=starts[materialIds[i]]++;
        sorted[3*j]=indices[3*i];sorted[3*j+1]=indices[3*i+1];sorted[3*j+2]=indices[3*i+2];
        if(sortedFaces)sortedFaces[j]=faceIds[i];
      }
      indices=sorted;faceIds=sortedFaces;
    }
    const topology = buildMeshTopology(positions,indices);
    const geometry = new THREE.BufferGeometry();
    for(const {start,count,id} of groups)geometry.addGroup(start,count,id);
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    if(colors)geometry.setAttribute('color',new THREE.BufferAttribute(colors,width));
    geometry.setIndex(new THREE.BufferAttribute(indices,1));
    if(uv){
      // glTF expects numbered texture coordinates to begin at zero.
      geometry.setAttribute('uv',new THREE.BufferAttribute(uvChannel===1?(uvAlt??uv.slice()):uv,2));
      if(uvChannel===1||uvAlt)geometry.setAttribute('uv1',new THREE.BufferAttribute(uvChannel===1?uv:uvAlt,2));
    }
    if(normals)geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));
    else geometry.computeVertexNormals();
    if(renderBounds){
      geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...renderBounds.min),new THREE.Vector3(...renderBounds.max));
      geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(...renderBounds.center),renderBounds.radius);
    }else{
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    const first = sources[0].mesh;
    const material = Array.isArray(first.material) ? first.material[0] : first.material;
    const textures=Array.from({length:materials?.length??1},()=>({})),copies=new Map();
    if(uv)for(const {slot,slotIndex,texture} of sources[0].textures){
      if(!copies.has(texture))copies.set(texture,texture.clone());
      textures[slotIndex][slot]=copies.get(texture);
    }
    const keepSurface=job.baseTexture&&!job.fuse;
    const output=new THREE.Mesh(geometry,materials?materials.map((m,i)=>Object.assign(m.clone(),textures[i])):new THREE.MeshStandardMaterial({
      color:material?.color??0xb8c8c4,vertexColors:!!colors,...textures[0],
      ...(colors||uv||keepSurface?{transparent:material?.transparent??false,opacity:material?.opacity??1,
        alphaTest:material?.alphaTest??0,side:material?.side??THREE.FrontSide}:{}),
      ...(uv||keepSurface?{roughness:material?.roughness??1,metalness:material?.metalness??0,
        emissive:material?.emissive??0,emissiveIntensity:material?.emissiveIntensity??1,
        normalScale:material?.normalScale??new THREE.Vector2(1,1),
        normalMapType:material?.normalMapType??THREE.TangentSpaceNormalMap,
        aoMapIntensity:material?.aoMapIntensity??1}:{})
    }));
    output.name = first.name || 'Remeshed surface';
    if (result.mask) {
      output.userData.scultaMask=result.mask;
      this.updateSculptMaskDisplay(output);
    }
    if (faceIds?.some(Boolean)) {
      const ids=faceIds;
      const previous=job.fuse ? null : regions.get(first.geometry);
      const surviving=new Set(ids);
      const keep=previous && surviving.has(previous.selected);
      regions.set(geometry,{
        ids, selected:keep ? previous.selected : ids.find(Boolean),
        hidden:new Set(keep ? [...previous.hidden].filter(id=>surviving.has(id)) : []),
        only:keep ? previous.only : false
      });
    }
    output.position.copy(first.position);
    output.quaternion.copy(first.quaternion);
    output.scale.copy(first.scale);
    const entry = {kind:'remesh',sources,output,hadEdits:this.hasEdits,sculpt:this.sculptMode,
      undo:this.sculptUndoHistory};
    this.installRemesh(entry, false, topology);
  }

  installRemesh(entry, replay, topology) {
    const {output, sources} = entry;
    const positions = output.geometry.attributes.position.array;
    const indices = output.geometry.index.array;
    topology ??= buildMeshTopology(positions,indices);
    if (replay) entry.undo = this.sculptUndoHistory;
    this.setSculptMode(false);
    this.sculptUndoHistory = [];
    this.sculptRedoHistory = entry.afterRedo || [];
    entry.afterRedo = null;
    for (const {mesh} of sources) {
      mesh.removeFromParent();
      this.topologyByObject.delete(mesh.uuid);
      this.baseMeshesByObject.delete(mesh.uuid);
      this.modifierStacks.delete(mesh.uuid);
    }
    sources[0].parent.add(output);
    this.topologyByObject.set(output.uuid,topology);
    this.baseMeshesByObject.set(output.uuid,{positions:positions.slice(),indices:indices.slice()});
    this.modifierStacks.set(output.uuid,[]);
    if (!replay) {
      this.editHistory.push(entry);
      this.trimEditHistory();
    }
    this.hasEdits = true;
    this.refreshRemeshSelection(output,entry.sculpt);
  }

  restoreRemesh(entry) {
    this.setSculptMode(false);
    entry.output.removeFromParent();
    this.topologyByObject.delete(entry.output.uuid);
    this.baseMeshesByObject.delete(entry.output.uuid);
    this.modifierStacks.delete(entry.output.uuid);
    for (const {mesh,parent,order} of [...entry.sources].sort((a,b) => a.order-b.order)) {
      parent.add(mesh);
      parent.children.splice(order,0,parent.children.pop());
      const positions = mesh.geometry.attributes.position.array;
      const indices = mesh.geometry.index.array;
      this.topologyByObject.set(mesh.uuid,buildMeshTopology(positions,indices));
      this.baseMeshesByObject.set(mesh.uuid,{positions:positions.slice(),indices:new Uint32Array(indices)});
      this.modifierStacks.set(mesh.uuid,[]);
    }
    entry.afterRedo = this.sculptRedoHistory;
    this.sculptUndoHistory = entry.undo;
    this.sculptRedoHistory = [];
    this.hasEdits = entry.hadEdits;
    this.refreshRemeshSelection(entry.sources[0].mesh,entry.sculpt);
    return true;
  }

  trimEditHistory() {
    this.textureLifetime?.observe(this.modelRoot);
    this.recordAction(this.editHistory.at(-1));
    if (this.editHistory.length <= 20) return;
    const expired = evictUndo(this,this.editHistory);
    retireAddonHistory(this,expired);
    if (['components','modifier'].includes(expired.kind)) {
      this.sculptUndoHistory = this.sculptUndoHistory.filter(item =>
        item.mesh !== expired.mesh || newerThan(item, expired));
    }
    if (expired.kind === 'swap') for (const {mesh} of expired.removed) this.forgetMesh(mesh);
    if (expired.kind === 'remesh') for (const {mesh} of expired.sources) disposeObject(mesh,this.modelRoot,this.textureLifetime);
    if(!this.paint&&!this.closedPaint&&!this.retopo&&!this.closedCage&&!this.hasWardrobe)
      this.textureLifetime?.collect(this.modelRoot,[...this.editHistory,...(this.editRedoHistory??[])],this.retiredMaterials);
  }

  placeRetopoCopy(source,copy,reuseBounds=false){
    const root=this.modelRoot;
    if(!root)throw Error('Build or open a scene first.');
    root.updateWorldMatrix(true,true);
    const local=root.matrixWorld.clone().invert().multiply(source.matrixWorld);
    const transform=new THREE.Object3D();
    local.decompose(transform.position,transform.quaternion,transform.scale);
    transform.updateMatrix();
    if(local.elements.some((value,i)=>!Number.isFinite(value)||
       Math.abs(value-transform.matrix.elements[i])>1e-5*Math.max(1,Math.abs(value)))||
       transform.scale.toArray().some(value=>!Number.isFinite(value)||Math.abs(value)<1e-10))
      throw Error('Apply sheared or collapsed transforms before copying this mesh.');
    if(!reuseBounds||!copy.geometry.boundingBox)copy.geometry.computeBoundingBox();
    const extent=copy.geometry.boundingBox.clone().applyMatrix4(local).getSize(new THREE.Vector3());
    copy.position.copy(transform.position);copy.position.x+=Math.max(.02,extent.x*1.2);
    copy.quaternion.copy(transform.quaternion);copy.scale.copy(transform.scale);
  }

  exportSelectedQuadObj(){
    if(this.fileScenePage)throw Error('Archive page only. Commit and restore the full archive before exporting.');
    const mesh=this.selectedObject;
    if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||
       !mesh.userData.scultaQuadPanels||!mesh.geometry.index)
      throw Error('Select a static mesh made from a quad cage. Quad OBJ exports just that mesh.');
    const {position}=mesh.geometry.attributes,materialIds=projectMaterialIds(mesh);
    const channels=new Map();
    const uvMap=material=>{
      const channel=material?.map?.channel??0;
      if(![0,1].includes(channel))throw Error('Quad OBJ can read only UV0 or UV1.');
      const tex=mesh.geometry.attributes[channel===1?'uv1':'uv'];
      if(material?.map&&!tex)throw Error('The selected base texture is missing its UV map.');
      if(tex&&(tex.itemSize!==2||tex.count!==position?.count))throw Error('The selected OBJ UV map is invalid.');
      if(!channels.has(channel))channels.set(channel,tex?packedFloatData(tex):undefined);
      return channels.get(channel);
    };
    mesh.updateWorldMatrix(true,false);
    const m=mesh.matrixWorld,det=m.determinant();
    if(!Number.isFinite(det)||Math.abs(det)<1e-20)throw Error('A collapsed transform cannot be exported as quads.');
    if(!(position?.count>0)||position.count>90000||mesh.geometry.index.count>240000)
      throw Error('Quad OBJ exceeds the mobile export limit.');
    const positions=new Float32Array(position.count*3),p=new THREE.Vector3();
    for(let i=0;i<position.count;i++)p.fromBufferAttribute(position,i).applyMatrix4(m).toArray(positions,3*i);
    const uvs=materialIds?{materialIds,uvSlots:mesh.material.map(uvMap)}:{uv:uvMap(mesh.material)};
    return new TextEncoder().encode(quadMeshObj({positions,indices:Uint32Array.from(mesh.geometry.index.array),...uvs,reverse:det<0}));
  }

  canProjectCageTexture(source) {
    if(!source?.isMesh||source.isSkinnedMesh||source.isInstancedMesh||source.morphTargetInfluences?.length||
       !source.geometry.attributes.uv)return false;
    const materials=Array.isArray(source.material)?source.material:[source.material];
    if(!materials.every(m=>m?.isMaterial)||!materials.some(m=>m.map?.isTexture))return false;
    if(Array.isArray(source.material)){
      try{return !!projectMaterialIds(source);}catch{return false;}
    }
    return true;
  }

  canProjectCagePaint(source){
    if(!source?.isMesh||source.isSkinnedMesh||source.isInstancedMesh||source.morphTargetInfluences?.length)return false;
    const materials=Array.isArray(source.material)?source.material:[source.material];
    if(!materials.every(m=>m?.isMaterial&&!Object.values(m).some(v=>v?.isTexture)))return false;
    if(Array.isArray(source.material)){
      try{return !!projectMaterialIds(source);}catch{return false;}
    }
    return !!(source.material.vertexColors&&source.geometry.attributes.color||source.userData.scultaMask||regions.has(source.geometry));
  }

  captureQuadCageTexture(mesh,target){
    if(!this.canProjectCageTexture(mesh))throw Error('Select a static mesh with a UV-mapped material and valid material groups.');
    return this.captureQuadCageProjection(mesh,target,true);
  }

  captureQuadCagePaint(mesh,target){
    if(!this.canProjectCagePaint(mesh))throw Error('Select a static untextured mesh with paint, masks, face sets or grouped materials.');
    return this.captureQuadCageProjection(mesh,target,false);
  }

  captureQuadCageProjection(mesh,target,textured){
    const {geometry:g,material}=mesh,{position,uv,uv1,color}=g.attributes;
    const index=g.index,count=index?.count??position.count;
    if(position.count>9000||count>24000||target.positions.length>12000||target.indices.length>24000)
      throw Error('Use a smaller source mesh or a coarser quad cage for texture projection.');
    const materials=Array.isArray(material)?[...material]:[material];
    const colorsEnabled=materials.map(m=>m.vertexColors),hadVertexColors=colorsEnabled.some(Boolean);
    const materialIds=projectMaterialIds(mesh);
    if(color&&hadVertexColors&&(![3,4].includes(color.itemSize)||color.count!==position.count))
      throw Error('Cage projection needs RGB or RGBA vertex colors.');
    if(g.drawRange.start!==0||g.drawRange.count<count)throw Error('Apply the source draw range before transferring textures.');
    const listTextures=()=>materials.flatMap((m,slot)=>Object.entries(m).filter(([,texture])=>texture?.isTexture)
      .map(([key,texture])=>({slot,key,texture,channel:texture.channel})));
    const textures=listTextures();
    const validUv=attr=>attr?.itemSize===2&&attr.count===position.count;
    if(textured&&(!validUv(uv)||uv1&&!validUv(uv1)))throw Error('Cage texture projection needs matching UV coordinates.');
    for(const {texture} of textures){
      if(![0,1].includes(texture.channel)||texture.channel===1&&!uv1)
        throw Error('Cage texture projection supports texture channels UV0 and UV1 only.');
    }
    const version=a=>a?.isInterleavedBufferAttribute?a.data.version:a?.version;
    const pv=version(uv),pvAlt=version(uv1),uvArray=uv?.array,altArray=uv1?.array;
    const colorVersion=version(color),colorArray=color?.array;
    const mask=mesh.userData.scultaMask?.slice(),faceIds=regions.get(g)?.ids.slice();
    const source={positions:packedFloatData(position),indices:index?Uint32Array.from(index.array):
      Uint32Array.from({length:count},(_,i)=>i),uv:textured?packedFloatData(uv):undefined,uvAlt:textured&&uv1?packedFloatData(uv1):undefined,
      colors:hadVertexColors&&color?packedFloatData(color):undefined,mask,faceIds,materialIds};
    g.computeBoundingBox();
    const maxDistance=Math.max(...g.boundingBox.getSize(new THREE.Vector3()).toArray())*.075;
    const matches=(snapshot,live)=>snapshot?.length===live?.length&&(!snapshot||snapshot.every((value,i)=>value===live[i]));
    const materialsCurrent=()=>{
      try{return matches(materialIds,projectMaterialIds(mesh))&&materials.every((m,i)=>m===(Array.isArray(mesh.material)?mesh.material[i]:mesh.material)&&m.vertexColors===colorsEnabled[i]);}
      catch{return false;}
    };
    const stillCurrent=()=>matches(mask,mesh.userData.scultaMask)&&matches(faceIds,regions.get(g)?.ids)&&materialsCurrent()&&
      mesh.material===material&&g.attributes.uv===uv&&uv?.array===uvArray&&version(uv)===pv&&
      g.attributes.uv1===uv1&&uv1?.array===altArray&&version(uv1)===pvAlt&&
      g.attributes.color===color&&color?.array===colorArray&&version(color)===colorVersion&&
      listTextures().length===textures.length&&
      textures.every(({slot,key,texture,channel})=>materials[slot][key]===texture&&texture.channel===channel);
    return {payload:{source,target,maxDistance,paintOnly:!textured},stillCurrent};
  }

  makeProjectedQuadCage(source,data,textured){
    if(textured?(!this.canProjectCageTexture(source)||!data?.uv):!this.canProjectCagePaint(source))
      throw Error('The source attributes changed. Project again.');
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(data.positions,3));
    if(data.normals)geometry.setAttribute('normal',new THREE.BufferAttribute(data.normals,3));
    if(data.uv)geometry.setAttribute('uv',new THREE.BufferAttribute(data.uv,2));
    if(data.colors)geometry.setAttribute('color',new THREE.BufferAttribute(data.colors,data.colors.length/(data.positions.length/3)));
    if(data.uvAlt)geometry.setAttribute('uv1',new THREE.BufferAttribute(data.uvAlt,2));
    geometry.setIndex(new THREE.BufferAttribute(data.indices,1));
    if(Array.isArray(source.material))quadMaterialGroups(geometry,data.materialIds,source.material);
    if(!data.normals)geometry.computeVertexNormals();
    if(data.renderBounds){
      const {min,max,center,radius}=data.renderBounds;
      geometry.boundingBox=new THREE.Box3(new THREE.Vector3(...min),new THREE.Vector3(...max));
      geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(...center),radius);
    }
    const copy=new THREE.Mesh(geometry,copyRetopoMaterials(source.material));
    copy.userData.scultaQuadPanels=true;
    if(data.mask)copy.userData.scultaMask=data.mask;
    if(data.faceIds?.some(Boolean)){
      const ids=data.faceIds,previous=regions.get(source.geometry)?.selected;
      regions.set(geometry,{ids,selected:ids.includes(previous)?previous:ids.find(Boolean),hidden:new Set(),only:false});
    }
    const stem=(source.name||'Mesh').slice(0,76)+(textured?'-textured-quads':'-painted-quads');
    copy.name=stem;
    for(let i=2;this.modelRoot.getObjectByName(copy.name);i++)copy.name=stem+'-'+i;
    try{this.placeRetopoCopy(source,copy,!!data.renderBounds);}
    catch(error){disposeObject(copy);throw error;}
    return copy;
  }

  makePairedSurface(source,indices,faceIds,materialIds){
    if(!source?.isMesh||source.isSkinnedMesh||source.morphTargetInfluences?.length)
      throw Error('Adding paired UVs needs a static source without shape keys.');
    const original=source.geometry,count=original.attributes.position.count,sourceCount=original.index?.count??count;
    if(original.drawRange.start!==0||original.drawRange.count<sourceCount)
      throw Error('Apply the source draw range before reordering triangles.');
    if(!(indices instanceof Uint32Array)||indices.length!==sourceCount||indices.length%6||
       !indices.every(i=>i<count))throw Error('Pairing does not cover the original render triangles without crossing a surface seam.');
    const region=regions.get(original);
    if(Boolean(region)!==Boolean(faceIds)||faceIds&&(!(faceIds instanceof Uint8Array)||faceIds.length!==sourceCount/3))
      throw Error('Pairing does not cover the original face sets.');
    const materials=Array.isArray(source.material)?source.material:null;
    if(Boolean(materials)!==Boolean(materialIds)||materialIds&&(!(materialIds instanceof Uint8Array)||
      materialIds.length!==indices.length/3||materialIds.some((id,i)=>id>=materials.length||id!==materialIds[i^1])))
      throw Error('Pairing does not preserve the original material groups.');
    const geometry=original.clone();
    geometry.setIndex(new THREE.BufferAttribute(indices.slice(),1));
    if(materialIds)quadMaterialGroups(geometry,materialIds,materials);
    const copy=new THREE.Mesh(geometry,copyRetopoMaterials(source.material));
    const stem=(source.name||'Mesh').slice(0,80)+'-paired';
    copy.name=stem;
    for(let i=2;this.modelRoot.getObjectByName(copy.name);i++)copy.name=stem+'-'+i;
    copy.userData.scultaQuadPanels=true;
    if(region)regions.set(geometry,{ids:faceIds.slice(),selected:region.selected,hidden:new Set(),only:false});
    const mask=source.userData.scultaMask;
    if(mask?.length===count){copy.userData.scultaMask=mask.slice();this.updateSculptMaskDisplay(copy);}
    try{this.placeRetopoCopy(source,copy);}
    catch(error){disposeObject(copy);throw error;}
    return copy;
  }

  canExportSculptLayerShape(format='glb'){
    const source=this.selectedObject;
    if(!this.canCopyVisibleSculpt()||this.isCoarseLayerLevel(source)||!layersFor.has(source))return false;
    const materials=Array.isArray(source.material)?source.material:[source.material];
    if(materials.some(material=>!material?.isMaterial)||
       Array.isArray(source.material)&&!captureProjectMaterialGroups(source))return false;
    return format!=='fbx'||materials.every(material=>
      Object.values(material).every(value=>!value?.isTexture||(value.channel??0)===0));
  }

  async exportSculptLayerShape(format='glb',scope='active'){
    if(!['glb','fbx'].includes(format))throw Error('Sculpt shapes export as GLB or FBX.');
    if(!['active','all'].includes(scope))throw Error('Choose active layer or all sculpted layers.');
    if(!this.canExportSculptLayerShape())
      throw Error('Choose a sculpt layer at its authored level on a static mesh with complete material groups.');
    if(!this.canExportSculptLayerShape(format))
      throw Error('Use GLB for sculpt shapes with textures on UV1 or later.');
    const source=this.selectedObject,layerState=layersFor.get(source),all=scope==='all';
    const single=all?null:sculptLayerShape(layerState);
    const {base,targets}=all?sculptLayerTargetSet(layerState):{base:single.base,targets:[single]};
    const name=all?(source.name||'Sculpt')+' layers':single.name,count=targets.length;
    const g=source.geometry.clone();
    g.setAttribute('position',new THREE.BufferAttribute(base,3));
    g.computeVertexNormals();
    g.morphTargetsRelative=true;
    g.morphAttributes.position=targets.map(({name,delta})=>{
      const shape=new THREE.BufferAttribute(delta,3);shape.name=name;return shape;
    });
    const result=new THREE.Mesh(g,copyRetopoMaterials(source.material));
    result.name=(source.name||'Sculpt')+(all?'-shapes':'-shape');
    try{
      source.updateWorldMatrix(true,false);
      source.matrixWorld.decompose(result.position,result.quaternion,result.scale);
      result.updateMatrix();
      if(result.matrix.elements.some((x,i)=>!Number.isFinite(x)||Math.abs(x-source.matrixWorld.elements[i])>1e-5*Math.max(1,Math.abs(x)))||
         result.scale.toArray().some(x=>Math.abs(x)<1e-10))
        throw Error('Apply sheared or collapsed transforms before exporting a shape.');
      const times=Float32Array.from({length:count*2+1},(_,i)=>i/2);
      const weights=new Float32Array(times.length*count);
      for(let i=0;i<count;i++)weights[(i*2+1)*count+i]=1;
      const track=new THREE.NumberKeyframeTrack(result.uuid+'.morphTargetInfluences',times,weights);
      const clip=new THREE.AnimationClip(name+' preview',count,[track]);
      const bytes=format==='fbx'?binaryFbx(result,[clip]):new Uint8Array(await new GLTFExporter().register(sparseMorphs).parseAsync(result,{binary:true,animations:[clip]}));
      if(bytes.byteLength>25*1024*1024)throw Error('Shape preview exceeds the mobile export limit.');
      return {name,bytes,count};
    }finally{disposeObject(result);}
  }

  canCopyVisibleSculpt(){
    const source=this.selectedObject,g=source?.geometry;
    return !!(this.modelRoot&&this.sculptMode&&!this.sculptStroke&&!this.shapeDrag&&
      source?.isMesh&&!source.isSkinnedMesh&&!source.isInstancedMesh&&!source.morphTargetInfluences?.length&&
      g?.index&&g.attributes.position?.count&&(layersFor.has(source)||levelsFor.has(source)));
  }

  copyVisibleSculpt(){
    if(!this.canCopyVisibleSculpt())throw Error('Finish the stroke and select a static sculpt with layers or subdivision levels.');
    const source=this.selectedObject,g=source.geometry,geometry=g.clone();
    const copy=new THREE.Mesh(geometry,copyRetopoMaterials(source.material));
    const stem=(source.name||'Sculpt').slice(0,74)+'-sculpt-copy';
    copy.name=stem;
    for(let i=2;this.modelRoot.getObjectByName(copy.name);i++)copy.name=stem+'-'+i;
    const region=regions.get(g),mask=source.userData.scultaMask;
    if(region)regions.set(geometry,{ids:region.ids.slice(),selected:region.selected,hidden:new Set(),only:false});
    try{
      if(mask){copy.userData.scultaMask=mask.slice();this.updateSculptMaskDisplay(copy);}
      this.placeRetopoCopy(source,copy);
      this.insertLibraryMesh(copy);
    }catch(error){if(!copy.parent)disposeObject(copy);throw error;}
    return copy.name;
  }

  makeRetopoRestCopy(){
    const source=this.selectedObject,root=this.modelRoot;
    if(!source?.isSkinnedMesh||!root||this.componentMode!=='object'||this.sculptMode||this.retopo)
      throw Error('Select a rigged mesh in Object mode.');
    const position=source.geometry.attributes.position;
    if(!position?.count||position.count>100000)throw Error('Use a rigged mesh with up to 100,000 vertices.');
    const original=source.geometry,geometry=new THREE.BufferGeometry(),buffers={};
    if(original.index)geometry.setIndex(original.index.clone());
    for(const [name,attribute] of Object.entries(original.attributes)){
      if(name!=='skinIndex'&&name!=='skinWeight')geometry.setAttribute(name,attribute.clone(buffers));
    }
    for(const group of original.groups)geometry.addGroup(group.start,group.count,group.materialIndex);
    geometry.setDrawRange(original.drawRange.start,original.drawRange.count);
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    const copy=new THREE.Mesh(geometry,copyRetopoMaterials(source.material));
    copy.name=(source.name||'Character').slice(0,80)+'-rest-copy';
    if(this.riggedMeshes.has(source))copy.userData.scultaRetopoRigSource=this.animationObjectId(source,true);
    try{this.placeRetopoCopy(source,copy);this.insertLibraryMesh(copy);}
    catch(error){if(!copy.parent)disposeObject(copy);throw error;}
  }

  retopoRigSource(mesh){
    const link=mesh?.userData.scultaRetopoRigSource;
    if(typeof link!=='string'||!link)return null;
    const matches=[...this.riggedMeshes].filter(([source])=>source.parent&&this.animationObjectId(source)===link);
    return matches.length===1?matches[0]:null;
  }

  captureRetopoRig(mesh,geometry){
    const found=this.retopoRigSource(mesh);
    if(!found)throw Error('Make a rest-pose copy from a character with an editable rig first.');
    const [source,state]=found, rig=createRig(state.rig.bones);
    const original=source.geometry,{position,skinWeight,skinIndex}=original.attributes;
    if(!position?.count||position.count>90000||!skinWeight||!skinIndex||
       skinWeight.itemSize!==4||skinIndex.itemSize!==4||
       skinWeight.count!==position.count||skinIndex.count!==position.count)
      throw Error('Use a rigged source with valid skin attributes and up to 90,000 vertices.');
    const indexCount=original.index?.count??position.count;
    if(indexCount>90000)throw Error('Use a rigged source with up to 30,000 triangles.');
    const positions=rigPositions(position),indices=original.index?Uint32Array.from(original.index.array):
      Uint32Array.from({length:position.count},(_,i)=>i);
    const skinIndices=new Uint16Array(position.count*4),skinWeights=new Float32Array(skinIndices.length);
    const idForBone=new Map([...state.bones].map(([id,bone])=>[bone,id]));
    const follow=source.userData.scultaFollowers??[],total=rig.bones.length+follow.length;
    const order=source.skeleton.bones.map(bone=>{
      const extra=follow.findIndex(f=>f.id===(bone.userData.scultaBoneId??bone.name));
      return rig.boneIndexById.get(idForBone.get(bone))??(extra<0?undefined:rig.bones.length+extra);
    });
    for(let i=0;i<position.count;i++)for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k),id=order[skinIndex.getComponent(i,k)];
      if(weight>0&&!Number.isInteger(id))throw Error('A weighted joint has no matching editable bone.');
      skinIndices[4*i+k]=id??0;skinWeights[4*i+k]=weight;
    }
    const size=new THREE.Box3().setFromBufferAttribute(position).getSize(new THREE.Vector3());
    const target=rigPositions(geometry.attributes.position),normals=geometry.attributes.normal?rigPositions(geometry.attributes.normal):undefined;
    const maxDistance=Math.max(size.x,size.y,size.z)*.12;
    const payload={source:{positions,indices,skinIndices,skinWeights,boneCount:total},target,maxDistance,normals};
    const revision=attr=>attr?.version??attr?.data?.version;
    const snapshot=[position,skinIndex,skinWeight,original.index].map(attr=>[attr,revision(attr)]);
    const sourceRig=state.rig,keys=[...state.tracks],clips=this.importedClips.slice();
    const stillCurrent=()=>this.retopoRigSource(mesh)?.[0]===source&&this.riggedMeshes.get(source)===state&&
      source.geometry===original&&state.rig===sourceRig&&
      [original.attributes.position,original.attributes.skinIndex,original.attributes.skinWeight,original.index]
        .every((attr,i)=>attr===snapshot[i][0]&&revision(attr)===snapshot[i][1])&&
      state.tracks.size===keys.length&&keys.every(([id,track])=>state.tracks.get(id)===track)&&
      this.importedClips.length===clips.length&&clips.every((clip,i)=>clip===this.importedClips[i]);
    const tracks=new Map(keys.map(([id,track])=>[id,structuredClone(track)]));
    const finish=result=>{
      const {skinIndices:joints,skinWeights:weights}=result??{},count=geometry.attributes.position.count;
      if(!(joints instanceof Uint16Array)||!(weights instanceof Float32Array)||
        joints.length!==count*4||weights.length!==count*4||joints.some(id=>id>=total))
        throw Error('Invalid projected skin weights.');
      for(let i=0;i<weights.length;i+=4){
        const a=weights[i],b=weights[i+1],c=weights[i+2],d=weights[i+3];
        if(![a,b,c,d].every(w=>Number.isFinite(w)&&w>=0&&w<=1)||Math.abs(a+b+c+d-1)>.001)
          throw Error('Invalid projected skin weights.');
      }
      geometry.setAttribute('skinIndex',new THREE.BufferAttribute(joints,4));
      geometry.setAttribute('skinWeight',new THREE.BufferAttribute(weights,4));
      return skinned=>{
        if(follow.length) skinned.userData.scultaFollowers=structuredClone(follow);
        const copy=this.buildRigForMesh(skinned,rig,tracks,follow);
        const nodeIds=new Map(rig.bones.map(({id})=>[state.bones.get(id).uuid,copy.bones.get(id).uuid]));
        copy.retopoClips=retargetCageClips(clips,nodeIds);
        return copy;
      };
    };
    return {payload,stillCurrent,finish};
  }

  prepareRetopoRig(mesh,geometry){
    const {payload,finish}=this.captureRetopoRig(mesh,geometry);
    return finish(transferSkinWeights(payload.source,payload.target,payload.maxDistance,{normals:payload.normals}));
  }

  setRetopoClips(state,attach){
    const clips=state.retopoClips;
    if(!clips?.length)return;
    if(attach){
      this.importedMixer??=new THREE.AnimationMixer(this.modelRoot);
      this.importedClips=[...this.importedClips,...clips];
      if(!this.importedAction) this.importedClip=this.importedClips.length;
      return;
    }
    const selected=this.importedClips[this.importedClip],remove=new Set(clips);
    if(remove.has(selected)){this.importedAction?.stop();this.importedAction=null;}
    for(const clip of clips)this.importedMixer?.uncacheClip(clip);
    this.importedClips=this.importedClips.filter(clip=>!remove.has(clip));
    if(remove.has(selected)&&this.importedClips.length)this.bindImportedClip(0);
    else this.importedClip=selected?Math.max(0,this.importedClips.indexOf(selected)):this.importedClips.length;
  }

  insertLibraryMesh(mesh,prepareRig) {
    this.prepareEditableMeshesFor(mesh);
    const entry={kind:'insert',mesh,previous:this.selectedObject,hadEdits:this.hasEdits};
    this.modelRoot.add(mesh);
    try{if(prepareRig)entry.rig=prepareRig(mesh);}
    catch(error){mesh.removeFromParent();throw error;}
    if(entry.rig){this.riggedMeshes.set(mesh,entry.rig);this.scene.add(entry.rig.helper);this.setRetopoClips(entry.rig,true);}
    this.editHistory.push(entry);
    this.trimEditHistory();
    this.hasEdits=true;
    this.refreshRemeshSelection(mesh,false);
    if(entry.rig){this.applyAnimationPose(this.animationCurrentTime);this.onAnimationChange(this.describeAnimation());}
  }

  undoEdit(direction = 'undo') {
    const undo = direction === 'undo';
    this.editRedoHistory ??= [];
    const source = undo ? this.editHistory : this.editRedoHistory;
    const destination = undo ? this.editRedoHistory : this.editHistory;
    const last = source.at(-1);
    if(undo&&!canUndoEntry(this,last))return false;
    if(last && ['modifier','components','remesh'].includes(last.kind)&&faces.has(last.mesh||last.output)) throw Error('Undo would invalidate shape keys.');
    if (last && ['components','modifier'].includes(last.kind) && regions.has(last.mesh.geometry))
      throw Error('Clear face sets before undoing the topology edit.');
    if (last && ['components','modifier','remesh'].includes(last.kind) && levelsFor.has(last.mesh || last.output))
      throw Error('Undo subdivision levels before undoing this geometry edit.');
    if (!last) return false;
    const entry = last;
    if(entry.kind==='gap16-management')return undoManagedSceneEdit(this,entry,source,destination);
    if(entry.kind==='ai-motion'){const inverse=swapAiMotionHistory(this,entry);source.pop();destination.push(stamp(inverse,entry));this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);this.onAnimationChange(this.describeAnimation());this.onEditChange(this.describeEditState());return true;}
    if(entry.kind==='gap5-rig'){const inverse=swapRigDocHistory(this,entry);source.pop();destination.push(stamp(inverse,entry));this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);this.onAnimationChange(this.describeAnimation());this.onEditChange(this.describeEditState());return true;}
    if(entry.kind==='quality'){const inverse=swapQuality(this,entry);source.pop();destination.push(stamp(inverse,entry));this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);this.onEditChange(this.describeEditState());return true;}
    if(entry.kind==='ai-weight-brush'){const inverse=swapReviewedWeightHistory(this,entry);source.pop();destination.push(stamp(inverse,entry));this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);this.onEditChange(this.describeEditState());return true;}
    if(entry.kind==='ai-rig-key'||entry.kind==='ai-rig-pose'||entry.kind==='ai-rig-ik'){const inverse=swapReviewedRigHistory(this,entry);source.pop();destination.push(stamp(inverse,entry));this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);this.onAnimationChange(this.describeAnimation());this.onEditChange(this.describeEditState());return true;}
    if(entry.kind==='ai-batch')return undoBatch(this,entry,source,destination);
    if(entry.kind==='addon'||entry.kind==='addon-animation'||entry.kind==='addon-effects'){
      const inverse=entry.kind==='addon-effects'?swapAddonEffectsHistory(this,entry):entry.kind==='addon-animation'?swapAddonAnimationHistory(this,entry):swapAddonHistory(this,entry);source.pop();destination.push(stamp(inverse,entry));
      this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);
      this.onEditChange(this.describeEditState());return true;
    }
    if(entry.kind==='visibility'){
      if(this.modelRoot?.getObjectById(entry.mesh.id)!==entry.mesh)return false;
      const inverse={...entry,visible:entry.mesh.visible,hadEdits:this.hasEdits};
      source.pop();
      destination.push(stamp(inverse,entry));
      this.applyObjectVisibility(entry.mesh,entry.visible,
        Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length));
      return true;
    }
    if (entry.kind === 'insert') {
      if(undo&&entry.mesh.parent!==this.modelRoot) throw Error('Restore the inserted mesh hierarchy first.');
      source.pop();
      destination.push(entry);
      if(undo){
        entry.mesh.removeFromParent();
        if(entry.rig){this.riggedMeshes.delete(entry.mesh);entry.rig.helper.removeFromParent();this.setRetopoClips(entry.rig,false);}
      }else{
        this.modelRoot.add(entry.mesh);
        if(entry.rig){this.riggedMeshes.set(entry.mesh,entry.rig);this.scene.add(entry.rig.helper);this.setRetopoClips(entry.rig,true);}
      }
      this.hasEdits=undo?entry.hadEdits:true;
      this.refreshRemeshSelection(undo?entry.previous:entry.mesh,false);
      if(entry.rig){this.applyAnimationPose(this.animationCurrentTime);this.onAnimationChange(this.describeAnimation());}
      return true;
    }
    if (entry.kind === 'quick-motion') {
      source.pop();
      destination.push(entry);
      this.stopAnimation();
      this.installQuickMotion(entry, !undo);
      this.hasEdits = undo ? entry.hadEdits : true;
      this.setSelection(entry.object);
      this.onEditChange(this.describeEditState());
      return true;
    }
    if (entry.kind === 'swap') {
      source.pop();
      destination.push(entry);
      this.setSculptMode(false);
      this.installSwap(entry, !undo);
      this.hasEdits = undo ? entry.hadEdits : true;
      this.refreshRemeshSelection(undo ? entry.removed[0]?.mesh ?? entry.previous : entry.added[0], false);
      if (entry.tracks?.length) this.onAnimationChange(this.describeAnimation());
      return true;
    }
    if (entry.kind === 'surface') {
      if(entry.items.some(({mesh})=>this.modelRoot?.getObjectById(mesh.id)!==mesh)) throw Error('Restore the affected parts first.');
      source.pop();
      const inverse=this.swapSurfaces(entry.items,false);
      destination.push(stamp(inverse,entry));
      this.hasEdits=Boolean(entry.hadEdits||this.editHistory.length||this.sculptUndoHistory.length);
      this.onEditChange(this.describeEditState());
      return true;
    }
    if (entry.kind === 'remesh') {
      source.pop();
      destination.push(entry);
      if (undo) return this.restoreRemesh(entry);
      this.installRemesh(entry, true);
      return true;
    }
    const inverse = entry.kind === 'material' ? this.captureMaterialHistory(entry.mesh)
      : entry.kind === 'modifier' ? this.captureModifierHistory(entry.mesh)
      : this.captureEditHistory(entry.mesh,entry.kind);
    if (entry.kind === 'material') {
      entry.mesh.material = entry.wasArray ? entry.materials : entry.materials[0];
      for (const material of entry.materials) material?.needsUpdate && (material.needsUpdate = true);
      this.hasEdits = true;
    } else if (entry.kind === 'modifier') {
      this.detachSharedGeometry(entry.mesh);
      const geometry = entry.mesh.geometry;
      if (entry.mask) entry.mesh.userData.scultaMask = entry.mask;
      else delete entry.mesh.userData.scultaMask;
      this.replaceMeshBuffers(entry.mesh, entry.positions, entry.indices,entry.uv);
      this.baseMeshesByObject.set(entry.mesh.uuid, entry.base);
      this.modifierStacks.set(entry.mesh.uuid, entry.stack.map((item) => ({ ...item })));
      this.topologyByObject.set(entry.mesh.uuid, buildMeshTopology(geometry.getAttribute('position').array, geometry.index.array));
      this.refreshComponentOverlay(); this.selectionBox?.update();
    } else if (entry.kind === 'object') {
      this.commitPose(entry.mesh,()=>{
        entry.mesh.position.copy(entry.position);
        entry.mesh.quaternion.copy(entry.quaternion);
        entry.mesh.scale.copy(entry.scale);
      },false);
    } else {
      this.detachSharedGeometry(entry.mesh);
      const geometry = entry.mesh.geometry;
      if (entry.mask) entry.mesh.userData.scultaMask = entry.mask;
      else delete entry.mesh.userData.scultaMask;
      this.replaceMeshBuffers(entry.mesh, entry.positions, entry.indices,entry.uv);
      const topology = geometry.index
        ? buildMeshTopology(geometry.getAttribute('position').array, geometry.index.array)
        : null;
      if (topology) this.topologyByObject.set(entry.mesh.uuid, topology);
      if (this.selectedObject === entry.mesh && entry.selection) {
        this.componentMode = entry.componentMode || this.componentMode;
        this.componentSelections = {
          vertex: new Set(entry.selection.vertex || []),
          edge: new Set(entry.selection.edge || []),
          face: new Set(entry.selection.face || [])
        };
      }
      this.refreshComponentOverlay();
      this.selectionBox?.update();
    }
    source.pop();
    destination.push(stamp(inverse,entry));
    this.hasEdits = Boolean(entry.hadEdits || this.editHistory.length || this.sculptUndoHistory.length);
    this.onEditChange(this.describeEditState());
    return true;
  }

  riggableMesh() {
    requireBaked(this.selectedObject);
    if (regions.has(this.selectedObject?.geometry)) throw Error('Clear face sets before adding modifiers or a rig.');
    if (levelsFor.has(this.selectedObject)) throw Error('Export the active level as GLB and import a copy before changing topology or rigging.');
    const mesh = this.selectedObject;
    if (!mesh?.isMesh || this.componentMode !== 'object') throw new Error('Select a mesh in Object mode before creating a rig.');
    if (mesh.isSkinnedMesh || this.riggedMeshes.has(mesh)) throw new Error('This mesh already has a rig.');
    if(this.modifierStacks?.get(mesh.uuid)?.length) throw Error('Apply or remove modifiers before rigging.');
    return mesh;
  }

  previewHumanoidRig(pose) {
    const mesh = this.riggableMesh();
    return { mesh, session: startRigSession(rigPositions(mesh.geometry.getAttribute('position')), pose) };
  }

  buildRigForMesh(skinned,rig,tracks=new Map(),follow=skinned.userData.scultaFollowers??[]){
    const boneObjects = new Map();
    for (const definition of rig.bones) {
      const bone = new THREE.Bone();
      bone.name = definition.name;
      bone.userData.scultaBoneId = definition.id;
      bone.position.fromArray(definition.restTransform.position);
      bone.quaternion.fromArray(definition.restTransform.quaternion);
      bone.scale.fromArray(definition.restTransform.scale);
      const parentBone = definition.parentId ? boneObjects.get(definition.parentId) : null;
      (parentBone || skinned).add(bone);
      boneObjects.set(definition.id, bone);
    }
    const helpers=new Map(follow.map(({id,parent,rest})=>{
      const bone=new THREE.Bone();
      bone.name=bone.userData.scultaBoneId=id;bone.userData.scultaFollower=true;
      bone.position.fromArray(rest);boneObjects.get(parent).add(bone);
      return [id,bone];
    }));
    for(const {id,carries=[]} of follow) for(const child of carries) helpers.get(id).add(helpers.get(child)??boneObjects.get(child));
    skinned.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton([...rig.bones.map((bone) => boneObjects.get(bone.id)),...helpers.values()]);
    skinned.bind(skeleton);
    skinned.normalizeSkinWeights();
    skinned.updateMatrixWorld(true);
    const helper = new THREE.SkeletonHelper(skinned);
    helper.material.depthTest = false;
    helper.renderOrder = 30;
    return {rig,bones:boneObjects,skeleton,helper,tracks,activeBoneId:rig.rootId,followers:bindFollowers(skinned)};
  }

  createAutoRig(boneCount = 3,kind='chain',draft=null,prepared=null) {
    const mesh = this.riggableMesh();
    let custom=prepared;
    if (draft) {
      const positions = rigPositions(mesh.geometry.getAttribute('position'));
      if (kind !== 'human' || draft.mesh !== mesh || positions.length !== draft.session.positions.length
          || positions.some((value, index) => value !== draft.session.positions[index])) {
        throw new Error('The mesh changed. Preview the skeleton again before binding.');
      }
      custom = bindSkeleton({ ...draft.session });
    }
    this.paint?.close();
    this.retopo?.close();
    if(this.sculptMode) this.setSculptMode(false);
    let sharedGeometry=false;
    this.modelRoot.traverse(other=>{ if(other!==mesh && other.geometry===mesh.geometry) sharedGeometry=true; });
    const geometry=sharedGeometry?mesh.geometry.clone():mesh.geometry;
    const position = geometry?.getAttribute('position');
    if (!position) throw new Error('The selected mesh has no vertex positions.');
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    if (!bounds) throw new Error('Could not calculate mesh bounds.');
    const fitted=custom ? null : baseBinding(mesh,kind);
    const rig = custom?.rig ?? fitted?.rig ?? (kind==='chain'?createVerticalRig(bounds.min.y, bounds.max.y, boneCount):template(kind,bounds));
    const influences = custom?.influences ?? normalizeSkinWeights(
      fitted?.weights ?? (kind==='chain'?buildVerticalSkinInfluences(position.array, rig):autoWeights(position,rig)), rig);

    const skinIndices = new Uint16Array(position.count * 4);
    const skinWeights = new Float32Array(position.count * 4);
    influences.forEach((influence, vertexIndex) => {
      for (let slot = 0; slot < 4; slot += 1) {
        skinIndices[vertexIndex * 4 + slot] = influence.boneIndices[slot];
        skinWeights[vertexIndex * 4 + slot] = influence.weights[slot];
      }
    });
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    const parent = mesh.parent;
    if (!parent) throw new Error('The selected mesh is not attached to the scene.');
    const skinned = new THREE.SkinnedMesh(geometry, mesh.material);
    if(organization.has(mesh)) organization.set(skinned,organization.get(mesh));
    skinned.name = mesh.name;
    skinned.position.copy(mesh.position);
    skinned.quaternion.copy(mesh.quaternion);
    skinned.scale.copy(mesh.scale);
    skinned.userData = { ...mesh.userData };
    if(mesh.userData.scultaMask) Object.defineProperty(skinned.userData,'scultaMask',{
      value:mesh.userData.scultaMask.slice(),writable:true,configurable:true
    });
    this.animationObjectId(skinned, true);
    skinned.visible = mesh.visible;
    skinned.castShadow = mesh.castShadow;
    skinned.receiveShadow = mesh.receiveShadow;
    skinned.renderOrder = mesh.renderOrder;
    parent.add(skinned);
    parent.remove(mesh);
    const oldOverlay=maskPreviews.get(mesh)?.overlay;
    if(oldOverlay) {
      oldOverlay.removeFromParent();
      oldOverlay.geometry.dispose();
      oldOverlay.material.dispose();
      maskPreviews.delete(mesh);
    }
    for(const child of [...mesh.children]) if(!child.userData.componentOverlay||isFabric(child)) skinned.add(child);
    if(faces.has(mesh)) {
      faces.set(skinned,faces.get(mesh));
      skinned.morphTargetDictionary={...mesh.morphTargetDictionary};
      skinned.morphTargetInfluences=mesh.morphTargetInfluences.slice();
    }
    if(cages.has(mesh)) cages.set(skinned,cages.get(mesh));
    this.discardRedo();
    this.editHistory=this.editHistory.filter(entry=>{
      if(entry.output===mesh) return false;
      if(entry.mesh!==mesh) return true;
      if(!['material','object','visibility'].includes(entry.kind)) return false;
      entry.mesh=skinned;
      entry.hadEdits=true;
      return true;
    });
    this.sculptUndoHistory=this.sculptUndoHistory.filter(entry=>entry.mesh!==mesh);
    this.sculptRedoHistory=this.sculptRedoHistory.filter(entry=>entry.mesh!==mesh);

    const rigState=this.buildRigForMesh(skinned,rig);
    rebindOutfit(skinned);
    this.scene.add(rigState.helper);
    this.riggedMeshes.set(skinned, rigState);
    this.hasEdits=true;
    this.sceneItems=collectSceneItems(this.modelRoot);
    this.onSceneChange(this.sceneItems);
    this.selectedObject = skinned;
    this.onEditChange(this.describeEditState());
    this.refreshSelectionBox();
    this.onSelectionChange({
      id: skinned.uuid, name: skinned.name || 'Skinned Mesh', type: 'Skinned Mesh',
      mode: this.componentMode, componentCount: 1
    });
    this.onAnimationChange(this.describeAnimation());
    return this.describeRig();
  }

  describeRig() {
    const state = this.riggedMeshes.get(this.selectedObject);
    if (!state) return { isRigged: false, bones: [], activeBoneId: null };
    return {
      isRigged: true,
      bones: state.rig.bones.map((bone) => ({ id: bone.id, name: bone.name, parentId: bone.parentId })),
      activeBoneId: state.activeBoneId
    };
  }

  setActiveRigBone(boneId) {
    const state = this.riggedMeshes.get(this.selectedObject);
    if (!state || !state.bones.has(boneId)) throw new Error('Choose a bone from the selected mesh rig.');
    state.activeBoneId = boneId;
    return this.describeRig();
  }

  setActiveRigBoneRotation(degrees) {
    this.weights?.close();
    const state = this.riggedMeshes.get(this.selectedObject);
    if (!state) throw new Error('Auto-rig a mesh before editing a bone.');
    if (!Array.isArray(degrees) || degrees.length !== 3 || degrees.some((value) => !Number.isFinite(Number(value)))) {
      throw new TypeError('Bone rotation requires three finite angles.');
    }
    const bone = state.bones.get(state.activeBoneId);
    bone.quaternion.setFromEuler(new THREE.Euler(...degrees.map((value) => THREE.MathUtils.degToRad(THREE.MathUtils.clamp(Number(value),-(bone.userData.limit??180),bone.userData.limit??180))), 'XYZ'));
    this.updateRigPose(this.selectedObject,state);
    this.hasEdits=true;
    return true;
  }

  updateRigPose(mesh,state) {
    driveVolume(mesh,state);
    driveFollowers(state.followers);
    // Hair settles once the hand pauses, because it has to find its way over the shoulders.
    if(state.springs){clearTimeout(state.settling);state.settling=setTimeout(()=>{if(this.riggedMeshes.get(mesh)!==state||this.animationPlaying) return;settleSprings(mesh,state);mesh.updateMatrixWorld(true);state.skeleton.update();},150);}
    mesh.updateMatrixWorld(true);
    state.skeleton.update();
    state.helper?.updateMatrixWorld(true);
    mesh.computeBoundingSphere();
    this.selectionBox?.update();
  }

  finishWeightPaint() {
    if (this.weights?.drawing) throw Error('Finish the weight stroke first.');
    this.weights?.close();
  }

  setRigBoneKeyframe(time = this.animationCurrentTime) {
    this.finishWeightPaint();
    const state = this.riggedMeshes.get(this.selectedObject);
    if (!state) throw new Error('Auto-rig a mesh before keyframing a bone.');
    const bone = state.bones.get(state.activeBoneId);
    const track = upsertKeyframe(
      state.tracks.get(state.activeBoneId) || createAnimationTrack(state.activeBoneId),
      { time: Number(time), transform: {
        position: bone.position.toArray(), quaternion: bone.quaternion.toArray(), scale: bone.scale.toArray()
      } }
    );
    state.tracks.set(state.activeBoneId, track);
    this.animationCurrentTime = Number(time);
    this.onAnimationChange(this.describeAnimation());
    return track;
  }

  animationObjectId(object, create = false) {
    if (!object) return null;
    object.userData ||= {};
    if (!object.userData.scultaAnimationId && create) {
      object.userData.scultaAnimationId = `sculta-${object.uuid}`;
    }
    return object.userData.scultaAnimationId || null;
  }

  animationTrackForSelection() {
    const object = this.selectedObject;
    const id = this.animationObjectId(object, true);
    return id ? this.animationTracks.get(id) || createAnimationTrack(id) : null;
  }

  exportAnimationState() {
    const rigs = [...this.riggedMeshes.entries()].map(([mesh, state]) => ({
      meshObjectId: this.animationObjectId(mesh, true),
      bones: state.rig.bones.map((bone) => ({
        id: bone.id, name: bone.name, parentId: bone.parentId,
        restTransform: structuredClone(bone.restTransform)
      })),
      tracks: [...state.tracks.values()].map((track) => structuredClone(track)),
      ...(state.events?.length?{events:validateMotionEvents(state.events,3600)}:{})
    }));
    return {
      tracks: [...this.animationTracks.values()].map((track) => structuredClone(track)),
      rigs,
      currentTime: this.animationCurrentTime
    };
  }

  prepareAnimationState(tracks = [], currentTime = 0, rigs = []) {
    if (!Array.isArray(tracks) || !Array.isArray(rigs)) throw new TypeError('Animation tracks and rigs must be arrays.');
    const available = new Map();
    this.modelRoot?.traverse((object) => {
      const id = this.animationObjectId(object, false);
      if (id && available.has(id)) throw Error('Duplicate animation target in project.');
      if (id) available.set(id, object);
    });
    const restored = new Map();
    for (const input of tracks) {
      const track = createAnimationTrack(input?.objectId, input?.keyframes ?? [],input?.step);
      if (!available.has(track.objectId)) throw Error('Missing animation target in project.');
      restored.set(track.objectId, track);
    }
    this.animationTracks = restored;
    for (const input of rigs) {
      const mesh = available.get(input?.meshObjectId);
      if (!mesh?.isSkinnedMesh || !mesh.skeleton?.bones?.length) throw Error('Missing rig mesh in project.');
      const rig = createRig(input.bones);
      const boneObjects = new Map();
      const byId = new Map(mesh.skeleton.bones.map((bone) => [bone.userData?.scultaBoneId, bone]).filter(([id]) => id));
      const byName = new Map(mesh.skeleton.bones.map((bone) => [bone.name, bone]));
      for (const definition of rig.bones) {
        let bone = byId.get(definition.id);
        if (!bone) {
          bone = byName.get(definition.name);
          if (bone) {
            bone.userData ||= {};
            bone.userData.scultaBoneId = definition.id;
          }
        }
        if (!bone) throw new Error(`Could not reconnect saved bone "${definition.name}" to the imported skeleton.`);
        boneObjects.set(definition.id, bone);
      }
      if (new Set(boneObjects.values()).size !== rig.bones.length) throw Error('Ambiguous rig bone links.');
      if(mesh.userData.scultaVolume&&!boneObjects.has(mesh.userData.scultaVolume.id))
        throw Error('Missing corrective joint.');
      if(mesh.userData.scultaVolumes?.some(c=>!boneObjects.has(c.id)))throw Error('Missing corrective joint.');
      const boneTracks = validateRigAnimationTracks(rig, input.tracks ?? []);
      const helper = new THREE.SkeletonHelper(mesh);
      helper.visible=visibleInScene(mesh);
      helper.material.depthTest = false;
      helper.renderOrder = 30;

      this.riggedMeshes.set(mesh, {
        rig, bones: boneObjects, skeleton: mesh.skeleton, helper,
        tracks: new Map(boneTracks.map((track) => [track.objectId, track])),
        events: validateMotionEvents(input.events??[],3600),
        activeBoneId: rig.rootId, followers: bindFollowers(mesh), springs: bindSprings(mesh)
      });
    }
    const duration = animationDuration(this.allAnimationTracks());
    const requestedTime = Number(currentTime);
    if (!Number.isFinite(requestedTime) || requestedTime < 0) throw new RangeError('Animation playhead must be a finite non-negative number.');
    this.animationCurrentTime = Math.min(requestedTime, Math.max(duration, 30));
    this.animationPlaying = false;
    this.applyAnimationPose(this.animationCurrentTime);
  }

  addSequenceClip(clip) {
    if(!isSequenceClip(clip)||!this.modelRoot) throw Error('Build or open a scene first.');
    this.importedMixer??=new THREE.AnimationMixer(this.modelRoot);
    this.importedClips=[...this.importedClips,clip];
    this.selectImportedClip(this.importedClips.length-1);
    this.hasEdits=true;
  }

  // Keys stay paused while a baked clip is selected, so a new key bake has to let go of it.
  releaseBakedClip() {
    const clip=this.importedAction?.getClip();
    if(!isSequenceClip(clip)) return '';
    this.selectImportedClip(this.importedClips.length);
    return clip.name;
  }

  bindImportedClip(index) {
    // One past the last clip means none: authored keys alone, also after a reopen.
    if (index === this.importedClips.length) {
      this.importedAction?.stop();
      this.importedAction = null;
      this.importedClip = index;
      return;
    }
    const clip = this.importedClips[index];
    if (!Number.isInteger(index) || !clip) throw Error('Choose an available animation clip.');
    // Restore properties animated only by the previous clip before switching.
    this.importedAction?.stop();
    this.importedClip = index;
    this.importedAction = this.importedMixer.clipAction(clip).setLoop(THREE.LoopOnce, 1);
    this.importedAction.clampWhenFinished = true;
    this.importedAction.reset().play();
    this.importedMixer.setTime(0);
  }

  selectImportedClip(index) {
    this.finishWeightPaint();
    this.bindImportedClip(index);
    this.animationPlaying = false;
    this.seekAnimation(0);
  }

  allAnimationTracks() {
    const facial=[];
    const duration = this.importedAction?.getClip().duration;
    if (duration > 0) facial.push({ keyframes: [{time:0}, {time:duration}] });
    if(isSequenceClip(this.importedAction?.getClip())) return facial;
    this.modelRoot?.traverse(m=>{ if(facialClip(m)) facial.push(facialClip(m)); });
    return [
      ...facial,
      ...this.animationTracks.values(),
      ...[...this.riggedMeshes.values()].flatMap((state) => [...state.tracks.values()])
    ];
  }

  describeAnimation() {
    const tracks = this.allAnimationTracks();
    const rigState = this.riggedMeshes.get(this.selectedObject);
    const selectedBoneTrack = rigState?.tracks.get(rigState.activeBoneId);
    return {
      playing: this.animationPlaying,
      clothPreparing: !!this.clothPreparing,
      clothProgress: this.clothProgress??0,
      currentTime: this.animationCurrentTime,
      duration: animationDuration(tracks),
      keyframeCount: tracks.reduce((count, track) => count + track.keyframes.length, 0),
      selectedKeyframeCount: facialClip(this.selectedObject)?.keyframes.length || selectedBoneTrack?.keyframes.length || this.animationTrackForSelection()?.keyframes.length || 0,
      canPlay: tracks.some((track) => track.keyframes.length >= 2)
    };
  }

  setAnimationKeyframe(time = this.animationCurrentTime) {
    const object = this.selectedObject;
    if (!object || this.componentMode !== 'object') throw new Error('Select an object in Object mode before adding a keyframe.');
    const transform = {
      position: object.position.toArray(),
      quaternion: object.quaternion.toArray(),
      scale: object.scale.toArray()
    };
    const track = upsertKeyframe(this.animationTrackForSelection(), { time: Number(time), transform });
    this.animationTracks.set(track.objectId, track);
    this.animationCurrentTime = Number(time);
    this.onAnimationChange(this.describeAnimation());
    return track;
  }

  seekAnimation(time) {
    this.weights?.close();
    const duration = animationDuration(this.allAnimationTracks());
    const nextTime = Math.max(0, Math.min(Number(time), animationTimelineEnd(duration)));
    if (!Number.isFinite(nextTime)) throw new TypeError('Timeline time must be a finite number.');
    this.animationCurrentTime = nextTime;
    this.applyAnimationPose(nextTime);
    if(this.hasWardrobe) playCloth(this,false);
    this.onAnimationChange(this.describeAnimation());
    return nextTime;
  }

  applyAnimationPose(time) {
    if (this.importedMixer) {
      this.importedAction?.reset().play();
      this.importedMixer.setTime(time);
      if(isSequenceClip(this.importedAction?.getClip())){
        this.modelRoot?.updateMatrixWorld(true);
        this.selectionBox?.update();
        return;
      }
    }
    this.modelRoot?.traverse(m=>{
      // A skinned mesh keeps the bounds of the first pose it was asked in, so one that walks away would be culled.
      if(m.isSkinnedMesh){m.frustumCulled=false;m.boundingSphere=null;if(!this.animationPlaying) m.boundingBox=null;}
      const values=sampleFace(facialClip(m),time);
      if(values) {
        m.morphTargetInfluences=values;
        syncOriginalFaceDetails(m,faces.get(m)?.performance);
      }
    });
    const byId = new Map(); // one walk for all tracks: a kept film has hundreds
    if (this.animationTracks.size) this.modelRoot?.traverse((o) => { const id = this.animationObjectId(o, false); if (id) byId.set(id, o); });
    this.unseen = [];
    for (const [id, track] of this.animationTracks) {
      const object = byId.get(id);
      if (!object) continue;
      // Object edits and project restores replace tracks. Do not retain obsolete snapshots.
      let sample = this.objectSamplers.get(track);
      if (!sample) {
        sample = compileAnimationTrack(track);
        this.objectSamplers.set(track, sample);
      }
      const pose = sample(time);
      if (!pose) continue;
      object.position.fromArray(pose.position);
      object.quaternion.fromArray(pose.quaternion);
      object.scale.fromArray(pose.scale);
      if (track.step && object.scale.x < 1e-4) this.unseen.push(object);
      object.updateMatrixWorld(true);
    }
    for (const [mesh,state] of this.riggedMeshes) {
      this.poseRig(mesh,state,time);
      if(state.springs) playSprings(mesh,state,t=>this.poseRig(mesh,state,t),this.springTime(state),time);
      this.modelRoot?.updateMatrixWorld(true);
      state.skeleton.update();
      state.helper?.updateMatrixWorld(true);
    }
    this.selectionBox?.update();
  }

  // The length of the clip loose parts are worked out for, or nothing without keys.
  springTime(state) {
    return [...state.tracks.values()].some(t=>t.keyframes.length>1)?animationDuration(this.allAnimationTracks()):0;
  }

  poseRig(mesh,state,time) {
    const pose = sampleRigPose(state.rig, [...state.tracks.values()], time);
    for (const item of pose) {
      if(!state.tracks.get(item.boneId)?.keyframes.length) continue;
      const bone = state.bones.get(item.boneId);
      bone.position.fromArray(item.transform.position);
      bone.quaternion.fromArray(item.transform.quaternion);
      if(Number.isFinite(bone.userData.limit)) {
        const max=THREE.MathUtils.degToRad(bone.userData.limit);
        const e=bone.rotation;
        e.set(...[e.x,e.y,e.z].map(v=>THREE.MathUtils.clamp(v,-max,max)));
      }
      bone.scale.fromArray(item.transform.scale);
    }
    driveVolume(mesh,state);
    driveFollowers(state.followers);
  }

  playAnimation(loop = true) {
    this.cancelCinematicCloth?.();
    this.weights?.close();
    const duration = animationDuration(this.allAnimationTracks());
    if (duration <= 0 || !this.describeAnimation().canPlay) throw new Error('Add at least two keyframes on an object before playing.');
    this.animationLoop = Boolean(loop);
    this.animationPlaying = true;
    this.animationStartedAt = performance.now() - this.animationCurrentTime * 1000;
    this.onAnimationChange(this.describeAnimation());
  }

  stopAnimation() {
    cancelClothPreparation(this);this.clothPreparing=false;this.clothProgress=0;
    this.animationPlaying = false;
    this.onAnimationChange(this.describeAnimation());
    return this.animationCurrentTime;
  }

  updateAnimationPlayback(now) {
    if (!this.animationPlaying) return;
    const duration = animationDuration(this.allAnimationTracks());
    let time = Math.max(0, (now - this.animationStartedAt) / 1000);
    if (time >= duration) {
      if (this.animationLoop && duration > 0) {
        time %= duration;
        this.animationStartedAt = now - time * 1000;
      } else {
        time = duration;
        this.animationPlaying = false;
      }
    }
    this.animationCurrentTime = time;
    if(!this.animationPlaying || !this.animationLod || this.animationLod.due(this)) this.applyAnimationPose(time);
    this.onAnimationChange(this.describeAnimation());
  }

  exportFbxBytes() {
    if(this.fileScenePage)throw Error('Archive page only. Commit and restore the full archive before exporting.');
    this.finishWeightPaint();
    const report=preflight(this,'fbx');
    if(report.errors.length) throw Error(report.errors.join(' '));
    if (!this.modelRoot) throw new Error('Build or import a model before exporting FBX.');
    this.modelRoot.updateMatrixWorld(true);
    const meshes = [];
    const worldPosition = new THREE.Vector3();
    const worldQuaternion = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    const worldEuler = new THREE.Euler();
    this.modelRoot.traverseVisible((object) => {
      if (object.userData.componentOverlay && !isFabric(object) || !object.isMesh || !object.geometry?.getAttribute('position')) return;
      const geometry = object.geometry;
      const position = geometry.getAttribute('position');
      const index = geometry.index?.array || Array.from({ length: position.count }, (_, i) => i);
      if (index.length % 3 !== 0) throw new Error(`Mesh "${object.name || 'Mesh'}" is not triangulated and cannot be exported to FBX yet.`);
      object.matrixWorld.decompose(worldPosition, worldQuaternion, worldScale);
      // FBX applies X, then Y, then Z, which Three.js calls ZYX.
      worldEuler.setFromQuaternion(worldQuaternion, 'ZYX');
      const sourceMaterial = (Array.isArray(object.material) ? object.material[0] : object.material);
      const color = sourceMaterial?.color?.toArray?.() || [0.8, 0.8, 0.8];
      meshes.push({
        name: object.name || `Mesh_${meshes.length + 1}`,
        uv:geometry.attributes.uv&&plainValues(geometry.attributes.uv,2),
        positions: plainValues(position,3),
        indices: Array.from(index),
        translation: worldPosition.toArray(),
        rotation: [worldEuler.x, worldEuler.y, worldEuler.z].map((value) => THREE.MathUtils.radToDeg(value)),
        scale: worldScale.toArray(),
        material: {
          name: sourceMaterial?.name || 'Material',
          color,
          opacity: sourceMaterial?.opacity ?? 1,
          metallic: sourceMaterial?.metalness ?? 0,
          roughness: sourceMaterial?.roughness ?? 0.7
        }
      });
    });
    const text = exportAsciiFbx(meshes, { name: 'ScultaScene' });
    const output=new TextEncoder().encode(text);
    verifyBytes(output,'fbx');
    return output;
  }

  // Bodies whose expressions can play in Roblox.
  facesForBones() {
    const list=[];
    this.modelRoot?.traverse(m=>{if(canMoveOnBones(m)) list.push(m);});
    return list;
  }
  // Runs `write` with every rig in its rest pose. A file for Roblox must not rest in the middle of a gesture.
  async atRest(write) {
    const kept=[],playing=this.animationPlaying;
    this.animationPlaying=false;
    for(const [mesh,state] of this.riggedMeshes){
      for(const bone of mesh.skeleton.bones) kept.push([bone,bone.position.clone(),bone.quaternion.clone(),bone.scale.clone()]);
      for(const {id,restTransform:{position,quaternion,scale}} of state.rig.bones){
        const bone=state.bones.get(id);
        bone.position.fromArray(position);bone.quaternion.fromArray(quaternion);bone.scale.fromArray(scale);
      }
      driveFollowers(state.followers);
      for(const {bones} of state.springs?.chains??[]) for(const bone of bones) bone.quaternion.identity();
    }
    this.modelRoot.updateMatrixWorld(true);
    try { return await write(); } finally {
      for(const [bone,position,quaternion,scale] of kept){bone.position.copy(position);bone.quaternion.copy(quaternion);bone.scale.copy(scale);}
      this.modelRoot?.updateMatrixWorld(true);
      this.animationPlaying=playing;
    }
  }
  // Runs `write` with the expressions of these clips on bones, then puts the shape keys back.
  async withFaceBones(animations, write) {
    const root=this.modelRoot;
    for(const body of this.facesForBones()) await prepareHuman(body.userData.scultaRecipe.spec);
    if(root!==this.modelRoot) throw Error('Scene changed. Retry export.');
    const face=faceToBones(root,animations);
    try { return await write(face.clips); } finally { face.restore(); }
  }

  exportEditedGlb(options={}) {
    if(this.fileScenePage)return Promise.reject(Error('Archive page only. Commit and restore the full archive before exporting.'));
    // Export temporarily removes overlays. Keep concurrent saves from sharing that window.
    const root=this.modelRoot;
    const task=(this.exportQueue ?? Promise.resolve()).then(() => {
      if(root!==this.modelRoot) throw Error('Scene changed. Retry export.');
      if(!options.studio) return this.encodeGlb(options);
      if(!options.faceBones) return this.atRest(()=>this.encodeGlb(options));
      const {animations,errors}=preflight(this,'roblox',options.selected);
      if(errors.length) throw Error(errors.join(' '));
      return this.atRest(()=>this.withFaceBones(animations,clips=>this.encodeGlb({...options,clips})));
    });
    this.exportQueue=task.then(()=>{},()=>{});
    return task;
  }

  captureStripDraft() { return captureStripDraft(THREE,this.stripDraft); }

  async encodeGlb({ project = false, studio=false, selected='', stripSources=[], clips=null } = {}) {
    this.finishWeightPaint();
    const report=project?null:preflight(this,studio?'roblox':'glb',selected);
    if(report?.errors.length) throw Error(report.errors.join(' '));
    if(clips) report.animations=clips;
    if (!this.modelRoot) throw new Error('Build a model before exporting.');
    this.modelRoot.updateMatrixWorld(true);
    // Viewport-only overlays (including sculpt masks) must never become model geometry.
    const overlays = [];
    this.modelRoot.traverse((object) => {
      const state=outfit(object);
      if(project&&state) this.projectOutfits.set(object,state);
      if (object.userData.componentOverlay && object.parent && (project||!isFabric(object))) overlays.push({ object, parent: object.parent });
    });
    const skinCopies=[];
    this.savingWardrobe=true;
    for (const { object, parent } of overlays) parent.remove(object);
    let restoreOutfits=null,cloth=null;
    try {
      if(!project&&!studio){cloth=exportCloth(this,report.animations);report.animations=cloth.clips;}
      restoreOutfits=project?null:skinOutfits(this.modelRoot,cloth?.skip);
      // Project IDs must exist even when the Scene management panel has never opened.
      if(project)sceneGraphFromObjects(this.modelRoot,{stateFor:o=>organization.get(o),historyBytes:0});
      const result = await new Promise((resolve, reject) => {
        const exporter = project ? this.projectExporter : this.fileExporter;
        if(!project)this.modelRoot.traverseVisible(mesh=>{
          if(!mesh.isSkinnedMesh)return;
          const copy=splitSkinForGlb(mesh);
          if(!copy)return;
          skinCopies.push({mesh,copy,original:mesh.geometry});
          mesh.geometry=copy;
        });
        let root=this.modelRoot;
        const animations=project?[...this.importedClips,...stripSources]:report.animations.filter(a=>!studio||!selected||a.name===selected);
        // Flatten an identity loader wrapper only if no animation binds to it.
        // Otherwise the wrapper must be an actual GLB node, even at its rest pose.
        if(root.isGroup && root.visible && root.matrix.equals(new THREE.Matrix4()) &&
           !root.userData.scultaAnimationId&&!animations.some(clip=>clip.tracks.some(track=>{
             const binding=THREE.PropertyBinding.parseTrackName(track.name);
             return THREE.PropertyBinding.findNode(root,binding.nodeName)===root;
           }))) {
          const scene=new THREE.Scene();
          scene.children=root.children.slice();
          scene.name=root.name;
          scene.userData=root.userData;
          root=scene;
        }
        exporter.parse(root, resolve, reject, {binary:true,onlyVisible:!project,trs:true,animations});
      });
      if (!(result instanceof ArrayBuffer)) throw new Error('The edited GLB export did not produce binary data.');
      const bytes=new Uint8Array(result);
      if(project&&stripSources.length) {
        const doc=verifyBytes(bytes,'glb');
        const snapshots=doc.animations?.slice(this.importedClips.length);
        if(snapshots?.length!==stripSources.length||
           snapshots.some((clip,i)=>clip.name!==stripSources[i].name||clip.channels.length!==stripSources[i].tracks.length))
          throw Error('A strip target is missing from the scene. Remove the affected strip and save again.');
      }
      if(!project) {
        const doc=verifyBytes(bytes,'glb');
        const expected=report.animations.filter(a=>!studio||!selected||a.name===selected);
        // GLTFExporter merges one mesh's per-shape weight tracks into a
        // single weights channel (bend shapes use one track per shape).
        const channels=clip=>new Set(clip.tracks.map(t=>{const b=THREE.PropertyBinding.parseTrackName(t.name);
          return b.propertyName==='morphTargetInfluences'?`${b.nodeName}.weights`:t.name;})).size;
        if((doc.animations?.length||0)!==expected.length ||
           expected.some((clip,i)=>channels(clip)!==doc.animations[i].channels.length))
          throw Error('Animation channels missing from export. Save a project and check hidden targets.');
      }
      return bytes;
    } finally {
      restoreOutfits?.();
      cloth?.undo();
      for (const { object, parent } of overlays) parent.add(object);
      for(const {mesh,copy,original} of skinCopies){
        if(mesh.geometry===copy)mesh.geometry=original;
        copy.dispose();
      }
      this.savingWardrobe=false;
      this.projectOutfits=new WeakMap();
    }
  }

  async exportPngBytes() {
    const ratio=this.renderer.getPixelRatio();
    const full=Math.min(window.devicePixelRatio || 1,1.75);
    const shadows=this.renderer.shadowMap.enabled;
    let capture;
    try {
      if(ratio!==full) this.renderer.setPixelRatio(full);
      this.renderer.shadowMap.enabled=this.studio.options.shadows;
      this.previewTextures?.resetEviction();this.studio.render();
      // toBlob snapshots the pixels synchronously, before the next preview frame.
      capture=new Promise((resolve,reject)=>this.canvas.toBlob(value=>
        value ? resolve(value) : reject(Error('Could not capture the viewport image.')), 'image/png'));
    } finally {
      if(ratio!==full) this.renderer.setPixelRatio(ratio);
      this.renderer.shadowMap.enabled=shadows;
    }
    const blob=await capture;
    return new Uint8Array(await blob.arrayBuffer());
  }

  fit() {
    this.studio?.update({});
    if (!this.modelRoot) return;
    const bounds = visibleBounds(this.modelRoot);
    if (bounds.isEmpty()) return;
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.01);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * 1.35;
    this.controls.target.copy(sphere.center);
    this.camera.up.set(0, 1, 0);
    this.camera.position.copy(sphere.center).add(new THREE.Vector3(1, 0.78, 1).normalize().multiplyScalar(distance));
    this.camera.near = Math.max(radius / 1000, 0.001);
    this.camera.far = Math.max(radius * 1000, 1000);
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = Math.max(radius / 100, 0.001);
    this.controls.maxDistance = Math.max(radius * 100, 10);
    this.controls.update();
  }

  setView(view) {
    if (!this.modelRoot) return;
    const bounds = visibleBounds(this.modelRoot);
    if (bounds.isEmpty()) return;
    const center = bounds.getCenter(new THREE.Vector3());
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.01);
    const distance = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * 1.4;
    const directions = {
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      right: new THREE.Vector3(1, 0, 0),
      left: new THREE.Vector3(-1, 0, 0),
      top: new THREE.Vector3(0, 1, 0),
      bottom: new THREE.Vector3(0, -1, 0),
      iso: new THREE.Vector3(1, 0.8, 1).normalize()
    };
    const direction = directions[view] || directions.iso;
    this.camera.up.copy(view === 'top' || view === 'bottom'
      ? new THREE.Vector3(0, 0, -1)
      : new THREE.Vector3(0, 1, 0));
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelClothPreparation(this);
    cancelAnimationFrame(this.frameId);
    this.adaptiveWorker?.dispose();this.adaptiveJob=null;
    this.poseMarks?.dispose();
    this.limbHandles?.dispose();
    this.resizeObserver?.disconnect();
    this.screenObserver?.disconnect();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('blur',this.handleSculptInterrupted);
    window.removeEventListener('sculta-native-pause',this.handleSculptInterrupted);
    document.removeEventListener('visibilitychange',this.handleSculptVisibility);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.sculptMaskRays?.clear();
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerleave',this.handleSculptHoverLeave);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerCancel);
    this.canvas.removeEventListener('lostpointercapture',this.handleSculptCaptureLost);
    this.controls.dispose();
    this.clearModel();
    this.scene.remove(this.sculptCursor);
    this.sculptCursor.geometry.dispose();
    this.sculptCursor.material.dispose();
    this.studio.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.axes.geometry.dispose();
    this.axes.material.dispose();
    this.canvas.removeEventListener('webglcontextlost',this.textureContextLost);
    this.canvas.removeEventListener('webglcontextrestored',this.textureContextRestored);
    window.removeEventListener('sculta-native-pause',this.textureNativePause);
    window.removeEventListener('sculta-native-resume',this.textureNativeResume);
    document.removeEventListener('visibilitychange',this.textureVisibility);
    this.archiveContext?.dispose();this.previewLods?.dispose();this.previewInstances?.dispose();this.previewTextures?.dispose();this.previewPages?.dispose();
    this.renderer.dispose();
  }
}
