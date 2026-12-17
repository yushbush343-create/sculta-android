// Phase 56: automatic rigging for upright T-pose humanoids. Infers joints from a mesh, lets the caller preview
// and correct them, and only then binds skin weights. Pure math on flat XYZ arrays; joint names match character.mjs.
import { createRig, normalizeSkinWeights } from './rigging-core.mjs';

export const HUMANOID = Object.freeze([
  ['hips', null], ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
  ['shoulder.L', 'chest'], ['elbow.L', 'shoulder.L'], ['hand.L', 'elbow.L'],
  ['shoulder.R', 'chest'], ['elbow.R', 'shoulder.R'], ['hand.R', 'elbow.R'],
  ['hip.L', 'hips'], ['knee.L', 'hip.L'], ['foot.L', 'knee.L'],
  ['hip.R', 'hips'], ['knee.R', 'hip.R'], ['foot.R', 'knee.R']
]);

// Template fractions: [x as a fraction of width from the centre, y as a fraction of height from the floor].
const TEMPLATE = {
  hips: [0, .5], spine: [0, .6], chest: [0, .72], neck: [0, .85], head: [0, .92],
  'shoulder.L': [.17, .79], 'elbow.L': [.32, .79], 'hand.L': [.46, .79],
  'hip.L': [.1, .5], 'knee.L': [.1, .27], 'foot.L': [.1, .05]
};
const side = (name) => (name.endsWith('.R') ? -1 : 1);
const base = (name) => name.replace(/\.[LR]$/, '');

function bounds(positions) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
    if (!Number.isFinite(positions[i + a])) throw new TypeError('Mesh positions must be finite.');
    lo[a] = Math.min(lo[a], positions[i + a]); hi[a] = Math.max(hi[a], positions[i + a]);
  }
  return { lo, hi };
}

// Joints from the template alone, scaled to the mesh bounds.
export function templateJoints(positions) {
  if (positions.length < 9 || positions.length % 3) throw new TypeError('A mesh needs at least three vertices as flat XYZ.');
  const { lo, hi } = bounds(positions), height = hi[1] - lo[1], width = hi[0] - lo[0], cz = (lo[2] + hi[2]) / 2, cx = (lo[0] + hi[0]) / 2;
  if (height < 1e-6 || width < 1e-6) throw new RangeError('The mesh has no size to rig.');
  const joints = {};
  for (const [name] of HUMANOID) {
    const [fx, fy] = TEMPLATE[base(name) === name ? name : name.replace('.R', '.L')];
    joints[name] = [cx + fx * width * side(name), lo[1] + fy * height, cz];
  }
  return joints;
}

