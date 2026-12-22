// Procedural, license-clean fixtures for Gap 5 rigging tests and benchmarks.
// All meshes are generated analytically here with no external assets.
// Conventions match rig-contract.mjs: right-handed Y-up, .L = +X, .R = -X,
// parent-local TRS { position, quaternion: [x,y,z,w], scale }.

import { createRig } from '../../app/src/main/assets/js/rigging-core.mjs';
import { createRigExtension, worldRestMatrices } from '../../app/src/main/assets/js/rig-contract.mjs';

function makeBuilder() {
  const pos = [];
  const idx = [];
  const owner = []; // primary boneId per vertex (for baseline weights)

  function addBox(cx, cy, cz, sx, sy, sz, boneId, segs = 1) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const base = pos.length / 3;
    const steps = segs + 1;
    // Build a simple subdivided box shell on 6 faces? A clean ring-extruded tube box works better for bends.
    for (let iy = 0; iy < steps; iy++) {
      const y = cy - hy + (sy * iy) / segs;
      const ring = [
        [cx - hx, y, cz - hz],
        [cx + hx, y, cz - hz],
        [cx + hx, y, cz + hz],
        [cx - hx, y, cz + hz]
      ];
      for (const [x, yy, z] of ring) {
        pos.push(x, yy, z);
        owner.push(boneId);
      }
    }
    for (let iy = 0; iy < segs; iy++) {
      const r0 = base + iy * 4;
      const r1 = base + (iy + 1) * 4;
      for (let k = 0; k < 4; k++) {
        const kn = (k + 1) % 4;
        idx.push(r0 + k, r0 + kn, r1 + kn, r0 + k, r1 + kn, r1 + k);
      }
    }
    // Bottom and top caps
    idx.push(base + 0, base + 2, base + 1, base + 0, base + 3, base + 2);
    const top = base + segs * 4;
    idx.push(top + 0, top + 1, top + 2, top + 0, top + 2, top + 3);
    return { startVertex: base, endVertex: pos.length / 3, boneId };
  }

  function addCapsuleSegment(p0, p1, radius, boneId, rings = 5, sides = 8) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = [dx / len, dy / len, dz / len];
    const ref = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    // u = normalize(cross(dir, ref))
    let ux = dir[1] * ref[2] - dir[2] * ref[1];
    let uy = dir[2] * ref[0] - dir[0] * ref[2];
    let uz = dir[0] * ref[1] - dir[1] * ref[0];
    const ulen = Math.hypot(ux, uy, uz) || 1;
    ux /= ulen; uy /= ulen; uz /= ulen;
    // v = cross(dir, u)
    const vx = dir[1] * uz - dir[2] * uy;
    const vy = dir[2] * ux - dir[0] * uz;
    const vz = dir[0] * uy - dir[1] * ux;

    const base = pos.length / 3;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const cx = p0[0] + dx * t;
      const cy = p0[1] + dy * t;
      const cz = p0[2] + dz * t;
      const rad = radius * (r === 0 || r === rings ? 0.65 : 1);
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const ca = Math.cos(a) * rad;
        const sa = Math.sin(a) * rad;
        pos.push(cx + ux * ca + vx * sa, cy + uy * ca + vy * sa, cz + uz * ca + vz * sa);
        owner.push(boneId);
      }
    }
    for (let r = 0; r < rings; r++) {
      const r0 = base + r * sides;
      const r1 = base + (r + 1) * sides;
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        idx.push(r0 + s, r0 + sn, r1 + sn, r0 + s, r1 + sn, r1 + s);
      }
    }
    const bCenter = pos.length / 3;
    pos.push(p0[0], p0[1], p0[2]);
    owner.push(boneId);
    const tCenter = pos.length / 3;
    pos.push(p1[0], p1[1], p1[2]);
    owner.push(boneId);
    const topRing = base + rings * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      idx.push(bCenter, base + sn, base + s);
      idx.push(tCenter, topRing + s, topRing + sn);
    }
    return { startVertex: base, endVertex: pos.length / 3, boneId };
  }

  function finish() {
    return {
      positions: new Float32Array(pos),
      indices: new Uint32Array(idx),
      ownerBoneIds: owner
    };
  }

  return { addBox, addCapsuleSegment, finish };
}

