// Phase 51: human anatomy. Pure math, no three.js. y is up, +x is the character's left, z is forward.
// Heights are fractions of total height on an eight-head canon, widths are half-widths in the same unit.
const LEVELS = ['foot', 'ankle', 'knee', 'hip', 'crotch', 'waist', 'chest', 'shoulder', 'chin', 'eye', 'crown'];
const CANON = {
  foot: 0, ankle: .04, knee: .28, hip: .52, crotch: .5, waist: .625, chest: .75,
  shoulder: .8125, chin: .875, eye: .9375, crown: 1
};
const HALF_WIDTH = { ankle: .03, knee: .045, hip: .095, crotch: .08, waist: .08, chest: .1, shoulder: .115, chin: .035, eye: .045, crown: .04 };
const LIMITS = { min: 75, max: 125 };

// Percent multipliers relative to the average adult. Each type moves distribution, not just overall size.
// Hands and feet default to 100 on every preset so existing geometry is preserved;
// they scale hand and foot length independently of arm and leg length (Phase 4).
export const BODY_TYPES = Object.freeze({
  average: { height: 100, shoulders: 100, waist: 100, hips: 100, legs: 100, arms: 100, neck: 100, head: 100, hands: 100, feet: 100 },
  slim: { height: 102, shoulders: 92, waist: 84, hips: 90, legs: 104, arms: 102, neck: 106, head: 98, hands: 100, feet: 100 },
  athletic: { height: 102, shoulders: 112, waist: 92, hips: 96, legs: 101, arms: 103, neck: 108, head: 94, hands: 100, feet: 100 },
  heavy: { height: 98, shoulders: 108, waist: 124, hips: 118, legs: 96, arms: 97, neck: 96, head: 105, hands: 100, feet: 100 },
  petite: { height: 85, shoulders: 90, waist: 90, hips: 96, legs: 96, arms: 94, neck: 96, head: 108, hands: 100, feet: 100 },
  child: { height: 78, shoulders: 80, waist: 98, hips: 84, legs: 82, arms: 82, neck: 82, head: 131, hands: 100, feet: 100 }
});

function percent(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < LIMITS.min || n > LIMITS.max * 1.2) throw new RangeError(`${label} must be ${LIMITS.min}–${LIMITS.max * 1.2}%.`);
  return n;
}

export function proportionControls(type = 'average', overrides = {}) {
  const base = BODY_TYPES[type];
  if (!base) throw new RangeError(`Unknown body type: ${type}.`);
  const out = { type };
  for (const key of Object.keys(base)) out[key] = percent(overrides[key] ?? base[key], key);
  return out;
}

// Landmark heights in metres for an adult of `heightMeters`; leg and neck controls shift the torso up or down.
export function anatomyLandmarks(controls = proportionControls(), heightMeters = 1.75) {
  const c = controls.type && controls.height ? controls : proportionControls(controls.type, controls);
  const H = heightMeters * c.height / 100;
  const leg = c.legs / 100, neck = c.neck / 100;
  const legLift = (leg - 1) * .08, neckLift = (neck - 1) * .012;
  const y = {};
  for (const name of LEVELS) {
    let f = CANON[name];
    if (['hip', 'crotch'].includes(name)) f += legLift;
    if (['waist', 'chest', 'shoulder'].includes(name)) f += legLift * .9;
    if (name === 'chin' || name === 'eye') f += legLift * .9 + neckLift;
    if (name === 'knee') f += legLift * .5;
    y[name] = Math.min(1, f);
  }
  y.crown = 1;
  // Keep the crown and shoulder line fixed while preserving room for a neck.
  const oldHead=1-y.chin;
  const head=Math.max(1/9.48,Math.min(1-y.shoulder-.028,oldHead*(c.head??100)/100));
  y.chin=1-head;
  y.eye+=(oldHead-head)*.5;

  const half = {
    ankle: HALF_WIDTH.ankle, knee: HALF_WIDTH.knee, chin: HALF_WIDTH.chin, eye: HALF_WIDTH.eye, crown: HALF_WIDTH.crown,
    hip: HALF_WIDTH.hip * c.hips / 100, crotch: HALF_WIDTH.crotch * c.hips / 100,
    waist: HALF_WIDTH.waist * c.waist / 100, chest: HALF_WIDTH.chest * (c.shoulders + c.waist) / 200,
    shoulder: HALF_WIDTH.shoulder * c.shoulders / 100
  };
  const points = {};
  for (const name of LEVELS) {
    if (name === 'foot') continue;
    const h = y[name] * H, w = half[name] * H;
    if (name === 'chin' || name === 'eye' || name === 'crown') points[name] = [0, h, 0];
    else { points[name + '.L'] = [w, h, 0]; points[name + '.R'] = [-w, h, 0]; }
  }
  const armLen = .44 * H * c.arms / 100;
  const sh = points['shoulder.L'];
  // Hand and foot lengths scale independently (Phase 4). The T-pose mesh
  // extends the hand horizontally and the foot forward by these lengths.
  const handLen = .10 * H * (c.hands ?? 100) / 100;
  const footLen = .17 * H * (c.feet ?? 100) / 100;
  const arm = (sign) => {
    const x = sign * (sh[0] + armLen * .1);
    const wrist = [x, sh[1] - armLen, 0];
    return { elbow: [x, sh[1] - armLen * .52, 0], wrist, fingertip: [x, wrist[1] - handLen, 0] };
  };
  const left = arm(1), right = arm(-1);
  points['elbow.L'] = left.elbow; points['wrist.L'] = left.wrist; points['fingertip.L'] = left.fingertip;
  points['elbow.R'] = right.elbow; points['wrist.R'] = right.wrist; points['fingertip.R'] = right.fingertip;
  for (const side of ['.L', '.R']) {
    const ankle = points['ankle' + side];
    points['toe' + side] = [ankle[0], ankle[1], footLen];
  }
  points.height = H;
  return points;
}