const median = (list) => { const s = [...list].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

// Per-slice silhouette: x extent and whether the slice splits into two separate columns (legs apart).
function silhouette(positions, lo, hi, count = 160) {
  const rows = Array.from({ length: count }, () => ({ xs: [] }));
  const height = hi[1] - lo[1];
  for (let i = 0; i < positions.length; i += 3) rows[Math.min(count - 1, Math.floor((positions[i + 1] - lo[1]) / height * count))].xs.push(positions[i]);
  return rows.map((r, k) => {
    const xs = r.xs.sort((x, y) => x - y);
    let gap = 0;
    for (let i = 1; i < xs.length; i++) gap = Math.max(gap, xs[i] - xs[i - 1]);
    return { y: lo[1] + (k + .5) * height / count, min: xs[0], max: xs[xs.length - 1], gap, n: xs.length };
  });
}

// Joints read from the silhouette of an upright T-pose humanoid: arm height from the widest slices, torso width
// from under the arms, hip height from where the legs separate. Anything it cannot find falls back to the template.
// This assumes the hands extend about a tenth of the height past the wrists, as on a modelled character.
export function inferJoints(positions) {
  const out = templateJoints(positions), { lo, hi } = bounds(positions);
  const H = hi[1] - lo[1], cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
  const rows = silhouette(positions, lo, hi), filled = rows.filter((r) => r.n);
  const extent = Math.max(...filled.map((r) => Math.max(r.max - cx, cx - r.min)));
  const set = (name, p) => { out[name] = p; };
  // Arms: the slices that reach almost the full width.
  const armYs = filled.filter((r) => Math.max(r.max - cx, cx - r.min) > extent * .85).map((r) => r.y);
  const armY = armYs.length ? median(armYs) : out['shoulder.L'][1];
  const torsoHalf = median(filled.filter((r) => r.y > armY - .14 * H && r.y < armY - .07 * H).map((r) => Math.max(r.max - cx, cx - r.min)));
  const shoulderX = Number.isFinite(torsoHalf) ? torsoHalf : out['shoulder.L'][0] - cx;
  const handX = Math.max(shoulderX + .05 * H, extent - .1 * H);
  // Legs: scanning down, the first run of slices split in two marks the crotch.
  let crotchY = NaN;
  for (let k = rows.length - 1; k >= 3; k--) {
    if (rows[k].y < armY - .15 * H && [0, 1, 2].every((d) => rows[k - d].gap > .04 * H && rows[k - d].y < armY - .15 * H)) { crotchY = rows[k].y; break; }
  }
  const ankleY = lo[1] + .04 * H;
  const hipY = Number.isFinite(crotchY) ? crotchY + .04 * H : out['hip.L'][1];
  const kneeY = ankleY + (hipY - ankleY) * .51;
  // The leg column's centre is the centroid of the vertices on one side at knee height.
  let sum = 0, count = 0;
  for (let i = 0; i < positions.length; i += 3) if (positions[i] > cx && Math.abs(positions[i + 1] - kneeY) < .03 * H) { sum += positions[i] - cx; count++; }
  const legX = count >= 3 ? sum / count : out['knee.L'][0] - cx;
  const chestY = armY - .06 * H, neckY = armY + .06 * H, headY = Math.max(hi[1] - .11 * H, neckY + .035 * H);
  set('hips', [cx, hipY, cz]); set('chest', [cx, chestY, cz]); set('spine', [cx, (hipY + chestY) / 2, cz]);
  set('neck', [cx, neckY, cz]); set('head', [cx, headY, cz]);
  for (const sd of [1, -1]) {
    const n = sd === 1 ? '.L' : '.R';
    set('shoulder' + n, [cx + sd * shoulderX, armY, cz]);
    set('elbow' + n, [cx + sd * (shoulderX + (handX - shoulderX) * .515), armY, cz]);
    set('hand' + n, [cx + sd * handX, armY, cz]);
    set('hip' + n, [cx + sd * legX, hipY, cz]);
    set('knee' + n, [cx + sd * legX, kneeY, cz]);
    set('foot' + n, [cx + sd * legX, ankleY, cz]);
  }
  return out;
}

// Bone segments for drawing a preview: each bone runs from its joint to its parent's joint.
export function previewSkeleton(joints) {
  return HUMANOID.filter(([, parent]) => parent).map(([name, parent]) => ({
    id: name, from: joints[parent], to: joints[name], length: Math.hypot(...joints[name].map((v, i) => v - joints[parent][i]))
  }));
}

// Problems that would produce a bad bind. An empty list means the skeleton can be bound.
export function validateSkeleton(joints, positions) {
  const issues = [], { lo, hi } = bounds(positions), pad = (hi[1] - lo[1]) * .02;
  for (const [name] of HUMANOID) {
    const j = joints[name];
    if (!j || j.length !== 3 || !j.every(Number.isFinite)) { issues.push(`${name} is missing or invalid.`); continue; }
    if (j.some((v, a) => v < lo[a] - pad || v > hi[a] + pad)) issues.push(`${name} is outside the mesh.`);
  }
  if (issues.length) return issues;
  for (const { id, length } of previewSkeleton(joints)) if (length < (hi[1] - lo[1]) * .01) issues.push(`${id} has almost no length.`);
  for (const sd of ['.L', '.R']) {
    if (!(joints['hip' + sd][1] > joints['knee' + sd][1])) issues.push(`hip${sd} is below knee${sd}.`);
    if (!(joints['knee' + sd][1] > joints['foot' + sd][1])) issues.push(`knee${sd} is below foot${sd}.`);
  }
  if (!(joints.head[1] > joints.neck[1] && joints.neck[1] > joints.chest[1] && joints.chest[1] > joints.spine[1] && joints.spine[1] > joints.hips[1])) issues.push('The spine is not in order from hips to head.');
  if (!(joints['shoulder.L'][0] > joints.chest[0] && joints['shoulder.R'][0] < joints.chest[0])) issues.push('Left and right shoulders are on the wrong sides.');
  return issues;
}

// A session keeps joints editable until bind() is called.
export function startRigSession(positions, pose = 't') {
  if (pose !== 't' && pose !== 'a') throw new RangeError('Choose a valid starting pose.');
  const joints = pose === 't' ? inferJoints(positions) : templateJoints(positions);
  if (pose === 'a') {
    const { lo, hi } = bounds(positions), height = hi[1] - lo[1], width = hi[0] - lo[0];
    for (const suffix of ['.L', '.R']) {
      const shoulder = joints['shoulder' + suffix];
      joints['elbow' + suffix] = [shoulder[0] + width * .145 * side(suffix), shoulder[1] - height * .13, shoulder[2]];
      joints['hand' + suffix] = [shoulder[0] + width * .275 * side(suffix), shoulder[1] - height * .25, shoulder[2]];
    }
  }
  return { positions: Float32Array.from(positions), joints, bound: false };
}

export function rigPositions(attribute) {
  if (!attribute || attribute.count < 3 || attribute.count > 60000) {
    throw new RangeError('Rig preview needs 3 to 60,000 vertices.');
  }
  const positions = new Float32Array(attribute.count * 3);
  for (let i = 0; i < attribute.count; i++) {
    positions[i * 3] = attribute.getX(i);
    positions[i * 3 + 1] = attribute.getY(i);
    positions[i * 3 + 2] = attribute.getZ(i);
  }
  return positions;
}

// Manual correction. `mirror` moves the opposite joint too; `children` carries the joints below it along.
export function moveJoint(session, name, position, { mirror = false, children = false } = {}) {
  if (session.bound) throw new Error('Skeleton is already bound; start a new session to edit joints.');
  if (!session.joints[name]) throw new RangeError(`Unknown joint: ${name}.`);
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) throw new TypeError('Joint position must be three numbers.');
  const move = (id, p) => {
    const delta = p.map((v, i) => v - session.joints[id][i]);
    session.joints[id] = p;
    if (children) for (const [c, parent] of HUMANOID) if (parent === id) move(c, session.joints[c].map((v, i) => v + delta[i]));
  };
  move(name, position);
  if (mirror && /\.[LR]$/.test(name)) {
    const other = name.endsWith('.L') ? name.replace('.L', '.R') : name.replace('.R', '.L');
    const cx = session.joints.hips[0];
    move(other, [2 * cx - position[0], position[1], position[2]]);
  }
  return session;
}

