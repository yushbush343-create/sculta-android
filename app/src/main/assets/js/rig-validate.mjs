// Gap 5 (G5.14): Rig validation and pure, reversible repair suggestions.
// Pure operations: every repair returns a new cloned doc without mutating input.
// Uses shared conventions and guards from ./rig-contract.mjs.

import {
  RIG_CONVENTIONS,
  makeIssue,
  okResult,
  failResult,
  composeMatrix,
  multiply,
  invert,
  transformPoint,
  quatIdentity,
  quatLength,
  quatNormalize,
  worldRestMatrices,
  inverseBindMatrices,
  worldPoseMatrices,
  validateRigExtension,
  validateSkinBinding
} from './rig-contract.mjs';

const TARGET_PROFILES = Object.freeze({
  generic: Object.freeze({
    name: 'generic',
    maxBones: RIG_CONVENTIONS.internalMaxBones,
    maxInfluences: 4,
    maxTriangles: 200000,
    requireOriginRoot: false,
    forbidRootWeights: false,
    warnNonFrozenRest: false,
    supportsConstraints: true,
    supportsMorphs: true
  }),
  glb: Object.freeze({
    name: 'glb',
    maxBones: RIG_CONVENTIONS.internalMaxBones,
    maxInfluences: 4,
    maxTriangles: 200000,
    requireOriginRoot: false,
    forbidRootWeights: false,
    warnNonFrozenRest: false,
    supportsConstraints: false,
    supportsMorphs: true
  }),
  roblox: Object.freeze({
    name: 'roblox',
    maxBones: 256,
    maxInfluences: 4,
    maxTriangles: 20000,
    requireOriginRoot: true,
    forbidRootWeights: true,
    warnNonFrozenRest: true,
    supportsConstraints: false,
    supportsMorphs: false
  }),
  r15: Object.freeze({
    name: 'r15',
    maxBones: 256,
    maxInfluences: 4,
    maxTriangles: 20000,
    requireOriginRoot: true,
    forbidRootWeights: true,
    warnNonFrozenRest: true,
    supportsConstraints: false,
    supportsMorphs: false,
    requiredBones: Object.freeze([
      'LowerTorso', 'UpperTorso', 'Head',
      'LeftUpperArm', 'LeftLowerArm', 'LeftHand',
      'RightUpperArm', 'RightLowerArm', 'RightHand',
      'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot',
      'RightUpperLeg', 'RightLowerLeg', 'RightFoot'
    ])
  }),
  fbx: Object.freeze({
    name: 'fbx',
    maxBones: 0,
    maxInfluences: 0,
    maxTriangles: 200000,
    requireOriginRoot: false,
    forbidRootWeights: false,
    warnNonFrozenRest: false,
    supportsConstraints: false,
    supportsMorphs: false
  }),
  binaryfbx: Object.freeze({
    name: 'binaryfbx',
    maxBones: 256,
    maxInfluences: 4,
    maxTriangles: 500000,
    requireOriginRoot: false,
    forbidRootWeights: false,
    warnNonFrozenRest: true,
    supportsConstraints: false,
    supportsMorphs: true
  })
});

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isVec3Finite(v) {
  return Array.isArray(v) && v.length === 3 && v.every(isFiniteNum);
}

function isVec4Finite(v) {
  return Array.isArray(v) && v.length === 4 && v.every(isFiniteNum);
}

function cloneBone(b) {
  const tr = b.restTransform ?? {
    position: Array.isArray(b.position) ? b.position : [0, 0, 0],
    quaternion: Array.isArray(b.quaternion) ? b.quaternion : [0, 0, 0, 1],
    scale: Array.isArray(b.scale) ? b.scale : [1, 1, 1]
  };
  return {
    id: b.id,
    name: b.name,
    parentId: b.parentId ?? null,
    restTransform: {
      position: Array.isArray(tr.position) ? [...tr.position] : [0, 0, 0],
      quaternion: Array.isArray(tr.quaternion) ? [...tr.quaternion] : [0, 0, 0, 1],
      scale: Array.isArray(tr.scale) ? [...tr.scale] : [1, 1, 1]
    }
  };
}

function cloneBinding(binding) {
  if (!binding || typeof binding !== 'object') return binding ?? null;
  const indices = binding.indices instanceof Uint32Array
    ? new Uint32Array(binding.indices)
    : binding.indices instanceof Uint16Array
      ? new Uint16Array(binding.indices)
      : binding.indices;
  const weights = binding.weights instanceof Float32Array
    ? new Float32Array(binding.weights)
    : binding.weights;
  return {
    vertexCount: binding.vertexCount,
    influencesPerVertex: binding.influencesPerVertex,
    boneIds: Array.isArray(binding.boneIds) ? [...binding.boneIds] : binding.boneIds,
    indices,
    weights
  };
}

function cloneMesh(mesh) {
  if (!mesh || typeof mesh !== 'object') return mesh ?? null;
  return {
    ...mesh,
    positions: mesh.positions instanceof Float32Array
      ? new Float32Array(mesh.positions)
      : mesh.positions instanceof Float64Array
        ? new Float64Array(mesh.positions)
        : Array.isArray(mesh.positions) ? [...mesh.positions] : mesh.positions,
    indices: mesh.indices instanceof Uint32Array
      ? new Uint32Array(mesh.indices)
      : mesh.indices instanceof Uint16Array
        ? new Uint16Array(mesh.indices)
        : Array.isArray(mesh.indices) ? [...mesh.indices] : mesh.indices
  };
}

/**
 * Create a pure deep snapshot of a rig document suitable for undo/redo.
 */
export function buildDocSnapshot(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k === 'rig' && v && typeof v === 'object') {
      out.rig = {
        ...v,
        bones: Array.isArray(v.bones) ? v.bones.map(cloneBone) : []
      };
      if (v.boneIndexById instanceof Map) {
        out.rig.boneIndexById = new Map(out.rig.bones.map((b, i) => [b.id, i]));
      }
    } else if (k === 'binding') {
      out.binding = cloneBinding(v);
    } else if (k === 'mesh') {
      out.mesh = cloneMesh(v);
    } else if (k === 'inverseBindMatrices' && Array.isArray(v)) {
      out.inverseBindMatrices = v.map((m) => (Array.isArray(m) ? [...m] : m));
    } else if (k === 'extension' && v != null) {
      out.extension = structuredClone(v);
    } else if (k === 'tracks' && Array.isArray(v)) {
      out.tracks = structuredClone(v);
    } else {
      out[k] = structuredClone(v);
    }
  }
  return out;
}