function bone(id, name, parentId, pos) {
  return {
    id,
    name,
    parentId,
    restTransform: { position: pos, quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }
  };
}

function worldToLocalBones(spec) {
  const byId = new Map(spec.map((s) => [s.id, s]));
  return spec.map((s) => {
    if (!s.parentId) return bone(s.id, s.name, null, [...s.world]);
    const p = byId.get(s.parentId);
    return bone(s.id, s.name, s.parentId, [
      s.world[0] - p.world[0],
      s.world[1] - p.world[1],
      s.world[2] - p.world[2]
    ]);
  });
}

function rigidBinding(rig, ownerBoneIds) {
  const vertexCount = ownerBoneIds.length;
  const boneIds = rig.bones.map((b) => b.id);
  const indices = new Uint16Array(vertexCount * 4);
  const weights = new Float32Array(vertexCount * 4);
  for (let v = 0; v < vertexCount; v++) {
    const bi = rig.boneIndexById.get(ownerBoneIds[v]) ?? 0;
    indices[v * 4] = bi;
    weights[v * 4] = 1;
  }
  return { vertexCount, influencesPerVertex: 4, boneIds, indices, weights };
}

function smoothChainBinding(rig, positions, influencesPerVertex = 4) {
  const vertexCount = positions.length / 3;
  const boneIds = rig.bones.map((b) => b.id);
  const worldMats = worldRestMatrices(rig);
  const bonePositions = worldMats.map((m) => [m[12], m[13], m[14]]);
  const indices = new Uint16Array(vertexCount * influencesPerVertex);
  const weights = new Float32Array(vertexCount * influencesPerVertex);
  for (let v = 0; v < vertexCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    const dists = bonePositions.map((bp, bi) => {
      const d = Math.hypot(x - bp[0], y - bp[1], z - bp[2]);
      return { bi, w: 1 / Math.pow(d + 0.04, 2) };
    });
    dists.sort((a, b) => b.w - a.w);
    const chosen = dists.slice(0, influencesPerVertex);
    const sum = chosen.reduce((s, c) => s + c.w, 0) || 1;
    for (let k = 0; k < chosen.length; k++) {
      indices[v * influencesPerVertex + k] = chosen[k].bi;
      weights[v * influencesPerVertex + k] = chosen[k].w / sum;
    }
  }
  return { vertexCount, influencesPerVertex, boneIds, indices, weights };
}

function makeBlockyHumanoid() {
  const spec = [
    { id: 'root', name: 'Root', parentId: null, world: [0, 0.9, 0] },
    { id: 'torso', name: 'Torso', parentId: 'root', world: [0, 1.2, 0] },
    { id: 'head', name: 'Head', parentId: 'torso', world: [0, 1.65, 0] },
    { id: 'shoulder.L', name: 'LeftShoulder', parentId: 'torso', world: [0.35, 1.4, 0] },
    { id: 'arm.L', name: 'LeftArm', parentId: 'shoulder.L', world: [0.35, 1.05, 0] },
    { id: 'shoulder.R', name: 'RightShoulder', parentId: 'torso', world: [-0.35, 1.4, 0] },
    { id: 'arm.R', name: 'RightArm', parentId: 'shoulder.R', world: [-0.35, 1.05, 0] },
    { id: 'hip.L', name: 'LeftHip', parentId: 'root', world: [0.15, 0.85, 0] },
    { id: 'leg.L', name: 'LeftLeg', parentId: 'hip.L', world: [0.15, 0.42, 0] },
    { id: 'hip.R', name: 'RightHip', parentId: 'root', world: [-0.15, 0.85, 0] },
    { id: 'leg.R', name: 'RightLeg', parentId: 'hip.R', world: [-0.15, 0.42, 0] },
    { id: 'pack', name: 'Backpack', parentId: 'torso', world: [0, 1.2, -0.22] }
  ];
  const rig = createRig(worldToLocalBones(spec));
  const b = makeBuilder();
  const segments = [
    b.addBox(0, 1.2, 0, 0.5, 0.6, 0.3, 'torso', 1),
    b.addBox(0, 1.7, 0, 0.34, 0.34, 0.34, 'head', 1),
    b.addBox(0.38, 1.2, 0, 0.22, 0.55, 0.22, 'arm.L', 1),
    b.addBox(-0.38, 1.2, 0, 0.22, 0.55, 0.22, 'arm.R', 1),
    b.addBox(0.15, 0.45, 0, 0.22, 0.8, 0.24, 'leg.L', 1),
    b.addBox(-0.15, 0.45, 0, 0.22, 0.8, 0.24, 'leg.R', 1),
    b.addBox(0, 1.22, -0.25, 0.32, 0.4, 0.16, 'pack', 1)
  ];
  const meshData = b.finish();
  const boneMeta = {};
  for (const s of spec) {
    boneMeta[s.id] = {
      side: s.id.endsWith('.L') ? 'L' : s.id.endsWith('.R') ? 'R' : 'C',
      tags: s.id === 'pack' ? ['accessory', 'rigid'] : ['rigid'],
      rigidSegmentId: s.id
    };
  }
  return {
    name: 'blockyHumanoid',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: rigidBinding(rig, meshData.ownerBoneIds),
    extension: createRigExtension({ boneMeta }),
    segments
  };
}

