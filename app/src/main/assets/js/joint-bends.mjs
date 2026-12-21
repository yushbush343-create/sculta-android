// Pose-space bend correctives for elbows and knees (Gap 3, Phase 3).
//
// For each joint, eight bend directions around the bone and three bend
// angles, a target skin is built geometrically and baked as a shape key:
//  - every rest cross-section turns about the joint centre by a smooth
//    profile of its position along the limb (a slice bend, like dual-
//    quaternion skinning with ideal weights), so the joint keeps its
//    thickness instead of collapsing the way linear blending does;
//  - skin of either segment that reaches the bisector plane of the two bones
//    is eased into a thin layer on its own side, so forearm and biceps (or
//    calf and thigh) press together without crossing or turning over.
// The difference from linear blend skinning is stored in rest space (through
// the inverse blended skinning matrix), so the viewport, GLB and FBX keep
// plain skinning plus morph targets. At run time the joint's swing picks the
// two nearest direction sectors and the two bracketing angle samples.
// References: Kavan et al., "Skinning with Dual Quaternions" (2007) for the
// slice bend; Lewis et al., "Pose Space Deformation" (2000) for the baked,
// pose-driven shapes. No external source code is used.
import { Matrix4, Quaternion, Vector3 } from '../vendor/three/build/three.module.js';

export const BEND_SECTORS = 8, BEND_ANGLES = [60, 105, 150];
// Anatomical flexion in each joint's rest frame: forearm toward the front,
// shin toward the back. Sector 0 lies on it, so flexion is baked exactly.
export const BEND_FLEXION = { 'elbow.L': [0, -1, 0], 'elbow.R': [0, 1, 0], 'knee.L': [1, 0, 0], 'knee.R': [1, 0, 0] };
export const bendShapeName = (id, sector, angle) => `Joint_bend_${id}_${sector}_${angle}`;

export function bendShapeNames(config) {
  const out = [];
  for (let k = 0; k < config.sectors; k++) for (const a of config.angles) out.push(bendShapeName(config.id, k, a));
  return out;
}

export function validBendConfig(c) {
  const unit = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.abs(Math.hypot(...v) - 1) < 1e-5;
  return typeof c?.id === 'string' && Number.isFinite(c.amount) && c.amount >= 0 && c.amount <= 1 && unit(c.axis) && unit(c.flex) &&
    Math.abs(c.axis[0] * c.flex[0] + c.axis[1] * c.flex[1] + c.axis[2] * c.flex[2]) < 1e-5 &&
    Number.isInteger(c.sectors) && c.sectors >= 4 && c.sectors <= 16 && Array.isArray(c.angles) && c.angles.length >= 1 && c.angles.length <= 6 &&
    c.angles.every((a, i) => Number.isFinite(a) && a > 0 && a <= 180 && (!i || a > c.angles[i - 1]));
}

// Shape weights for one joint at a local rotation: swing about the bone picks
// the direction sectors, the swing angle the angle samples. Twist is ignored.
export function bendWeights(config, rest, quaternion) {
  const n = config.sectors * config.angles.length, out = new Array(n).fill(0);
  const delta = new Quaternion().fromArray(rest.restTransform.quaternion).invert().multiply(quaternion).normalize();
  const f = new Vector3().fromArray(config.axis), e1 = new Vector3().fromArray(config.flex), e2 = new Vector3().crossVectors(f, e1);
  const v = new Vector3(delta.x, delta.y, delta.z), along = v.dot(f);
  const twist = new Quaternion(f.x * along, f.y * along, f.z * along, delta.w);
  if (twist.lengthSq() < 1e-24) twist.identity(); else twist.normalize();
  const swing = delta.clone().multiply(twist.invert());
  const s = new Vector3(swing.x, swing.y, swing.z), sin = s.length();
  if (sin < 1e-9) return out;
  if (swing.w < 0) s.negate();
  const degrees = 2 * Math.atan2(sin, Math.abs(swing.w)) * 180 / Math.PI;
  s.divideScalar(sin);
  const step = 2 * Math.PI / config.sectors;
  let phi = Math.atan2(s.dot(e2), s.dot(e1));
  if (phi < 0) phi += 2 * Math.PI;
  const k0 = Math.min(config.sectors - 1, Math.floor(phi / step)), k1 = (k0 + 1) % config.sectors, u = phi - k0 * step;
  // Decompose the swing axis on its two neighbouring sector axes (exact to
  // first order in the rotation, unlike normalised blending).
  const c = [[k0, Math.sin(step - u) / Math.sin(step)], [k1, Math.sin(u) / Math.sin(step)]];
  const m = config.angles.length;
  for (let j = 0; j < m; j++) {
    const g = angleWeight(config.angles, j, degrees);
    if (!g) continue;
    for (const [k, w] of c) out[k * m + j] += config.amount * w * g;
  }
  return out;
}