export function restoreDocSnapshot(snapshot) {
  return buildDocSnapshot(snapshot);
}

function rebuildBoneIndex(rig) {
  const byId = new Map();
  rig.bones.forEach((b, i) => byId.set(b.id, i));
  rig.boneIndexById = byId;
  const roots = rig.bones.filter((b) => !b.parentId);
  if (roots.length === 1) rig.rootId = roots[0].id;
  return rig;
}

function getSafeRestPositions(bones) {
  const byId = new Map();
  for (const b of bones) if (!byId.has(b.id)) byId.set(b.id, b);
  const cache = new Map();
  const visiting = new Set();
  const getPos = (id) => {
    if (cache.has(id)) return cache.get(id);
    if (visiting.has(id)) return [0, 0, 0];
    const b = byId.get(id);
    if (!b) return [0, 0, 0];
    visiting.add(id);
    const tr = b.restTransform ?? b;
    const p = isVec3Finite(tr.position) ? tr.position : [0, 0, 0];
    const parentPos = b.parentId && byId.has(b.parentId) ? getPos(b.parentId) : [0, 0, 0];
    const world = [parentPos[0] + p[0], parentPos[1] + p[1], parentPos[2] + p[2]];
    visiting.delete(id);
    cache.set(id, world);
    return world;
  };
  return bones.map((b) => getPos(b.id));
}

function getPrimaryRootId(bones) {
  const root = bones.find((b) => !b.parentId);
  return root ? root.id : (bones[0]?.id ?? null);
}

function findHierarchyCycles(bones) {
  const byId = new Map();
  for (const b of bones) if (!byId.has(b.id)) byId.set(b.id, b);
  const cycles = [];
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  for (const b of bones) {
    if (state.get(b.id) === 2) continue;
    const chain = [];
    const seenAt = new Map();
    let cur = b;
    while (cur && state.get(cur.id) !== 2) {
      if (seenAt.has(cur.id)) {
        cycles.push(chain.slice(seenAt.get(cur.id)));
        break;
      }
      seenAt.set(cur.id, chain.length);
      chain.push(cur.id);
      state.set(cur.id, 1);
      const pid = cur.parentId;
      cur = pid && pid !== cur.id && byId.has(pid) ? byId.get(pid) : null;
    }
    for (const id of chain) state.set(id, 2);
  }
  return cycles;
}

function findConstraintCycles(constraints) {
  if (!Array.isArray(constraints) || !constraints.length) return [];
  const adj = new Map();
  for (const c of constraints) {
    if (!c || c.enabled === false || !c.boneId || !c.targetBoneId) continue;
    if (!adj.has(c.boneId)) adj.set(c.boneId, []);
    adj.get(c.boneId).push(c.targetBoneId);
  }
  const cycles = [];
  const state = new Map();
  const stack = [];
  const dfs = (u) => {
    state.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) ?? []) {
      if (state.get(v) === 1) {
        const idx = stack.indexOf(v);
        cycles.push(stack.slice(idx));
      } else if (!state.get(v)) {
        dfs(v);
      }
    }
    stack.pop();
    state.set(u, 2);
  };
  for (const node of adj.keys()) {
    if (!state.get(node)) dfs(node);
  }
  return cycles;
}

// ---------- Pure Repair Functions ----------

function makeDedupeBoneIdsRepair() {
  return {
    id: 'dedupe_bone_ids',
    label: 'Rename duplicate bone IDs uniquely',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const seen = new Set();
      for (const bone of next.rig.bones) {
        if (!bone.id || typeof bone.id !== 'string' || !bone.id.trim()) {
          let n = 1;
          let candidate = `bone_${n}`;
          while (seen.has(candidate)) candidate = `bone_${++n}`;
          bone.id = candidate;
          seen.add(candidate);
          continue;
        }
        if (seen.has(bone.id)) {
          let suffix = 2;
          let candidate = `${bone.id}__${suffix}`;
          while (seen.has(candidate)) candidate = `${bone.id}__${++suffix}`;
          bone.id = candidate;
        }
        seen.add(bone.id);
      }
      rebuildBoneIndex(next.rig);
      return next;
    }
  };
}

function makeDedupeBoneNamesRepair() {
  return {
    id: 'dedupe_bone_names',
    label: 'Make bone display names unique (keeps stable IDs)',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const seen = new Set();
      for (const bone of next.rig.bones) {
        const base = (bone.name && String(bone.name).trim()) || bone.id;
        let name = base;
        if (seen.has(name)) {
          let s = 2;
          while (seen.has(`${base}_${s}`)) s++;
          name = `${base}_${s}`;
        }
        bone.name = name;
        seen.add(name);
      }
      return next;
    }
  };
}

function makeFixSelfParentRepair(boneId) {
  return {
    id: `fix_self_parent:${boneId}`,
    label: `Detach self-parented bone "${boneId}"`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const otherRoot = next.rig.bones.find((b) => b.id !== boneId && !b.parentId)?.id ?? null;
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone && bone.parentId === bone.id) {
        bone.parentId = otherRoot;
      }
      rebuildBoneIndex(next.rig);
      return next;
    }
  };
}

function makeFixMissingParentRepair(boneId) {
  return {
    id: `fix_missing_parent:${boneId}`,
    label: `Reparent orphan bone "${boneId}" to root`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const validIds = new Set(next.rig.bones.map((b) => b.id));
      const rootId = next.rig.bones.find((b) => b.id !== boneId && (!b.parentId || !validIds.has(b.parentId)))?.id ?? null;
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone && bone.parentId && !validIds.has(bone.parentId)) {
        bone.parentId = rootId && rootId !== bone.id ? rootId : null;
      }
      rebuildBoneIndex(next.rig);
      return next;
    }
  };
}

function makeWrapMultiRootRepair() {
  return {
    id: 'wrap_multi_root',
    label: 'Insert origin scene_root bone above multiple roots',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const roots = next.rig.bones.filter((b) => !b.parentId);
      if (roots.length <= 1) return next;
      const existing = new Set(next.rig.bones.map((b) => b.id));
      let wrapperId = 'scene_root';
      let n = 2;
      while (existing.has(wrapperId)) wrapperId = `scene_root_${n++}`;
      const wrapper = {
        id: wrapperId,
        name: 'SceneRoot',
        parentId: null,
        restTransform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }
      };
      for (const r of roots) r.parentId = wrapperId;
      next.rig.bones.unshift(wrapper);
      rebuildBoneIndex(next.rig);
      if (next.inverseBindMatrices) {
        next.inverseBindMatrices = inverseBindMatrices(next.rig);
      }
      return next;
    }
  };
}

