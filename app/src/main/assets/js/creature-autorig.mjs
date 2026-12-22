// G5.03: Automatic monster and nonhuman rigging.
// Supports quadrupeds, spiders, humanoid monsters, six-armed monsters, winged/tailed creatures,
// and tentacles. Infers connected branches, PCA limb axes, sides, and contact points, with
// branch-aware anti-leakage skin weighting, manual fallback, and defect verification.

import { createRig } from './rigging-core.mjs';
import {
  RIG_CONVENTIONS,
  createRigExtension,
  failResult,
  makeIssue,
  okResult,
  validateRigExtension,
  validateSkinBinding,
  worldRestMatrices
} from './rig-contract.mjs';
import { detectConnectedSegments } from './rigid-bind.mjs';

export const CREATURE_TEMPLATES = Object.freeze([
  'quadruped',
  'spider',
  'humanoidMonster',
  'sixArmedMonster',
  'wingedTailed',
  'tentacle'
]);

const TEMPLATE_SET = new Set(CREATURE_TEMPLATES);

function validateMesh(mesh) {
  if (!mesh || !mesh.positions || typeof mesh.positions.length !== 'number') {
    return failResult([makeIssue('CREATURE_INVALID_MESH', 'error', 'Mesh positions are required.')]);
  }
  const p = mesh.positions;
  if (p.length < 9 || p.length % 3 !== 0) {
    return failResult([makeIssue('CREATURE_INVALID_MESH', 'error', 'Mesh positions must be a flat XYZ array with at least 3 vertices.')]);
  }
  for (let i = 0; i < p.length; i++) {
    if (!Number.isFinite(p[i])) {
      return failResult([makeIssue('CREATURE_INVALID_MESH', 'error', `Mesh position component ${i} is non-finite.`)]);
    }
  }
  return okResult({ vertexCount: p.length / 3 });
}

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const center = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];
  return { min, max, size, center };
}

// Fast 3x3 symmetric covariance principal axis via power iteration.
function principalAxis(positions, vertexIndices, centroid) {
  let cxx = 0, cxy = 0, cxz = 0, cyy = 0, cyz = 0, czz = 0;
  for (const v of vertexIndices) {
    const dx = positions[v * 3] - centroid[0];
    const dy = positions[v * 3 + 1] - centroid[1];
    const dz = positions[v * 3 + 2] - centroid[2];
    cxx += dx * dx; cxy += dx * dy; cxz += dx * dz;
    cyy += dy * dy; cyz += dy * dz; czz += dz * dz;
  }
  const inv = vertexIndices.length ? 1 / vertexIndices.length : 1;
  cxx *= inv; cxy *= inv; cxz *= inv; cyy *= inv; cyz *= inv; czz *= inv;

  let vx = cxx >= cyy && cxx >= czz ? 1 : 0.37;
  let vy = cyy >= cxx && cyy >= czz ? 1 : 0.53;
  let vz = czz >= cxx && czz >= cyy ? 1 : 0.71;
  let norm = Math.hypot(vx, vy, vz) || 1;
  vx /= norm; vy /= norm; vz /= norm;

  for (let it = 0; it < 20; it++) {
    const nx = cxx * vx + cxy * vy + cxz * vz;
    const ny = cxy * vx + cyy * vy + cyz * vz;
    const nz = cxz * vx + cyz * vy + czz * vz;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) break;
    vx = nx / len; vy = ny / len; vz = nz / len;
  }

  let lo = Infinity, hi = -Infinity;
  let radSum = 0;
  for (const v of vertexIndices) {
    const dx = positions[v * 3] - centroid[0];
    const dy = positions[v * 3 + 1] - centroid[1];
    const dz = positions[v * 3 + 2] - centroid[2];
    const proj = dx * vx + dy * vy + dz * vz;
    if (proj < lo) lo = proj;
    if (proj > hi) hi = proj;
    const rx = dx - proj * vx, ry = dy - proj * vy, rz = dz - proj * vz;
    radSum += Math.hypot(rx, ry, rz);
  }
  const length = Number.isFinite(hi - lo) ? hi - lo : 0;
  const radius = vertexIndices.length ? radSum / vertexIndices.length : 0;
  const p0 = [centroid[0] + vx * lo, centroid[1] + vy * lo, centroid[2] + vz * lo];
  const p1 = [centroid[0] + vx * hi, centroid[1] + vy * hi, centroid[2] + vz * hi];
  return { axis: [vx, vy, vz], length, radius, p0, p1 };
}

