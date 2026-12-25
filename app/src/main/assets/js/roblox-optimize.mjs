// Gap 5 (G5.13): Roblox bone and weight optimization.
// Limits grounded in official Roblox Creator Hub documentation:
// - General & Character body specs: https://create.roblox.com/docs/art/modeling/specifications
// - Character bodies: https://create.roblox.com/docs/avatar/character-bodies/specifications
// - Dynamic heads: https://create.roblox.com/docs/art/characters/facial-animation/create-basic-heads
// - Layered accessories: https://create.roblox.com/docs/avatar/layered-accessories/specifications
// - EditableMesh Bone API: https://create.roblox.com/docs/reference/engine/classes/EditableMesh
// - Onboarding for artists: https://create.roblox.com/docs/onboarding/artists

import {
  makeIssue,
  okResult,
  failResult,
  validateSkinBinding
} from './rig-contract.mjs';
import { createRig } from './rigging-core.mjs';
import { buildDocSnapshot } from './rig-validate.mjs';
import { evaluateLBS } from './deform-correctives.mjs';

export const ROBLOX_LIMITS = Object.freeze({
  maxInfluencesPerVertex: 4,
  maxTrianglesPerMesh: 20000,
  maxTrianglesLayeredAccessory: 4000,
  maxMeshDimensionStuds: 2048,
  maxBonesInternal: 256,
  maxOptionalR15Bones: 37,
  recommendedMaxFaceJoints: 50,
  maxBoneNameLength: 100,
  maxTextureSize: 4096, // creator-docs art/modeling/texture-specifications.md
  forbidRootWeights: true,
  requireOriginRoot: true,
  requireFrozenTransforms: true,
  supportsBlendShapesForFace: false
});

/**
 * Combine and reduce skin influences across ALL slots simultaneously per vertex.
 * NEVER normalizes two attribute sets independently.
 */