function makeBreakCycleRepair(boneId) {
  return {
    id: `break_cycle:${boneId}`,
    label: `Break hierarchy cycle at "${boneId}"`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone) bone.parentId = null;
      rebuildBoneIndex(next.rig);
      return next;
    }
  };
}

function makeNormalizeQuatRepair(boneId) {
  return {
    id: `normalize_quaternion:${boneId}`,
    label: `Normalize rest quaternion for "${boneId}"`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone) {
        const q = bone.restTransform?.quaternion;
        const ok = isVec4Finite(q) && quatLength(q) >= 1e-8;
        bone.restTransform.quaternion = ok ? quatNormalize(q) : quatIdentity();
      }
      return next;
    }
  };
}

function makeFixPositionRepair(boneId) {
  return {
    id: `fix_position:${boneId}`,
    label: `Replace non-finite position on "${boneId}" with zero`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone) {
        const p = bone.restTransform?.position;
        bone.restTransform.position = Array.isArray(p) && p.length === 3
          ? p.map((c) => (isFiniteNum(c) ? c : 0))
          : [0, 0, 0];
      }
      return next;
    }
  };
}

function makeFixScaleRepair(boneId) {
  return {
    id: `fix_scale:${boneId}`,
    label: `Fix zero/non-finite scale on "${boneId}"`,
    apply(doc) {
      const next = buildDocSnapshot(doc);
      const bone = next.rig.bones.find((b) => b.id === boneId);
      if (bone) {
        const s = bone.restTransform?.scale;
        bone.restTransform.scale = Array.isArray(s) && s.length === 3
          ? s.map((c) => (!isFiniteNum(c) || Math.abs(c) < 1e-6 ? 1 : c))
          : [1, 1, 1];
      }
      return next;
    }
  };
}

function makeRecomputeInverseBindsRepair() {
  return {
    id: 'recompute_inverse_binds',
    label: 'Recompute inverse bind matrices from world rest pose',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      next.inverseBindMatrices = inverseBindMatrices(next.rig);
      return next;
    }
  };
}

function makeNormalizeSkinWeightsRepair() {
  return {
    id: 'normalize_skin_weights',
    label: 'Clean and normalize skin weights across ALL slots simultaneously',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      if (!next.binding || !next.rig?.bones?.length) return next;
      const b = next.binding;
      const boneIds = next.rig.bones.map((x) => x.id);
      const oldToNew = b.boneIds.map((id) => boneIds.indexOf(id));
      const stride = b.influencesPerVertex;
      const bonePositions = getSafeRestPositions(next.rig.bones);
      const positions = next.mesh?.positions;
      const maxBone = boneIds.length;
      const useU32 = maxBone > 65535 || b.indices instanceof Uint32Array;
      const indices = useU32 ? new Uint32Array(b.vertexCount * stride) : new Uint16Array(b.vertexCount * stride);
      const weights = new Float32Array(b.vertexCount * stride);

      for (let v = 0; v < b.vertexCount; v++) {
        const base = v * stride;
        const combined = new Map();
        for (let k = 0; k < stride; k++) {
          const rawIdx = b.indices[base + k];
          const rawW = b.weights[base + k];
          if (!Number.isFinite(rawW) || rawW <= 0) continue;
          const mappedIdx = rawIdx < oldToNew.length ? oldToNew[rawIdx] : -1;
          if (mappedIdx < 0 || mappedIdx >= maxBone) continue;
          combined.set(mappedIdx, (combined.get(mappedIdx) ?? 0) + rawW);
        }
        const sorted = [...combined.entries()].sort((a, c) => c[1] - a[1] || a[0] - c[0]).slice(0, stride);
        let sum = sorted.reduce((s, e) => s + e[1], 0);
        if (sum <= 0 || sorted.length === 0) {
          // Nearest rest bone fallback
          let best = 0;
          if (positions && positions.length >= (v + 1) * 3) {
            const px = positions[v * 3], py = positions[v * 3 + 1], pz = positions[v * 3 + 2];
            let bestD2 = Infinity;
            for (let bi = 0; bi < bonePositions.length; bi++) {
              const bp = bonePositions[bi];
              const d2 = (px - bp[0]) ** 2 + (py - bp[1]) ** 2 + (pz - bp[2]) ** 2;
              if (d2 < bestD2) { bestD2 = d2; best = bi; }
            }
          }
          indices[base] = best;
          weights[base] = 1;
        } else {
          for (let k = 0; k < sorted.length; k++) {
            indices[base + k] = sorted[k][0];
            weights[base + k] = sorted[k][1] / sum;
          }
        }
      }
      next.binding = {
        vertexCount: b.vertexCount,
        influencesPerVertex: stride,
        boneIds,
        indices,
        weights
      };
      return next;
    }
  };
}

function makeCollapseInfluencesRepair(targetMax = 4) {
  return {
    id: 'collapse_skin_influences',
    label: `Collapse skin influences across all slots to top ${targetMax} and renormalize`,
    apply(doc) {
      const cleaned = makeNormalizeSkinWeightsRepair().apply(doc);
      if (!cleaned.binding || cleaned.binding.influencesPerVertex <= targetMax) return cleaned;
      const b = cleaned.binding;
      const srcStride = b.influencesPerVertex;
      const dstStride = targetMax;
      const useU32 = b.boneIds.length > 65535 || b.indices instanceof Uint32Array;
      const indices = useU32 ? new Uint32Array(b.vertexCount * dstStride) : new Uint16Array(b.vertexCount * dstStride);
      const weights = new Float32Array(b.vertexCount * dstStride);

      for (let v = 0; v < b.vertexCount; v++) {
        const sBase = v * srcStride;
        const dBase = v * dstStride;
        const map = new Map();
        for (let k = 0; k < srcStride; k++) {
          const w = b.weights[sBase + k];
          if (w > 0) {
            const bi = b.indices[sBase + k];
            map.set(bi, (map.get(bi) ?? 0) + w);
          }
        }
        const top = [...map.entries()].sort((a, c) => c[1] - a[1] || a[0] - c[0]).slice(0, dstStride);
        const sum = top.reduce((s, e) => s + e[1], 0) || 1;
        for (let k = 0; k < top.length; k++) {
          indices[dBase + k] = top[k][0];
          weights[dBase + k] = top[k][1] / sum;
        }
      }
      cleaned.binding = {
        vertexCount: b.vertexCount,
        influencesPerVertex: dstStride,
        boneIds: [...b.boneIds],
        indices,
        weights
      };
      return cleaned;
    }
  };
}