function classifyBranch(branch, bodyBounds, bodyCenter) {
  const [sx, sy, sz] = bodyBounds.size;
  const maxSpan = Math.max(sx, sy, sz, 1e-6);
  const dx = branch.centroid[0] - bodyCenter[0];
  const dy = branch.centroid[1] - bodyCenter[1];
  const dz = branch.centroid[2] - bodyCenter[2];
  const absX = Math.abs(dx);
  const ax = Math.abs(branch.axis[0]);
  const ay = Math.abs(branch.axis[1]);
  const az = Math.abs(branch.axis[2]);
  const aspect = branch.radius > 1e-6 ? branch.length / (branch.radius * 2) : 1;

  const sideTol = sx * 0.06;
  const side = dx > sideTol ? 'L' : dx < -sideTol ? 'R' : 'C';

  let typeHint = 'core';
  let confidence = 0.6;
  if (side === 'C' && dz < -sz * 0.25 && az > 0.55) {
    typeHint = 'tail';
    confidence = Math.min(0.95, 0.55 + aspect * 0.08);
  } else if (side === 'C' && dy > sy * 0.25 && dz > sz * 0.1) {
    typeHint = 'head';
    confidence = 0.72;
  } else if (side !== 'C' && ay > 0.5 && branch.min[1] <= bodyBounds.min[1] + sy * 0.15) {
    typeHint = 'leg';
    confidence = Math.min(0.95, 0.6 + aspect * 0.06);
  } else if (side !== 'C' && ax > 0.55 && dy > 0 && branch.length > maxSpan * 0.22) {
    typeHint = 'wing';
    confidence = 0.75;
  } else if (side !== 'C' && absX > sx * 0.12 && aspect > 1.3) {
    typeHint = 'arm';
    confidence = Math.min(0.9, 0.55 + aspect * 0.06);
  } else if (aspect > 3.0 && side === 'C') {
    typeHint = 'tentacle';
    confidence = 0.85;
  }

  return { side, typeHint, confidence };
}

function closestPointOnBranch(positions, vertexIndices, target) {
  let best = [target[0], target[1], target[2]];
  let bestD = Infinity;
  for (const v of vertexIndices) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const d = (x - target[0]) ** 2 + (y - target[1]) ** 2 + (z - target[2]) ** 2;
    if (d < bestD) { bestD = d; best = [x, y, z]; }
  }
  return best;
}

export function inferCreatureBranches(mesh, options = {}) {
  const pos = mesh.positions;
  const bounds = computeBounds(pos);
  const rawSegs = detectConnectedSegments(pos, mesh.indices ?? null);

  // If mesh is a single connected shell with significant elongation, return it as a branch
  // plus synthetic spatial slice hint if requested.
  const branches = rawSegs.map((seg, i) => {
    const pca = principalAxis(pos, seg.vertexIndices, seg.centroid);
    const { side, typeHint, confidence } = classifyBranch(
      { ...seg, ...pca },
      bounds,
      bounds.center
    );
    const contactPoint = side === 'C'
      ? [seg.centroid[0], seg.min[1], seg.centroid[2]]
      : closestPointOnBranch(pos, seg.vertexIndices, bounds.center);
    return {
      id: options.branchIdPrefix ? `${options.branchIdPrefix}_${i}` : `branch_${i}`,
      vertexIndices: seg.vertexIndices,
      centroid: seg.centroid,
      min: seg.min,
      max: seg.max,
      size: seg.size,
      axis: pca.axis,
      length: pca.length,
      radius: pca.radius,
      endpoints: [pca.p0, pca.p1],
      contactPoint,
      side,
      typeHint,
      confidence,
      manualOverride: false
    };
  });
  return branches;
}

