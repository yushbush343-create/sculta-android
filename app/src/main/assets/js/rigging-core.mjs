import { createAnimationTrack, sampleAnimationTrack } from './animation-core.mjs';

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
    quaternion: quaternion.map((value) => value / magnitude),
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

  const roots = [...byId.values()].filter((bone) => bone.parentId === null);
  if (roots.length !== 1) throw new RangeError('A rig must have exactly one root bone.');
  for (const bone of byId.values()) {
    if (bone.parentId && !byId.has(bone.parentId)) {
      throw new RangeError(`Bone ${bone.id} references missing parent ${bone.parentId}.`);
    }
  }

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
    boneIndexById: Object.fromEntries(ordered.map((bone, index) => [bone.id, index]))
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
      const boneIndex = rig.boneIndexById[boneId];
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
      boneIndices.push(rig.boneIndexById[rig.rootId]);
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
    const track = createAnimationTrack(input?.objectId, input?.keyframes ?? []);
    if (!known.has(track.objectId)) throw new RangeError(`Animation target ${track.objectId} is not a bone in this rig.`);
    if (seen.has(track.objectId)) throw new RangeError(`Duplicate animation track for bone ${track.objectId}.`);
    seen.add(track.objectId);
    return track;
  });
}

export function sampleRigPose(rig, inputTracks = [], time = 0) {
  const tracks = validateRigAnimationTracks(rig, inputTracks);
  const byBone = new Map(tracks.map((track) => [track.objectId, track]));
  return rig.bones.map((bone) => {
    const track = byBone.get(bone.id);
    return {
      boneId: bone.id,
      transform: track && track.keyframes.length
        ? sampleAnimationTrack(track, finite(time, 'Rig playback time'))
        : structuredClone(bone.restTransform)
    };
  });
}