function makeOrganicHumanoid(name, opts) {
  const { heightScale = 1, widthScale = 1, asymX = 0, armDrop = 0 } = opts;
  const h = (y) => y * heightScale;
  const w = (x) => x * widthScale;
  const spec = [
    { id: 'hips', name: 'Hips', parentId: null, world: [0, h(0.95), 0] },
    { id: 'spine', name: 'Spine', parentId: 'hips', world: [0, h(1.12), 0] },
    { id: 'chest', name: 'Chest', parentId: 'spine', world: [0, h(1.36), 0] },
    { id: 'neck', name: 'Neck', parentId: 'chest', world: [0, h(1.52), 0] },
    { id: 'head', name: 'Head', parentId: 'neck', world: [0, h(1.68), 0] },
    { id: 'shoulder.L', name: 'LeftShoulder', parentId: 'chest', world: [w(0.2) + asymX, h(1.44), 0] },
    { id: 'elbow.L', name: 'LeftElbow', parentId: 'shoulder.L', world: [w(0.47) + asymX, h(1.44 - armDrop), 0] },
    { id: 'hand.L', name: 'LeftHand', parentId: 'elbow.L', world: [w(0.74) + asymX, h(1.44 - armDrop * 2), 0] },
    { id: 'shoulder.R', name: 'RightShoulder', parentId: 'chest', world: [-w(0.2), h(1.44), 0] },
    { id: 'elbow.R', name: 'RightElbow', parentId: 'shoulder.R', world: [-w(0.47), h(1.44 - armDrop), 0] },
    { id: 'hand.R', name: 'RightHand', parentId: 'elbow.R', world: [-w(0.74), h(1.44 - armDrop * 2), 0] },
    { id: 'hip.L', name: 'LeftHip', parentId: 'hips', world: [w(0.11), h(0.92), 0] },
    { id: 'knee.L', name: 'LeftKnee', parentId: 'hip.L', world: [w(0.11), h(0.5), 0] },
    { id: 'foot.L', name: 'LeftFoot', parentId: 'knee.L', world: [w(0.11), h(0.06), 0] },
    { id: 'hip.R', name: 'RightHip', parentId: 'hips', world: [-w(0.11), h(0.92), 0] },
    { id: 'knee.R', name: 'RightKnee', parentId: 'hip.R', world: [-w(0.11), h(0.5), 0] },
    { id: 'foot.R', name: 'RightFoot', parentId: 'knee.R', world: [-w(0.11), h(0.06), 0] }
  ];
  const byId = new Map(spec.map((s) => [s.id, s.world]));
  const rig = createRig(worldToLocalBones(spec));
  const b = makeBuilder();
  const r = 0.08 * widthScale;
  b.addCapsuleSegment(byId.get('hips'), byId.get('chest'), r * 1.6, 'spine', 6, 8);
  b.addCapsuleSegment(byId.get('chest'), byId.get('neck'), r * 1.1, 'chest', 3, 8);
  b.addCapsuleSegment(byId.get('neck'), [0, h(1.8), 0], r * 1.25, 'head', 4, 8);
  for (const s of ['.L', '.R']) {
    b.addCapsuleSegment(byId.get('shoulder' + s), byId.get('elbow' + s), r * 0.72, 'shoulder' + s, 5, 8);
    b.addCapsuleSegment(byId.get('elbow' + s), byId.get('hand' + s), r * 0.6, 'elbow' + s, 5, 8);
    b.addCapsuleSegment(byId.get('hip' + s), byId.get('knee' + s), r * 0.9, 'hip' + s, 5, 8);
    b.addCapsuleSegment(byId.get('knee' + s), byId.get('foot' + s), r * 0.72, 'knee' + s, 5, 8);
  }
  const meshData = b.finish();
  return {
    name,
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension({ landmarks: Object.fromEntries(spec.map((s) => [s.id, [...s.world]])) })
  };
}