function makeClearRootWeightsRepair() {
  return {
    id: 'clear_root_weights',
    label: 'Transfer root bone weights to child bones and renormalize',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      if (!next.binding || !next.rig?.bones?.length) return next;
      const rootBone = next.rig.bones.find((b) => !b.parentId);
      if (!rootBone) return next;
      const b = next.binding;
      const rootIdx = b.boneIds.indexOf(rootBone.id);
      if (rootIdx < 0) return next;
      const firstChild = next.rig.bones.find((x) => x.parentId === rootBone.id);
      const fallbackIdx = firstChild ? b.boneIds.indexOf(firstChild.id) : -1;
      if (fallbackIdx < 0) return next; // single-bone rig cannot drop root weight

      const stride = b.influencesPerVertex;
      for (let v = 0; v < b.vertexCount; v++) {
        const base = v * stride;
        let hasRoot = false;
        const map = new Map();
        for (let k = 0; k < stride; k++) {
          const bi = b.indices[base + k];
          const w = b.weights[base + k];
          if (w <= 0) continue;
          if (bi === rootIdx) {
            hasRoot = true;
            map.set(fallbackIdx, (map.get(fallbackIdx) ?? 0) + w);
          } else {
            map.set(bi, (map.get(bi) ?? 0) + w);
          }
        }
        if (!hasRoot) continue;
        const sorted = [...map.entries()].sort((a, c) => c[1] - a[1]).slice(0, stride);
        const sum = sorted.reduce((s, e) => s + e[1], 0) || 1;
        for (let k = 0; k < stride; k++) {
          b.indices[base + k] = sorted[k]?.[0] ?? 0;
          b.weights[base + k] = sorted[k] ? sorted[k][1] / sum : 0;
        }
      }
      return next;
    }
  };
}

function makeSortDedupeTracksRepair() {
  return {
    id: 'sort_dedupe_tracks',
    label: 'Sort keyframes, dedupe timestamps, and prune broken tracks',
    apply(doc) {
      const next = buildDocSnapshot(doc);
      if (!Array.isArray(next.tracks) || !next.rig?.bones?.length) return next;
      const boneIds = new Set(next.rig.bones.map((b) => b.id));
      const byBone = new Map();
      for (const track of next.tracks) {
        if (!track || !boneIds.has(track.objectId)) continue;
        const byTime = new Map();
        for (const kf of Array.isArray(track.keyframes) ? track.keyframes : []) {
          if (!kf || !isFiniteNum(kf.time) || kf.time < 0) continue;
          const tr = kf.transform;
          if (!tr || !isVec3Finite(tr.position) || !isVec4Finite(tr.quaternion) || !isVec3Finite(tr.scale)) continue;
          const qLen = quatLength(tr.quaternion);
          if (qLen < 1e-8) continue;
          byTime.set(kf.time, {
            ...kf,
            transform: {
              position: [...tr.position],
              quaternion: quatNormalize(tr.quaternion),
              scale: [...tr.scale]
            }
          });
        }
        const keyframes = [...byTime.values()].sort((a, b) => a.time - b.time);
        if (keyframes.length) {
          byBone.set(track.objectId, { ...track, keyframes });
        }
      }
      next.tracks = [...byBone.values()];
      return next;
    }
  };
}

// ---------- Deformation Evaluation (LBS) ----------

function evaluateLbsPositions(mesh, rig, binding, ibm, poseTransforms) {
  const pos = mesh.positions;
  const vCount = binding.vertexCount;
  const stride = binding.influencesPerVertex;
  const worldPose = worldPoseMatrices(rig, poseTransforms);
  const rigIdx = new Map(rig.bones.map((b, i) => [b.id, i]));
  const skinMats = binding.boneIds.map((id) => {
    const bi = rigIdx.get(id);
    if (bi === undefined) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    return multiply(worldPose[bi], ibm[bi]);
  });

  const out = new Float64Array(vCount * 3);
  for (let v = 0; v < vCount; v++) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    let x = 0, y = 0, z = 0;
    const base = v * stride;
    for (let k = 0; k < stride; k++) {
      const w = binding.weights[base + k];
      if (!w || w <= 0) continue;
      const m = skinMats[binding.indices[base + k]];
      if (!m) continue;
      const tp = transformPoint(m, p);
      x += tp[0] * w;
      y += tp[1] * w;
      z += tp[2] * w;
    }
    out[v * 3] = x;
    out[v * 3 + 1] = y;
    out[v * 3 + 2] = z;
  }
  return out;
}

