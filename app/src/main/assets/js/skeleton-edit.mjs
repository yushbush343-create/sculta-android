// G5.04: Pure custom skeleton editing operations, rest/bind matrices,
// attachment points, mirroring, animation remapping, and undo/redo helper.
// Every mutating operation is pure: (doc, args) => Result(newDoc).

import {
  RIG_CONVENTIONS,
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  worldRestMatrices,
  inverseBindMatrices,
  worldPoseMatrices,
  quatNormalize,
  quatMultiply,
  quatInverse,
  createRigExtension,
  validateRigExtension,
  makeIssue,
  okResult,
  failResult
} from './rig-contract.mjs';
import { createRig, validateRigAnimationTracks, sampleRigPose } from './rigging-core.mjs';
import { createAnimationTrack } from './animation-core.mjs';

const INTERNAL_MAX_BONES = RIG_CONVENTIONS.internalMaxBones;
const MIN_SCALE = 1e-9;

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cloneVec3(v, fallback = [0, 0, 0]) {
  const src = v ?? fallback;
  if (!Array.isArray(src) || src.length !== 3 || !src.every(isFiniteNum)) {
    throw new TypeError('Vector must be an array of 3 finite numbers.');
  }
  return [Number(src[0]), Number(src[1]), Number(src[2])];
}

function cloneQuat(q, fallback = [0, 0, 0, 1]) {
  const src = q ?? fallback;
  if (!Array.isArray(src) || src.length !== 4 || !src.every(isFiniteNum)) {
    throw new TypeError('Quaternion must be an array of 4 finite numbers.');
  }
  return quatNormalize([Number(src[0]), Number(src[1]), Number(src[2]), Number(src[3])]);
}

function normalizeTransform(input = {}) {
  if (!isPlainObject(input)) throw new TypeError('Transform must be a plain object.');
  const position = cloneVec3(input.position, [0, 0, 0]);
  const quaternion = cloneQuat(input.quaternion, [0, 0, 0, 1]);
  const scale = cloneVec3(input.scale, [1, 1, 1]);
  if (scale.some((s) => Math.abs(s) < MIN_SCALE)) {
    throw new RangeError('Transform scale components must be nonzero.');
  }
  return { position, quaternion, scale };
}

function cloneBinding(binding) {
  if (!binding) return null;
  const IndicesCtor = binding.indices instanceof Uint32Array ? Uint32Array : Uint16Array;
  return {
    vertexCount: binding.vertexCount,
    influencesPerVertex: binding.influencesPerVertex,
    boneIds: [...binding.boneIds],
    indices: new IndicesCtor(binding.indices),
    weights: new Float32Array(binding.weights)
  };
}

function cloneBonesList(rig) {
  return rig.bones.map((b) => ({
    id: b.id,
    name: b.name,
    parentId: b.parentId,
    restTransform: structuredClone(b.restTransform)
  }));
}

function cloneTracks(tracks = []) {
  return tracks.map((t) => structuredClone(t));
}

function cloneExtension(ext) {
  return ext ? structuredClone(ext) : createRigExtension();
}

// ---------- Matrix Decomposition ----------

export function decomposeMatrix(m) {
  if (!Array.isArray(m) || m.length !== 16 || !m.every(isFiniteNum)) {
    throw new TypeError('Matrix must be an array of 16 finite numbers.');
  }
  const position = [m[12], m[13], m[14]];
  let c0x = m[0], c0y = m[1], c0z = m[2];
  let c1x = m[4], c1y = m[5], c1z = m[6];
  let c2x = m[8], c2y = m[9], c2z = m[10];

  let sx = Math.hypot(c0x, c0y, c0z);
  const sy = Math.hypot(c1x, c1y, c1z);
  const sz = Math.hypot(c2x, c2y, c2z);
  if (sx < MIN_SCALE || sy < MIN_SCALE || sz < MIN_SCALE) {
    throw new RangeError('Cannot decompose a matrix with zero or near-zero scale.');
  }

  // Ensure positive determinant for proper rotation quaternion.
  const cx = c1y * c2z - c1z * c2y;
  const cy = c1z * c2x - c1x * c2z;
  const cz = c1x * c2y - c1y * c2x;
  const det = c0x * cx + c0y * cy + c0z * cz;
  if (det < 0) {
    sx = -sx;
    c0x = -c0x; c0y = -c0y; c0z = -c0z;
  }

  const m00 = c0x / sx, m10 = c0y / sx, m20 = c0z / sx;
  const m01 = c1x / sy, m11 = c1y / sy, m21 = c1z / sy;
  const m02 = c2x / sz, m12 = c2y / sz, m22 = c2z / sz;

  const trace = m00 + m11 + m22;
  let x, y, z, w;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }

  return {
    position,
    quaternion: quatNormalize([x, y, z, w]),
    scale: [sx, sy, sz]
  };
}

// ---------- Mirror Helpers (YZ plane: .L = +X <-> .R = -X) ----------

export function mirrorPointX(p) {
  const v = cloneVec3(p);
  return [-v[0], v[1], v[2]];
}

export function mirrorQuatYZ(q) {
  const n = cloneQuat(q);
  // Proper rotation reflection across YZ plane: (qx, -qy, -qz, qw)
  return quatNormalize([n[0], -n[1], -n[2], n[3]]);
}