export function detectCreatureTemplate(mesh, branches) {
  const bounds = computeBounds(mesh.positions);
  const [sx, sy, sz] = bounds.size;
  const maxDim = Math.max(sx, sy, sz, 1e-6);

  // Flat/degenerate geometry cannot be reliably classified.
  const thinAxes = [sx, sy, sz].filter((d) => d < maxDim * 0.1).length;
  if (thinAxes >= 1 && Math.min(sx, sy, sz) < maxDim * 0.08 && branches.length <= 1) {
    return { template: 'tentacle', confidence: 0.2, lowConfidence: true };
  }

  const sideBranches = branches.filter((b) => b.side !== 'C');
  const legs = branches.filter((b) => b.typeHint === 'leg').length;
  const wings = branches.filter((b) => b.typeHint === 'wing').length;
  const tails = branches.filter((b) => b.typeHint === 'tail').length;
  const aspectY = sy / Math.max(sx, sz, 1e-6);

  if (sideBranches.length === 0 && aspectY > 2.2) {
    return { template: 'tentacle', confidence: 0.88, lowConfidence: false };
  }
  if (sideBranches.length >= 7) {
    return { template: 'spider', confidence: 0.85, lowConfidence: false };
  }
  if (sideBranches.length >= 5 && sy >= sz * 0.9) {
    return { template: 'sixArmedMonster', confidence: 0.8, lowConfidence: false };
  }
  if (wings >= 2 || (tails >= 1 && sx > sz * 0.85)) {
    return { template: 'wingedTailed', confidence: 0.78, lowConfidence: false };
  }
  if (legs >= 3 || sz > sy * 1.1) {
    return { template: 'quadruped', confidence: 0.8, lowConfidence: false };
  }
  if (sy >= sx * 0.85 && branches.length >= 3) {
    return { template: 'humanoidMonster', confidence: 0.68, lowConfidence: false };
  }
  return { template: 'quadruped', confidence: 0.4, lowConfidence: true };
}

function worldToLocalSpecs(specs) {
  const byId = new Map(specs.map((s) => [s.id, s]));
  return specs.map((s) => {
    const p = s.parentId ? byId.get(s.parentId).world : [0, 0, 0];
    return {
      id: s.id,
      name: s.name ?? s.id,
      parentId: s.parentId ?? null,
      restTransform: {
        position: [s.world[0] - p[0], s.world[1] - p[1], s.world[2] - p[2]],
        quaternion: [0, 0, 0, 1],
        scale: [1, 1, 1]
      },
      side: s.side ?? 'C',
      tags: s.tags ?? []
    };
  });
}