function measurePoseDeformation(mesh, rig, binding, poses) {
  const rest = mesh.positions;
  const indices = mesh.indices;
  if (!indices?.length || indices.length % 3 !== 0) return null;
  let ibm;
  try {
    ibm = inverseBindMatrices(rig);
  } catch {
    return null;
  }
  const restAreas = new Float64Array(indices.length / 3);
  const edges = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    const ax = rest[a * 3], ay = rest[a * 3 + 1], az = rest[a * 3 + 2];
    const ux = rest[b * 3] - ax, uy = rest[b * 3 + 1] - ay, uz = rest[b * 3 + 2] - az;
    const vx = rest[c * 3] - ax, vy = rest[c * 3 + 1] - ay, vz = rest[c * 3 + 2] - az;
    restAreas[t / 3] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
    for (const [p0, p1] of [[a, b], [b, c], [c, a]]) {
      const lo = Math.min(p0, p1), hi = Math.max(p0, p1);
      const key = `${lo}:${hi}`;
      if (!edges.has(key)) {
        const len = Math.hypot(
          rest[p0 * 3] - rest[p1 * 3],
          rest[p0 * 3 + 1] - rest[p1 * 3 + 1],
          rest[p0 * 3 + 2] - rest[p1 * 3 + 2]
        );
        if (len > 1e-8) edges.set(key, [p0, p1, len]);
      }
    }
  }

  let maxEdgeStretch = 1;
  let minEdgeRatio = 1;
  let collapsedFaces = 0;
  let stretchedEdges = 0;
  let compressedEdges = 0;
  let worstPose = null;

  for (const pose of poses) {
    const posed = evaluateLbsPositions(mesh, rig, binding, ibm, pose.transforms ?? pose);
    let poseMax = 1;
    for (const [p0, p1, restLen] of edges.values()) {
      const curLen = Math.hypot(
        posed[p0 * 3] - posed[p1 * 3],
        posed[p0 * 3 + 1] - posed[p1 * 3 + 1],
        posed[p0 * 3 + 2] - posed[p1 * 3 + 2]
      );
      const ratio = curLen / restLen;
      if (ratio > poseMax) poseMax = ratio;
      if (ratio > maxEdgeStretch) { maxEdgeStretch = ratio; worstPose = pose.name ?? 'pose'; }
      if (ratio < minEdgeRatio) minEdgeRatio = ratio;
      if (ratio > 2.2) stretchedEdges++;
      if (ratio < 0.25) compressedEdges++;
    }
    for (let t = 0; t < indices.length; t += 3) {
      const baseArea = restAreas[t / 3];
      if (baseArea < 1e-9) continue;
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      const ax = posed[a * 3], ay = posed[a * 3 + 1], az = posed[a * 3 + 2];
      const ux = posed[b * 3] - ax, uy = posed[b * 3 + 1] - ay, uz = posed[b * 3 + 2] - az;
      const vx = posed[c * 3] - ax, vy = posed[c * 3 + 1] - ay, vz = posed[c * 3 + 2] - az;
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
      if (area / baseArea < 0.05) collapsedFaces++;
    }
  }

  return {
    posesEvaluated: poses.length,
    maxEdgeStretch,
    minEdgeRatio,
    stretchedEdges,
    compressedEdges,
    collapsedFaces,
    worstPose
  };
}

// ---------- Main Validator ----------