export function mirrorTransformYZ(tr) {
  const n = normalizeTransform(tr);
  return {
    position: mirrorPointX(n.position),
    quaternion: mirrorQuatYZ(n.quaternion),
    scale: [...n.scale]
  };
}

export function mirrorBoneId(id) {
  const s = String(id ?? '');
  if (s.endsWith('.L')) return `${s.slice(0, -2)}.R`;
  if (s.endsWith('.R')) return `${s.slice(0, -2)}.L`;
  if (s.endsWith('_L')) return `${s.slice(0, -2)}_R`;
  if (s.endsWith('_R')) return `${s.slice(0, -2)}_L`;
  if (s.startsWith('Left')) return `Right${s.slice(4)}`;
  if (s.startsWith('Right')) return `Left${s.slice(5)}`;
  if (s.startsWith('left_')) return `right_${s.slice(5)}`;
  if (s.startsWith('right_')) return `left_${s.slice(6)}`;
  if (s.includes('.L.')) return s.replace('.L.', '.R.');
  if (s.includes('.R.')) return s.replace('.R.', '.L.');
  if (s.includes('.L_')) return s.replace('.L_', '.R_');
  if (s.includes('.R_')) return s.replace('.R_', '.L_');
  return `${s}_mirrored`;
}

export function mirrorBoneName(name) {
  return mirrorBoneId(name);
}

function mirrorSide(side) {
  if (side === 'L') return 'R';
  if (side === 'R') return 'L';
  if (side === 'left') return 'right';
  if (side === 'right') return 'left';
  return side;
}

function uniqueId(desired, existing) {
  let base = String(desired || 'bone').trim().slice(0, 120) || 'bone';
  if (!existing.has(base)) return base;
  let idx = 2;
  while (existing.has(`${base}_${idx}`.slice(0, 128))) idx++;
  return `${base}_${idx}`.slice(0, 128);
}

function collectSubtreeIds(rig, rootBoneId) {
  const childrenByParent = new Map();
  for (const b of rig.bones) {
    if (!childrenByParent.has(b.parentId)) childrenByParent.set(b.parentId, []);
    childrenByParent.get(b.parentId).push(b.id);
  }
  const out = [];
  const stack = [rootBoneId];
  while (stack.length) {
    const id = stack.shift();
    out.push(id);
    const kids = childrenByParent.get(id) || [];
    for (const k of kids) stack.push(k);
  }
  return out;
}