// Weight of angle sample j: the piecewise-linear hat over [0, ...angles]
// (held at the last sample), averaged over a 20-degree window so the
// corrective's speed does not jump as a bend passes a sample (C1). Linear
// parts, including the ramp from a straight joint, are unchanged.
const SMOOTH_DEGREES = 10;
export function angleWeight(angles, j, degrees) {
  const t = [0, ...angles], y = t.map((_, i) => i === j + 1 ? 1 : 0), last = t.length - 1;
  // antiderivative of the hat, extended linearly below 0 and held past the end
  const area = x => {
    if (x <= 0) return x * x / 2 * (y[1] - y[0]) / t[1];
    let sum = 0;
    for (let i = 0; i < last; i++) {
      const a = t[i], b = t[i + 1];
      if (x <= a) return sum;
      const e = Math.min(x, b), ya = y[i], ye = ya + (y[i + 1] - ya) * (e - a) / (b - a);
      sum += (ya + ye) / 2 * (e - a);
      if (x <= b) return sum;
    }
    return sum + y[last] * (x - t[last]);
  };
  const h = Math.min(SMOOTH_DEGREES, degrees);
  if (h <= 0) return 0;
  return (area(degrees + h) - area(degrees - h)) / (2 * h);
}

const smooth = x => x * x * (3 - 2 * x);
// C1 turn profile over the bend zone: linear core, quadratic ends. Its
// steepest slope is 4/3 of the mean (smoothstep: 3/2), which keeps the
// flexor skin from folding over at 150 degrees.
function profile(u) {
  const e = .25, k = 1 / (1 - e);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < e) return k * u * u / (2 * e);
  if (u > 1 - e) return 1 - k * (1 - u) * (1 - u) / (2 * e);
  return k * (u - e / 2);
}

function inverse3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-12)) return null;
  return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det,
    (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
}