function buildTemplateSpecs(template, bounds, options = {}) {
  const { min, max, size, center } = bounds;
  const [sx, sy, sz] = size;
  const cx = center[0], cz = center[2];
  const bx = (fx) => cx + fx * sx;
  const by = (fy) => min[1] + fy * sy;
  const bz = (fz) => cz + fz * sz;
  const specs = [];
  const add = (id, parentId, world, side = 'C', tags = []) => {
    specs.push({ id, name: id, parentId, world, side, tags });
  };

  if (template === 'quadruped') {
    const tailSegs = Math.max(1, Math.min(8, options.tailSegments ?? 2));
    add('pelvis', null, [cx, by(0.74), bz(-0.22)], 'C', ['spine', 'root']);
    add('spine1', 'pelvis', [cx, by(0.76), bz(-0.04)], 'C', ['spine']);
    add('chest', 'spine1', [cx, by(0.78), bz(0.16)], 'C', ['spine']);
    add('neck', 'chest', [cx, by(0.88), bz(0.32)], 'C', ['neck']);
    add('head', 'neck', [cx, by(0.95), bz(0.45)], 'C', ['head']);
    let prevTail = 'pelvis';
    for (let i = 1; i <= tailSegs; i++) {
      const t = i / tailSegs;
      const id = `tail${i}`;
      add(id, prevTail, [cx, by(0.72 - 0.06 * t), bz(-0.25 - 0.25 * t)], 'C', ['tail']);
      prevTail = id;
    }
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      add(`f${side.toLowerCase()}_hip`, 'chest', [bx(sg * 0.42), by(0.7), bz(0.16)], side, ['leg', 'front']);
      add(`f${side.toLowerCase()}_knee`, `f${side.toLowerCase()}_hip`, [bx(sg * 0.42), by(0.37), bz(0.16)], side, ['leg', 'front']);
      add(`f${side.toLowerCase()}_foot`, `f${side.toLowerCase()}_knee`, [bx(sg * 0.42), by(0.04), bz(0.17)], side, ['leg', 'front', 'foot']);
      add(`b${side.toLowerCase()}_hip`, 'pelvis', [bx(sg * 0.42), by(0.68), bz(-0.22)], side, ['leg', 'back']);
      add(`b${side.toLowerCase()}_knee`, `b${side.toLowerCase()}_hip`, [bx(sg * 0.42), by(0.35), bz(-0.24)], side, ['leg', 'back']);
      add(`b${side.toLowerCase()}_foot`, `b${side.toLowerCase()}_knee`, [bx(sg * 0.42), by(0.04), bz(-0.22)], side, ['leg', 'back', 'foot']);
    }
  } else if (template === 'spider') {
    add('body', null, [cx, by(0.55), bz(0.12)], 'C', ['root', 'body']);
    add('abdomen', 'body', [cx, by(0.62), bz(-0.28)], 'C', ['abdomen']);
    const zFractions = [0.34, 0.14, -0.06, -0.26];
    for (let i = 0; i < 4; i++) {
      for (const [side, sg] of [['L', 1], ['R', -1]]) {
        const baseId = `leg${i + 1}.${side}`;
        add(`${baseId}_coxa`, 'body', [bx(sg * 0.12), by(0.55), bz(zFractions[i] * 0.5)], side, ['leg', 'spider']);
        add(`${baseId}_femur`, `${baseId}_coxa`, [bx(sg * 0.32), by(0.88), bz(zFractions[i] * 0.85)], side, ['leg', 'spider']);
        add(`${baseId}_foot`, `${baseId}_femur`, [bx(sg * 0.48), by(0.04), bz(zFractions[i])], side, ['leg', 'spider', 'foot']);
      }
    }
  } else if (template === 'sixArmedMonster') {
    add('hips', null, [cx, by(0.45), cz], 'C', ['root', 'spine']);
    add('spine', 'hips', [cx, by(0.62), cz], 'C', ['spine']);
    add('chest', 'spine', [cx, by(0.8), cz], 'C', ['spine']);
    add('head', 'chest', [cx, by(0.95), cz], 'C', ['head']);
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      add(`hip.${side}`, 'hips', [bx(sg * 0.1), by(0.43), cz], side, ['leg']);
      add(`foot.${side}`, `hip.${side}`, [bx(sg * 0.1), by(0.03), cz], side, ['leg', 'foot']);
      const heights = [0.85, 0.71, 0.58];
      for (let i = 0; i < 3; i++) {
        const parent = i === 0 ? 'chest' : 'spine';
        const sh = `arm${i + 1}_sh.${side}`;
        const el = `arm${i + 1}_el.${side}`;
        const ha = `arm${i + 1}_ha.${side}`;
        add(sh, parent, [bx(sg * 0.14), by(heights[i]), cz], side, ['arm']);
        add(el, sh, [bx(sg * 0.32), by(heights[i] - 0.04), cz], side, ['arm']);
        add(ha, el, [bx(sg * 0.48), by(heights[i] - 0.08), cz], side, ['arm', 'hand']);
      }
    }
  } else if (template === 'wingedTailed') {
    const tailSegs = Math.max(2, Math.min(10, options.tailSegments ?? 6));
    add('root', null, [cx, by(0.55), bz(0.05)], 'C', ['root']);
    add('chest', 'root', [cx, by(0.68), bz(0.22)], 'C', ['spine']);
    add('head', 'chest', [cx, by(0.84), bz(0.42)], 'C', ['head']);
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      add(`wing1.${side}`, 'chest', [bx(sg * 0.08), by(0.75), bz(0.2)], side, ['wing']);
      add(`wing2.${side}`, `wing1.${side}`, [bx(sg * 0.28), by(0.92), bz(0.1)], side, ['wing']);
      add(`wing3.${side}`, `wing2.${side}`, [bx(sg * 0.48), by(0.78), bz(-0.02)], side, ['wing']);
    }
    let prev = 'root';
    for (let i = 1; i <= tailSegs; i++) {
      const t = i / tailSegs;
      const id = `tail${i}`;
      add(id, prev, [cx, by(0.55 - 0.25 * t), bz(0.05 - 0.52 * t)], 'C', ['tail']);
      prev = id;
    }
  } else if (template === 'humanoidMonster') {
    add('hips', null, [cx, by(0.5), cz], 'C', ['root', 'spine']);
    add('spine', 'hips', [cx, by(0.62), cz], 'C', ['spine']);
    add('chest', 'spine', [cx, by(0.75), cz], 'C', ['spine']);
    add('neck', 'chest', [cx, by(0.84), cz], 'C', ['neck']);
    add('head', 'neck', [cx, by(0.93), cz], 'C', ['head']);
    if (options.includeJaw) {
      add('jaw', 'head', [cx, by(0.88), bz(0.12)], 'C', ['jaw', 'face']);
    }
    const tailSegs = Math.max(0, Math.min(8, options.tailSegments ?? 0));
    let prevTail = 'hips';
    for (let i = 1; i <= tailSegs; i++) {
      const t = i / tailSegs;
      const id = `tail${i}`;
      add(id, prevTail, [cx, by(0.48 - 0.08 * t), bz(-0.12 - 0.35 * t)], 'C', ['tail']);
      prevTail = id;
    }
    for (const [side, sg] of [['L', 1], ['R', -1]]) {
      add(`shoulder.${side}`, 'chest', [bx(sg * 0.14), by(0.79), cz], side, ['arm']);
      add(`elbow.${side}`, `shoulder.${side}`, [bx(sg * 0.31), by(0.79), cz], side, ['arm']);
      add(`hand.${side}`, `elbow.${side}`, [bx(sg * 0.47), by(0.79), cz], side, ['arm', 'hand']);
      add(`hip.${side}`, 'hips', [bx(sg * 0.08), by(0.48), cz], side, ['leg']);
      add(`knee.${side}`, `hip.${side}`, [bx(sg * 0.08), by(0.27), cz], side, ['leg']);
      add(`foot.${side}`, `knee.${side}`, [bx(sg * 0.08), by(0.03), cz], side, ['leg', 'foot']);
    }
  } else {
    // tentacle (or fallback single chain)
    const segs = Math.max(2, Math.min(24, options.tentacleSegments ?? 8));
    // Follow the dominant extent axis of the mesh bounds
    const axis = sy >= sx && sy >= sz ? 1 : sx >= sz ? 0 : 2;
    let prev = null;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = [cx, min[1] + sy * 0.5, cz];
      p[axis] = min[axis] + size[axis] * t;
      const id = i === 0 ? 'root' : `seg${i}`;
      add(id, prev, p, 'C', ['tentacle', ...(i === 0 ? ['root'] : [])]);
      prev = id;
    }
  }
  return specs;
}