function isDescendant(rig, candidateId, ancestorId) {
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  let cur = byId.get(candidateId);
  while (cur) {
    if (cur.id === ancestorId) return true;
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return false;
}

function normalizeAttachment(att) {
  if (att == null) return null;
  if (!isPlainObject(att)) throw new TypeError('Attachment must be a plain object or null.');
  const name = typeof att.name === 'string' && att.name.trim() ? att.name.trim().slice(0, 120) : '';
  if (!name) throw new TypeError('Attachment requires a non-empty name.');
  const tr = normalizeTransform(att);
  const tags = att.tags === undefined ? undefined : (
    Array.isArray(att.tags) && att.tags.every((t) => typeof t === 'string')
      ? [...att.tags]
      : (() => { throw new TypeError('Attachment tags must be an array of strings.'); })()
  );
  return {
    name,
    position: tr.position,
    quaternion: tr.quaternion,
    scale: tr.scale,
    ...(tags ? { tags } : {})
  };
}

function validateAndBuild(bones, tracks, ext, binding, issues = []) {
  if (bones.length > INTERNAL_MAX_BONES) {
    return failResult([
      makeIssue(
        'SKEL_MAX_BONES',
        'error',
        `Skeleton exceeds internal app bound of ${INTERNAL_MAX_BONES} bones (not a Roblox platform limit).`
      )
    ]);
  }
  let rig;
  try {
    rig = createRig(bones);
  } catch (err) {
    return failResult([makeIssue('SKEL_INVALID_RIG', 'error', err.message)]);
  }
  let validTracks;
  try {
    validTracks = validateRigAnimationTracks(rig, tracks);
  } catch (err) {
    return failResult([makeIssue('SKEL_INVALID_TRACKS', 'error', err.message)]);
  }
  const extRes = validateRigExtension(rig, ext);
  if (!extRes.ok) {
    return failResult([...issues, ...extRes.issues]);
  }
  return okResult({
    rig,
    tracks: validTracks,
    extension: extRes.value,
    binding: binding ? cloneBinding(binding) : null
  }, [...issues, ...extRes.issues]);
}

function remapWeightsForDeletedBones(binding, newRig, deletedToFallback) {
  if (!binding) return { binding: null, issues: [] };
  const newBoneIds = newRig.bones.map((b) => b.id);
  const newIndexById = new Map(newBoneIds.map((id, i) => [id, i]));
  const kCount = binding.influencesPerVertex;
  const vCount = binding.vertexCount;
  const IndicesCtor = newBoneIds.length > 65535 ? Uint32Array : (binding.indices instanceof Uint32Array ? Uint32Array : Uint16Array);
  const newIndices = new IndicesCtor(vCount * kCount);
  const newWeights = new Float32Array(vCount * kCount);
  const issues = [];
  let remappedCount = 0;

  for (let v = 0; v < vCount; v++) {
    const base = v * kCount;
    const accum = new Map();
    for (let k = 0; k < kCount; k++) {
      const oldIdx = binding.indices[base + k];
      const w = binding.weights[base + k];
      if (!(w > 0)) continue;
      let bid = binding.boneIds[oldIdx];
      if (deletedToFallback.has(bid)) {
        bid = deletedToFallback.get(bid);
        remappedCount++;
      }
      const nIdx = newIndexById.get(bid);
      if (nIdx === undefined) continue;
      accum.set(nIdx, (accum.get(nIdx) || 0) + w);
    }
    let entries = [...accum.entries()].sort((a, b) => b[1] - a[1]).slice(0, kCount);
    const sum = entries.reduce((s, e) => s + e[1], 0);
    if (sum <= 0) {
      newIndices[base] = 0;
      newWeights[base] = 1;
      issues.push(makeIssue('SKEL_WEIGHT_FALLBACK_ROOT', 'warning', `Vertex ${v} reassigned to root after bone deletion.`, { vertex: v }));
      continue;
    }
    for (let k = 0; k < entries.length; k++) {
      newIndices[base + k] = entries[k][0];
      newWeights[base + k] = entries[k][1] / sum;
    }
  }
  if (remappedCount > 0) {
    issues.push(makeIssue('SKEL_WEIGHTS_REMAPPED', 'info', `Remapped ${remappedCount} weight influence slot(s) to surviving parent bones.`));
  }
  return {
    binding: {
      vertexCount: vCount,
      influencesPerVertex: kCount,
      boneIds: newBoneIds,
      indices: newIndices,
      weights: newWeights
    },
    issues
  };
}

function collectWorldMap(rig, tracks, time) {
  const pose = sampleRigPose(rig, tracks, time);
  const localMap = new Map(pose.map((p) => [p.boneId, p.transform]));
  const mats = worldPoseMatrices(rig, localMap);
  const map = new Map();
  rig.bones.forEach((b, i) => map.set(b.id, mats[i]));
  return map;
}

// ---------- Public API ----------

export function createSkeletonDoc(input = {}) {
  if (!isPlainObject(input)) throw new TypeError('Skeleton doc input must be an object.');
  const rig = input.rig ? createRig(cloneBonesList(input.rig)) : createRig(input.bones);
  const tracks = validateRigAnimationTracks(rig, cloneTracks(input.tracks ?? []));
  const ext = input.extension ? cloneExtension(input.extension) : createRigExtension();
  const extRes = validateRigExtension(rig, ext);
  if (!extRes.ok) {
    throw new RangeError(extRes.issues.find((i) => i.severity === 'error')?.message || 'Invalid rig extension.');
  }
  return {
    rig,
    tracks,
    extension: extRes.value,
    binding: input.binding ? cloneBinding(input.binding) : null
  };
}

export function computeBindMatrices(rig) {
  const worldRest = worldRestMatrices(rig);
  const inverseBind = inverseBindMatrices(rig);
  return {
    boneIds: rig.bones.map((b) => b.id),
    worldRest,
    inverseBind
  };
}

export function createBone(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const bones = cloneBonesList(doc.rig);
    const existingIds = new Set(bones.map((b) => b.id));
    if (bones.length >= INTERNAL_MAX_BONES) {
      return failResult([
        makeIssue('SKEL_MAX_BONES', 'error', `Skeleton exceeds internal app bound of ${INTERNAL_MAX_BONES} bones (not a Roblox platform limit).`)
      ]);
    }
    const parentId = args.parentId == null || args.parentId === '' ? null : String(args.parentId);
    if (parentId === null) {
      return failResult([makeIssue('SKEL_MULTI_ROOT', 'error', 'Cannot add a second root bone; specify parentId.')]);
    }
    if (!existingIds.has(parentId)) {
      return failResult([makeIssue('SKEL_PARENT_MISSING', 'error', `Parent bone "${parentId}" does not exist.`, { boneId: parentId })]);
    }
    const id = args.id ? String(args.id).trim() : uniqueId('bone', existingIds);
    if (!id || id.length > 128) {
      return failResult([makeIssue('SKEL_INVALID_ID', 'error', 'Bone id must be 1–128 non-empty characters.')]);
    }
    if (existingIds.has(id)) {
      return failResult([makeIssue('SKEL_DUP_ID', 'error', `Bone ID "${id}" already exists.`, { boneId: id })]);
    }
    let restTransform;
    if (args.worldTransform) {
      const worldMats = worldRestMatrices(doc.rig);
      const pIdx = doc.rig.boneIndexById.get(parentId);
      const pWorldInv = invert(worldMats[pIdx]);
      const targetWorld = composeMatrix(normalizeTransform(args.worldTransform));
      restTransform = decomposeMatrix(multiply(pWorldInv, targetWorld));
    } else {
      restTransform = normalizeTransform(args.restTransform ?? {});
    }

    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 120) : id;
    bones.push({ id, name, parentId, restTransform });

    const ext = cloneExtension(doc.extension);
    if (args.meta || args.attachment) {
      const meta = isPlainObject(args.meta) ? structuredClone(args.meta) : {};
      if (args.attachment !== undefined) {
        const normAtt = normalizeAttachment(args.attachment);
        if (normAtt) meta.attachment = normAtt;
      }
      ext.boneMeta[id] = meta;
    }
    return validateAndBuild(bones, cloneTracks(doc.tracks), ext, doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_CREATE_FAILED', 'error', err.message)]);
  }
}

