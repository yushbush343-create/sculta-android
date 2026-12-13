import { createAnimationTrack } from './animation-core.mjs';
import { createRig, validateRigAnimationTracks } from './rigging-core.mjs';

const FORMAT = 'sculta-project';
const VERSION = 4;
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

function validateScript(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Project script must not be empty.');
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
    const normalized = createAnimationTrack(track?.objectId, track?.keyframes ?? []);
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
    const tracks = validateRigAnimationTracks(rig, input?.tracks ?? []);
    return {
      meshObjectId,
      bones: rig.bones.map((bone) => ({
        id: bone.id, name: bone.name, parentId: bone.parentId,
        restTransform: structuredClone(bone.restTransform)
      })),
      tracks
    };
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
  if (typeof data !== 'string' || !data.length || data.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) {
    throw new TypeError('Scene snapshot data must be valid base64.');
  }
  if (data.length > MAX_SCENE_BASE64_LENGTH) {
    throw new RangeError('Embedded scene snapshot exceeds the 12 MB mobile safety limit.');
  }
  return { format: 'glb', data };
}

function clipIndex(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function createProject(input, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Project data is required.');
  const now = timestamp(options.now);
  const id = validateId(options.id ?? `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return {
    format: FORMAT,
    version: VERSION,
    id,
    name: normalizeName(input.name),
    script: validateScript(input.script),
    sceneSnapshot: validateSceneSnapshot(input.sceneSnapshot),
    animationTracks: validateAnimationTracks(input.animationTracks),
    importedClip: clipIndex(input.importedClip),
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
  return {
    ...current,
    importedClip: clipIndex(changes.importedClip ?? current.importedClip),
    name: normalizeName(changes.name ?? current.name),
    script: validateScript(changes.script ?? current.script),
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
  if (![1, 2, 3, VERSION].includes(value.version)) {
    throw new RangeError(`Unsupported Sculta project version: ${String(value.version)}.`);
  }
  const project = {
    format: FORMAT,
    version: VERSION,
    id: validateId(value.id),
    name: normalizeName(value.name),
    script: validateScript(value.script),
    sceneSnapshot: value.version === 1 ? null : validateSceneSnapshot(value.sceneSnapshot),
    animationTracks: value.version < 3 ? [] : validateAnimationTracks(value.animationTracks),
    importedClip: clipIndex(value.importedClip),
    animationTime: value.version < 3 ? 0 : validateAnimationTime(value.animationTime),
    rigs: value.version < 4 ? [] : validateRigs(value.rigs),
    createdAt: timestamp(value.createdAt),
    updatedAt: timestamp(value.updatedAt)
  };
  return project;
}