function distToSegment(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const l2 = abx * abx + aby * aby + abz * abz;
  const t = l2 > 1e-12
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / l2))
    : 0;
  return Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t), p[2] - (a[2] + abz * t));
}

function buildSideAwareWeights(rig, mesh, boneMeta, bounds) {
  const pos = mesh.positions;
  const vertexCount = pos.length / 3;
  const boneIds = rig.bones.map((b) => b.id);
  const worldMats = worldRestMatrices(rig);
  const bonePos = worldMats.map((m) => [m[12], m[13], m[14]]);
  const childrenByBone = new Map(rig.bones.map((b) => [b.id, []]));
  for (const b of rig.bones) {
    if (b.parentId && childrenByBone.has(b.parentId)) childrenByBone.get(b.parentId).push(rig.boneIndexById.get(b.id));
  }

  const segments = rig.bones.map((b, bi) => {
    const kids = childrenByBone.get(b.id);
    const a = bonePos[bi];
    let end = a;
    if (kids.length === 1) {
      end = bonePos[kids[0]];
    } else if (b.parentId) {
      const pi = rig.boneIndexById.get(b.parentId);
      const pa = bonePos[pi];
      end = [a[0] + (a[0] - pa[0]) * 0.35, a[1] + (a[1] - pa[1]) * 0.35, a[2] + (a[2] - pa[2]) * 0.35];
    }
    return { bi, side: boneMeta[b.id]?.side ?? 'C', a, b: end };
  });

  const midlineX = bounds.center[0];
  const sideGuard = Math.max(bounds.size[0] * 0.04, 1e-4);
  const eps = Math.max(...bounds.size, 1e-4) * 0.025;
  const influencesPerVertex = RIG_CONVENTIONS.defaultInfluencesPerVertex;
  const IndexArray = boneIds.length > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(vertexCount * influencesPerVertex);
  const weights = new Float32Array(vertexCount * influencesPerVertex);

  for (let v = 0; v < vertexCount; v++) {
    const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    const dx = p[0] - midlineX;
    const isStrongLeft = dx > sideGuard;
    const isStrongRight = dx < -sideGuard;

    const cands = [];
    for (const seg of segments) {
      // Prevent cross-side weight leakage strictly.
      if (isStrongLeft && seg.side === 'R') continue;
      if (isStrongRight && seg.side === 'L') continue;
      const d = distToSegment(p, seg.a, seg.b);
      cands.push({ bi: seg.bi, w: 1 / Math.pow(d + eps, 4) });
    }
    if (!cands.length) cands.push({ bi: 0, w: 1 });
    cands.sort((x, y) => y.w - x.w);
    const top = cands.slice(0, influencesPerVertex);
    const sum = top.reduce((s, c) => s + c.w, 0) || 1;
    const base = v * influencesPerVertex;
    for (let k = 0; k < top.length; k++) {
      indices[base + k] = top[k].bi;
      weights[base + k] = top[k].w / sum;
    }
  }

  return { vertexCount, influencesPerVertex, boneIds, indices, weights };
}