export function createBranchChain(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const parentId = String(args.parentId ?? '');
    if (!doc.rig.boneIndexById.has(parentId)) {
      return failResult([makeIssue('SKEL_PARENT_MISSING', 'error', `Parent bone "${parentId}" does not exist.`, { boneId: parentId })]);
    }
    const specs = Array.isArray(args.specs) ? args.specs : null;
    const count = specs ? specs.length : Number(args.count ?? 0);
    if (!Number.isInteger(count) || count < 1) {
      return failResult([makeIssue('SKEL_CHAIN_COUNT', 'error', 'Chain requires at least 1 bone.')]);
    }
    if (doc.rig.bones.length + count > INTERNAL_MAX_BONES) {
      return failResult([
        makeIssue('SKEL_MAX_BONES', 'error', `Adding ${count} bones exceeds internal app bound of ${INTERNAL_MAX_BONES} bones (not a Roblox platform limit).`)
      ]);
    }
    const prefix = typeof args.prefix === 'string' && args.prefix.trim() ? args.prefix.trim() : 'chain';
    const offset = args.offset ? cloneVec3(args.offset) : [0, 0.25, 0];
    let cur = doc;
    let prevParent = parentId;
    const existing = new Set(doc.rig.bones.map((b) => b.id));
    for (let i = 0; i < count; i++) {
      const spec = specs ? specs[i] : {};
      const desiredId = spec.id ?? `${prefix}_${i + 1}`;
      const id = uniqueId(desiredId, existing);
      existing.add(id);
      const restTransform = spec.restTransform
        ? normalizeTransform(spec.restTransform)
        : { position: [...offset], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] };
      const meta = {};
      if (spec.side ?? args.side) meta.side = spec.side ?? args.side;
      if (spec.tags ?? args.tags) meta.tags = [...(spec.tags ?? args.tags)];
      const res = createBone(cur, {
        id,
        name: spec.name ?? id,
        parentId: prevParent,
        restTransform,
        ...(Object.keys(meta).length ? { meta } : {}),
        ...(spec.attachment ? { attachment: spec.attachment } : {})
      });
      if (!res.ok) return res;
      cur = res.value;
      prevParent = id;
    }
    return okResult(cur);
  } catch (err) {
    return failResult([makeIssue('SKEL_CHAIN_FAILED', 'error', err.message)]);
  }
}

export function renameBone(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    if (!doc.rig.boneIndexById.has(boneId)) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (!name) {
      return failResult([makeIssue('SKEL_INVALID_NAME', 'error', 'Bone display name must be non-empty.', { boneId })]);
    }
    const bones = cloneBonesList(doc.rig).map((b) => (b.id === boneId ? { ...b, name: name.slice(0, 120) } : b));
    return validateAndBuild(bones, cloneTracks(doc.tracks), cloneExtension(doc.extension), doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_RENAME_FAILED', 'error', err.message)]);
  }
}

export function reparentBone(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    const newParentId = args.newParentId == null || args.newParentId === '' ? null : String(args.newParentId);
    const byId = new Map(doc.rig.bones.map((b) => [b.id, b]));
    const target = byId.get(boneId);
    if (!target) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    if (boneId === doc.rig.rootId) {
      return failResult([makeIssue('SKEL_REPARENT_ROOT', 'error', 'Root bone cannot be reparented.', { boneId })]);
    }
    if (newParentId === null) {
      return failResult([makeIssue('SKEL_MULTI_ROOT', 'error', 'Reparenting to null would create multiple roots.', { boneId })]);
    }
    if (!byId.has(newParentId)) {
      return failResult([makeIssue('SKEL_PARENT_MISSING', 'error', `New parent "${newParentId}" does not exist.`, { boneId: newParentId })]);
    }
    if (newParentId === boneId) {
      return failResult([makeIssue('SKEL_CYCLE', 'error', `Bone "${boneId}" cannot be parented to itself.`, { boneId })]);
    }
    if (isDescendant(doc.rig, newParentId, boneId)) {
      return failResult([makeIssue('SKEL_CYCLE', 'error', `Reparenting "${boneId}" under descendant "${newParentId}" creates a cycle.`, { boneId })]);
    }
    if (target.parentId === newParentId) {
      return okResult({
        rig: createRig(cloneBonesList(doc.rig)),
        tracks: cloneTracks(doc.tracks),
        extension: cloneExtension(doc.extension),
        binding: doc.binding ? cloneBinding(doc.binding) : null
      });
    }

    const preserveWorld = args.preserveWorld !== false;
    const remapAnimation = args.remapAnimation !== false;
    const oldWorld = worldRestMatrices(doc.rig);
    const bones = cloneBonesList(doc.rig);
    const editBone = bones.find((b) => b.id === boneId);

    if (preserveWorld) {
      const bWorld = oldWorld[doc.rig.boneIndexById.get(boneId)];
      const newPWorldInv = invert(oldWorld[doc.rig.boneIndexById.get(newParentId)]);
      editBone.restTransform = decomposeMatrix(multiply(newPWorldInv, bWorld));
    }
    editBone.parentId = newParentId;

    let newTracks = cloneTracks(doc.tracks);
    if (remapAnimation && newTracks.some((t) => t.objectId === boneId)) {
      const oldRig = doc.rig;
      newTracks = newTracks.map((track) => {
        if (track.objectId !== boneId) return track;
        const keyframes = track.keyframes.map((kf) => {
          const oldWorldMap = collectWorldMap(oldRig, doc.tracks, kf.time);
          const boneWorld = oldWorldMap.get(boneId);
          const newParentWorld = oldWorldMap.get(newParentId);
          const localMat = multiply(invert(newParentWorld), boneWorld);
          return {
            ...kf,
            transform: decomposeMatrix(localMat)
          };
        });
        return createAnimationTrack(track.objectId, keyframes, track.step);
      });
    }

    return validateAndBuild(bones, newTracks, cloneExtension(doc.extension), doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_REPARENT_FAILED', 'error', err.message)]);
  }
}

