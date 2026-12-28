import {packTrack,unpackTrack} from './rig-key-pack.mjs';
import {graphDraft} from './graph-draft.mjs';
import {proceduralData} from './procedural-project.mjs';
import {cinematicData} from './cinematic.mjs';
import {validateNla} from './nla-core.mjs';
import {normalizeSequence} from './media-sequence.mjs';
import {validateRenderProductionSettings,restoreRenderQueue} from './render-production-ui.mjs';
import {applyMediaMixSettings} from './media-audio.mjs';
import {normalizeGraph} from './pg-runtime.mjs';
import {registry as pgRegistry} from './pg-registry.mjs';
import {recipe} from './effects-core.mjs';
import {normalizeAsset as vfxAsset} from './vfx-contract.mjs';
import {normalizeFlipbook,packFlipbook} from './flipbook-core.mjs';
import {createCustomBrush} from './custom-sculpt-brush.mjs';
import { validateStripDraft } from './strip-draft.mjs';
import {settings} from './render-core.mjs';
import { createAnimationTrack } from './animation-core.mjs';
import {validateMotionEvents} from './asset-library-motion.mjs';
import { createRig, validateRigAnimationTracks } from './rigging-core.mjs';
import { assertRigExtension } from './rig-contract.mjs';
import { assertPhysicsScene } from './physics-contract.mjs';

const FORMAT = 'sculta-project';
const VERSION = 5;
const MAX_NAME_LENGTH = 120;
const MAX_SCRIPT_LENGTH = 1_000_000;
const MAX_SCENE_BASE64_LENGTH = 16 * 1024 * 1024;

function normalizeName(value) {
  if (typeof value !== 'string') throw new TypeError('Project name must be text.');
  const name = value.trim();
  if (!name) throw new TypeError('Project name is required.');
  if (name.length > MAX_NAME_LENGTH) throw new RangeError(`Project name must be ${MAX_NAME_LENGTH} characters or fewer.`);
  return name;
}

function validateScript(value,allowEmpty=false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) throw new TypeError('Project script must not be empty.');
  if (value.length > MAX_SCRIPT_LENGTH) throw new RangeError('Project script is limited to 1 MB.');
  return value;
}

function timestamp(value) {
  const result = value ?? new Date().toISOString();
  if (typeof result !== 'string' || !Number.isFinite(Date.parse(result))) {
    throw new TypeError('Project timestamps must be valid ISO date strings.');
  }
  return result;
}

function validateId(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 128) {
    throw new TypeError('Project ID is invalid.');
  }
  return value;
}

function validateAnimationTracks(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 500) throw new RangeError('Animation tracks must be an array with at most 500 tracks.');
  const ids = new Set();
  let totalKeys = 0;
  return value.map((track) => {
    const normalized = createAnimationTrack(track?.objectId, track?.keyframes ?? [],track?.step);
    if (ids.has(normalized.objectId)) throw new RangeError('Animation track target IDs must be unique.');
    ids.add(normalized.objectId);
    totalKeys += normalized.keyframes.length;
    if (totalKeys > 10000) throw new RangeError('A project can contain at most 10,000 animation keyframes.');
    return normalized;
  });
}

function validateRigs(value) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new RangeError('Project rigs must be an array with at most 100 rigs.');
  const meshIds = new Set();
  return value.map((input) => {
    const meshObjectId = validateId(input?.meshObjectId);
    if (meshIds.has(meshObjectId)) throw new RangeError('Rig mesh target IDs must be unique.');
    meshIds.add(meshObjectId);
    const rig = createRig(input?.bones);
    const tracks = validateRigAnimationTracks(rig, Array.isArray(input?.tracks) ? input.tracks.map(unpackTrack) : input?.tracks ?? []);
    const entry = {
      meshObjectId,
      bones: rig.bones.map((bone) => ({
        id: bone.id, name: bone.name, parentId: bone.parentId,
        restTransform: structuredClone(bone.restTransform)
      })),
      tracks
    };
    if (input?.events != null) {const events=validateMotionEvents(input.events,3600);if(events.length)entry.events=events;}
    if (input?.extension != null) {
      entry.extension = assertRigExtension(rig, input.extension);
    }
    return entry;
  });
}