function makeQuadruped() {
  const spec = [
    { id: 'pelvis', name: 'Pelvis', parentId: null, world: [0, 0.75, -0.5] },
    { id: 'spine1', name: 'Spine1', parentId: 'pelvis', world: [0, 0.78, -0.1] },
    { id: 'chest', name: 'Chest', parentId: 'spine1', world: [0, 0.8, 0.35] },
    { id: 'neck', name: 'Neck', parentId: 'chest', world: [0, 0.96, 0.65] },
    { id: 'head', name: 'Head', parentId: 'neck', world: [0, 1.02, 0.95] },
    { id: 'tail1', name: 'Tail1', parentId: 'pelvis', world: [0, 0.74, -0.82] },
    { id: 'tail2', name: 'Tail2', parentId: 'tail1', world: [0, 0.68, -1.15] },
    // Front legs
    { id: 'fl_hip', name: 'FrontHip.L', parentId: 'chest', world: [0.22, 0.72, 0.35] },
    { id: 'fl_knee', name: 'FrontKnee.L', parentId: 'fl_hip', world: [0.22, 0.38, 0.35] },
    { id: 'fl_foot', name: 'FrontFoot.L', parentId: 'fl_knee', world: [0.22, 0.04, 0.38] },
    { id: 'fr_hip', name: 'FrontHip.R', parentId: 'chest', world: [-0.22, 0.72, 0.35] },
    { id: 'fr_knee', name: 'FrontKnee.R', parentId: 'fr_hip', world: [-0.22, 0.38, 0.35] },
    { id: 'fr_foot', name: 'FrontFoot.R', parentId: 'fr_knee', world: [-0.22, 0.04, 0.38] },
    // Back legs
    { id: 'bl_hip', name: 'BackHip.L', parentId: 'pelvis', world: [0.22, 0.7, -0.48] },
    { id: 'bl_knee', name: 'BackKnee.L', parentId: 'bl_hip', world: [0.22, 0.36, -0.52] },
    { id: 'bl_foot', name: 'BackFoot.L', parentId: 'bl_knee', world: [0.22, 0.04, -0.46] },
    { id: 'br_hip', name: 'BackHip.R', parentId: 'pelvis', world: [-0.22, 0.7, -0.48] },
    { id: 'br_knee', name: 'BackKnee.R', parentId: 'br_hip', world: [-0.22, 0.36, -0.52] },
    { id: 'br_foot', name: 'BackFoot.R', parentId: 'br_knee', world: [-0.22, 0.04, -0.46] }
  ];
  const byId = new Map(spec.map((s) => [s.id, s.world]));
  const rig = createRig(worldToLocalBones(spec));
  const b = makeBuilder();
  b.addCapsuleSegment(byId.get('pelvis'), byId.get('chest'), 0.22, 'spine1', 6, 8);
  b.addCapsuleSegment(byId.get('chest'), byId.get('head'), 0.14, 'neck', 4, 8);
  b.addCapsuleSegment(byId.get('pelvis'), byId.get('tail2'), 0.06, 'tail1', 5, 6);
  for (const leg of ['fl', 'fr', 'bl', 'br']) {
    b.addCapsuleSegment(byId.get(`${leg}_hip`), byId.get(`${leg}_knee`), 0.075, `${leg}_hip`, 4, 6);
    b.addCapsuleSegment(byId.get(`${leg}_knee`), byId.get(`${leg}_foot`), 0.055, `${leg}_knee`, 4, 6);
  }
  const meshData = b.finish();
  return {
    name: 'quadruped',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension()
  };
}