export function deleteBone(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    const mode = args.mode ?? 'reparent-children';
    const remapWeights = args.remapWeights !== false;
    const remapAnimation = args.remapAnimation !== false;

    if (!doc.rig.boneIndexById.has(boneId)) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    if (boneId === doc.rig.rootId) {
      return failResult([makeIssue('SKEL_DELETE_ROOT', 'error', 'Cannot delete the root bone.', { boneId })]);
    }
    const target = doc.rig.bones.find((b) => b.id === boneId);
    const directChildren = doc.rig.bones.filter((b) => b.parentId === boneId);
    if (mode === 'fail' && directChildren.length > 0) {
      return failResult([makeIssue('SKEL_HAS_CHILDREN', 'error', `Bone "${boneId}" has ${directChildren.length} child bone(s).`, { boneId })]);
    }
    if (!['reparent-children', 'delete-subtree', 'fail'].includes(mode)) {
      return failResult([makeIssue('SKEL_INVALID_MODE', 'error', `Unsupported delete mode "${mode}".`)]);
    }

    const deletedSet = new Set(mode === 'delete-subtree' ? collectSubtreeIds(doc.rig, boneId) : [boneId]);
    const deletedToFallback = new Map();
    for (const delId of deletedSet) deletedToFallback.set(delId, target.parentId);

    const oldWorld = worldRestMatrices(doc.rig);
    const bones = [];
    for (const b of doc.rig.bones) {
      if (deletedSet.has(b.id)) continue;
      if (mode === 'reparent-children' && b.parentId === boneId) {
        const bWorld = oldWorld[doc.rig.boneIndexById.get(b.id)];
        const newPWorldInv = invert(oldWorld[doc.rig.boneIndexById.get(target.parentId)]);
        bones.push({
          id: b.id,
          name: b.name,
          parentId: target.parentId,
          restTransform: decomposeMatrix(multiply(newPWorldInv, bWorld))
        });
      } else {
        bones.push({
          id: b.id,
          name: b.name,
          parentId: b.parentId,
          restTransform: structuredClone(b.restTransform)
        });
      }
    }

    let tracks = cloneTracks(doc.tracks).filter((t) => !deletedSet.has(t.objectId));
    if (remapAnimation && mode === 'reparent-children') {
      const childIds = new Set(directChildren.map((c) => c.id));
      tracks = tracks.map((track) => {
        if (!childIds.has(track.objectId)) return track;
        const keyframes = track.keyframes.map((kf) => {
          const oldWorldMap = collectWorldMap(doc.rig, doc.tracks, kf.time);
          const childWorld = oldWorldMap.get(track.objectId);
          const newPWorld = oldWorldMap.get(target.parentId);
          return {
            ...kf,
            transform: decomposeMatrix(multiply(invert(newPWorld), childWorld))
          };
        });
        return createAnimationTrack(track.objectId, keyframes, track.step);
      });
    }

    const ext = cloneExtension(doc.extension);
    for (const delId of deletedSet) delete ext.boneMeta[delId];
    ext.constraints = ext.constraints.filter((c) => !deletedSet.has(c.boneId) && !(c.targetBoneId && deletedSet.has(c.targetBoneId)));
    if (ext.faceRig && isPlainObject(ext.faceRig)) {
      if (deletedSet.has(ext.faceRig.jawBone)) ext.faceRig.jawBone = null;
      if (Array.isArray(ext.faceRig.eyeBones)) ext.faceRig.eyeBones = ext.faceRig.eyeBones.filter((id) => !deletedSet.has(id));
      if (Array.isArray(ext.faceRig.browBones)) ext.faceRig.browBones = ext.faceRig.browBones.filter((id) => !deletedSet.has(id));
    }
    ext.correctives = ext.correctives.filter((c) => !(c && deletedSet.has(c.boneId)));

    const built = validateAndBuild(bones, tracks, ext, null);
    if (!built.ok) return built;

    let binding = null;
    let issues = [...built.issues];
    if (doc.binding) {
      if (remapWeights) {
        const mapped = remapWeightsForDeletedBones(doc.binding, built.value.rig, deletedToFallback);
        binding = mapped.binding;
        issues.push(...mapped.issues);
      } else {
        binding = cloneBinding(doc.binding);
      }
    }

    return okResult({ ...built.value, binding }, issues);
  } catch (err) {
    return failResult([makeIssue('SKEL_DELETE_FAILED', 'error', err.message)]);
  }
}