function validateAnimationTime(value) {
  const time = Number(value ?? 0);
  if (!Number.isFinite(time) || time < 0 || time > 3600) throw new RangeError('Animation playhead must be between 0 and 3600 seconds.');
  return time;
}

function validateSceneSnapshot(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.format !== 'glb') {
    throw new TypeError('Scene snapshot must use the GLB format.');
  }
  const data = value.data;
  if (typeof data !== 'string' || !data.length || data.length % 4 !== 0) {
    throw new TypeError('Scene snapshot data must be valid base64.');
  }
  if (data.length > MAX_SCENE_BASE64_LENGTH) {
    throw new RangeError('Embedded scene snapshot exceeds the 12 MB mobile safety limit.');
  }
  // Scan the payload without a repeated group, which can exhaust the regex stack on large saves.
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  if (/[^A-Za-z0-9+/]/.test(padding ? data.slice(0, -padding) : data)) {
    throw new TypeError('Scene snapshot data must be valid base64.');
  }
  return { format: 'glb', data };
}

function workspace(value) {
  if (value == null) return {};
  const { position, target } = value;
  if (![position, target].every(v => Array.isArray(v) && v.length === 3 &&
      v.every(n => Number.isFinite(n) && Math.abs(n) < 1e12)) ||
      position.every((n,i) => n === target[i])) throw Error('Invalid saved camera.');
  const mode=['all','model','sculpt','uv','paint','rig','animate','render'].includes(value.mode)?{mode:value.mode}:{};
  return { workspace: { ...mode, ...(value.effects ? {effects:recipe(value.effects)} : {}), ...(value.vfx ? {vfx:vfxAsset(value.vfx)} : {}), ...(value.flipbook ? {flipbook:packFlipbook(normalizeFlipbook(value.flipbook))} : {}), ...(Array.isArray(value.vfxSheets) && value.vfxSheets.length ? {vfxSheets:value.vfxSheets.slice(0,32).map(({options,data}) => ({options:{...options},data:String(data)}))} : {}), ...(value.render ? {render:settings(value.render)} : {}), position: [...position], target: [...target] } };
}

function geometryGraph(value){
  return value==null?{}:{proceduralGraph:normalizeGraph(value,pgRegistry,{allowIncomplete:true})};
}
// Gap 11 first saved its node graph as "procedural", the name Gap 6 uses for motion behaviours.
function apart(data){
  if(!Array.isArray(data?.procedural?.nodes)) return data;
  const {procedural,...rest}=data;
  return {...rest,proceduralGraph:procedural};
}