function makeSpider() {
  const spec = [
    { id: 'body', name: 'Body', parentId: null, world: [0, 0.45, 0] },
    { id: 'abdomen', name: 'Abdomen', parentId: 'body', world: [0, 0.48, -0.55] }
  ];
  const b = makeBuilder();
  b.addBox(0, 0.45, 0, 0.36, 0.22, 0.4, 'body', 1);
  b.addBox(0, 0.48, -0.55, 0.46, 0.32, 0.52, 'abdomen', 1);
  const legAngles = [0.55, 0.2, -0.2, -0.55];
  for (let i = 0; i < 4; i++) {
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const id = `leg${i + 1}.${side}`;
      const z0 = Math.sin(legAngles[i]) * 0.22;
      const x1 = sx * 0.6;
      const z1 = Math.sin(legAngles[i]) * 0.55;
      const x2 = sx * 0.95;
      const z2 = Math.sin(legAngles[i]) * 0.72;
      spec.push({ id: `${id}_coxa`, name: `${id}_coxa`, parentId: 'body', world: [sx * 0.18, 0.45, z0] });
      spec.push({ id: `${id}_femur`, name: `${id}_femur`, parentId: `${id}_coxa`, world: [x1, 0.68, z1] });
      spec.push({ id: `${id}_foot`, name: `${id}_foot`, parentId: `${id}_femur`, world: [x2, 0.04, z2] });
      b.addCapsuleSegment([sx * 0.18, 0.45, z0], [x1, 0.68, z1], 0.04, `${id}_coxa`, 3, 6);
      b.addCapsuleSegment([x1, 0.68, z1], [x2, 0.04, z2], 0.03, `${id}_femur`, 4, 6);
    }
  }
  const rig = createRig(worldToLocalBones(spec));
  const meshData = b.finish();
  return {
    name: 'spider',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension()
  };
}

function makeSixArmedMonster() {
  const spec = [
    { id: 'hips', name: 'Hips', parentId: null, world: [0, 0.95, 0] },
    { id: 'spine', name: 'Spine', parentId: 'hips', world: [0, 1.35, 0] },
    { id: 'chest', name: 'Chest', parentId: 'spine', world: [0, 1.75, 0] },
    { id: 'head', name: 'Head', parentId: 'chest', world: [0, 2.08, 0] },
    { id: 'hip.L', name: 'Hip.L', parentId: 'hips', world: [0.18, 0.9, 0] },
    { id: 'foot.L', name: 'Foot.L', parentId: 'hip.L', world: [0.18, 0.05, 0] },
    { id: 'hip.R', name: 'Hip.R', parentId: 'hips', world: [-0.18, 0.9, 0] },
    { id: 'foot.R', name: 'Foot.R', parentId: 'hip.R', world: [-0.18, 0.05, 0] }
  ];
  const b = makeBuilder();
  b.addCapsuleSegment([0, 0.95, 0], [0, 1.95, 0], 0.24, 'spine', 6, 8);
  b.addCapsuleSegment([0.18, 0.9, 0], [0.18, 0.05, 0], 0.1, 'hip.L', 4, 6);
  b.addCapsuleSegment([-0.18, 0.9, 0], [-0.18, 0.05, 0], 0.1, 'hip.R', 4, 6);
  const armHeights = [1.8, 1.5, 1.22];
  for (let i = 0; i < 3; i++) {
    const y = armHeights[i];
    for (const [side, sx] of [['L', 1], ['R', -1]]) {
      const sh = `arm${i + 1}_sh.${side}`;
      const el = `arm${i + 1}_el.${side}`;
      const ha = `arm${i + 1}_ha.${side}`;
      const parent = i === 0 ? 'chest' : 'spine';
      spec.push({ id: sh, name: sh, parentId: parent, world: [sx * 0.26, y, 0] });
      spec.push({ id: el, name: el, parentId: sh, world: [sx * 0.62, y - 0.08, 0] });
      spec.push({ id: ha, name: ha, parentId: el, world: [sx * 0.95, y - 0.16, 0] });
      b.addCapsuleSegment([sx * 0.26, y, 0], [sx * 0.62, y - 0.08, 0], 0.06, sh, 4, 6);
      b.addCapsuleSegment([sx * 0.62, y - 0.08, 0], [sx * 0.95, y - 0.16, 0], 0.045, el, 4, 6);
    }
  }
  const rig = createRig(worldToLocalBones(spec));
  const meshData = b.finish();
  return {
    name: 'sixArmedMonster',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension()
  };
}