export function duplicateBoneSubtree(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    const byId = new Map(doc.rig.bones.map((b) => [b.id, b]));
    const rootBone = byId.get(boneId);
    if (!rootBone) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    const targetParentId = args.parentId === undefined ? rootBone.parentId : args.parentId;
    if (targetParentId === null) {
      return failResult([makeIssue('SKEL_MULTI_ROOT', 'error', 'Cannot duplicate root bone without specifying a parentId.', { boneId })]);
    }
    if (!byId.has(targetParentId)) {
      return failResult([makeIssue('SKEL_PARENT_MISSING', 'error', `Target parent "${targetParentId}" does not exist.`, { boneId: targetParentId })]);
    }

    const subtree = collectSubtreeIds(doc.rig, boneId);
    if (doc.rig.bones.length + subtree.length > INTERNAL_MAX_BONES) {
      return failResult([
        makeIssue('SKEL_MAX_BONES', 'error', `Duplicating ${subtree.length} bones exceeds internal app bound of ${INTERNAL_MAX_BONES} bones (not a Roblox platform limit).`)
      ]);
    }

    const suffix = typeof args.idSuffix === 'string' && args.idSuffix ? args.idSuffix : '_copy';
    const offset = args.transformOffset ? cloneVec3(args.transformOffset) : [0, 0, 0];
    const existingIds = new Set(doc.rig.bones.map((b) => b.id));
    const idMap = new Map();
    for (const oldId of subtree) {
      const requested = args.idMap?.[oldId] ?? `${oldId}${suffix}`;
      const newId = uniqueId(requested, existingIds);
      existingIds.add(newId);
      idMap.set(oldId, newId);
    }

    const bones = cloneBonesList(doc.rig);
    const oldWorld = worldRestMatrices(doc.rig);
    const newParentWorldInv = invert(oldWorld[doc.rig.boneIndexById.get(targetParentId)]);

    for (const oldId of subtree) {
      const src = byId.get(oldId);
      const newId = idMap.get(oldId);
      const isSubRoot = oldId === boneId;
      let restTransform;
      if (isSubRoot && targetParentId !== src.parentId) {
        restTransform = decomposeMatrix(multiply(newParentWorldInv, oldWorld[doc.rig.boneIndexById.get(oldId)]));
        restTransform.position = [
          restTransform.position[0] + offset[0],
          restTransform.position[1] + offset[1],
          restTransform.position[2] + offset[2]
        ];
      } else {
        restTransform = structuredClone(src.restTransform);
        if (isSubRoot) {
          restTransform.position = [
            restTransform.position[0] + offset[0],
            restTransform.position[1] + offset[1],
            restTransform.position[2] + offset[2]
          ];
        }
      }
      bones.push({
        id: newId,
        name: `${src.name}${suffix}`.slice(0, 120),
        parentId: isSubRoot ? targetParentId : idMap.get(src.parentId),
        restTransform
      });
    }

    const ext = cloneExtension(doc.extension);
    if (args.copyMeta !== false) {
      for (const oldId of subtree) {
        if (ext.boneMeta[oldId]) ext.boneMeta[idMap.get(oldId)] = structuredClone(ext.boneMeta[oldId]);
      }
    }
    if (args.copyConstraints !== false) {
      const cIds = new Set(ext.constraints.map((c) => c.id));
      const added = [];
      for (const c of ext.constraints) {
        if (!idMap.has(c.boneId)) continue;
        if (c.targetBoneId && !idMap.has(c.targetBoneId)) continue;
        const cid = uniqueId(`${c.id}${suffix}`, cIds);
        cIds.add(cid);
        added.push({
          ...structuredClone(c),
          id: cid,
          boneId: idMap.get(c.boneId),
          ...(c.targetBoneId ? { targetBoneId: idMap.get(c.targetBoneId) } : {})
        });
      }
      ext.constraints.push(...added);
    }

    const tracks = cloneTracks(doc.tracks);
    if (args.copyAnimation !== false) {
      for (const t of doc.tracks) {
        if (!idMap.has(t.objectId)) continue;
        tracks.push({
          ...structuredClone(t),
          objectId: idMap.get(t.objectId)
        });
      }
    }

    return validateAndBuild(bones, tracks, ext, doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_DUPLICATE_FAILED', 'error', err.message)]);
  }
}