function clipIndex(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function projectBrush(value){
  return value==null?null:createCustomBrush(value.name,value.settings,value.stamp);
}

function productionExtension(v){
 if(v==null)return {};
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid production project settings.');
 const result={};
 if(v.sequence)result.sequence=normalizeSequence(v.sequence);
 if(v.render&&Object.keys(v.render).length)result.render={...validateRenderProductionSettings(v.render),queue:restoreRenderQueue(v.render.queue??[])};
 if(v.audioSettings){if(!result.sequence)throw Error('Audio settings require a sequence.');applyMediaMixSettings(result.sequence,v.audioSettings);const json=JSON.stringify(v.audioSettings);if(json.length>256000)throw Error('Audio settings exceed project budget.');result.audioSettings=JSON.parse(json);}

 return {production:result};
}
export function createProject(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Project data is required.');
  input = apart(input);
  const now = timestamp(options.now);
  const id = validateId(options.id ?? `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return {
    format: FORMAT,
    version: VERSION,
    id,
    name: normalizeName(input.name),
    script: validateScript(input.script,input.proceduralGraph!=null),
    sceneSnapshot: validateSceneSnapshot(input.sceneSnapshot),
    animationTracks: validateAnimationTracks(input.animationTracks),
    ...workspace(input.workspace),
    ...productionExtension(input.production),
    ...geometryGraph(input.proceduralGraph),
    importedClip: clipIndex(input.importedClip),
    ...graphDraft(input.graphDraft),
    ...proceduralData(input.procedural),
    ...cinematicData(input.cinematic),
    ...(input.nlaDraft == null ? {} : {nlaDraft:validateNla(input.nlaDraft)}),
    ...(input.stripDraft == null ? {} : {stripDraft:validateStripDraft(input.stripDraft)}),
    ...(input.sculptBrush==null?{}:{sculptBrush:projectBrush(input.sculptBrush)}),
    ...(input.physicsScene==null?{}:{physicsScene:assertPhysicsScene(input.physicsScene)}),
    animationTime: validateAnimationTime(input.animationTime),
    rigs: validateRigs(input.rigs),
    createdAt: now,
    updatedAt: now
  };
}

export function updateProject(project, changes, options = {}) {
  const current = parseProject(project);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new TypeError('Project changes are required.');
  }
  changes = apart(changes);
  const stripDraft=Object.hasOwn(changes,'stripDraft')?validateStripDraft(changes.stripDraft):current.stripDraft;
  const sculptBrush=Object.hasOwn(changes,'sculptBrush')?projectBrush(changes.sculptBrush):current.sculptBrush;
  const graph = graphDraft(Object.hasOwn(changes,'graphDraft')?changes.graphDraft:current.graphDraft);
  const cinematic = cinematicData(Object.hasOwn(changes,'cinematic')?changes.cinematic:current.cinematic);
  const procedural=proceduralData(Object.hasOwn(changes,'procedural')?changes.procedural:current.procedural);
  delete current.procedural;
  delete current.cinematic;
  delete current.graphDraft;
  const nlaDraft=validateNla(Object.hasOwn(changes,'nlaDraft')?changes.nlaDraft:current.nlaDraft);
  delete current.nlaDraft;
  const physicsScene=Object.hasOwn(changes,'physicsScene')?(changes.physicsScene==null?null:assertPhysicsScene(changes.physicsScene)):current.physicsScene;
  delete current.stripDraft;
  delete current.sculptBrush;
  delete current.physicsScene;
  const production=Object.hasOwn(changes,'production')?productionExtension(changes.production):productionExtension(current.production);delete current.production;
  const shapes=Object.hasOwn(changes,'proceduralGraph')?changes.proceduralGraph:current.proceduralGraph;
  delete current.proceduralGraph;
  return {
    ...current, ...graph, ...cinematic, ...procedural,
    ...(stripDraft ? {stripDraft} : {}),
    ...(nlaDraft ? {nlaDraft} : {}),
    ...(sculptBrush?{sculptBrush}:{}),
    ...(physicsScene?{physicsScene}:{}),
    ...workspace(changes.workspace),
    ...production,
    ...geometryGraph(shapes),
    importedClip: clipIndex(changes.importedClip ?? current.importedClip),
    name: normalizeName(changes.name ?? current.name),
    script: validateScript(changes.script ?? current.script,shapes!=null),
    sceneSnapshot: Object.prototype.hasOwnProperty.call(changes, 'sceneSnapshot')
      ? validateSceneSnapshot(changes.sceneSnapshot)
      : current.sceneSnapshot,
    animationTracks: Object.prototype.hasOwnProperty.call(changes, 'animationTracks')
      ? validateAnimationTracks(changes.animationTracks)
      : current.animationTracks,
    animationTime: Object.prototype.hasOwnProperty.call(changes, 'animationTime')
      ? validateAnimationTime(changes.animationTime)
      : current.animationTime,
    rigs: Object.prototype.hasOwnProperty.call(changes, 'rigs') ? validateRigs(changes.rigs) : current.rigs,
    updatedAt: timestamp(options.now)
  };
}

export function serializeProject(project) {
  return JSON.stringify(parseProject(project), null, 2);
}

export function parseProject(source) {
  let value = source;
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source);
    } catch {
      throw new TypeError('Invalid Sculta project file.');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.format !== FORMAT) {
    throw new TypeError('File is not a Sculta project.');
  }
  if (![1, 2, 3, 4, VERSION].includes(value.version)) {
    throw new RangeError(`Unsupported Sculta project version: ${String(value.version)}.`);
  }
  value = apart(value);
  const project = {
    format: FORMAT,
    version: VERSION,
    id: validateId(value.id),
    name: normalizeName(value.name),
    script: validateScript(value.script,value.proceduralGraph!=null),
    sceneSnapshot: value.version === 1 ? null : validateSceneSnapshot(value.sceneSnapshot),
    animationTracks: value.version < 3 ? [] : validateAnimationTracks(value.animationTracks),
    ...workspace(value.workspace),
    ...productionExtension(value.production),
    ...geometryGraph(value.proceduralGraph),
    importedClip: clipIndex(value.importedClip),
    ...graphDraft(value.graphDraft),
    ...proceduralData(value.procedural),
    ...cinematicData(value.cinematic),
    ...(value.nlaDraft == null ? {} : {nlaDraft:validateNla(value.nlaDraft)}),
    ...(value.version<4||value.stripDraft == null ? {} : {stripDraft:validateStripDraft(value.stripDraft)}),
    ...(value.version<4||value.sculptBrush==null?{}:{sculptBrush:projectBrush(value.sculptBrush)}),
    ...(value.version<5||value.physicsScene==null?{}:{physicsScene:assertPhysicsScene(value.physicsScene)}),
    animationTime: value.version < 3 ? 0 : validateAnimationTime(value.animationTime),
    rigs: value.version < 4
      ? []
      : validateRigs(value.version < 5 && Array.isArray(value.rigs)
        ? value.rigs.map(({ extension: _ignored, ...rest }) => rest)
        : value.rigs),
    createdAt: timestamp(value.createdAt),
    updatedAt: timestamp(value.updatedAt)
  };
  return project;
}

// SCP5 envelope: magic, metadata length, GLB length and payload checksum.
// Keep the validated v5 metadata schema without a second base64 copy of the GLB.
const MAGIC = 0x35504353;
export const FILE_LIMIT = 25 * 1024 * 1024;
function checksum(bytes) {
  let hash = 2166136261;
  for (let i = 16; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
  return hash >>> 0;
}

function packageHeader(project, sceneLength) {
  const saved = parseProject({...project, sceneSnapshot:null});
  saved.rigs = saved.rigs.map(rig => ({...rig, tracks:rig.tracks.map(packTrack)})); // one object per key runs past the limit
  const metadata = new TextEncoder().encode(JSON.stringify(saved));
  const length = 16 + metadata.length + sceneLength;
  if (length > FILE_LIMIT) throw Error('Project exceeds 25 MiB. Save a GLB copy, or reduce texture sizes or flipbook sounds.');
  return {metadata,length};
}

export function packageSize(project, sceneLength) {
  return packageHeader(project, sceneLength).length;
}

export function packProject(project, scene) {
  const {metadata,length}=packageHeader(project,scene.length);
  const output = new Uint8Array(length);
  const view = new DataView(output.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, metadata.length, true);
  view.setUint32(8, scene.length, true);
  output.set(metadata, 16);
  output.set(scene, 16 + metadata.length);
  view.setUint32(12, checksum(output), true);
  return output;
}

export function unpackProject(file) {
  if (file.length > FILE_LIMIT) throw Error('Project exceeds 25 MiB.');
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const decode = bytes => parseProject(new TextDecoder().decode(bytes));
  if (file.length < 4 || view.getUint32(0,true) !== MAGIC) return {project:decode(file)};
  const damaged = () => { throw Error('Project package is damaged. Open a backup.'); };
  if (file.length < 16) damaged();
  const offset = 16 + view.getUint32(4,true);
  if (offset + view.getUint32(8,true) !== file.length || checksum(file) !== view.getUint32(12,true) ||
      offset + 4 > file.length || view.getUint32(offset,true) !== 0x46546c67) damaged();
  const project = decode(file.subarray(16,offset));
  if (project.sceneSnapshot) damaged();
  return {project, bytes:file.subarray(offset)};
}