function makeWingedTailedCreature() {
  const spec = [
    { id: 'root', name: 'Root', parentId: null, world: [0, 1.2, 0] },
    { id: 'chest', name: 'Chest', parentId: 'root', world: [0, 1.35, 0.35] },
    { id: 'head', name: 'Head', parentId: 'chest', world: [0, 1.55, 0.72] }
  ];
  const b = makeBuilder();
  b.addCapsuleSegment([0, 1.2, -0.1], [0, 1.4, 0.65], 0.18, 'chest', 5, 8);
  // Wings
  for (const [side, sx] of [['L', 1], ['R', -1]]) {
    spec.push({ id: `wing1.${side}`, name: `wing1.${side}`, parentId: 'chest', world: [sx * 0.2, 1.42, 0.3] });
    spec.push({ id: `wing2.${side}`, name: `wing2.${side}`, parentId: `wing1.${side}`, world: [sx * 0.85, 1.68, 0.1] });
    spec.push({ id: `wing3.${side}`, name: `wing3.${side}`, parentId: `wing2.${side}`, world: [sx * 1.55, 1.45, -0.18] });
    b.addCapsuleSegment([sx * 0.2, 1.42, 0.3], [sx * 0.85, 1.68, 0.1], 0.05, `wing1.${side}`, 4, 6);
    b.addCapsuleSegment([sx * 0.85, 1.68, 0.1], [sx * 1.55, 1.45, -0.18], 0.035, `wing2.${side}`, 4, 6);
  }
  // Long tail (6 segments)
  let prev = 'root';
  let prevPos = [0, 1.2, 0];
  for (let i = 1; i <= 6; i++) {
    const id = `tail${i}`;
    const nextPos = [0, 1.2 - i * 0.08, -i * 0.32];
    spec.push({ id, name: id, parentId: prev, world: nextPos });
    b.addCapsuleSegment(prevPos, nextPos, Math.max(0.03, 0.11 - i * 0.013), id, 3, 6);
    prev = id;
    prevPos = nextPos;
  }
  const rig = createRig(worldToLocalBones(spec));
  const meshData = b.finish();
  return {
    name: 'wingedTailedCreature',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension()
  };
}

function makeTentacle() {
  const segments = 10;
  const spec = [];
  const b = makeBuilder();
  let prev = null;
  for (let i = 0; i <= segments; i++) {
    const id = i === 0 ? 'root' : `seg${i}`;
    const y = i * 0.25;
    spec.push({ id, name: id, parentId: prev, world: [0, y, 0] });
    if (i > 0) {
      b.addCapsuleSegment([0, (i - 1) * 0.25, 0], [0, y, 0], Math.max(0.025, 0.14 - i * 0.01), id, 3, 8);
    }
    prev = id;
  }
  const rig = createRig(worldToLocalBones(spec));
  const meshData = b.finish();
  return {
    name: 'tentacle',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension()
  };
}