export function validateRigDocument(doc, options = {}) {
  const issues = [];
  const targetName = options.target && TARGET_PROFILES[options.target] ? options.target : 'generic';
  const profile = TARGET_PROFILES[targetName];

  if (!doc || typeof doc !== 'object') {
    return failResult([makeIssue('DOC_INVALID', 'error', 'Rig document must be a plain object.')]);
  }
  const rig = doc.rig;
  if (!rig || !Array.isArray(rig.bones) || rig.bones.length === 0) {
    return failResult([makeIssue('HIER_EMPTY_RIG', 'error', 'Rig must contain at least one bone.')]);
  }

  const bones = rig.bones;
  const boneById = new Map();
  const duplicateIds = new Set();
  const nameCounts = new Map();

  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    if (!b || typeof b !== 'object') {
      issues.push(makeIssue('HIER_INVALID_BONE', 'error', `Bone entry at index ${i} must be an object.`));
      continue;
    }
    const id = typeof b.id === 'string' ? b.id.trim() : '';
    if (!id) {
      issues.push(makeIssue('HIER_EMPTY_BONE_ID', 'error', `Bone at index ${i} is missing a valid id.`, {
        repair: makeDedupeBoneIdsRepair()
      }));
      continue;
    }
    if (boneById.has(id)) {
      duplicateIds.add(id);
      issues.push(makeIssue('HIER_DUPLICATE_BONE_ID', 'error', `Duplicate bone ID "${id}".`, {
        boneId: id,
        repair: makeDedupeBoneIdsRepair()
      }));
    } else {
      boneById.set(id, b);
    }
    const displayName = b.name ?? id;
    nameCounts.set(displayName, (nameCounts.get(displayName) ?? 0) + 1);
  }

  for (const [name, count] of nameCounts) {
    if (count > 1) {
      issues.push(makeIssue('HIER_DUPLICATE_BONE_NAME', 'warning', `Bone display name "${name}" is used ${count} times.`, {
        repair: makeDedupeBoneNamesRepair()
      }));
    }
  }

  // Hierarchy checks: self-parent, missing parent, multiple roots, cycles
  const roots = [];
  for (const b of bones) {
    if (!b || typeof b.id !== 'string' || !b.id.trim()) continue;
    if (b.parentId == null || b.parentId === '') {
      roots.push(b);
      continue;
    }
    if (b.parentId === b.id) {
      issues.push(makeIssue('HIER_SELF_PARENT', 'error', `Bone "${b.id}" cannot parent itself.`, {
        boneId: b.id,
        repair: makeFixSelfParentRepair(b.id)
      }));
    } else if (!boneById.has(b.parentId)) {
      issues.push(makeIssue('HIER_MISSING_PARENT', 'error', `Bone "${b.id}" references missing parent "${b.parentId}".`, {
        boneId: b.id,
        repair: makeFixMissingParentRepair(b.id)
      }));
    }
  }

  const cycles = findHierarchyCycles(bones);
  for (const cycle of cycles) {
    const breakId = cycle[0];
    issues.push(makeIssue('HIER_CYCLE', 'error', `Hierarchy cycle detected: ${cycle.join(' -> ')} -> ${breakId}.`, {
      boneId: breakId,
      repair: makeBreakCycleRepair(breakId)
    }));
  }

  if (roots.length === 0 && cycles.length === 0) {
    issues.push(makeIssue('HIER_NO_ROOT', 'error', 'Rig has no root bone (a bone with parentId === null).'));
  } else if (roots.length > 1) {
    issues.push(makeIssue('HIER_MULTIPLE_ROOTS', 'error', `Rig has ${roots.length} root bones (${roots.map((r) => r.id).join(', ')}); expected 1.`, {
      repair: makeWrapMultiRootRepair()
    }));
  }

  // Transform validity checks
  let transformsValid = true;
  for (const b of bones) {
    if (!b || !b.id) continue;
    const tr = b.restTransform ?? b;
    const pos = tr.position ?? [0, 0, 0];
    const quat = tr.quaternion ?? [0, 0, 0, 1];
    const scale = tr.scale ?? [1, 1, 1];

    if (!isVec3Finite(pos)) {
      transformsValid = false;
      issues.push(makeIssue('XFORM_INVALID_POSITION', 'error', `Bone "${b.id}" has non-finite rest position.`, {
        boneId: b.id,
        repair: makeFixPositionRepair(b.id)
      }));
    }
    if (!isVec4Finite(quat)) {
      transformsValid = false;
      issues.push(makeIssue('XFORM_INVALID_QUAT', 'error', `Bone "${b.id}" has non-finite rest quaternion.`, {
        boneId: b.id,
        repair: makeNormalizeQuatRepair(b.id)
      }));
    } else {
      const qLen = quatLength(quat);
      if (qLen < 1e-8) {
        transformsValid = false;
        issues.push(makeIssue('XFORM_ZERO_QUAT', 'error', `Bone "${b.id}" has zero-length rest quaternion.`, {
          boneId: b.id,
          repair: makeNormalizeQuatRepair(b.id)
        }));
      } else if (Math.abs(qLen - 1) > 1e-4) {
        issues.push(makeIssue('XFORM_NONUNIT_QUAT', 'error', `Bone "${b.id}" rest quaternion length is ${qLen.toFixed(5)} (expected 1).`, {
          boneId: b.id,
          repair: makeNormalizeQuatRepair(b.id)
        }));
      }
    }
    if (!isVec3Finite(scale) || scale.some((c) => Math.abs(c) < 1e-6)) {
      transformsValid = false;
      issues.push(makeIssue('XFORM_INVALID_SCALE', 'error', `Bone "${b.id}" has zero or non-finite rest scale.`, {
        boneId: b.id,
        repair: makeFixScaleRepair(b.id)
      }));
    } else if (scale.some((c) => c < 0)) {
      issues.push(makeIssue('XFORM_NEGATIVE_SCALE', 'warning', `Bone "${b.id}" has negative rest scale; check normals and exports.`, {
        boneId: b.id
      }));
    }
  }

  // Inverse bind matrix checks
  const canComputeWorld = duplicateIds.size === 0 && cycles.length === 0 && roots.length === 1 && transformsValid &&
    !issues.some((i) => i.code === 'HIER_SELF_PARENT' || i.code === 'HIER_MISSING_PARENT');

  if (doc.inverseBindMatrices != null) {
    if (!Array.isArray(doc.inverseBindMatrices) || doc.inverseBindMatrices.length !== bones.length) {
      issues.push(makeIssue('BIND_MATRIX_COUNT', 'error', `Expected ${bones.length} inverse bind matrices, got ${doc.inverseBindMatrices?.length}.`, {
        repair: canComputeWorld ? makeRecomputeInverseBindsRepair() : undefined
      }));
    } else if (canComputeWorld) {
      try {
        const expected = inverseBindMatrices(rig);
        let maxDiff = 0;
        let badBoneId = null;
        for (let i = 0; i < bones.length; i++) {
          const got = doc.inverseBindMatrices[i];
          if (!Array.isArray(got) || got.length !== 16 || !got.every(isFiniteNum)) {
            maxDiff = Infinity;
            badBoneId = bones[i].id;
            break;
          }
          for (let k = 0; k < 16; k++) {
            const d = Math.abs(got[k] - expected[i][k]);
            if (d > maxDiff) { maxDiff = d; badBoneId = bones[i].id; }
          }
        }
        if (maxDiff > 1e-3) {
          issues.push(makeIssue('BIND_MATRIX_MISMATCH', 'error', `Inverse bind matrix mismatch (max diff ${maxDiff.toExponential(2)}) at bone "${badBoneId}".`, {
            boneId: badBoneId,
            repair: makeRecomputeInverseBindsRepair()
          }));
        }
      } catch (e) {
        issues.push(makeIssue('BIND_MATRIX_SINGULAR', 'error', `Could not compute inverse bind matrices: ${e.message}.`));
      }
    }
  }

  // Mesh checks
  let triangleCount = 0;
  let vertexCount = 0;
  if (doc.mesh) {
    const pos = doc.mesh.positions;
    const idx = doc.mesh.indices;
    if (!pos || !pos.length || pos.length % 3 !== 0) {
      issues.push(makeIssue('MESH_INVALID_POSITIONS', 'error', 'Mesh positions must be a non-empty flat XYZ array.'));
    } else {
      vertexCount = pos.length / 3;
      let nonfinite = false;
      for (let i = 0; i < pos.length; i++) {
        if (!isFiniteNum(pos[i])) { nonfinite = true; break; }
      }
      if (nonfinite) {
        issues.push(makeIssue('MESH_NONFINITE_POSITION', 'error', 'Mesh contains non-finite vertex positions.'));
      }
    }
    if (!idx || !idx.length || idx.length % 3 !== 0) {
      issues.push(makeIssue('MESH_INVALID_INDICES', 'error', 'Mesh triangle indices must be a non-empty multiple of 3.'));
    } else {
      triangleCount = idx.length / 3;
      let oob = false;
      for (let i = 0; i < idx.length; i++) {
        const vi = idx[i];
        if (!Number.isInteger(vi) || vi < 0 || vi >= vertexCount) { oob = true; break; }
      }
      if (oob) {
        issues.push(makeIssue('MESH_INDEX_OOB', 'error', 'Mesh triangle index is out of range for vertex count.'));
      }
    }
    if (profile.maxTriangles > 0 && triangleCount > profile.maxTriangles) {
      issues.push(makeIssue('TARGET_TRIANGLE_LIMIT', 'error', `Mesh has ${triangleCount} triangles; ${profile.name} profile limit is ${profile.maxTriangles}.`));
    }
  }

  // Skin binding checks (via rig-contract.mjs) + reversible repair attachment
  if (doc.binding) {
    const skinRes = validateSkinBinding(doc.binding, { bones });
    const normalizeRepair = makeNormalizeSkinWeightsRepair();
    for (const iss of skinRes.issues) {
      if (iss.code === 'SKIN_EXTENDED_INFLUENCES') {
        issues.push(makeIssue(iss.code, iss.severity, iss.message, {
          repair: makeCollapseInfluencesRepair(4)
        }));
      } else if (
        iss.code === 'SKIN_UNASSIGNED_VERTEX' ||
        iss.code === 'SKIN_UNNORMALIZED_VERTEX' ||
        iss.code === 'SKIN_NEGATIVE_WEIGHT' ||
        iss.code === 'SKIN_NONFINITE_WEIGHT' ||
        iss.code === 'SKIN_INDEX_OUT_OF_RANGE' ||
        iss.code === 'SKIN_UNKNOWN_BONE_ID'
      ) {
        issues.push(makeIssue(iss.code, iss.severity, iss.message, {
          vertex: iss.vertex,
          boneId: iss.boneId,
          repair: normalizeRepair
        }));
      } else {
        issues.push(iss);
      }
    }
    if (doc.mesh && vertexCount > 0 && doc.binding.vertexCount !== vertexCount) {
      issues.push(makeIssue('SKIN_VERTEX_COUNT_MISMATCH', 'error', `SkinBinding vertexCount (${doc.binding.vertexCount}) does not match mesh (${vertexCount}).`));
    }
    if (profile.maxInfluences > 0 && doc.binding.influencesPerVertex > profile.maxInfluences) {
      issues.push(makeIssue('TARGET_INFLUENCE_LIMIT', 'error', `${profile.name} target allows at most ${profile.maxInfluences} influences/vertex, got ${doc.binding.influencesPerVertex}.`, {
        repair: makeCollapseInfluencesRepair(profile.maxInfluences)
      }));
    }
  }

  // Track checks
  if (Array.isArray(doc.tracks)) {
    const fixTracks = makeSortDedupeTracksRepair();
    const seenTrackBones = new Set();
    for (const track of doc.tracks) {
      if (!track || typeof track !== 'object') {
        issues.push(makeIssue('TRACK_INVALID', 'error', 'Track entry must be an object.', { repair: fixTracks }));
        continue;
      }
      if (!boneById.has(track.objectId)) {
        issues.push(makeIssue('TRACK_UNKNOWN_BONE', 'error', `Track targets unknown bone "${String(track.objectId)}".`, {
          boneId: track.objectId,
          repair: fixTracks
        }));
      }
      if (seenTrackBones.has(track.objectId)) {
        issues.push(makeIssue('TRACK_DUPLICATE_BONE', 'error', `Duplicate track for bone "${track.objectId}".`, {
          boneId: track.objectId,
          repair: fixTracks
        }));
      }
      seenTrackBones.add(track.objectId);
      const kfs = Array.isArray(track.keyframes) ? track.keyframes : [];
      if (!kfs.length) {
        issues.push(makeIssue('TRACK_EMPTY', 'info', `Track for bone "${track.objectId}" has no keyframes.`, {
          boneId: track.objectId
        }));
      }
      const seenTimes = new Set();
      let prevTime = -Infinity;
      let reportedUnsorted = false;
      for (const kf of kfs) {
        if (!kf || !isFiniteNum(kf.time) || kf.time < 0) {
          issues.push(makeIssue('TRACK_INVALID_TIME', 'error', `Track "${track.objectId}" has invalid keyframe time.`, {
            boneId: track.objectId,
            repair: fixTracks
          }));
          continue;
        }
        if (seenTimes.has(kf.time)) {
          issues.push(makeIssue('TRACK_DUPLICATE_TIME', 'error', `Track "${track.objectId}" has duplicate keyframe time ${kf.time}.`, {
            boneId: track.objectId,
            repair: fixTracks
          }));
        }
        if (kf.time < prevTime && !reportedUnsorted) {
          reportedUnsorted = true;
          issues.push(makeIssue('TRACK_UNSORTED_TIMES', 'error', `Track "${track.objectId}" has unsorted keyframe times.`, {
            boneId: track.objectId,
            repair: fixTracks
          }));
        }
        seenTimes.add(kf.time);
        prevTime = kf.time;
        const tr = kf.transform;
        if (!tr || !isVec3Finite(tr.position) || !isVec4Finite(tr.quaternion) || !isVec3Finite(tr.scale) || quatLength(tr.quaternion) < 1e-8) {
          issues.push(makeIssue('TRACK_INVALID_TRANSFORM', 'error', `Track "${track.objectId}" has invalid keyframe transform at t=${kf.time}.`, {
            boneId: track.objectId,
            repair: fixTracks
          }));
        }
      }
    }
  }

  // Rig extension checks (via rig-contract.mjs) + constraint cycle check
  if (doc.extension != null) {
    const extRes = validateRigExtension({ bones }, doc.extension);
    issues.push(...extRes.issues);
    const cCycles = findConstraintCycles(doc.extension.constraints);
    for (const cyc of cCycles) {
      issues.push(makeIssue('CONSTRAINT_CYCLE', 'error', `Constraint dependency cycle detected: ${cyc.join(' -> ')} -> ${cyc[0]}.`, {
        boneId: cyc[0]
      }));
    }
    if (!profile.supportsConstraints && Array.isArray(doc.extension.constraints) && doc.extension.constraints.length > 0) {
      issues.push(makeIssue('TARGET_CONSTRAINTS_BAKED', 'warning', `${profile.name} export cannot preserve live constraints; bake tracks before export.`));
    }
  }

  // Target profile checks
  if (profile.maxBones === 0 && bones.length > 0) {
    issues.push(makeIssue('TARGET_RIG_UNSUPPORTED', 'error', `${profile.name} format does not support skeletal rigs.`));
  } else if (bones.length > profile.maxBones) {
    issues.push(makeIssue('TARGET_BONE_LIMIT', 'error', `Rig has ${bones.length} bones; ${profile.name} limit is ${profile.maxBones}.`));
  }

  if (profile.requiredBones) {
    const ids = new Set(bones.map((b) => b.id));
    for (const req of profile.requiredBones) {
      if (!ids.has(req)) {
        issues.push(makeIssue('TARGET_MISSING_REQUIRED_BONE', 'error', `${profile.name} profile requires bone "${req}".`, { boneId: req }));
      }
    }
  }

  if (roots.length === 1) {
    const rootBone = roots[0];
    if (profile.requireOriginRoot) {
      const p = rootBone.restTransform?.position ?? [0, 0, 0];
      if (isVec3Finite(p) && Math.hypot(p[0], p[1], p[2]) > 1e-4) {
        issues.push(makeIssue('TARGET_ROOT_OFFSET', 'warning', `Root bone "${rootBone.id}" pivot is offset from origin [${p.map((v) => v.toFixed(3)).join(', ')}].`, {
          boneId: rootBone.id
        }));
      }
    }
    if (profile.forbidRootWeights && doc.binding?.boneIds && doc.binding.weights) {
      const rootIdx = doc.binding.boneIds.indexOf(rootBone.id);
      if (rootIdx >= 0) {
        let weightedCount = 0;
        const stride = doc.binding.influencesPerVertex;
        for (let v = 0; v < doc.binding.vertexCount; v++) {
          const base = v * stride;
          for (let k = 0; k < stride; k++) {
            if (doc.binding.indices[base + k] === rootIdx && doc.binding.weights[base + k] > 1e-6) {
              weightedCount++;
              break;
            }
          }
        }
        if (weightedCount > 0) {
          issues.push(makeIssue('TARGET_ROOT_WEIGHTS', 'warning', `Root bone "${rootBone.id}" influences ${weightedCount} vertices; remove root weights for ${profile.name}.`, {
            boneId: rootBone.id,
            repair: makeClearRootWeightsRepair()
          }));
        }
      }
    }
  }

  if (profile.warnNonFrozenRest) {
    for (const b of bones) {
      const tr = b.restTransform ?? b;
      const s = tr.scale ?? [1, 1, 1];
      if (isVec3Finite(s) && s.some((c) => Math.abs(c - 1) > 1e-4)) {
        issues.push(makeIssue('TARGET_UNFROZEN_SCALE', 'warning', `Bone "${b.id}" has non-unit rest scale for ${profile.name} export.`, {
          boneId: b.id
        }));
      }
    }
  }

  // Optional pose deformation check
  let deformation = null;
  if (Array.isArray(options.poses) && options.poses.length > 0 && doc.mesh && doc.binding && canComputeWorld) {
    deformation = measurePoseDeformation(doc.mesh, rig, doc.binding, options.poses);
    if (deformation) {
      if (deformation.collapsedFaces > 0) {
        issues.push(makeIssue('DEFORM_COLLAPSED_FACES', 'warning', `Pose "${deformation.worstPose ?? 'sample'}" collapses ${deformation.collapsedFaces} triangle(s).`));
      }
      if (deformation.maxEdgeStretch > 2.2) {
        issues.push(makeIssue('DEFORM_EXCESSIVE_STRETCH', 'warning', `Pose "${deformation.worstPose ?? 'sample'}" stretches edges up to ${deformation.maxEdgeStretch.toFixed(2)}x rest length.`));
      }
      if (deformation.minEdgeRatio < 0.25) {
        issues.push(makeIssue('DEFORM_EXCESSIVE_COMPRESSION', 'warning', `Pose "${deformation.worstPose ?? 'sample'}" compresses edges down to ${deformation.minEdgeRatio.toFixed(2)}x rest length.`));
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;
  const repairableCount = new Set(issues.filter((i) => i.repair?.id).map((i) => i.repair.id)).size;

  const report = {
    valid: errorCount === 0,
    target: profile.name,
    errorCount,
    warningCount,
    infoCount,
    repairableCount,
    deformation,
    stats: {
      boneCount: bones.length,
      rootCount: roots.length,
      vertexCount,
      triangleCount,
      trackCount: Array.isArray(doc.tracks) ? doc.tracks.length : 0,
      influencesPerVertex: doc.binding?.influencesPerVertex ?? 0
    }
  };
  return errorCount === 0 ? okResult(report, issues) : failResult(issues, report);
}

/**
 * Apply a single pure reversible repair by issue object or repair ID.
 */
export function applyRepair(doc, issueOrRepairId, options = {}) {
  const report = validateRigDocument(doc, options);
  const repairId = typeof issueOrRepairId === 'string'
    ? issueOrRepairId
    : issueOrRepairId?.repair?.id;
  if (!repairId) {
    return failResult([makeIssue('REPAIR_INVALID', 'error', 'A valid issue or repair ID is required.')]);
  }
  const match = report.issues.find((i) => i.repair?.id === repairId);
  if (!match) {
    return failResult([makeIssue('REPAIR_NOT_FOUND', 'error', `Repair "${repairId}" is not applicable to this document.`)]);
  }
  const newDoc = match.repair.apply(doc);
  return okResult(newDoc);
}

/**
 * Preview the effect of a single repair without mutating doc.
 */
export function previewRepair(doc, issueOrRepairId, options = {}) {
  const before = validateRigDocument(doc, options);
  const applied = applyRepair(doc, issueOrRepairId, options);
  if (!applied.ok) return applied;
  const after = validateRigDocument(applied.value, options);
  const delta = {
    errorCount: after.value.errorCount - before.value.errorCount,
    warningCount: after.value.warningCount - before.value.warningCount,
    boneCount: after.value.stats.boneCount - before.value.stats.boneCount,
    influencesPerVertex: after.value.stats.influencesPerVertex - before.value.stats.influencesPerVertex
  };
  const changed =
    delta.errorCount !== 0 ||
    delta.warningCount !== 0 ||
    delta.boneCount !== 0 ||
    delta.influencesPerVertex !== 0;
  return okResult({ before: before.value, after: after.value, delta, changed });
}

const REPAIR_PRIORITY = [
  'dedupe_bone_ids',
  'fix_self_parent:',
  'fix_missing_parent:',
  'break_cycle:',
  'wrap_multi_root',
  'fix_position:',
  'normalize_quaternion:',
  'fix_scale:',
  'recompute_inverse_binds',
  'collapse_skin_influences',
  'normalize_skin_weights',
  'clear_root_weights',
  'sort_dedupe_tracks',
  'dedupe_bone_names'
];

function repairRank(id) {
  for (let i = 0; i < REPAIR_PRIORITY.length; i++) {
    if (id === REPAIR_PRIORITY[i] || id.startsWith(REPAIR_PRIORITY[i])) return i;
  }
  return REPAIR_PRIORITY.length;
}

/**
 * Iteratively apply all safe, deterministic repairs to a pure copy of doc.
 */
export function applyAllSafeRepairs(doc, options = {}) {
  const maxPasses = Math.max(1, Math.min(64, options.maxPasses ?? 32));
  let current = buildDocSnapshot(doc);
  if (!current) {
    return failResult([makeIssue('DOC_INVALID', 'error', 'Rig document must be a plain object.')]);
  }
  const applied = [];
  const attempted = new Set();

  for (let pass = 0; pass < maxPasses; pass++) {
    const res = validateRigDocument(current, options);
    const candidates = res.issues
      .filter((i) => i.repair?.id && !attempted.has(i.repair.id) && (i.severity === 'error' || options.includeWarnings !== false))
      .sort((a, b) => repairRank(a.repair.id) - repairRank(b.repair.id));
    if (!candidates.length) break;
    const pick = candidates[0];
    attempted.add(pick.repair.id);
    current = pick.repair.apply(current);
    applied.push({ id: pick.repair.id, label: pick.repair.label, code: pick.code });
  }

  const finalRes = validateRigDocument(current, options);
  return okResult({
    doc: current,
    applied,
    remaining: finalRes.issues
  }, finalRes.issues);
}

export { TARGET_PROFILES };
