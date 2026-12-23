import { createAnimationTrack, compileAnimationTrack } from './animation-core.mjs';

const MAX_BONES = 256;
const MAX_INFLUENCES = 4;

function finite(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result)) throw new TypeError(`${label} must be a finite number.`);
  return result;
}

function vector(value, length, fallback, label) {
  const input = value ?? fallback;
  if (!Array.isArray(input) || input.length !== length) {
    throw new TypeError(`${label} must contain ${length} numbers.`);
  }
  return input.map((item) => finite(item, label));
}

function normalizeTransform(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const quaternion = vector(source.quaternion, 4, [0, 0, 0, 1], 'Bone quaternion');
  const magnitude = Math.hypot(...quaternion);
  if (magnitude < 1e-8) throw new RangeError('Bone quaternion cannot be zero.');
  return {
    position: vector(source.position, 3, [0, 0, 0], 'Bone position'),
    quaternion: Math.abs(magnitude - 1) < 1e-7 ? quaternion : quaternion.map((value) => value / magnitude),
    scale: vector(source.scale, 3, [1, 1, 1], 'Bone scale')
  };
}

export function createRig(inputBones) {
  if (!Array.isArray(inputBones) || inputBones.length === 0) {
    throw new TypeError('A rig must contain at least one bone.');
  }
  if (inputBones.length > MAX_BONES) throw new RangeError(`A rig is limited to ${MAX_BONES} bones.`);

  const byId = new Map();
  for (const input of inputBones) {
    if (!input || typeof input !== 'object') throw new TypeError('Bone data must be an object.');
    const id = String(input.id ?? '').trim();
    if (!id || id.length > 128) throw new TypeError('Every bone requires a valid ID.');
    if (byId.has(id)) throw new RangeError(`Duplicate bone ID: ${id}.`);
    const parentId = input.parentId == null || input.parentId === '' ? null : String(input.parentId);
    if (parentId === id) throw new RangeError(`Bone ${id} cannot parent itself.`);
    byId.set(id, {
      id,
      name: String(input.name || id).slice(0, 120),
      parentId,
      restTransform: normalizeTransform(input.restTransform || input)
    });
  }

  for (const bone of byId.values()) {
    if (bone.parentId && !byId.has(bone.parentId)) {
      throw new RangeError(`Bone ${bone.id} references missing parent ${bone.parentId}.`);
    }
  }
  const roots = [...byId.values()].filter((bone) => bone.parentId === null);
  if (roots.length !== 1) throw new RangeError('A rig must have exactly one root bone.');

  const ordered = [];
  const visiting = new Set();
  const visited = new Set();
  const visit = (bone) => {
    if (visiting.has(bone.id)) throw new RangeError('Rig hierarchy contains a cycle.');
    if (visited.has(bone.id)) return;
    visiting.add(bone.id);
    ordered.push(bone);
    for (const child of byId.values()) if (child.parentId === bone.id) visit(child);
    visiting.delete(bone.id);
    visited.add(bone.id);
  };
  visit(roots[0]);
  if (visited.size !== byId.size) throw new RangeError('Rig hierarchy contains a disconnected cycle.');
  return {
    rootId: roots[0].id,
    bones: ordered,
    boneIndexById: new Map(ordered.map((bone, index) => [bone.id, index]))
  };
}

export function normalizeSkinWeights(vertexInfluences, rig) {
  if (!Array.isArray(vertexInfluences)) throw new TypeError('Vertex skin influences must be an array.');
  if (!rig?.bones?.length || !rig?.boneIndexById) throw new TypeError('A valid rig is required for skin binding.');
  return vertexInfluences.map((influences, vertexIndex) => {
    if (!Array.isArray(influences)) throw new TypeError(`Vertex ${vertexIndex} influences must be an array.`);
    const combined = new Map();
    for (const influence of influences) {
      const boneId = String(influence?.boneId ?? '');
      const boneIndex = rig.boneIndexById.get(boneId);
      if (boneIndex === undefined) throw new RangeError(`Unknown bone ID: ${boneId}.`);
      const weight = finite(influence?.weight, 'Skin weight');
      if (weight < 0) throw new RangeError('Skin weights cannot be negative.');
      if (weight > 0) combined.set(boneIndex, (combined.get(boneIndex) || 0) + weight);
    }
    const strongest = [...combined.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_INFLUENCES);
    const total = strongest.reduce((sum, entry) => sum + entry[1], 0);
    if (total <= 0) throw new RangeError(`Vertex ${vertexIndex} must have at least one positive skin weight.`);
    const boneIndices = strongest.map(([index]) => index);
    const weights = strongest.map(([, weight]) => weight / total);
    while (boneIndices.length < MAX_INFLUENCES) {
      boneIndices.push(rig.boneIndexById.get(rig.rootId));
      weights.push(0);
    }
    return { boneIndices, weights };
  });
}

export function validateRigAnimationTracks(rig, inputTracks = []) {
  if (!Array.isArray(inputTracks) || inputTracks.length > MAX_BONES) {
    throw new RangeError(`A rig can contain at most ${MAX_BONES} bone animation tracks.`);
  }
  const known = new Set(rig?.bones?.map((bone) => bone.id) || []);
  const seen = new Set();
  return inputTracks.map((input) => {
    const track = createAnimationTrack(input?.objectId, input?.keyframes ?? [],input?.step);
    if (!known.has(track.objectId)) throw new RangeError(`Animation target ${track.objectId} is not a bone in this rig.`);
    if (seen.has(track.objectId)) throw new RangeError(`Duplicate animation track for bone ${track.objectId}.`);
    seen.add(track.objectId);
    return track;
  });
}