// Bake one joint's shapes. bones maps rig ids to the mesh's bone objects;
// chain is [parent, joint, child end]. Returns the config and one relative
// position delta per shape, in bendShapeNames order.
// The skeleton must be in its rest pose (addAutoVolumes ensures it).
// width sets the bend zone as a multiple of the joint's thickest nearby skin.
// At 1.35 the turn was packed into the band just above the elbow, whose
// flexor skin shortened below 35% of its rest area at 105-135 degrees (five
// faces on the child elbow at 120, six on the average). Over six presets,
// four joints and 16 bend directions at 90-150 degrees, 2.5 cleared every
// pose to 120, 3.0 left 4 faces at 135, 3.6 left 2 at 150 and 3.2 left none.
// The wide zone also rounds the outside of a deep bend into a hose-like U.
// The 150-degree sample therefore raises a bony point (olecranon, kneecap)
// of `apex` joint radii on the extensor half at the joint; the flexor half
// and the 60 and 105 samples are unchanged, so the point blends in from 105
// degrees with the angle weights. Narrowing the outer zone instead gave a
// sharper corner but lost volume (child elbow at 150: -25% -> -76%). Knees
// get a smaller point: at 0.3 the average knee sweep moved 3.8 mm between
// 5-degree steps (bound 3.5); the kneecap also reads broader.
export const BEND_APEX = { elbow: .6, knee: .2 };
export function bakeBendShapes(mesh, bones, chain, restLocal, { reach = .85, width = 3.2, layer = .25, gap = .08, apex = BEND_APEX[chain[1].split('.')[0]] ?? 0 } = {}) {
  const [parentBone, joint, end] = chain.map(id => bones.get(id));
  if (!parentBone || !joint || !end || !restLocal) return null;
  const skeleton = mesh.skeleton, list = skeleton.bones, g = mesh.geometry;
  const pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  if (!pos || !si || !sw) throw Error('The rigged mesh needs skin weights.');
  mesh.updateMatrixWorld(true);
  const bindInverse = mesh.bindMatrix.clone().invert();
  const head = bone => new Vector3().setFromMatrixPosition(skeleton.boneInverses[list.indexOf(bone)].clone().invert()).applyMatrix4(bindInverse);
  const c0 = head(joint), up = head(parentBone).sub(c0), down = head(end).sub(c0);
  const lmin = Math.min(up.length(), down.length());
  if (!(lmin > 1e-6)) throw Error('Joint needs nonzero rest lengths.');
  const u0 = up.normalize(), f0 = down.normalize(), R = reach * lmin;
  const kParent = list.indexOf(parentBone), subtree = new Set();
  (function walk(b) { subtree.add(list.indexOf(b)); b.children.forEach(walk); })(joint);
  const region = [], rest = [], axial = [], fall = [], radialDir = [];
  const p = new Vector3(), d = new Vector3();
  for (let v = 0; v < pos.count; v++) {
    p.fromBufferAttribute(pos, v);
    const r = p.distanceTo(c0);
    if (r >= R) continue;
    let limb = 0;
    for (let j = 0; j < 4; j++) { const k = si.getComponent(v, j); if (k === kParent || subtree.has(k)) limb += sw.getComponent(v, j); }
    // Skin mostly owned by this limb; partial pelvis or chest weights are fine.
    if (limb <= .5) continue;
    region.push(v); rest.push(p.clone()); axial.push(d.subVectors(p, c0).dot(f0));
    radialDir.push(d.clone().addScaledVector(f0, -d.dot(f0)).normalize());
    const t = r / R; fall.push(t <= .6 ? 1 : smooth((1 - t) / .4));
  }
  if (!region.length) return null;
  // Joint ring radius and thickest nearby skin set the zone and contact sizes.
  let ringSum = 0, ringWeight = 0, thickest = 0;
  const radial = (q, s) => d.subVectors(q, c0).addScaledVector(f0, -s).length(), sigma = .05 * lmin;
  rest.forEach((q, i) => { const w = Math.exp(-((axial[i] / sigma) ** 2)); ringSum += w * radial(q, axial[i]); ringWeight += w; });
  const ring = ringWeight > 1e-9 ? ringSum / ringWeight : .1 * lmin;
  rest.forEach((q, i) => { if (Math.abs(axial[i]) < 3 * ring) thickest = Math.max(thickest, radial(q, axial[i])); });
  const zone = width * Math.max(thickest, ring), soft = layer * ring, floor = gap * ring;

  const config = {
    id: chain[1], amount: 1, sectors: BEND_SECTORS, angles: BEND_ANGLES.slice(),
    axis: new Vector3().fromArray(restLocal.position).normalize().toArray(), flex: null
  };
  const localAxis = new Vector3().fromArray(config.axis);
  const flex = new Vector3().fromArray(BEND_FLEXION[chain[1]] ?? [0, 0, 1]);
  flex.addScaledVector(localAxis, -flex.dot(localAxis));
  if (flex.lengthSq() < 1e-10) flex.set(0, 0, 1).addScaledVector(localAxis, -localAxis.z);
  config.flex = flex.normalize().toArray();
  const e2 = new Vector3().crossVectors(localAxis, flex);

  // Region neighbours, for spreading skin flattened by contact along the plane.
  const at = new Map(region.map((v, i) => [v, i])), near = region.map(() => new Set()), index = g.index?.array;
  if (index) for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = at.get(index[t + k]), b = at.get(index[t + (k + 1) % 3]);
    if (a !== undefined && b !== undefined) { near[a].add(b); near[b].add(a); }
  }
  const neighbours = near.map(set => [...set]);
  const home = joint.quaternion.clone(), palette = list.map(() => new Matrix4()), m = new Matrix4();
  const targets = [], turn = new Quaternion(), rq = new Quaternion(), axisMesh = new Vector3();
  const lbs = new Vector3(), x = new Vector3(), f = new Vector3(), n = new Vector3(), q3 = new Quaternion();
  try {
    for (let k = 0; k < config.sectors; k++) {
      const t = 2 * Math.PI * k / config.sectors;
      const sectorAxis = flex.clone().multiplyScalar(Math.cos(t)).addScaledVector(e2, Math.sin(t)).normalize();
      for (const degrees of config.angles) {
        joint.quaternion.copy(home).multiply(turn.setFromAxisAngle(sectorAxis, degrees * Math.PI / 180));
        joint.updateWorldMatrix(true, true);
        list.forEach((b, i) => palette[i].multiplyMatrices(mesh.bindMatrixInverse, b.matrixWorld).multiply(skeleton.boneInverses[i]).multiply(mesh.bindMatrix));
        // The joint turns about its own centre in mesh space.
        q3.setFromRotationMatrix(m.extractRotation(palette[list.indexOf(joint)]));
        const theta = 2 * Math.acos(Math.min(1, Math.abs(q3.w)));
        axisMesh.set(q3.x, q3.y, q3.z);
        if (axisMesh.lengthSq() > 0) axisMesh.normalize();
        if (q3.w < 0) axisMesh.negate();
        f.copy(f0).applyQuaternion(q3);
        n.subVectors(f, u0).normalize();
        // bony point: full at 150, none at 105 and below; `out` is the outer bisector
        const point = apex * ring * Math.min(1, Math.max(0, (degrees - 105) / 45));
        const inner = new Vector3().crossVectors(axisMesh, f0).normalize(), out = new Vector3().addVectors(u0, f).normalize().negate();
        const delta = new Float32Array(pos.count * 3), X = new Float64Array(region.length * 3);
        const B = new Float64Array(region.length * 3), inverses = [], pressed = new Uint8Array(region.length);
        region.forEach((v, i) => {
          // linear blend skinning and its blended linear part
          lbs.set(0, 0, 0);
          const a = [0, 0, 0, 0, 0, 0, 0, 0, 0];
          for (let j = 0; j < 4; j++) {
            const w = sw.getComponent(v, j); if (!w) continue;
            const e = palette[si.getComponent(v, j)].elements;
            lbs.addScaledVector(p.copy(rest[i]).applyMatrix4(palette[si.getComponent(v, j)]), w);
            for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) a[3 * r + c] += w * e[4 * c + r];
          }
          // slice bend
          const share = profile((axial[i] / zone + 1) / 2);
          x.subVectors(rest[i], c0).applyQuaternion(rq.setFromAxisAngle(axisMesh, theta * share)).add(c0);
          // extensor weight: 1 straight across from the fold, 0 at the sides and inside;
          // 0.9 joint radii along the limb: 0.6 made a one-vertex kink at 135 degrees
          const ext = point && smooth(Math.min(1, Math.max(0, -radialDir[i].dot(inner))));
          if (ext) x.addScaledVector(out, point * ext * Math.exp(-((axial[i] / (.9 * ring)) ** 2)));
          x.sub(lbs).multiplyScalar(fall[i]).add(lbs);
          // contact against the bisector plane, eased monotonically
          // The ring at the joint itself turns onto the plane: no side to push it to.
          const side = Math.abs(axial[i]) < .05 * zone ? 0 : Math.sign(axial[i]);
          if (fall[i] > 0 && side) {
            const s = side * d.subVectors(x, c0).dot(n);
            if (s < soft) { x.addScaledVector(n, side * (floor + (soft - floor) * Math.exp((s - soft) / (soft - floor)) - s)); pressed[i] = 1; }
          }
          x.toArray(X, 3 * i); lbs.toArray(B, 3 * i); inverses[i] = inverse3(a);
        });
        // Pressed skin spreads along the contact plane instead of only
        // squashing toward it: smooth its in-plane positions, keep its depth.
        for (let it = 0; it < 4; it++) {
          const next = X.slice();
          for (let i = 0; i < region.length; i++) {
            if (!pressed[i] || fall[i] < 1 || !neighbours[i].length) continue;
            let ax = 0, ay = 0, az = 0;
            for (const j of neighbours[i]) { ax += X[3 * j]; ay += X[3 * j + 1]; az += X[3 * j + 2]; }
            const l = neighbours[i].length;
            d.set(ax / l - X[3 * i], ay / l - X[3 * i + 1], az / l - X[3 * i + 2]);
            d.addScaledVector(n, -d.dot(n)).multiplyScalar(.5);
            next[3 * i] += d.x; next[3 * i + 1] += d.y; next[3 * i + 2] += d.z;
          }
          X.set(next);
        }
        region.forEach((v, i) => {
          const inv = inverses[i];
          if (!inv) return;
          d.set(X[3 * i] - B[3 * i], X[3 * i + 1] - B[3 * i + 1], X[3 * i + 2] - B[3 * i + 2]);
          for (let r = 0; r < 3; r++) delta[3 * v + r] = inv[3 * r] * d.x + inv[3 * r + 1] * d.y + inv[3 * r + 2] * d.z;
        });
        targets.push(delta);
      }
    }
  } finally {
    joint.quaternion.copy(home);
    joint.updateWorldMatrix(true, true);
  }
  return { config, targets };
}
