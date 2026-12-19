// Phase 56: automatic rigging for upright humanoids. Infers joints from a mesh, lets the caller preview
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
  // Only splits near the pelvis can locate the crotch. Sparse rings may
  // otherwise register the first complete split at the much denser feet.
  let crotchY = NaN;
  for (let k = rows.length - 1; k >= 2; k--) {
    const y = rows[k].y;
    if (y < lo[1] + .34 * H) break;
    if (y <= lo[1] + .58 * H && y < armY - .15 * H &&
        [0, 1, 2].every((d) => rows[k - d].gap > .04 * H)) { crotchY = y; break; }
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

// Fit a lowered, separated limb in front/side silhouette. Four bands
// suppress individual vertex outliers; a reliable fit needs both arms.
function armCandidate(points, shoulderX) {
  if (points.length < 24) return null;
  const byY = points.sort((a,b) => a[1] - b[1]);
  const tip = byY[Math.floor(byY.length * .04)][1];
  const top = byY[Math.floor(byY.length * .94)][1];
  const span = top - tip;
  if (span < .12 || span > .39 || tip < .34 || top < .62) return null;
  const bands = Array.from({length: 4}, () => []);
  for (const p of byY) if (p[1] >= tip && p[1] <= top)
    bands[Math.min(3, Math.floor((p[1] - tip) / span * 4))].push(p);
  if (bands.some(band => band.length < 4)) return null;
  const centers = bands.map(band => [0,1,2].map(i => median(band.map(p => p[i]))));
  const mean = [0,1,2].map(i => centers.reduce((sum,p) => sum + p[i], 0) / centers.length);
  const variance = centers.reduce((sum,p) => sum + (p[1] - mean[1]) ** 2, 0);
  if (variance < 1e-7) return null;
  const slopes = [0,2].map(i => centers.reduce((sum,p) => sum + (p[1] - mean[1]) * (p[i] - mean[i]), 0) / variance);
  if (slopes[0] < -2.2 || slopes[0] > -.22 || Math.abs(slopes[1]) > .8) return null;
  const at = y => [mean[0] + (y - mean[1]) * slopes[0], y, mean[2] + (y - mean[1]) * slopes[1]];
  const distance = p => {
    const [x,,z] = at(p[1]);
    return Math.hypot(p[0] - x, p[2] - z);
  };
  if (centers.some(p => distance(p) > .036) || median(byY.map(distance)) > .042) return null;
  const shoulderY = mean[1] + (shoulderX - mean[0]) / slopes[0];
  if (shoulderY < .72 || shoulderY > .87 || shoulderY < top - .024 || shoulderY > top + .19) return null;
  const length = (shoulderY - tip) * Math.hypot(1,...slopes);
  if (length < .27 || length > .61) return null;
  // The low end includes the hand. The hand bone is at the wrist.
  return [at(shoulderY),at(shoulderY + (tip - shoulderY) * .43),at(shoulderY + (tip - shoulderY) * .81)];
}

// A clearly separated arm with monotonically falling shoulder, elbow and
// wrist can use two line segments. Keep the original estimator/fallback when
// the segments do not join or the apparent bend is only sampling noise.
function bentArmCandidate(points, shoulderX) {
  if(points.length<72) return null;
  const ordered=points.slice().sort((a,b)=>a[1]-b[1]);
  const tip=ordered[Math.floor(points.length*.04)][1],top=ordered[Math.floor(points.length*.94)][1],span=top-tip;
  if(span<.14||span>.39||tip<.34||top<.62) return null;
  const bands=Array.from({length:8},()=>[]);
  for(const p of ordered) if(p[1]>=tip&&p[1]<=top) bands[Math.min(7,Math.floor((p[1]-tip)/span*8))].push(p);
  if(bands.some(b=>b.length<5)) return null;
  const centers=bands.map(b=>[0,1,2].map(i=>median(b.map(p=>p[i]))));
  const fit=rows=>{
    const mean=[0,1,2].map(i=>rows.reduce((sum,p)=>sum+p[i],0)/rows.length);
    const variance=rows.reduce((sum,p)=>sum+(p[1]-mean[1])**2,0);
    if(variance<1e-7) return null;
    const slopes=[0,2].map(i=>rows.reduce((sum,p)=>sum+(p[1]-mean[1])*(p[i]-mean[i]),0)/variance);
    return {mean,slopes,at:y=>[mean[0]+(y-mean[1])*slopes[0],y,mean[2]+(y-mean[1])*slopes[1]]};
  };
  const straight=fit(centers);
  const error=(model,p)=>{const q=model.at(p[1]);return Math.hypot(p[0]-q[0],p[2]-q[2]);};
  if(!straight) return null;
  const linear=centers.reduce((sum,p)=>sum+error(straight,p)**2,0);
  let best;
  for(let cut=3;cut<=5;cut++){
    const fore=fit(centers.slice(0,cut)),upper=fit(centers.slice(cut));
    if(!fore||!upper||upper.slopes[0]>-.22||upper.slopes[0]<-2.2||fore.slopes[0]<-2.5||
      fore.slopes[0]>1.2||Math.max(Math.abs(upper.slopes[1]),Math.abs(fore.slopes[1]))>2) continue;
    const split=(centers[cut-1][1]+centers[cut][1])/2,a=fore.at(split),b=upper.at(split);
    if(error(upper,a)>.04) continue;
    const score=centers.reduce((sum,p,i)=>sum+error(i<cut?fore:upper,p)**2,0);
    if(score>linear*.34||Math.sqrt(score/centers.length)>.022||(best&&score>=best.score)) continue;
    if(median(ordered.map(p=>error(p[1]<split?fore:upper,p)))>.034) continue;
    const shoulderY=upper.mean[1]+(shoulderX-upper.mean[0])/upper.slopes[0];
    if(shoulderY<.72||shoulderY>.87||shoulderY<top-.024||shoulderY>top+.19) continue;
    const length=(u,v)=>Math.hypot(...u.map((n,i)=>n-v[i]));
    const elbow=a.map((n,i)=>(n+b[i])/2),shoulder=upper.at(shoulderY),wrist=fore.at(tip+(split-tip)*.28);
    const lengths=[length(shoulder,elbow),length(elbow,wrist)];
    if(lengths.some(n=>n<.11||n>.33)||Math.min(...lengths)<.55*Math.max(...lengths)) continue;
    best={score,joints:[shoulder,elbow,wrist]};
  }
  return best?.joints??null;
}

function pelvisCenter(positions,lo,hi){
  const h = hi[1] - lo[1], center = (lo[0] + hi[0]) / 2;
  const pelvis = [];
  for (let i = 0; i < positions.length; i += 3) {
    const y = (positions[i+1] - lo[1]) / h, x = positions[i];
    if (y >= .51 && y <= .62 && Math.abs(x - center) <= .22*h) pelvis.push(x);
  }
  // Do not let an extended hand set the body centerline.
  return pelvis.length >= 12 ? median(pelvis) : center;
}

function inferLoweredArms(positions, lo, hi) {
  const H = hi[1] - lo[1], cx = pelvisCenter(positions,lo,hi), cz = (hi[2] + lo[2]) / 2;
  const core = [], chest = [], clouds = [[],[]];
  for (let i = 0; i < positions.length; i += 3) {
    const x = (positions[i] - cx) / H, y = (positions[i + 1] - lo[1]) / H, z = (positions[i + 2] - cz) / H;
    const outward = Math.abs(x);
    if (y > .70 && y < .78 && outward > .06 && outward < .14) {
      core.push(outward);
      if(y<.755)chest.push(outward);
    }
    if (y > .33 && y < .83 && outward > .155) clouds[x > 0 ? 0 : 1].push([outward,y,z]);
  }
  if (core.length < 10) return null;
  // Use a central chest width rather than outer shoulder/sleeve samples.
  // Fall back to the wider band if a sparse mesh has too few chest samples.
  const shoulderX = Math.min(.135, median(chest.length>=10?chest:core) + .006);
  const arms = clouds.map(points => bentArmCandidate(points, shoulderX) ?? armCandidate(points, shoulderX));
  if (arms.some(arm => !arm) || Math.abs(arms[0][0][1] - arms[1][0][1]) > .07 || Math.abs(arms[0][2][1] - arms[1][2][1]) > .105) return null;
  const out = {};
  for (const [i,suffix] of ['.L','.R'].entries()) {
    for (const [j,name] of ['shoulder','elbow','hand'].entries()) {
      const [x,y,z] = arms[i][j];
      out[name + suffix] = [cx + x * H * side(suffix), lo[1] + y * H, cz + z * H];
    }
  }
  return out;
}

// Locate the two leg columns independently under the pelvis. Keep the
// starter's vertical joint levels; silhouettes cannot locate a covered joint.
function inferLoweredLegs(positions,lo,hi) {
  const h=hi[1]-lo[1],cx=pelvisCenter(positions,lo,hi);
  const levels = [[.075,.154],[.235,.319],[.397,.473]];
  const regions = levels.map(() => [[],[]]);
  for (let i = 0; i < positions.length; i += 3) {
    const x = (positions[i] - cx) / h, y = (positions[i+1] - lo[1]) / h;
    if (Math.abs(x) > .27) continue; // Lowered arms may reach the upper-thigh band.
    const band = levels.findIndex(([min,max]) => y >= min && y <= max);
    if (band !== -1) regions[band][x < 0 ? 1 : 0].push([Math.abs(x),y,positions[i+2]]);
  }
  const centers = regions.map(band => band.map(points => {
    if (points.length < 8) return null;
    const range = axis => {
      const v = points.map(p => p[axis]).sort((a,b) => a-b);
      const trim = Math.floor(v.length * .10);
      return [v[trim],v[v.length-1-trim]];
    };
    const [min,max] = range(0), [near,far] = range(2);
    if (min < .023 || max-min > .15 || far-near > .21*h) return null;
    return [(min+max)/2,median(points.map(p => p[1])),(near+far)/2];
  }));
  if (centers.some(pair => pair.some(point => !point))) return null;
  const out = {};
  for (const [i,suffix] of ['.L','.R'].entries()) {
    const [low,knee,upper] = centers.map(pair=>pair[i]);
    if (Math.abs(knee[0]-low[0]) > .125 || Math.abs(upper[0]-knee[0]) > .125 ||
        Math.abs(knee[2]-low[2]) > .125*h || Math.abs(upper[2]-knee[2]) > .125*h) return null;
    const at = (a,b,y) => {
      const t = (y-a[1])/(b[1]-a[1]);
      return [cx + (a[0]+(b[0]-a[0])*t)*h*side(suffix),lo[1]+y*h,a[2]+(b[2]-a[2])*t];
    };
    out['foot'+suffix] = at(low,knee,.05);
    out['knee'+suffix] = at(low,knee,.27);
    out['hip'+suffix] = at(knee,upper,.5);
    if (['foot','knee','hip'].some(part => (out[part+suffix][0]-cx)*side(suffix) < .033*h)) return null;
  }
  out.hips = [(out['hip.L'][0]+out['hip.R'][0])/2,lo[1]+.5*h,(out['hip.L'][2]+out['hip.R'][2])/2];
  return out;
}

// A session keeps joints editable until bind() is called.
export function startRigSession(positions, pose = 't') {
  if (pose !== 't' && pose !== 'a') throw new RangeError('Choose a valid starting pose.');
  let joints = pose === 't' ? inferJoints(positions) : templateJoints(positions);
  let fit, lowerFit;
  if (pose === 'a') {
    const { lo, hi } = bounds(positions), height = hi[1] - lo[1], width = hi[0] - lo[0];
    for (const suffix of ['.L', '.R']) {
      const shoulder = joints['shoulder' + suffix];
      joints['elbow' + suffix] = [shoulder[0] + width * .145 * side(suffix), shoulder[1] - height * .13, shoulder[2]];
      joints['hand' + suffix] = [shoulder[0] + width * .275 * side(suffix), shoulder[1] - height * .25, shoulder[2]];
    }
    const arms = inferLoweredArms(positions,lo,hi), candidate = {...joints,...arms};
    fit = 'arms-template';
    if (arms && !validateSkeleton(candidate,positions).length) {
      joints = candidate;
      fit = 'arms-inferred';
    }
    const legs = inferLoweredLegs(positions,lo,hi), lower = {...joints,...legs};
    lowerFit = 'legs-template';
    if (legs && !validateSkeleton(lower,positions).length) {
      joints = lower;
      lowerFit = 'legs-inferred';
    }
  }
  return { positions: Float32Array.from(positions), joints, bound: false, fit, lowerFit };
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