function makeFaceRig() {
  const spec = [
    { id: 'head', name: 'Head', parentId: null, world: [0, 0, 0] },
    { id: 'jaw', name: 'Jaw', parentId: 'head', world: [0, -0.06, 0.02] },
    { id: 'eye.L', name: 'Eye.L', parentId: 'head', world: [0.035, 0.04, 0.09] },
    { id: 'eye.R', name: 'Eye.R', parentId: 'head', world: [-0.035, 0.04, 0.09] },
    { id: 'lid_upper.L', name: 'UpperLid.L', parentId: 'head', world: [0.035, 0.055, 0.1] },
    { id: 'lid_upper.R', name: 'UpperLid.R', parentId: 'head', world: [-0.035, 0.055, 0.1] },
    { id: 'lid_lower.L', name: 'LowerLid.L', parentId: 'head', world: [0.035, 0.028, 0.1] },
    { id: 'lid_lower.R', name: 'LowerLid.R', parentId: 'head', world: [-0.035, 0.028, 0.1] },
    { id: 'brow.L', name: 'Brow.L', parentId: 'head', world: [0.038, 0.078, 0.105] },
    { id: 'brow.R', name: 'Brow.R', parentId: 'head', world: [-0.038, 0.078, 0.105] },
    { id: 'lip_corner.L', name: 'LipCorner.L', parentId: 'head', world: [0.032, -0.04, 0.105] },
    { id: 'lip_corner.R', name: 'LipCorner.R', parentId: 'head', world: [-0.032, -0.04, 0.105] },
    { id: 'lip_upper', name: 'UpperLip', parentId: 'head', world: [0, -0.032, 0.112] },
    { id: 'lip_lower', name: 'LowerLip', parentId: 'jaw', world: [0, -0.052, 0.11] }
  ];
  const rig = createRig(worldToLocalBones(spec));
  const b = makeBuilder();
  b.addBox(0, 0, 0, 0.18, 0.24, 0.2, 'head', 3);
  b.addBox(0, -0.07, 0.04, 0.12, 0.06, 0.12, 'jaw', 1);
  b.addBox(0.035, 0.04, 0.09, 0.028, 0.028, 0.028, 'eye.L', 1);
  b.addBox(-0.035, 0.04, 0.09, 0.028, 0.028, 0.028, 'eye.R', 1);
  const meshData = b.finish();
  return {
    name: 'faceRig',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rig,
    binding: smoothChainBinding(rig, meshData.positions),
    extension: createRigExtension({
      faceRig: {
        jawBone: 'jaw',
        eyeBones: ['eye.L', 'eye.R'],
        lidBones: { upperL: 'lid_upper.L', upperR: 'lid_upper.R', lowerL: 'lid_lower.L', lowerR: 'lid_lower.R' },
        browBones: ['brow.L', 'brow.R'],
        lipBones: { upper: 'lip_upper', lower: 'lip_lower', cornerL: 'lip_corner.L', cornerR: 'lip_corner.R' }
      }
    })
  };
}

function makeMultiRootCandidate() {
  const rawBones = [
    bone('body_root', 'BodyRoot', null, [0, 1, 0]),
    bone('body_top', 'BodyTop', 'body_root', [0, 0.6, 0]),
    bone('turret_root', 'TurretRoot', null, [0.8, 1.2, 0]),
    bone('turret_tip', 'TurretTip', 'turret_root', [0.4, 0, 0])
  ];
  const mergedBones = [
    bone('scene_root', 'SceneRoot', null, [0, 0, 0]),
    bone('body_root', 'BodyRoot', 'scene_root', [0, 1, 0]),
    bone('body_top', 'BodyTop', 'body_root', [0, 0.6, 0]),
    bone('turret_root', 'TurretRoot', 'scene_root', [0.8, 1.2, 0]),
    bone('turret_tip', 'TurretTip', 'turret_root', [0.4, 0, 0])
  ];
  const b = makeBuilder();
  b.addBox(0, 1.3, 0, 0.4, 0.6, 0.4, 'body_root', 1);
  b.addBox(1.0, 1.2, 0, 0.4, 0.25, 0.25, 'turret_root', 1);
  const meshData = b.finish();
  const rig = createRig(mergedBones);
  return {
    name: 'multiRootCandidate',
    mesh: { positions: meshData.positions, indices: meshData.indices },
    rawBones,
    rig,
    binding: rigidBinding(rig, meshData.ownerBoneIds),
    extension: createRigExtension()
  };
}

export function getGap5Fixtures() {
  return {
    blockyHumanoid: makeBlockyHumanoid(),
    organicHumanoidA: makeOrganicHumanoid('organicHumanoidA', { heightScale: 1, widthScale: 1, asymX: 0, armDrop: 0 }),
    organicHumanoidB: makeOrganicHumanoid('organicHumanoidB', { heightScale: 1.22, widthScale: 1.18, asymX: 0.04, armDrop: 0.08 }),
    quadruped: makeQuadruped(),
    spider: makeSpider(),
    sixArmedMonster: makeSixArmedMonster(),
    wingedTailedCreature: makeWingedTailedCreature(),
    tentacle: makeTentacle(),
    faceRig: makeFaceRig(),
    multiRootCandidate: makeMultiRootCandidate()
  };
}