export function mirrorBoneSubtree(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    const byId = new Map(doc.rig.bones.map((b) => [b.id, b]));
    const rootBone = byId.get(boneId);
    if (!rootBone) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    const targetParentId = args.parentId === undefined ? rootBone.parentId : args.parentId;
    if (targetParentId === null) {
      return failResult([makeIssue('SKEL_MULTI_ROOT', 'error', 'Cannot mirror root bone without specifying a parentId.', { boneId })]);
    }
    if (!byId.has(targetParentId)) {
      return failResult([makeIssue('SKEL_PARENT_MISSING', 'error', `Target parent "${targetParentId}" does not exist.`, { boneId: targetParentId })]);
    }

    const subtree = collectSubtreeIds(doc.rig, boneId);
    if (doc.rig.bones.length + subtree.length > INTERNAL_MAX_BONES) {
      return failResult([
        makeIssue('SKEL_MAX_BONES', 'error', `Mirroring ${subtree.length} bones exceeds internal app bound of ${INTERNAL_MAX_BONES} bones (not a Roblox platform limit).`)
      ]);
    }

    const idTransform = typeof args.idTransform === 'function' ? args.idTransform : mirrorBoneId;
    const existingIds = new Set(doc.rig.bones.map((b) => b.id));
    const idMap = new Map();
    for (const oldId of subtree) {
      const newId = uniqueId(idTransform(oldId), existingIds);
      existingIds.add(newId);
      idMap.set(oldId, newId);
    }

    const oldWorld = worldRestMatrices(doc.rig);
    const bones = cloneBonesList(doc.rig);

    for (const oldId of subtree) {
      const src = byId.get(oldId);
      const newId = idMap.get(oldId);
      let restTransform;
      if (oldId === boneId) {
        // Compute exact world-space reflection across YZ plane, then localize under targetParent.
        const srcWorld = decomposeMatrix(oldWorld[doc.rig.boneIndexById.get(oldId)]);
        const mirroredWorld = composeMatrix(mirrorTransformYZ(srcWorld));
        const targetParentWorldInv = invert(oldWorld[doc.rig.boneIndexById.get(targetParentId)]);
        restTransform = decomposeMatrix(multiply(targetParentWorldInv, mirroredWorld));
      } else {
        // Inside the subtree, diagonal YZ reflection commutes with diagonal local scales.
        restTransform = mirrorTransformYZ(src.restTransform);
      }
      bones.push({
        id: newId,
        name: mirrorBoneName(src.name).slice(0, 120),
        parentId: oldId === boneId ? targetParentId : idMap.get(src.parentId),
        restTransform
      });
    }

    const ext = cloneExtension(doc.extension);
    for (const oldId of subtree) {
      const meta = ext.boneMeta[oldId];
      if (!meta) continue;
      const copy = structuredClone(meta);
      if (copy.side !== undefined) copy.side = mirrorSide(copy.side);
      if (copy.attachment) {
        const mt = mirrorTransformYZ(copy.attachment);
        copy.attachment = {
          ...copy.attachment,
          name: mirrorBoneName(copy.attachment.name),
          position: mt.position,
          quaternion: mt.quaternion,
          scale: mt.scale
        };
      }
      ext.boneMeta[idMap.get(oldId)] = copy;
    }

    if (args.copyConstraints !== false) {
      const cIds = new Set(ext.constraints.map((c) => c.id));
      for (const c of [...ext.constraints]) {
        if (!idMap.has(c.boneId)) continue;
        if (c.targetBoneId && !idMap.has(c.targetBoneId)) continue;
        const cid = uniqueId(mirrorBoneId(c.id), cIds);
        cIds.add(cid);
        ext.constraints.push({
          ...structuredClone(c),
          id: cid,
          boneId: idMap.get(c.boneId),
          ...(c.targetBoneId ? { targetBoneId: idMap.get(c.targetBoneId) } : {})
        });
      }
    }

    const tracks = cloneTracks(doc.tracks);
    if (args.copyAnimation !== false) {
      for (const t of doc.tracks) {
        if (!idMap.has(t.objectId)) continue;
        const keyframes = t.keyframes.map((kf) => ({
          ...structuredClone(kf),
          transform: mirrorTransformYZ(kf.transform)
        }));
        tracks.push(createAnimationTrack(idMap.get(t.objectId), keyframes, t.step));
      }
    }

    return validateAndBuild(bones, tracks, ext, doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_MIRROR_FAILED', 'error', err.message)]);
  }
}

export function setRestPose(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    const boneIdx = doc.rig.boneIndexById.get(boneId);
    if (boneIdx === undefined) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    const preserveChildrenWorld = Boolean(args.preserveChildrenWorld);
    const animationPolicy = args.animationPolicy ?? 'keep-local';
    if (!['keep-local', 'retarget-delta'].includes(animationPolicy)) {
      return failResult([makeIssue('SKEL_INVALID_POLICY', 'error', `Unsupported animationPolicy "${animationPolicy}".`)]);
    }

    const oldWorld = worldRestMatrices(doc.rig);
    const oldBone = doc.rig.bones[boneIdx];
    const oldRestMat = composeMatrix(oldBone.restTransform);

    let newLocal;
    if (args.worldTransform) {
      const targetWorld = composeMatrix(normalizeTransform(args.worldTransform));
      if (oldBone.parentId) {
        const pWorldInv = invert(oldWorld[doc.rig.boneIndexById.get(oldBone.parentId)]);
        newLocal = decomposeMatrix(multiply(pWorldInv, targetWorld));
      } else {
        newLocal = decomposeMatrix(targetWorld);
      }
    } else if (args.restTransform) {
      newLocal = normalizeTransform(args.restTransform);
    } else {
      return failResult([makeIssue('SKEL_MISSING_TRANSFORM', 'error', 'restTransform or worldTransform is required.')]);
    }

    const newRestMat = composeMatrix(newLocal);
    const bones = cloneBonesList(doc.rig);
    const target = bones.find((b) => b.id === boneId);
    target.restTransform = newLocal;

    const childIds = new Set();
    if (preserveChildrenWorld) {
      const deltaInv = invert(newRestMat);
      const oldNewFactor = multiply(deltaInv, oldRestMat);
      for (const b of bones) {
        if (b.parentId !== boneId) continue;
        childIds.add(b.id);
        b.restTransform = decomposeMatrix(multiply(oldNewFactor, composeMatrix(b.restTransform)));
      }
    }

    let tracks = cloneTracks(doc.tracks);
    if (animationPolicy === 'retarget-delta') {
      const deltaParent = multiply(invert(oldRestMat), newRestMat);
      const deltaChild = multiply(invert(newRestMat), oldRestMat);
      tracks = tracks.map((track) => {
        if (track.objectId === boneId) {
          const keyframes = track.keyframes.map((kf) => ({
            ...kf,
            transform: decomposeMatrix(multiply(composeMatrix(kf.transform), deltaParent))
          }));
          return createAnimationTrack(track.objectId, keyframes, track.step);
        }
        if (childIds.has(track.objectId)) {
          const keyframes = track.keyframes.map((kf) => ({
            ...kf,
            transform: decomposeMatrix(multiply(deltaChild, composeMatrix(kf.transform)))
          }));
          return createAnimationTrack(track.objectId, keyframes, track.step);
        }
        return track;
      });
    }

    return validateAndBuild(bones, tracks, cloneExtension(doc.extension), doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_REST_FAILED', 'error', err.message)]);
  }
}

