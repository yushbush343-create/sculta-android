// Phase 4 requested-vs-achieved measurement across the six presets, every
// proportion slider endpoint, and the stature input limits.
// Run: node scripts/check-proportions.mjs
// The torso radii include the generator's intentional widths: pelvis x1.15,
// waist x1.10, chest x1.20, shoulder x0.85. Arm/hand are measured in the
// generated T-pose rig and the visible mesh, not from the guide alone.
import { BODY_TYPES, anatomyLandmarks, headCount, proportionControls } from '../app/src/main/assets/js/anatomy.mjs';
import { buildBody, createCharacter, rigCharacter } from '../app/src/main/assets/js/character-workflow.mjs';

function bounds(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) {
    lo[a] = Math.min(lo[a], pos[i + a]); hi[a] = Math.max(hi[a], pos[i + a]);
  }
  return { lo, hi };
}
function tip(pos, y, H) {
  let best = 0;
  for (let i = 0; i < pos.length; i += 3) if (Math.abs(pos[i + 1] - y) < .03 * H) best = Math.max(best, Math.abs(pos[i]));
  return best;
}
function foot(pos, H) {
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < pos.length; i += 3) if (pos[i + 1] < .03 * H) {
    low = Math.min(low, pos[i + 2]); high = Math.max(high, pos[i + 2]);
  }
  return high - low;
}
function sliceHalfWidth(pos, y, H) {
  let width = 0;
  for (let i = 0; i < pos.length; i += 3)
    if (Math.abs(pos[i + 1] - y) < 1e-6 && Math.abs(pos[i + 2]) < 1e-6 && Math.abs(pos[i]) < .3 * H)
      width = Math.max(width, Math.abs(pos[i]));
  return width;
}
function componentHeight(pos, firstVertex, vertexCount) {
  let low = Infinity, high = -Infinity;
  for (let v = firstVertex; v < firstVertex + vertexCount; v++) {
    low = Math.min(low, pos[v * 3 + 1]); high = Math.max(high, pos[v * 3 + 1]);
  }
  return high - low;
}
function distance(a, b) { return Math.hypot(...a.map((v, i) => v - b[i])); }

const RANGES = { shoulders: [75, 125], waist: [75, 125], hips: [75, 125], legs: [75, 122], arms: [75, 113], neck: [75, 125], head: [85, 135], hands: [75, 125], feet: [75, 125] };
const cases = [];
for (const type of Object.keys(BODY_TYPES)) cases.push({ label: type, type, overrides: {}, heightMeters: 1.75 });
for (const [key, [min, max]] of Object.entries(RANGES)) {
  cases.push({ label: `average ${key}=${min}`, type: 'average', overrides: { [key]: min }, heightMeters: 1.75 });
  cases.push({ label: `average ${key}=${max}`, type: 'average', overrides: { [key]: max }, heightMeters: 1.75 });
}
for (const heightMeters of [.51, 2.59]) cases.push({ label: `average stature=${heightMeters}`, type: 'average', overrides: {}, heightMeters });

const worst = { stature: 0, head: 0, width: 0, arm: 0, elbow: 0, elbowRatio: 0, tip: 0, foot: 0, hip: 0, knee: 0 };
console.log('case | req/mesh H mm (err) | req/mesh heads | max torso-width err mm | arm req/rig mm (err) | elbow err mm | tip err mm | foot err mm | hip/knee err mm');
for (const c of cases) {
  const marks = anatomyLandmarks(proportionControls(c.type, c.overrides), c.heightMeters);
  const character = createCharacter({ bodyType: c.type, heightMeters: c.heightMeters, proportions: c.overrides, hair: { strands: 2, seed: 42 } });
  const rigged = rigCharacter(character), body = buildBody(marks), { lo, hi } = bounds(character.meshes[0].positions);
  const reqH = marks.height, meshH = hi[1] - lo[1], statureErr = Math.abs(meshH - reqH) * 1000;
  const headH = componentHeight(body.positions, body.head.firstVertex, body.head.vertexCount);
  const reqHeads = headCount(marks), gotHeads = reqH / headH, headErr = Math.abs((marks.crown[1] - marks.chin[1]) - headH) * 1000;
  const widthChecks = [
    ['crotch.L', marks['hip.L'][0] * 1.15],
    ['waist.L', marks['waist.L'][0] * 1.10],
    ['chest.L', marks['chest.L'][0] * 1.20],
    ['shoulder.L', marks['shoulder.L'][0] * .85],
  ];
  const widthErr = Math.max(...widthChecks.map(([id, requested]) => Math.abs(sliceHalfWidth(body.positions, marks[id][1], reqH) - requested) * 1000));
  const reqArm = marks['shoulder.L'][1] - marks['wrist.L'][1];
  const gotArm = distance(rigged.joints['shoulder.L'], rigged.joints['hand.L']);
  const armErr = Math.abs(reqArm - gotArm) * 1000;
  const reqElbowX = marks['shoulder.L'][0] + reqArm * .52;
  const elbowErr = Math.abs(rigged.joints['elbow.L'][0] - reqElbowX) * 1000;
  const reqTip = marks['shoulder.L'][0] + reqArm + (marks['wrist.L'][1] - marks['fingertip.L'][1]);
  const tipErr = Math.abs(tip(character.meshes[0].positions, marks['shoulder.L'][1], reqH) - reqTip) * 1000;
  const footErr = Math.abs(foot(character.meshes[0].positions, reqH) - marks['toe.L'][2]) * 1000;
  const hipErr = Math.abs(rigged.joints['hip.L'][1] - marks['crotch.L'][1]) * 1000;
  const kneeErr = Math.abs(rigged.joints['knee.L'][1] - marks['knee.L'][1]) * 1000;
  Object.assign(worst, {
    stature: Math.max(worst.stature, statureErr), head: Math.max(worst.head, headErr), width: Math.max(worst.width, widthErr),
    arm: Math.max(worst.arm, armErr), elbow: Math.max(worst.elbow, elbowErr), elbowRatio: Math.max(worst.elbowRatio, elbowErr / 1000 / reqH), tip: Math.max(worst.tip, tipErr),
    foot: Math.max(worst.foot, footErr), hip: Math.max(worst.hip, hipErr), knee: Math.max(worst.knee, kneeErr),
  });
  const mm = v => (v * 1000).toFixed(1);
  console.log(`${c.label.padEnd(25)} | ${mm(reqH)}/${mm(meshH)} (${statureErr.toFixed(1)}) | ${reqHeads.toFixed(2)}/${gotHeads.toFixed(2)} | ${widthErr.toFixed(2)} | ${mm(reqArm)}/${mm(gotArm)} (${armErr.toFixed(1)}) | ${elbowErr.toFixed(1)} | ${tipErr.toFixed(1)} | ${footErr.toFixed(1)} | ${hipErr.toFixed(1)}/${kneeErr.toFixed(1)}`);
}
const { elbowRatio, ...worstMm } = worst;
console.log('\nWorst errors (mm):', Object.fromEntries(Object.entries(worstMm).map(([key, value]) => [key, Number(value.toFixed(2))])));
console.log(`Worst elbow residual: ${worst.elbow.toFixed(2)} mm (${(elbowRatio * 100).toFixed(2)}% stature).`);
console.log('Arm/elbow landmark bound: arm <= 3 mm; elbow <= 1% stature. Other measurements <= 3 mm.');
if (worst.stature > 3 || worst.head > 3 || worst.width > 3 || worst.arm > 3 || worst.elbowRatio > .01 || worst.tip > 3 || worst.foot > 3 || worst.hip > 3 || worst.knee > 3) process.exit(1);