export function combineInfluencesAcrossAllSlots(binding, maxInfluences = ROBLOX_LIMITS.maxInfluencesPerVertex) {
  if (!binding || typeof binding !== 'object') {
    return failResult([makeIssue('ROBLOX_INVALID_BINDING', 'error', 'A valid SkinBinding is required.')]);
  }
  const targetK = Math.max(1, Math.min(32, Math.floor(maxInfluences)));
  const srcK = binding.influencesPerVertex;
  const vCount = binding.vertexCount;
  const useU32 = binding.boneIds.length > 65535 || binding.indices instanceof Uint32Array;
  const indices = useU32 ? new Uint32Array(vCount * targetK) : new Uint16Array(vCount * targetK);
  const weights = new Float32Array(vCount * targetK);

  let maxDiscardedWeight = 0;
  let sumDiscardedWeight = 0;
  let affectedVertices = 0;

  for (let v = 0; v < vCount; v++) {
    const sBase = v * srcK;
    const dBase = v * targetK;
    const merged = new Map();
    let totalRaw = 0;

    for (let k = 0; k < srcK; k++) {
      const w = binding.weights[sBase + k];
      const bi = binding.indices[sBase + k];
      if (!Number.isFinite(w) || w <= 0 || bi >= binding.boneIds.length) continue;
      merged.set(bi, (merged.get(bi) ?? 0) + w);
      totalRaw += w;
    }

    const sorted = [...merged.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const kept = sorted.slice(0, targetK);
    const dropped = sorted.slice(targetK);
    const keptSum = kept.reduce((s, e) => s + e[1], 0);
    const droppedSum = dropped.reduce((s, e) => s + e[1], 0);

    if (droppedSum > 0) {
      affectedVertices++;
      const frac = totalRaw > 0 ? droppedSum / totalRaw : droppedSum;
      if (frac > maxDiscardedWeight) maxDiscardedWeight = frac;
      sumDiscardedWeight += frac;
    }

    if (keptSum <= 0) {
      indices[dBase] = 0;
      weights[dBase] = 1;
    } else {
      for (let k = 0; k < kept.length; k++) {
        indices[dBase + k] = kept[k][0];
        weights[dBase + k] = kept[k][1] / keptSum;
      }
    }
  }

  return okResult({
    binding: {
      vertexCount: vCount,
      influencesPerVertex: targetK,
      boneIds: [...binding.boneIds],
      indices,
      weights
    },
    stats: {
      sourceInfluences: srcK,
      targetInfluences: targetK,
      affectedVertices,
      maxDiscardedWeight,
      meanDiscardedWeight: vCount ? sumDiscardedWeight / vCount : 0
    }
  });
}

/**
 * Find bones with zero vertex weight that are not root, not protected,
 * not attachment anchors, and have no weighted descendants.
 */
function findPrunableBones(doc, protectedIds = new Set()) {
  const bones = doc.rig.bones;
  const binding = doc.binding;
  const weightedBoneIds = new Set();

  if (binding?.boneIds && binding.weights) {
    const stride = binding.influencesPerVertex;
    for (let v = 0; v < binding.vertexCount; v++) {
      const base = v * stride;
      for (let k = 0; k < stride; k++) {
        if (binding.weights[base + k] > 1e-6) {
          const id = binding.boneIds[binding.indices[base + k]];
          if (id) weightedBoneIds.add(id);
        }
      }
    }
  }

  const keep = new Set(protectedIds);
  const byId = new Map(bones.map((b) => [b.id, b]));
  // Always keep root
  const root = bones.find((b) => !b.parentId);
  if (root) keep.add(root.id);

  // Keep attachment anchors and explicitly rigid/protected bones
  const boneMeta = doc.extension?.boneMeta ?? {};
  for (const [id, meta] of Object.entries(boneMeta)) {
    if (meta?.attachment || meta?.tags?.includes?.('protected') || meta?.tags?.includes?.('attachment')) {
      keep.add(id);
    }
  }

  // Keep every weighted bone and all of its ancestors
  const markAncestors = (id) => {
    let cur = byId.get(id);
    const guard = new Set();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      keep.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
  };
  for (const id of weightedBoneIds) markAncestors(id);
  for (const id of [...keep]) markAncestors(id);

  return bones.filter((b) => !keep.has(b.id)).map((b) => b.id);
}

/**
 * Pure operation: prune redundant unused bones and remap binding + tracks.
 */
export function pruneRedundantBones(doc, options = {}) {
  if (!doc?.rig?.bones?.length) {
    return failResult([makeIssue('ROBLOX_INVALID_RIG', 'error', 'A valid rig document is required.')]);
  }
  const protectedIds = new Set(options.protectedBoneIds ?? []);
  const pruneIds = new Set(findPrunableBones(doc, protectedIds));
  if (!pruneIds.size) {
    return okResult({ doc: buildDocSnapshot(doc), pruned: [] });
  }

  const next = buildDocSnapshot(doc);
  const keptBones = next.rig.bones
    .filter((b) => !pruneIds.has(b.id))
    .map((b) => ({
      id: b.id,
      name: b.name,
      parentId: b.parentId && pruneIds.has(b.parentId) ? next.rig.bones.find((x) => !x.parentId)?.id ?? null : b.parentId,
      restTransform: structuredClone(b.restTransform)
    }));

  const newRig = createRig(keptBones);
  next.rig = newRig;

  // Remap SkinBinding boneIds & indices
  if (next.binding) {
    const newBoneIds = newRig.bones.map((b) => b.id);
    const oldToNew = next.binding.boneIds.map((id) => newRig.boneIndexById.get(id) ?? -1);
    const stride = next.binding.influencesPerVertex;
    const useU32 = newBoneIds.length > 65535 || next.binding.indices instanceof Uint32Array;
    const indices = useU32 ? new Uint32Array(next.binding.vertexCount * stride) : new Uint16Array(next.binding.vertexCount * stride);
    const weights = new Float32Array(next.binding.vertexCount * stride);

    for (let v = 0; v < next.binding.vertexCount; v++) {
      const base = v * stride;
      const merged = new Map();
      for (let k = 0; k < stride; k++) {
        const w = next.binding.weights[base + k];
        if (w <= 0) continue;
        const ni = oldToNew[next.binding.indices[base + k]];
        if (ni >= 0) merged.set(ni, (merged.get(ni) ?? 0) + w);
      }
      const sorted = [...merged.entries()].sort((a, b) => b[1] - a[1]).slice(0, stride);
      const sum = sorted.reduce((s, e) => s + e[1], 0) || 1;
      for (let k = 0; k < sorted.length; k++) {
        indices[base + k] = sorted[k][0];
        weights[base + k] = sorted[k][1] / sum;
      }
    }
    next.binding = {
      vertexCount: next.binding.vertexCount,
      influencesPerVertex: stride,
      boneIds: newBoneIds,
      indices,
      weights
    };
  }

  // Remap tracks (drop pruned bone tracks)
  if (Array.isArray(next.tracks)) {
    next.tracks = next.tracks.filter((t) => !pruneIds.has(t.objectId));
  }

  // Clean extension metadata referencing pruned bones
  if (next.extension) {
    if (next.extension.boneMeta) {
      for (const id of pruneIds) delete next.extension.boneMeta[id];
    }
    if (Array.isArray(next.extension.constraints)) {
      next.extension.constraints = next.extension.constraints.filter(
        (c) => !pruneIds.has(c.boneId) && (!c.targetBoneId || !pruneIds.has(c.targetBoneId))
      );
    }
    if (Array.isArray(next.extension.correctives)) {
      next.extension.correctives = next.extension.correctives.filter(
        (c) => !pruneIds.has(c.followerBoneId) && !pruneIds.has(c.driverBoneId)
      );
    }
  }

  return okResult({ doc: next, pruned: [...pruneIds] });
}

/**
 * Audit a rig document against official Roblox Creator Hub constraints.
 */
export function auditRobloxCompatibility(doc, options = {}) {
  const issues = [];
  if (!doc?.rig?.bones?.length) {
    return failResult([makeIssue('ROBLOX_INVALID_RIG', 'error', 'A valid rig document is required.')]);
  }
  const triLimit = options.isLayeredAccessory
    ? ROBLOX_LIMITS.maxTrianglesLayeredAccessory
    : ROBLOX_LIMITS.maxTrianglesPerMesh;
  const triCount = doc.mesh?.indices ? doc.mesh.indices.length / 3 : 0;
  if (triCount > triLimit) {
    issues.push(makeIssue('ROBLOX_TRIANGLE_LIMIT', 'error', `Mesh has ${triCount} triangles; Roblox limit is ${triLimit}.`));
  }

  if (doc.binding) {
    const skinCheck = validateSkinBinding(doc.binding, doc.rig);
    issues.push(...skinCheck.issues);
    if (doc.binding.influencesPerVertex > ROBLOX_LIMITS.maxInfluencesPerVertex) {
      issues.push(makeIssue('ROBLOX_INFLUENCE_LIMIT', 'error', `SkinBinding uses ${doc.binding.influencesPerVertex} influences/vertex; Roblox max is ${ROBLOX_LIMITS.maxInfluencesPerVertex}.`));
    }
    const root = doc.rig.bones.find((b) => !b.parentId);
    if (root) {
      const rootIdx = doc.binding.boneIds.indexOf(root.id);
      if (rootIdx >= 0) {
        let rootVerts = 0;
        const s = doc.binding.influencesPerVertex;
        for (let v = 0; v < doc.binding.vertexCount; v++) {
          for (let k = 0; k < s; k++) {
            if (doc.binding.indices[v * s + k] === rootIdx && doc.binding.weights[v * s + k] > 1e-6) {
              rootVerts++;
              break;
            }
          }
        }
        if (rootVerts > 0) {
          issues.push(makeIssue('ROBLOX_ROOT_WEIGHTS', 'warning', `Root bone "${root.id}" weights ${rootVerts} vertices; Roblox requires no root influences.`, { boneId: root.id }));
        }
      }
    }
  }

  // Unique names + max length 100
  const names = new Set();
  for (const b of doc.rig.bones) {
    const nm = b.name ?? b.id;
    if (nm.length > ROBLOX_LIMITS.maxBoneNameLength) {
      issues.push(makeIssue('ROBLOX_BONE_NAME_LENGTH', 'warning', `Bone name "${nm.slice(0, 30)}..." exceeds Roblox EditableMesh 100-char limit.`, { boneId: b.id }));
    }
    if (names.has(nm)) {
      issues.push(makeIssue('ROBLOX_DUPLICATE_BONE_NAME', 'warning', `Duplicate bone name "${nm}" violates Roblox unique-name rule.`, { boneId: b.id }));
    }
    names.add(nm);
  }

  // Redundant zero-weight bones
  const prunable = findPrunableBones(doc, new Set(options.protectedBoneIds ?? []));
  if (prunable.length > 0) {
    issues.push(makeIssue('ROBLOX_UNUSED_BONES', 'info', `${prunable.length} unweighted bone(s) will not import into Studio unless weighted or pruned: ${prunable.slice(0, 5).join(', ')}.`));
  }

  // Unsupported authoring methods
  if (doc.extension?.constraints?.length > 0) {
    issues.push(makeIssue('ROBLOX_UNSUPPORTED_CONSTRAINTS', 'warning', `${doc.extension.constraints.length} live constraint(s) must be baked to tracks before Roblox import.`));
  }
  if (doc.extension?.faceRig?.blendShapes?.length > 0) {
    issues.push(makeIssue('ROBLOX_UNSUPPORTED_FACE_MORPHS', 'warning', 'Roblox Dynamic Heads are joint-based FACS only; blend shapes must be baked to facial joints.'));
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  return errors === 0 ? okResult({ limits: ROBLOX_LIMITS, triCount, boneCount: doc.rig.bones.length, prunableBones: prunable }, issues) : failResult(issues, { limits: ROBLOX_LIMITS, triCount, boneCount: doc.rig.bones.length, prunableBones: prunable });
}

function measurePoseError(beforeDoc, afterDoc, poses = []) {
  if (!beforeDoc.mesh || !beforeDoc.binding || !afterDoc.mesh || !afterDoc.binding || !poses.length) {
    return { maxPoseError: 0, meanPoseError: 0, posesChecked: 0 };
  }
  let maxErr = 0;
  let sumErr = 0;
  let samples = 0;
  const vCount = beforeDoc.binding.vertexCount;
  for (const pose of poses) {
    const pBefore = evaluateLBS(beforeDoc.mesh, beforeDoc.rig, beforeDoc.binding, pose);
    const pAfter = evaluateLBS(afterDoc.mesh, afterDoc.rig, afterDoc.binding, pose);
    for (let v = 0; v < vCount; v++) {
      const err = Math.hypot(
        pAfter[v * 3] - pBefore[v * 3],
        pAfter[v * 3 + 1] - pBefore[v * 3 + 1],
        pAfter[v * 3 + 2] - pBefore[v * 3 + 2]
      );
      if (err > maxErr) maxErr = err;
      sumErr += err;
      samples++;
    }
  }
  return {
    maxPoseError: maxErr,
    meanPoseError: samples ? sumErr / samples : 0,
    posesChecked: poses.length
  };
}

/**
 * Pure Roblox optimization pipeline:
 * 1. Prunes redundant unused bones (preserving attachments & protected bones)
 * 2. Transfers root weights to child bones (Roblox forbids root influences)
 * 3. Combines influences across ALL slots simultaneously down to 4
 * 4. Normalizes unique bone names <= 100 chars (keeps IDs stable)
 * 5. Quantifies pose error and rejects destructive silent conversion!
 */
export function optimizeForRoblox(doc, options = {}) {
  const audit = auditRobloxCompatibility(doc, options);
  if (!doc?.rig?.bones?.length) return audit;

  const triLimit = options.isLayeredAccessory
    ? ROBLOX_LIMITS.maxTrianglesLayeredAccessory
    : ROBLOX_LIMITS.maxTrianglesPerMesh;
  const triCount = doc.mesh?.indices ? doc.mesh.indices.length / 3 : 0;
  if (triCount > triLimit && !options.allowOverBudget) {
    return failResult([
      makeIssue('ROBLOX_DESTRUCTIVE_ABORT', 'error', `Mesh has ${triCount} triangles (limit ${triLimit}); refusing silent decimation. Simplify geometry explicitly first.`)
    ]);
  }

  let next = buildDocSnapshot(doc);
  const steps = [];

  // Step 1: prune redundant unused bones
  const pruneRes = pruneRedundantBones(next, options);
  if (!pruneRes.ok) return pruneRes;
  next = pruneRes.value.doc;
  if (pruneRes.value.pruned.length) steps.push({ step: 'prune_bones', count: pruneRes.value.pruned.length, pruned: pruneRes.value.pruned });

  // Step 2: transfer root bone weights to first child before influence collapse
  if (next.binding && next.rig.bones.length > 1) {
    const root = next.rig.bones.find((b) => !b.parentId);
    const child = root ? next.rig.bones.find((b) => b.parentId === root.id) : null;
    if (root && child) {
      const rIdx = next.binding.boneIds.indexOf(root.id);
      const cIdx = next.binding.boneIds.indexOf(child.id);
      if (rIdx >= 0 && cIdx >= 0) {
        const s = next.binding.influencesPerVertex;
        let transferred = 0;
        for (let v = 0; v < next.binding.vertexCount; v++) {
          const base = v * s;
          let hit = false;
          for (let k = 0; k < s; k++) {
            if (next.binding.indices[base + k] === rIdx && next.binding.weights[base + k] > 0) {
              next.binding.indices[base + k] = cIdx;
              hit = true;
            }
          }
          if (hit) transferred++;
        }
        if (transferred) steps.push({ step: 'clear_root_weights', affectedVertices: transferred });
      }
    }
  }

  // Step 3: combine influences across ALL slots simultaneously down to 4
  let weightStats = null;
  if (next.binding) {
    const combRes = combineInfluencesAcrossAllSlots(next.binding, ROBLOX_LIMITS.maxInfluencesPerVertex);
    if (!combRes.ok) return combRes;
    next.binding = combRes.value.binding;
    weightStats = combRes.value.stats;
    if (weightStats.affectedVertices > 0 || weightStats.sourceInfluences !== weightStats.targetInfluences) {
      steps.push({ step: 'combine_influences', ...weightStats });
    }
  }

  // Step 4: ensure unique bone names <= 100 chars (keep stable IDs)
  const seenNames = new Set();
  let renamedCount = 0;
  for (const b of next.rig.bones) {
    let base = String(b.name || b.id).slice(0, ROBLOX_LIMITS.maxBoneNameLength);
    let candidate = base;
    let n = 2;
    while (seenNames.has(candidate)) {
      const suffix = `_${n++}`;
      candidate = base.slice(0, ROBLOX_LIMITS.maxBoneNameLength - suffix.length) + suffix;
    }
    if (candidate !== b.name) { b.name = candidate; renamedCount++; }
    seenNames.add(candidate);
  }
  if (renamedCount) steps.push({ step: 'dedupe_bone_names', count: renamedCount });

  // Step 5: quantify pose error & guard against destructive silent conversion
  const poseError = measurePoseError(doc, next, options.poses ?? []);
  const maxAllowed = options.maxAllowedPoseError ?? Infinity;
  if (poseError.maxPoseError > maxAllowed) {
    return failResult([
      makeIssue('ROBLOX_POSE_ERROR_EXCEEDED', 'error', `Optimization pose error ${poseError.maxPoseError.toFixed(4)} exceeds limit ${maxAllowed}. Refusing silent destructive conversion.`)
    ], { preview: next, poseError, weightStats, steps });
  }

  const afterAudit = auditRobloxCompatibility(next, options);
  return okResult({
    doc: next,
    steps,
    weightStats,
    poseError,
    beforeBoneCount: doc.rig.bones.length,
    afterBoneCount: next.rig.bones.length,
    remainingIssues: afterAudit.issues
  }, afterAudit.issues);
}

/**
 * Preview optimization impact without applying changes.
 */
export function previewRobloxOptimization(doc, options = {}) {
  const res = optimizeForRoblox(doc, options);
  if (!res.ok) return res;
  const { doc: _omit, ...summary } = res.value;
  return okResult(summary, res.issues);
}