export function setAttachmentPoint(doc, args = {}) {
  try {
    if (!doc?.rig) return failResult([makeIssue('SKEL_DOC_INVALID', 'error', 'Valid skeleton doc is required.')]);
    const boneId = String(args.boneId ?? '');
    if (!doc.rig.boneIndexById.has(boneId)) {
      return failResult([makeIssue('SKEL_BONE_MISSING', 'error', `Bone "${boneId}" does not exist.`, { boneId })]);
    }
    const ext = cloneExtension(doc.extension);
    const normAtt = normalizeAttachment(args.attachment);
    if (normAtt === null) {
      if (ext.boneMeta[boneId]) delete ext.boneMeta[boneId].attachment;
    } else {
      ext.boneMeta[boneId] = { ...(ext.boneMeta[boneId] || {}), attachment: normAtt };
    }
    return validateAndBuild(cloneBonesList(doc.rig), cloneTracks(doc.tracks), ext, doc.binding);
  } catch (err) {
    return failResult([makeIssue('SKEL_ATTACHMENT_FAILED', 'error', err.message)]);
  }
}

export function removeAttachmentPoint(doc, args = {}) {
  return setAttachmentPoint(doc, { boneId: args?.boneId, attachment: null });
}

export function getAttachmentPoints(doc) {
  if (!doc?.rig) return [];
  const world = worldRestMatrices(doc.rig);
  const out = [];
  for (const [boneId, meta] of Object.entries(doc.extension?.boneMeta || {})) {
    if (!meta?.attachment) continue;
    const idx = doc.rig.boneIndexById.get(boneId);
    if (idx === undefined) continue;
    const bone = doc.rig.bones[idx];
    const attLocal = composeMatrix(meta.attachment);
    out.push({
      boneId,
      boneName: bone.name,
      attachment: structuredClone(meta.attachment),
      worldMatrix: multiply(world[idx], attLocal)
    });
  }
  return out;
}

export function remapAnimationTracks(oldRig, newRig, tracks = [], options = {}) {
  try {
    const idMap = options.idMap || {};
    const validOld = validateRigAnimationTracks(oldRig, tracks);
    const newIds = new Set(newRig.bones.map((b) => b.id));
    const remapped = [];
    const seen = new Set();
    const issues = [];
    for (const track of validOld) {
      const targetId = Object.hasOwn(idMap, track.objectId) ? idMap[track.objectId] : track.objectId;
      if (targetId === null) {
        issues.push(makeIssue('TRACK_DROPPED', 'info', `Dropped track for "${track.objectId}".`, { boneId: track.objectId }));
        continue;
      }
      if (!newIds.has(targetId)) {
        return failResult([makeIssue('TRACK_TARGET_MISSING', 'error', `Remapped bone "${targetId}" is missing in target rig.`, { boneId: targetId })]);
      }
      if (seen.has(targetId)) {
        return failResult([makeIssue('TRACK_DUPLICATE_TARGET', 'error', `Duplicate remapped track target "${targetId}".`, { boneId: targetId })]);
      }
      seen.add(targetId);
      remapped.push(createAnimationTrack(targetId, structuredClone(track.keyframes), track.step));
    }
    return okResult(remapped, issues);
  } catch (err) {
    return failResult([makeIssue('TRACK_REMAP_FAILED', 'error', err.message)]);
  }
}

export function createUndoStack(initialDoc, maxDepth = 64) {
  if (!Number.isInteger(maxDepth) || maxDepth < 1) throw new RangeError('maxDepth must be a positive integer.');
  const snap = (d) => createSkeletonDoc(d);
  let past = [];
  let present = snap(initialDoc);
  let future = [];
  return {
    current: () => snap(present),
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    depth: () => past.length,
    push(nextDoc) {
      past.push(present);
      if (past.length > maxDepth) past.shift();
      present = snap(nextDoc);
      future = [];
      return snap(present);
    },
    undo() {
      if (!past.length) return snap(present);
      future.push(present);
      present = past.pop();
      return snap(present);
    },
    redo() {
      if (!future.length) return snap(present);
      past.push(present);
      present = future.pop();
      return snap(present);
    }
  };
}

export function exportSkeletonSnapshot(doc) {
  const clean = createSkeletonDoc(doc);
  const bind = computeBindMatrices(clean.rig);
  return {
    bones: cloneBonesList(clean.rig),
    tracks: cloneTracks(clean.tracks),
    extension: cloneExtension(clean.extension),
    worldRest: bind.worldRest,
    inverseBind: bind.inverseBind,
    attachments: getAttachmentPoints(clean)
  };
}