export function headCount(landmarks) {
  return landmarks.height / (landmarks.crown[1] - landmarks.chin[1]);
}

// Reports problems instead of throwing so a UI can list them.
export function checkAnatomy(landmarks) {
  const issues = [];
  const order = ['ankle', 'knee', 'crotch', 'waist', 'chest', 'shoulder'];
  for (const side of ['.L', '.R']) {
    for (let i = 1; i < order.length; i++) {
      if (!(landmarks[order[i] + side][1] > landmarks[order[i - 1] + side][1])) issues.push(`${order[i]}${side} is not above ${order[i - 1]}${side}.`);
    }
  }
  if (!(landmarks.chin[1] > landmarks['shoulder.L'][1])) issues.push('Chin is below the shoulders.');
  for (const name of ['ankle', 'knee', 'hip', 'crotch', 'waist', 'chest', 'shoulder', 'elbow', 'wrist', 'fingertip', 'toe']) {
    const l = landmarks[name + '.L'], r = landmarks[name + '.R'];
    if (!l || !r) continue;
    if (Math.abs(l[0] + r[0]) > 1e-6 || Math.abs(l[1] - r[1]) > 1e-6 || Math.abs(l[2] - r[2]) > 1e-6) issues.push(`${name} is not mirrored.`);
  }
  const heads = headCount(landmarks);
  if (heads < 5 || heads > 9.5) issues.push(`Height of ${heads.toFixed(1)} heads is outside human range.`);
  const legs = landmarks['crotch.L'][1] / landmarks.height;
  if (legs < .4 || legs > .58) issues.push('Leg length is outside the human range.');
  const arm = landmarks['shoulder.L'][1] - landmarks['wrist.L'][1];
  if (arm < .28 * landmarks.height || arm > .5 * landmarks.height) issues.push('Arm length is outside the human range.');
  if (landmarks['fingertip.L']) {
    const hand = landmarks['wrist.L'][1] - landmarks['fingertip.L'][1];
    if (hand < .05 * landmarks.height || hand > .15 * landmarks.height) issues.push('Hand length is outside the human range.');
  }
  if (landmarks['toe.L']) {
    const foot = landmarks['toe.L'][2];
    if (foot < .10 * landmarks.height || foot > .22 * landmarks.height) issues.push('Foot length is outside the human range.');
  }
  return issues;
}