// Compiled (validated, sorted, private) copies of the tracks sampleRigPose has seen. Keyed by the track
// object, so tracks must be replaced, not edited in place; a new keyframes array, length, step or ID recompiles.
// Least recently used copies go first once the total passes the keyframe budget, but never those of the
// last few poses: evicting a long rig's own tracks would recompile every one of them on every frame.
// shortcut: protects four rigs' worth of poses; more long rigs than that in one frame recompile again.
export const TRACK_CACHE_KEYS = 100000;
const compiled = new Map();
let cachedKeys = 0, poses = 0;
export const trackCacheSize = () => ({ tracks: compiled.size, keys: cachedKeys });

function compiledTrack(input) {
  const hit = compiled.get(input);
  if (hit) {
    compiled.delete(input);
    cachedKeys -= hit.length;
    if (hit.keyframes === input.keyframes && hit.length === input.keyframes.length &&
        hit.step === input.step && hit.objectId === input.objectId) return keep(input, hit);
  }
  const sample = compileAnimationTrack({ objectId: input?.objectId, keyframes: input?.keyframes ?? [], step: input?.step });
  const entry = { sample, objectId: input.objectId, keyframes: input.keyframes, length: input.keyframes?.length ?? 0, step: input.step };
  return entry.length > TRACK_CACHE_KEYS ? entry : keep(input, entry);
}

function keep(input, entry) {
  entry.pose = poses;
  compiled.set(input, entry);
  cachedKeys += entry.length;
  for (const [key, old] of compiled) {
    if (cachedKeys <= TRACK_CACHE_KEYS || poses - old.pose < 4) break;
    compiled.delete(key);
    cachedKeys -= old.length;
  }
  return entry;
}

export function sampleRigPose(rig, inputTracks = [], time = 0) {
  if (!Array.isArray(inputTracks) || inputTracks.length > MAX_BONES) {
    throw new RangeError(`A rig can contain at most ${MAX_BONES} bone animation tracks.`);
  }
  const known = new Set(rig?.bones?.map((bone) => bone.id) || []);
  const byBone = new Map();
  poses += 1;
  for (const input of inputTracks) {
    const track = compiledTrack(input);
    if (!known.has(track.objectId)) throw new RangeError(`Animation target ${track.objectId} is not a bone in this rig.`);
    if (byBone.has(track.objectId)) throw new RangeError(`Duplicate animation track for bone ${track.objectId}.`);
    byBone.set(track.objectId, track);
  }
  return rig.bones.map((bone) => {
    const track = byBone.get(bone.id);
    return {
      boneId: bone.id,
      transform: track?.length
        ? track.sample(finite(time, 'Rig playback time'))
        : structuredClone(bone.restTransform)
    };
  });
}


export function createVerticalRig(minY, maxY, boneCount = 3) {
  const lower = finite(minY, 'Rig minimum Y');
  const upper = finite(maxY, 'Rig maximum Y');
  const count = Number(boneCount);
  if (upper - lower < 1e-5) throw new RangeError('The selected mesh must have a non-zero vertical size to auto-rig.');
  if (!Number.isInteger(count) || count < 2 || count > 8) throw new RangeError('Auto rig bone count must be an integer from 2 to 8.');
  const step = (upper - lower) / (count - 1);
  return createRig(Array.from({ length: count }, (_, index) => ({
    id: index === 0 ? 'root' : `bone-${index + 1}`,
    name: index === 0 ? 'Root' : index === count - 1 ? 'Tip' : `Bone ${index + 1}`,
    parentId: index === 0 ? null : index === 1 ? 'root' : `bone-${index}`,
    restTransform: {
      position: [0, index === 0 ? lower : step, 0],
      quaternion: [0, 0, 0, 1],
      scale: [1, 1, 1]
    }
  })));
}

export function buildVerticalSkinInfluences(positions, rig) {
  if (!positions || typeof positions.length !== 'number' || positions.length % 3 !== 0) {
    throw new TypeError('Mesh positions must be a flat XYZ array.');
  }
  if (!rig?.bones?.length) throw new TypeError('A valid rig is required for skin binding.');
  const boneY = [];
  let accumulatedY = 0;
  for (const bone of rig.bones) {
    accumulatedY += bone.restTransform.position[1];
    boneY.push(accumulatedY);
  }
  return Array.from({ length: positions.length / 3 }, (_, vertexIndex) => {
    const y = finite(positions[vertexIndex * 3 + 1], 'Vertex Y');
    if (y <= boneY[0]) return [{ boneId: rig.bones[0].id, weight: 1 }];
    const last = boneY.length - 1;
    if (y >= boneY[last]) return [{ boneId: rig.bones[last].id, weight: 1 }];
    let upper = 1;
    while (upper < boneY.length - 1 && y > boneY[upper]) upper += 1;
    const lower = upper - 1;
    const span = boneY[upper] - boneY[lower];
    const upperWeight = span > 0 ? (y - boneY[lower]) / span : 0;
    return [
      { boneId: rig.bones[lower].id, weight: 1 - upperWeight },
      { boneId: rig.bones[upper].id, weight: upperWeight }
    ].filter((influence) => influence.weight > 0);
  });
}

// A generated human exports with Studio's empty Root bone and bones that follow others. Neither is part of the editable rig.
export function matchesOriginalRig(rig, bones) {
  return Array.isArray(rig) && rig.length === bones.filter((bone) => bone.name !== 'Root' && !bone.userData?.scultaFollower).length;
}