function distanceToSegment(p, a, b) {
  const ab = b.map((v, i) => v - a[i]), ap = p.map((v, i) => v - a[i]);
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 ? Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2)) : 0;
  return Math.hypot(...p.map((v, i) => v - (a[i] + ab[i] * t)));
}

// Skin weights from distance to each bone's segment (its joint to its first child, or a short stub for leaves).
export function bindSkeleton(session) {
  if (session.bound) throw new Error('Skeleton is already bound.');
  const issues = validateSkeleton(session.joints, session.positions);
  if (issues.length) throw new RangeError(`Cannot bind: ${issues[0]}`);
  const rig = createRig(HUMANOID.map(([id, parent]) => ({
    id, name: id, parentId: parent,
    position: session.joints[id].map((v, i) => v - (parent ? session.joints[parent][i] : 0))
  })));
  const { lo, hi } = bounds(session.positions), eps = (hi[1] - lo[1]) * .02;
  const segments = HUMANOID.map(([id]) => {
    const child = HUMANOID.find(([, parent]) => parent === id);
    const parent = HUMANOID.find(([n]) => n === id)[1], a = session.joints[id];
    // A leaf bone continues in its parent's direction for a third of the parent's length.
    const b = child ? session.joints[child[0]] : a.map((v, i) => v + (v - session.joints[parent][i]) * .35);
    return { id, a, b };
  });
  const rows = [];
  for (let i = 0; i < session.positions.length; i += 3) {
    const p = [session.positions[i], session.positions[i + 1], session.positions[i + 2]];
    rows.push(segments.map(({ id, a, b }) => ({ boneId: id, weight: 1 / (distanceToSegment(p, a, b) + eps) ** 4 })));
  }
  const influences = normalizeSkinWeights(rows, rig);
  session.bound = true;
  return { rig, influences };
}