// T-pose rig joints derived from the anatomy landmarks (Phase 4).
// Generated characters use these so torso, pelvis, neck, head and leg controls
// move the skeleton. A generated-mesh fit supplies arm elevation and elbow
// weighting; shoulder width and hand length remain tied to the requested marks.
// Imported meshes continue to use silhouette inference.
export function jointsFromMarks(marks, meshFit = null) {
  const H = marks.height;
  const crotchY = marks['crotch.L'][1], chestY = marks['chest.L'][1];
  const shoulderY = marks['shoulder.L'][1], chinY = marks.chin[1];
  const sx = marks['shoulder.L'][0], hipX = marks['hip.L'][0];
  const armLen = shoulderY - marks['wrist.L'][1];
  const neckY = shoulderY + (chinY - shoulderY) * .55;
  const headY = chinY + (marks.crown[1] - chinY) * .12;
  const joints = {
    hips: [0, crotchY, 0],
    spine: [0, (crotchY + chestY) / 2, 0],
    chest: [0, chestY, 0],
    neck: [0, neckY, 0],
    head: [0, headY, 0],
  };
  for (const [side, sign] of [['.L', 1], ['.R', -1]]) {
    joints['shoulder' + side] = [sign * sx, shoulderY, 0];
    joints['elbow' + side] = [sign * (sx + armLen * .52), shoulderY, 0];
    joints['hand' + side] = [sign * (sx + armLen), shoulderY, 0];
    joints['hip' + side] = [sign * hipX, crotchY, 0];
    joints['knee' + side] = [sign * hipX, marks['knee.L'][1], 0];
    joints['foot' + side] = [sign * hipX, marks['ankle.L'][1], 0];
  }
  // Start generated arm chains from the silhouette fit so the existing
  // shoulder bend distribution remains stable; then apply direct landmark
  // corrections for shoulder width and independently scaled hands.
  if (meshFit) {
    for (const name of ['shoulder.L', 'elbow.L', 'hand.L', 'shoulder.R', 'elbow.R', 'hand.R']) {
      if (meshFit[name]) joints[name] = [...meshFit[name]];
    }
    // Keep the shoulder's transverse position tied to its requested landmark;
    // the fitted elevation/depth and remaining arm joints follow the mesh.
    for (const side of ['.L', '.R']) {
      if (joints['shoulder' + side]) {
        joints['shoulder' + side][0] = marks['shoulder' + side][0];
        joints['shoulder' + side][2] = marks['shoulder' + side][2];
      }
    }
    // The silhouette fitter estimates the wrist by subtracting a fixed tenth
    // of stature from the outermost hand vertex. Correct that assumption for
    // the independent hands control, then keep the fitted elbow ratio.
    const handLength = marks['fingertip.L']
      ? marks['wrist.L'][1] - marks['fingertip.L'][1]
      : .10 * H;
    const defaultHandLength = .10 * H;
    for (const [side, sign] of [['.L', 1], ['.R', -1]]) {
      const shoulder = meshFit['shoulder' + side], elbow = meshFit['elbow' + side], hand = meshFit['hand' + side];
      if (!shoulder || !elbow || !hand) continue;
      const handX = hand[0] + sign * (defaultHandLength - handLength);
      const armSpan = hand[0] - shoulder[0];
      const elbowRatio = armSpan ? (elbow[0] - shoulder[0]) / armSpan : .515;
      let elbowX = shoulder[0] + (handX - shoulder[0]) * elbowRatio;
      const requestedElbowX = marks['shoulder' + side][0] + sign * (marks['shoulder.L'][1] - marks['wrist.L'][1]) * .52;
      // Small surface-fit residuals remain as before; clamp larger deviations
      // to the anatomy landmark so compound control extremes stay linked.
      if (Math.abs(elbowX - requestedElbowX) > .01 * H) elbowX = requestedElbowX;
      joints['hand' + side] = [handX, hand[1], marks['wrist' + side][2]];
      joints['elbow' + side] = [elbowX, elbow[1], marks['elbow' + side][2]];
    }
  }
  return joints;
}

// The Original Character guide is template data, not a measurement of a posed mesh.
export function anatomyGuide(type,heightMeters,overrides={},measured=null){
  if(!Number.isFinite(heightMeters)||heightMeters<=.5||heightMeters>=2.6)
    throw new RangeError('Enter a valid height from 0.51 to 2.59 m.');
  const marks=measured??anatomyLandmarks(proportionControls(type,{...overrides,height:100}),heightMeters);
  const rows=['crown','eye','chin','shoulder','chest','waist','crotch','knee','ankle','ground'].map(id=>{
    const point=marks[id]??marks[id+'.L'];
    return {id,y:point?.[1]??0,width:marks[id+'.L']?2*point[0]:2*(HALF_WIDTH[id]??0)*marks.height};
  });
  return {height:marks.height,heads:headCount(marks),rows,issues:checkAnatomy(marks)};
}

function profile(landmarks) {
  const rows = [[0, landmarks['ankle.L'][0]]];
  for (const n of ['ankle', 'knee', 'hip', 'crotch', 'waist', 'chest', 'shoulder']) rows.push([landmarks[n + '.L'][1], landmarks[n + '.L'][0]]);
  rows.push([landmarks.chin[1], HALF_WIDTH.chin * landmarks.height], [landmarks.crown[1], HALF_WIDTH.crown * landmarks.height]);
  return rows.sort((a, b) => a[0] - b[0]);
}
const at = (rows, y) => {
  if (y <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (y <= rows[i][0]) {
    const t = (y - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0] || 1);
    return rows[i - 1][1] + (rows[i][1] - rows[i - 1][1]) * t;
  }
  return rows[rows.length - 1][1];
};

// Moves a flat XYZ array from one landmark set to another: heights are remapped band by band,
// x/z scale with the torso width ratio at that height. Limb thickness follows the torso, not independent controls.
export function retargetBody(positions, from, to) {
  if (positions.length % 3) throw new TypeError('Positions must be a flat XYZ array.');
  const a = profile(from), b = profile(to);
  const fy = a.map((r) => r[0]), ty = b.map((r) => r[0]);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1];
    const mapped = at(fy.map((v, k) => [v, ty[k]]), y);
    const ratio = at(a, y) ? at(b, mapped) / at(a, y) : 1;
    out[i] = positions[i] * ratio; out[i + 1] = mapped; out[i + 2] = positions[i + 2] * ratio;
  }
  return out;
}