export function verifyCreatureRig(rig, binding, extension, mesh, options = {}) {
  const issues = [];
  const skinCheck = validateSkinBinding(binding, rig);
  if (!skinCheck.ok) issues.push(...skinCheck.issues);

  const bones = rig?.bones ?? [];
  const byId = new Map(bones.map((b, i) => [b.id, { bone: b, index: i }]));
  const roots = bones.filter((b) => b.parentId == null);
  let disconnectedBones = 0;
  if (roots.length !== 1) {
    disconnectedBones = bones.length;
    issues.push(makeIssue('CREATURE_DISCONNECTED_ROOT', 'error', `Expected 1 root bone, found ${roots.length}.`));
  } else {
    const visited = new Set();
    const stack = [roots[0].id];
    while (stack.length) {
      const cur = stack.pop();
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const b of bones) if (b.parentId === cur) stack.push(b.id);
    }
    disconnectedBones = bones.length - visited.size;
    if (disconnectedBones > 0) {
      issues.push(makeIssue('CREATURE_DISCONNECTED_CHAIN', 'error', `${disconnectedBones} bones are unreachable from root "${roots[0].id}".`));
    }
  }

  const worldMats = worldRestMatrices(rig);
  const bounds = computeBounds(mesh.positions);
  const midlineX = options.midlineX ?? bounds.center[0];
  const swapTol = options.swapTolerance ?? 1e-4;
  let limbSwaps = 0;
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    const side = extension?.boneMeta?.[b.id]?.side;
    const x = worldMats[i][12];
    if (side === 'L' && x < midlineX - swapTol) {
      limbSwaps++;
      issues.push(makeIssue('CREATURE_LIMB_SWAP', 'error', `Left bone "${b.id}" lies on the right side (x=${x.toFixed(3)}).`, { boneId: b.id }));
    } else if (side === 'R' && x > midlineX + swapTol) {
      limbSwaps++;
      issues.push(makeIssue('CREATURE_LIMB_SWAP', 'error', `Right bone "${b.id}" lies on the left side (x=${x.toFixed(3)}).`, { boneId: b.id }));
    }
  }

  const sideGuard = options.sideGuard ?? Math.max(bounds.size[0] * 0.04, 1e-4);
  const leakThreshold = options.leakThreshold ?? 0.01;
  let wrongSideVertices = 0;
  if (skinCheck.ok) {
    for (let v = 0; v < binding.vertexCount; v++) {
      const dx = mesh.positions[v * 3] - midlineX;
      if (Math.abs(dx) <= sideGuard) continue;
      const base = v * binding.influencesPerVertex;
      let bad = false;
      for (let k = 0; k < binding.influencesPerVertex; k++) {
        const w = binding.weights[base + k];
        if (w <= leakThreshold) continue;
        const bId = binding.boneIds[binding.indices[base + k]];
        const side = extension?.boneMeta?.[bId]?.side;
        if ((dx > sideGuard && side === 'R') || (dx < -sideGuard && side === 'L')) {
          bad = true;
          break;
        }
      }
      if (bad) wrongSideVertices++;
    }
    if (wrongSideVertices > 0) {
      issues.push(makeIssue('CREATURE_WRONG_SIDE_WEIGHTS', 'error', `${wrongSideVertices} vertices have wrong-side limb weight leakage.`));
    }
  }

  const ok = !issues.some((i) => i.severity === 'error');
  return { ok, disconnectedBones, limbSwaps, wrongSideVertices, issues };
}

export function autoRigCreature(mesh, options = {}) {
  const mCheck = validateMesh(mesh);
  if (!mCheck.ok) return mCheck;

  const requested = options.template ?? 'auto';
  if (requested !== 'auto' && !TEMPLATE_SET.has(requested)) {
    return failResult([makeIssue('CREATURE_UNKNOWN_TEMPLATE', 'error', `Unknown creature template "${String(requested)}".`)]);
  }

  const bounds = computeBounds(mesh.positions);
  if (Math.max(...bounds.size) < 1e-6) {
    return failResult([makeIssue('CREATURE_DEGENERATE_MESH', 'error', 'Mesh has zero extent.')]);
  }

  const branches = Array.isArray(options.branches) && options.branches.length
    ? structuredClone(options.branches)
    : inferCreatureBranches(mesh, options);

  const detection = requested === 'auto'
    ? detectCreatureTemplate(mesh, branches)
    : { template: requested, confidence: 0.9, lowConfidence: false };

  const issues = [];
  const usedManualFallback = Boolean(options.manualLandmarks) || detection.lowConfidence;
  if (detection.lowConfidence) {
    issues.push(makeIssue(
      'CREATURE_FALLBACK_USED',
      'warning',
      `Low template detection confidence (${detection.confidence.toFixed(2)}); used fallback "${detection.template}". Review branches or specify template manually.`
    ));
  }

  const specs = buildTemplateSpecs(detection.template, bounds, options);
  // Apply manual landmark overrides if supplied.
  if (options.manualLandmarks && typeof options.manualLandmarks === 'object') {
    for (const s of specs) {
      const ov = options.manualLandmarks[s.id];
      if (Array.isArray(ov) && ov.length === 3 && ov.every(Number.isFinite)) {
        s.world = [...ov];
      }
    }
  }

  const boneDefs = worldToLocalSpecs(specs);
  const rig = createRig(boneDefs);
  const boneMeta = {};
  const landmarks = {};
  for (const s of specs) {
    boneMeta[s.id] = { side: s.side, tags: s.tags };
    landmarks[s.id] = [...s.world];
  }

  const extension = createRigExtension({
    boneMeta,
    landmarks,
    targetProfile: { creatureTemplate: detection.template, autoConfidence: detection.confidence }
  });
  const extCheck = validateRigExtension(rig, extension);
  if (!extCheck.ok) return failResult(extCheck.issues);

  const binding = buildSideAwareWeights(rig, mesh, boneMeta, bounds);
  const skinCheck = validateSkinBinding(binding, rig);
  if (!skinCheck.ok) return failResult(skinCheck.issues);

  const verification = verifyCreatureRig(rig, binding, extCheck.value, mesh, { midlineX: bounds.center[0] });
  if (!verification.ok) return failResult([...issues, ...verification.issues]);

  return okResult({
    rig,
    binding,
    extension: extCheck.value,
    template: detection.template,
    confidence: detection.confidence,
    branches,
    verification,
    usedManualFallback
  }, issues);
}

// ---------- Pure (doc, args) => Result<newDoc> Editor Ops ----------

export function overrideCreatureBranchOp(doc, args = {}) {
  if (!doc || !Array.isArray(doc.branches)) {
    return failResult([makeIssue('CREATURE_INVALID_DOC', 'error', 'Document must contain branches array.')]);
  }
  const idx = doc.branches.findIndex((b) => b.id === args.branchId);
  if (idx < 0) {
    return failResult([makeIssue('CREATURE_UNKNOWN_BRANCH', 'error', `Unknown branch "${String(args.branchId)}".`)]);
  }
  const branches = structuredClone(doc.branches);
  const target = branches[idx];
  if (args.typeHint !== undefined) target.typeHint = String(args.typeHint);
  if (args.side !== undefined && ['L', 'R', 'C'].includes(args.side)) target.side = args.side;
  if (Array.isArray(args.contactPoint) && args.contactPoint.length === 3 && args.contactPoint.every(Number.isFinite)) {
    target.contactPoint = [...args.contactPoint];
  }
  target.manualOverride = true;
  return okResult({ ...doc, branches });
}

export function rebuildCreatureRigOp(doc, args = {}) {
  if (!doc?.mesh) {
    return failResult([makeIssue('CREATURE_INVALID_DOC', 'error', 'Document must contain mesh.')]);
  }
  const res = autoRigCreature(doc.mesh, {
    template: args.template ?? doc.template ?? 'auto',
    tailSegments: args.tailSegments,
    tentacleSegments: args.tentacleSegments,
    includeJaw: args.includeJaw,
    manualLandmarks: args.manualLandmarks,
    branches: doc.branches
  });
  if (!res.ok) return res;
  return okResult({ ...doc, ...res.value }, res.issues);
}
