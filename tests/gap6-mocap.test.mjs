// G6.13–18. All fixtures are generated here; no captured or third-party motion.
// Tolerances were set before the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { GLTFExporter } from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { createRig, validateRigAnimationTracks } from '../app/src/main/assets/js/rigging-core.mjs';
import { HUMANOID, templateJoints } from '../app/src/main/assets/js/autorig.mjs';
import { loadMotion, detectFormat, validateGltf } from '../app/src/main/assets/js/motion-import.mjs';
import { compareMotion, worldOf, poseSampler, timeGrid, quatAngleDeg, tracksFromPoses } from '../app/src/main/assets/js/motion-core.mjs';
import { findDropouts, repairDropouts } from '../app/src/main/assets/js/motion-dropout.mjs';
import { retargetMotion, mapSkeletons, semanticRoles } from '../app/src/main/assets/js/motion-retarget.mjs';
import { removeRange, fillGaps, filterMotion, reduceKeys, resampleMotion } from '../app/src/main/assets/js/motion-repair.mjs';
import { editTrajectory, retravel, controlPoints } from '../app/src/main/assets/js/motion-path.mjs';
import { extractRootMotion, applyTrajectory, closeLoop, loopGap, trajectoryOf } from '../app/src/main/assets/js/motion-root.mjs';
import { lockFeet } from '../app/src/main/assets/js/motion-feet.mjs';
import { solveRigChainIK } from '../app/src/main/assets/js/ik-solvers.mjs';
import { shiftBone } from '../app/src/main/assets/js/motion-root.mjs';
import { motionToObject } from '../app/src/main/assets/js/motion-export.mjs';
import { buildPerformance, checkRoundTrip, savedOverrides } from '../app/src/main/assets/js/motion-studio.mjs';

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onloadend(); }
};
const bytes = text => new TextEncoder().encode(text);

// Mixamo-style T-pose skeleton in centimetres with a walking-like cycle.
const SKELETON = ['mixamorig:Hips', [0, 100, 0], [
  ['mixamorig:Spine', [0, 12, 0], [['mixamorig:Spine2', [0, 20, 0], [
    ['mixamorig:Neck', [0, 22, 0], [['mixamorig:Head', [0, 12, 0], [['End', [0, 18, 0]]]]]],
    ...['Left', 'Right'].map((s, i) => [`mixamorig:${s}Shoulder`, [i ? -5 : 5, 18, 0], [[`mixamorig:${s}Arm`, [i ? -14 : 14, 0, 0],
      [[`mixamorig:${s}ForeArm`, [i ? -28 : 28, 0, 0], [[`mixamorig:${s}Hand`, [i ? -26 : 26, 0, 0], [['End', [i ? -8 : 8, 0, 0]]]]]]]]]])]]]],
  ...['Left', 'Right'].map((s, i) => [`mixamorig:${s}UpLeg`, [i ? -10 : 10, -4, 0], [[`mixamorig:${s}Leg`, [0, -44, 0],
    [[`mixamorig:${s}Foot`, [0, -44, 0], [['End', [0, -6, 12]]]]]]]])]];

function walkBVH(frames = 61, dt = 1 / 30) {
  const names = [];
  const node = ([name, offset, children], depth) => {
    if (name === 'End') return `End Site { OFFSET ${offset.join(' ')} }`;
    names.push(name);
    return `${depth ? 'JOINT' : 'ROOT'} ${name} { OFFSET ${offset.join(' ')} CHANNELS ${depth ? '3' : '6 Xposition Yposition Zposition'} Zrotation Xrotation Yrotation ${children.map(c => node(c, depth + 1)).join(' ')} }`;
  };
  const hierarchy = node(SKELETON, 0);
  const rows = Array.from({ length: frames }, (_, i) => {
    const t = i * dt, s = Math.sin(2 * Math.PI * t), values = [0, 100 + 1.5 * Math.cos(4 * Math.PI * t), 80 * t];
    for (const name of names) {
      const x = /UpLeg/.test(name) ? (/Left/.test(name) ? 25 : -25) * s : /:(Left|Right)Leg$/.test(name) ? 15 + 10 * s : /Spine2/.test(name) ? 4 * s : 0;
      const z = /:(Left|Right)Arm$/.test(name) ? (/Left/.test(name) ? -60 : 60) : 0;
      values.push(z, x, 0);
    }
    return values.map(v => v.toFixed(5)).join(' ');
  });
  return `HIERARCHY\n${hierarchy}\nMOTION\nFrames: ${frames}\nFrame Time: ${dt}\n${rows.join('\n')}\n`;
}
const walk = () => loadMotion('walk.bvh', bytes(walkBVH()), { scale: 0.01 });

// The app's own humanoid template with different proportions and an A-pose.
function targetRig({ legs = 1, height = 1.8, aPose = true } = {}) {
  const box = [-0.9, 0, -0.1, 0.9, height, 0.1, 0, 0, 0];
  const joints = templateJoints(Float32Array.from(box));
  for (const [name, p] of Object.entries(joints)) {
    if (/^(knee|foot)/.test(name)) p[1] = joints.hips[1] + (p[1] - joints.hips[1]) * legs;
    if (/^knee/.test(name)) p[2] += 0.03;
  }
  if (aPose) for (const side of ['L', 'R']) {
    const s = joints['shoulder.' + side];
    for (const part of ['elbow.', 'hand.']) {
      const p = joints[part + side], x = p[0] - s[0];
      joints[part + side] = [s[0] + x * Math.SQRT1_2, s[1] - Math.abs(x) * Math.SQRT1_2, p[2]];
    }
  }
  return createRig(HUMANOID.map(([id, parentId]) => ({ id, name: id, parentId, restTransform: {
    position: joints[id].map((v, k) => v - (parentId ? joints[parentId][k] : 0)) } })));
}

async function glb(object, animations) {
  return new Uint8Array(await new GLTFExporter().parseAsync(object, { binary: true, animations }));
}
async function exported(motion) {
  const { object, clip, ids } = motionToObject(motion);
  return { bytes: await glb(object, [clip]), ids };
}
const direction = (world, a, b) => new T.Vector3(...world.positions.get(b)).sub(new T.Vector3(...world.positions.get(a))).normalize();

test('G6.13 BVH import reports frame rate, joints and duration as editor rig tracks', async () => {
  const motion = await walk();
  assert.equal(motion.format, 'bvh');
  assert.equal(Math.round(motion.fps), 30);
  assert.ok(Math.abs(motion.duration - 2) < 1e-6);
  validateRigAnimationTracks(motion.rig, motion.tracks);
  assert.ok(motion.rig.boneIndexById.has('mixamorigHips'));
  const cm = await loadMotion('walk.bvh', bytes(walkBVH()));
  assert.ok(cm.warnings.some(w => /centimetres/.test(w)));
  const turned = await loadMotion('walk.bvh', bytes(walkBVH()), { scale: 0.01, yaw: 90 });
  const end = worldOf(turned.rig, poseSampler(turned)(2)).positions.get('mixamorigHips');
  assert.ok(Math.abs(end[0] - 1.6) < 1e-5 && Math.abs(end[2]) < 1e-5, end.join());
});

test('G6.13 GLB import keeps world motion within 1e-5 units and 0.05°', async () => {
  const motion = await walk(), { bytes: data, ids } = await exported(motion);
  const back = await loadMotion('walk.glb', data);
  const error = compareMotion(motion, back, { idMap: ids });
  assert.equal(error.bones, motion.rig.bones.length);
  assert.ok(error.maxPosition <= 1e-5 && error.maxAngleDeg <= 0.05, JSON.stringify(error));
});

// gap6-walk.fbx and its JSON of joint positions were both written by Blender 5.3.1 from the synthetic walk BVH,
// so the positions are an independent reader's answer.
test('G6.13 binary FBX imports on the device and matches Blender within 1e-4 units', async () => {
  const file = name => new Uint8Array(readFileSync(new URL('./fixtures/' + name, import.meta.url)));
  const motion = await loadMotion('walk.fbx', file('gap6-walk.fbx'));
  assert.equal(motion.format, 'fbx');
  assert.ok(Math.abs(motion.duration - 2) < 1e-6 && Math.round(motion.fps) === 30, `${motion.duration} ${motion.fps}`);
  validateRigAnimationTracks(motion.rig, motion.tracks);
  const truth = JSON.parse(new TextDecoder().decode(file('gap6-walk-fbx.json'))), sample = poseSampler(motion);
  for (const [frame, joints] of Object.entries(truth)) {
    const world = worldOf(motion.rig, sample(frame / 30)).positions;
    for (const [name, want] of Object.entries(joints)) {
      const got = world.get(name.replace(':', ''));
      assert.ok(Math.hypot(...want.map((v, k) => v - got[k])) <= 1e-4, `${name} at ${frame}: ${got}`);
    }
  }
  const half = await loadMotion('walk.fbx', file('gap6-walk.fbx'), { scale: 0.5 });
  const y = m => worldOf(m.rig, poseSampler(m)(1)).positions.get('mixamorigHead')[1];
  assert.ok(Math.abs(y(half) - y(motion) / 2) <= 1e-6);
  const bound = retargetMotion(motion, targetRig());
  assert.equal(bound.map.mappings.length, HUMANOID.length);
});

// Blender's default export drops redundant keys per axis, and can write Z up. Same 1e-4 limit as above.
for (const kind of ['default', 'zup']) test(`G6.13 ${kind} FBX export keeps rotations and stands upright`, async () => {
  const file = name => new Uint8Array(readFileSync(new URL('./fixtures/' + name, import.meta.url)));
  const motion = await loadMotion('walk.fbx', file(`gap6-walk-${kind}.fbx`)), sample = poseSampler(motion);
  const truth = JSON.parse(new TextDecoder().decode(file('gap6-walk-default.json')));
  let worst = 0;
  for (const [frame, joints] of Object.entries(truth)) {
    const world = worldOf(motion.rig, sample(frame / 30)).positions;
    for (const [name, want] of Object.entries(joints))
      worst = Math.max(worst, Math.hypot(...want.map((v, k) => v - world.get(name.replace(':', ''))[k])));
  }
  assert.ok(worst <= 1e-4, String(worst));
});

test('G6.13 malformed and unsupported files fail with a reason', async () => {
  const { bytes: good } = await exported(await walk());
  const patch = edit => {
    const view = new DataView(good.buffer), size = view.getUint32(12, true);
    const doc = JSON.parse(new TextDecoder().decode(good.subarray(20, 20 + size)));
    doc.buffers[0].uri = 'data:,'; // JSON-only form of the same file
    edit(doc);
    return bytes(JSON.stringify(doc));
  };
  const cases = [
    ['a.glb', good.slice(0, 40), /truncated/], ['a.glb', good.slice(0, good.length - 8), /truncated/],
    ['a.glb', Uint8Array.from(good, (v, i) => i === 4 ? 1 : v), /version 2/],
    ['a.gltf', bytes('{"asset":'), /damaged/],
    ['a.gltf', patch(d => { delete d.animations; }), /no animation/],
    ['a.gltf', patch(d => { d.accessors[0].count = 1e6; }), /past its buffer view|keyframe/],
    ['a.gltf', patch(d => { d.nodes[1].children = [0]; }), /parent|cycle/],
    ['a.gltf', patch(d => { d.buffers[0].uri = 'motion.bin'; }), /external/],
    ['a.gltf', patch(d => { d.extensionsRequired = ['KHR_draco_mesh_compression']; }), /not supported/],
    ['a.fbx', bytes('; FBX 7.4.0 project file'), /only binary FBX/],
    ['a.fbx', bytes('FBXHeaderExtension:  {'), /only binary FBX/],
    ['a.fbx', Uint8Array.from([...bytes('Kaydara FBX Binary  '), 0, 26, 0, 232, 28, 0, 0]), /FBX:/],
    ['a.fbx', Uint8Array.from([...bytes('Kaydara FBX Binary  '), 0, 26, 0, 112, 23, 0, 0]), /FBX version 6000/],
    ['a.fbx', new Uint8Array(readFileSync(new URL('./fixtures/gap6-walk.fbx', import.meta.url))).slice(0, 4000), /FBX:/],
    ['a.c3d', Uint8Array.from([2, 80, 0, 0]), /C3D/],
    ['a.bvh', bytes(walkBVH().slice(0, -60)), /BVH/],
    ['a.obj', bytes('v 0 0 0'), /Unsupported/],
    ['a.bvh', new Uint8Array(), /empty/]
  ];
  for (const [name, data, reason] of cases) await assert.rejects(loadMotion(name, data), reason, name + ' ' + reason);
  assert.equal(detectFormat('x.bin', good), 'glb');
  const { doc } = validateGltf(patch(d => { d.cameras = [{ type: 'perspective' }]; }));
  assert.equal(doc.cameras.length, 1);
});

test('G6.14 gap interpolation beats holding and stays within 1% and 1°', () => {
  const rig = createRig([{ id: 'a', parentId: null }, { id: 'b', parentId: 'a', restTransform: { position: [0, 1, 0] } }]);
  const times = timeGrid(2, 30), q = t => new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.sin(Math.PI * t)).toArray();
  const keys = f => times.map(time => ({ time, transform: f(time) }));
  const reference = { rig, duration: 2, fps: 30, tracks: [
    { objectId: 'a', keyframes: keys(t => ({ position: [Math.sin(Math.PI * t), 0, 0], quaternion: q(t), scale: [1, 1, 1] })) }] };
  const holed = removeRange(reference, 0.4, 0.6);
  assert.ok(holed.tracks[0].keyframes.length < times.length);
  const { motion, filled, unfilled } = fillGaps(holed);
  assert.equal(filled, times.length - holed.tracks[0].keyframes.length);
  assert.equal(unfilled.length, 0);
  const error = compareMotion(reference, motion, { times });
  const held = compareMotion(reference, { ...holed, tracks: [{ ...holed.tracks[0], step: true }] }, { times });
  assert.ok(error.maxPosition <= 0.01 && error.maxAngleDeg <= 1, JSON.stringify(error));
  assert.ok(error.maxPosition < held.maxPosition / 10);
  const long = fillGaps(removeRange(reference, 0.2, 1.5), { maxGap: 0.5 });
  assert.equal(long.filled, 0);
  assert.equal(long.unfilled.length, 1);
});

// The walk with a frozen thigh (8 keys), an arm reset to identity (3 keys) and the hips thrown to the origin (2 keys).
async function dropped() {
  const reference = await walk();
  const tracks = structuredClone(reference.tracks), keys = id => tracks.find(t => t.objectId === id).keyframes;
  for (let i = 20; i <= 27; i++) keys('mixamorigLeftUpLeg')[i].transform = structuredClone(keys('mixamorigLeftUpLeg')[19].transform);
  for (let i = 35; i <= 37; i++) keys('mixamorigRightArm')[i].transform.quaternion = [0, 0, 0, 1];
  for (let i = 10; i <= 11; i++) keys('mixamorigHips')[i].transform.position = [0, 0, 0];
  return { reference, broken: { ...reference, tracks } };
}

test('G6.14 dropouts are found where they were injected, repaired, and nowhere else', async () => {
  const { reference, broken } = await dropped(), found = findDropouts(broken);
  assert.deepEqual(findDropouts(reference), []);
  assert.deepEqual(found.map(g => [g.boneId, Math.round(g.start * 30), Math.round(g.end * 30), g.reason]).sort(), [
    ['mixamorigHips', 10, 11, 'jump'], ['mixamorigLeftUpLeg', 20, 27, 'frozen'], ['mixamorigRightArm', 35, 37, 'jump']]);
  const fixedUp = repairDropouts(broken, found), error = compareMotion(reference, fixedUp);
  assert.ok(compareMotion(reference, broken).maxPosition > 0.5);
  assert.ok(error.maxAngleDeg <= 1, JSON.stringify(error));
});

// Target set before implementation in round 2 and unchanged since.
test('G6.14 repaired dropouts stay within 0.01 units', async () => {
  const { reference, broken } = await dropped();
  const error = compareMotion(reference, repairDropouts(broken, findDropouts(broken)));
  assert.ok(error.maxPosition <= 0.01, String(error.maxPosition));
});

// Tolerances fixed before the round 3 fill: the same 0.01 units wherever the hole falls, and 1° with ±0.1° noise.
test('G6.14 an 8-key hole anywhere in the stride fills within 0.01 units', async () => {
  const reference = await walk(), times = timeGrid(reference.duration, reference.fps);
  let worst = 0;
  for (let start = 5; start <= 45; start++) {
    const holed = removeRange(reference, times[start], times[start + 7], ['mixamorigLeftUpLeg']);
    worst = Math.max(worst, compareMotion(reference, fillGaps(holed).motion, { times }).maxPosition);
  }
  assert.ok(worst <= 0.01, String(worst));
});

test('G6.14 filling noisy capture does not amplify the noise past 1°', () => {
  const rig = createRig([{ id: 'a', parentId: null }]), times = timeGrid(3, 30);
  let seed = 1;
  const noise = () => (seed = seed * 48271 % 2147483647) / 2147483647 * 0.2 - 0.1;
  const track = degrees => ({ objectId: 'a', keyframes: times.map((time, i) => ({ time, transform: { position: [0, 0, 0],
    quaternion: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), degrees[i] * Math.PI / 180).toArray(), scale: [1, 1, 1] } })) });
  const clean = times.map(t => 25 * Math.sin(2 * Math.PI * t)), noisy = clean.map(v => v + noise());
  const reference = { rig, duration: 3, fps: 30, tracks: [track(clean)] }, measured = { ...reference, tracks: [track(noisy)] };
  let worst = 0;
  for (let start = 10; start <= 70; start++) {
    const holed = removeRange(measured, times[start], times[start + 7]);
    worst = Math.max(worst, compareMotion(reference, fillGaps(holed).motion, { times }).maxAngleDeg);
  }
  assert.ok(worst <= 1, String(worst));
});

test('G6.14 a real stop, a held pose and a fast one-way move are not dropouts', () => {
  const rig = createRig([{ id: 'a', parentId: null }, { id: 'b', parentId: 'a', restTransform: { position: [0, 1, 0] } }]);
  const times = timeGrid(3, 30), ease = u => { const v = Math.min(1, Math.max(0, u)); return v * v * (3 - 2 * v); };
  // Ease to a stop, hold one second, ease on; then a quick turn that does not come back.
  const angle = t => 60 * ease(t) + 30 * ease(t - 2) + (t > 2.5 ? 40 : 0);
  const motion = { rig, duration: 3, fps: 30, tracks: [{ objectId: 'b', keyframes: times.map(time => ({ time, transform: {
    position: [0, 1, 0], quaternion: new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), angle(time) * Math.PI / 180).toArray(), scale: [1, 1, 1] } })) }] };
  assert.deepEqual(findDropouts(motion), []);
  assert.throws(() => findDropouts(motion, { jumpDeg: 0 }), /limits/);
});

test('G6.14 spike removal and key reduction report error against the reference', async () => {
  const reference = await walk();
  const noisy = structuredClone(reference.tracks);
  noisy.find(t => t.objectId === 'mixamorigHips').keyframes[20].transform.position[1] += 0.5;
  const cleaned = filterMotion({ ...reference, tracks: noisy }, { spike: 0.1 });
  assert.ok(compareMotion(reference, { ...reference, tracks: noisy }).maxPosition > 0.49);
  assert.ok(compareMotion(reference, cleaned).maxPosition < 0.01);
  const out = reduceKeys(reference, { position: 0.001, angleDeg: 0.5 });
  assert.ok(out.after < out.before / 2, `${out.after}/${out.before}`);
  assert.ok(out.maxPosition > 0 && out.maxPosition <= 0.03, String(out.maxPosition)); // world error accumulates down chains
  for (const track of out.motion.tracks) {
    const full = poseSampler(reference), less = poseSampler(out.motion);
    for (const time of timeGrid(2, 30)) assert.ok(quatAngleDeg(full(time).get(track.objectId).quaternion, less(time).get(track.objectId).quaternion) <= 0.5 + 1e-6);
  }
});

test('G6.15 BVH binds to the app humanoid with different proportions and rest pose', async () => {
  const motion = await walk(), rig = targetRig({ legs: 0.8 });
  assert.equal(semanticRoles(motion.rig).get('mixamorigLeftLeg'), 'shin.L');
  assert.equal(semanticRoles(rig).get('shoulder.L'), 'upperarm.L');
  const out = retargetMotion(motion, rig);
  const pairs = Object.fromEntries(out.map.mappings.map(m => [m.targetId, m.sourceId]));
  assert.equal(pairs['shoulder.L'], 'mixamorigLeftArm');
  assert.equal(pairs['knee.R'], 'mixamorigRightLeg');
  assert.equal(pairs.chest, 'mixamorigSpine2');
  assert.equal(Object.keys(pairs).length, HUMANOID.length);
  validateRigAnimationTracks(rig, out.tracks);
  const a = poseSampler(motion), b = poseSampler(out);
  for (const time of [0, 0.25, 0.9, 1.7]) {
    const s = worldOf(motion.rig, a(time)), d = worldOf(rig, b(time));
    for (const [from, to] of [['shoulder.L', 'elbow.L'], ['elbow.R', 'hand.R'], ['hip.L', 'knee.L'], ['knee.R', 'foot.R'], ['neck', 'head']]) {
      const angle = direction(s, pairs[from], pairs[to]).angleTo(direction(d, from, to)) * 180 / Math.PI;
      assert.ok(angle <= 0.1, `${from} ${angle}° at ${time}`);
    }
  }
  const travel = worldOf(rig, b(2)).positions.get('hips')[2] - worldOf(rig, b(0)).positions.get('hips')[2];
  assert.ok(Math.abs(travel - 1.6 * out.scale) < 1e-6 && out.scale < 1, `${travel} ${out.scale}`);
});

test('G6.15 same skeleton retargets exactly; overrides and missing bones are honoured', async () => {
  const motion = await walk();
  const same = retargetMotion(motion, motion.rig, { rootPolicy: 'scaled' });
  const moved = compareMotion(motion, same);
  assert.ok(moved.maxAngleDeg <= 0.01, JSON.stringify(moved));
  const rig = targetRig();
  const map = mapSkeletons(motion.rig, rig, { mixamorigLeftArm: 'shoulder.R', mixamorigRightArm: null });
  assert.equal(map.mappings.find(m => m.sourceId === 'mixamorigLeftArm').targetId, 'shoulder.R');
  assert.ok(map.unmappedSource.includes('mixamorigRightArm'));
  assert.ok(map.unmappedTarget.includes('shoulder.L'));
  assert.throws(() => mapSkeletons(motion.rig, rig, { nope: 'hips' }), /unknown source/);
  const short = createRig(rig.bones.filter(b => !/^(hand|head)/.test(b.id)));
  const out = retargetMotion(motion, short);
  assert.equal(out.tracks.length, short.bones.length);
});

// The same humanoid, with twist bones a third and half way along the left arm, and one between the right elbow and hand.
function twistRig() {
  const base = targetRig({ aPose: false }), at = id => base.bones.find(b => b.id === id).restTransform.position;
  const part = (from, f) => at(from).map(v => v * f);
  return createRig([...base.bones.map(b => b.id !== 'hand.R' ? b : { ...b, parentId: 'forearm_twist.R',
    restTransform: { ...b.restTransform, position: part('hand.R', 0.5) } }),
    { id: 'upperarm_twist.L', name: 'upperarm_twist.L', parentId: 'shoulder.L', restTransform: { position: part('elbow.L', 1 / 3) } },
    { id: 'forearm_twist.L', name: 'forearm_twist.L', parentId: 'elbow.L', restTransform: { position: part('hand.L', 0.5) } },
    { id: 'forearm_twist.R', name: 'forearm_twist.R', parentId: 'elbow.R', restTransform: { position: part('hand.R', 0.5) } }]);
}

test('G6.15 twist bones take their share of hand and upper arm roll without moving the hand', () => {
  const source = targetRig({ aPose: false }), times = timeGrid(1, 30);
  const along = (rig, a, b) => { const w = worldOf(rig).positions; return new T.Vector3(...w.get(b)).sub(new T.Vector3(...w.get(a))).normalize(); };
  const roll = (bone, from, to, degrees) => ({ objectId: bone, keyframes: times.map(time => ({ time, transform: {
    position: source.bones.find(b => b.id === bone).restTransform.position, scale: [1, 1, 1],
    quaternion: new T.Quaternion().setFromAxisAngle(along(source, from, to), degrees * time * Math.PI / 180).toArray() } })) });
  const motion = { rig: source, duration: 1, fps: 30, tracks: [roll('hand.L', 'elbow.L', 'hand.L', 270),
    roll('hand.R', 'elbow.R', 'hand.R', 80), roll('shoulder.L', 'shoulder.L', 'elbow.L', 60)] };
  const rig = twistRig(), plain = retargetMotion(motion, rig, { twist: false }), out = retargetMotion(motion, rig);
  assert.deepEqual(out.twisted.sort(), ['forearm_twist.L', 'forearm_twist.R', 'upperarm_twist.L']);
  assert.ok(!out.warnings.length, out.warnings.join());
  const pose = poseSampler(out), flat = poseSampler(plain);
  const turned = (id, time) => quatAngleDeg(pose(time).get(id).quaternion, [0, 0, 0, 1]);
  assert.ok(Math.abs(turned('forearm_twist.L', 0.5) - 67.5) <= 0.01, String(turned('forearm_twist.L', 0.5)));
  assert.ok(Math.abs(turned('forearm_twist.R', 1) - 40) <= 0.01, String(turned('forearm_twist.R', 1)));
  assert.ok(Math.abs(turned('upperarm_twist.L', 1) - 40) <= 0.01, String(turned('upperarm_twist.L', 1)));
  let previous = pose(0).get('forearm_twist.L').quaternion;
  for (const time of times) {
    const now = pose(time).get('forearm_twist.L').quaternion;
    assert.ok(quatAngleDeg(previous, now) <= 135 / 30 + 0.01, `twist jumps at ${time}`);
    previous = now;
    const a = worldOf(rig, pose(time)), b = worldOf(rig, flat(time));
    for (const hand of ['hand.L', 'hand.R']) {
      assert.ok(quatAngleDeg(a.rotations.get(hand), b.rotations.get(hand)) <= 0.01, `${hand} ${time}`);
      assert.ok(Math.hypot(...a.positions.get(hand).map((v, k) => v - b.positions.get(hand)[k])) <= 1e-6);
    }
  }
});

test('G6.15 saved bone map takes only pairs that name real bones', async () => {
  const motion = await walk(), rig = targetRig();
  const saved = { mixamorigHead: null, mixamorigLeftArm: 'shoulder.R', nope: 'hips', mixamorigNeck: 'nope', mixamorigHips: 7 };
  assert.deepEqual(savedOverrides({ scultaBoneMap: saved }, motion.rig, rig), { mixamorigHead: null, mixamorigLeftArm: 'shoulder.R' });
  for (const bad of [undefined, {}, { scultaBoneMap: 'x' }, { scultaBoneMap: [['mixamorigHead', 'head']] }])
    assert.deepEqual(savedOverrides(bad, motion.rig, rig), {});
});

test('G6.16 in-place plus trajectory and root-bone travel reproduce the motion once', async () => {
  const motion = await walk();
  const hips = 'mixamorigHips';
  const { motion: still, trajectory } = extractRootMotion(motion, hips);
  const w = poseSampler(still);
  for (const time of [0, 1, 2]) assert.ok(Math.abs(worldOf(still.rig, w(time)).positions.get(hips)[2]) < 1e-6);
  assert.ok(compareMotion(motion, applyTrajectory(still, hips, trajectory)).maxPosition <= 1e-6);
  const half = applyTrajectory(still, hips, trajectory, { scale: 0.5 });
  assert.ok(Math.abs(worldOf(half.rig, poseSampler(half)(2)).positions.get(hips)[2] - 0.8) < 1e-6);

  const rig = createRig([{ id: 'root', parentId: null },
    ...targetRig().bones.map(b => b.parentId ? b : { ...b, parentId: 'root' })]);
  const onRig = retargetMotion(motion, rig);
  const boned = extractRootMotion(onRig, 'hips', { mode: 'bone' });
  assert.ok(compareMotion(onRig, boned.motion, { idMap: new Map(rig.bones.filter(b => b.id !== 'root').map(b => [b.id, b.id])) }).maxPosition <= 1e-6);
  const rootZ = worldOf(rig, poseSampler(boned.motion)(2)).positions.get('root')[2];
  assert.ok(Math.abs(rootZ - 1.6 * onRig.scale) < 1e-6, String(rootZ));
  assert.throws(() => extractRootMotion(motion, hips, { mode: 'bone' }), /no root bone/);
});

test('G6.16 path edits move the points they say, keep the start and never double the travel', async () => {
  const bound = retargetMotion(await walk(), targetRig({ aPose: false }));
  const before = trajectoryOf(bound, 'hips'), end = before.at(-1).position;
  assert.deepEqual(editTrajectory(before).map(s => s.position), before.map(s => s.position));
  const offsets = [[0, 0], [0, 0], [0.4, 0], [0, 0], [0.1, -0.2]];
  const out = retravel(bound, 'hips', { offsets }), after = trajectoryOf(out, 'hips');
  controlPoints(after).forEach((point, i) => controlPoints(before)[i].position.filter((_, k) => k !== 1).forEach((v, n) =>
    assert.ok(Math.abs(point.position[n * 2] - v - offsets[i][n]) <= 1e-6, `point ${i}`)));
  assert.deepEqual(after[0].position, [0, 0, 0]);
  const turned = trajectoryOf(retravel(bound, 'hips', { scale: 2, yawDeg: 90 }), 'hips').at(-1).position;
  assert.ok(Math.abs(turned[0] - 2 * end[2]) <= 1e-6 && Math.abs(turned[2] + 2 * end[0]) <= 1e-6, turned.join());
  // Joints other than the travel are untouched: the same pose relative to the hips.
  for (const time of [0, 0.7, 2]) {
    const a = worldOf(bound.rig, poseSampler(bound)(time)).positions, b = worldOf(out.rig, poseSampler(out)(time)).positions;
    for (const [id, p] of a) p.forEach((v, k) => assert.ok(Math.abs((v - a.get('hips')[k]) - (b.get(id)[k] - b.get('hips')[k])) <= 1e-6));
  }
  // With a root bone, the edited travel lives there once.
  const rooted = createRig([{ id: 'root', parentId: null },
    ...targetRig({ aPose: false }).bones.map(b => b.parentId ? b : { ...b, parentId: 'root' })]);
  const moved = buildPerformance(await walk(), rooted, { root: 'bone', path: { offsets } });
  const world = worldOf(rooted, poseSampler(moved)(2)).positions;
  const unedited = worldOf(rooted, poseSampler(buildPerformance(await walk(), rooted))(2)).positions.get('hips')[2];
  // The end offset is -0.2: it must appear once, on the root, with the hips riding it.
  assert.ok(Math.abs(world.get('hips')[2] - (unedited - 0.2)) <= 1e-6, `${world.get('hips')[2]} ${unedited}`);
  assert.ok(Math.abs(world.get('root')[2] - (unedited - 0.2)) <= 1e-6);
  assert.throws(() => editTrajectory(before, { scale: NaN }), /numbers/);
  assert.throws(() => editTrajectory(before, { offsets: [[0, 0]] }), /two points/);
});

test('G6.16 feet are locked on the edited path, not the old one', async () => {
  const rig = targetRig({ aPose: false });
  const out = buildPerformance(await walk(), rig, { path: { scale: 0.6, yawDeg: 30 }, footLock: true,
    contact: { speedFraction: 0.7 } });
  const feet = out.report.filter(r => /^foot/.test(r));
  assert.equal(feet.length, 2, out.report.join(' | '));
  for (const line of feet) assert.ok(Number(line.match(/→ ([\d.]+)/)[1]) <= 0.0032, line);
});

test('G6.16 loop closure matches the ends and keeps travel', async () => {
  const motion = await loadMotion('walk.bvh', bytes(walkBVH(53)), { scale: 0.01 }); // stops mid-stride
  const hips = 'mixamorigHips';
  const out = closeLoop(motion, hips, { blend: 0.5 });
  assert.ok(out.before.angleDeg > 5);
  assert.ok(out.after.angleDeg <= 0.01 && out.after.position <= 1e-6, JSON.stringify(out.after));
  assert.deepEqual(loopGap(out.motion, hips), out.after);
  const z = m => worldOf(m.rig, poseSampler(m)(m.duration)).positions.get(hips)[2];
  assert.ok(Math.abs(z(out.motion) - z(motion)) < 1e-6);
  assert.ok(compareMotion(motion, out.motion, { times: [0, 0.5, 1] }).maxAngleDeg < 1e-6);
});

// Knees bent, hips drifting forward slowly enough to count as planted, so both feet visibly slide.
function sliding(ground = () => 0, travel = 0.2) {
  const rig = targetRig({ aPose: false });
  const rest = worldOf(rig).positions;
  const floor = Math.min(...[...rest.values()].map(p => p[1]));
  const times = timeGrid(1, 30);
  const tracks = [{ objectId: 'hips', keyframes: times.map(time => ({ time, transform: {
    position: [0, rest.get('hips')[1] - floor - 0.08 + ground(0, travel * time), travel * time], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } })) }];
  return { rig, tracks, duration: 1, fps: 30 };
}
const footRest = () => {
  const p = worldOf(targetRig({ aPose: false })).positions;
  return p.get('foot.L')[1] - Math.min(...[...p.values()].map(v => v[1]));
};

test('G6.17 foot locking removes measured sliding within 0.2% of height', () => {
  const motion = sliding();
  const rig = motion.rig, floor = worldOf(rig).positions.get('foot.L')[1] - footRest();
  const out = lockFeet(motion, { ground: () => floor });
  assert.equal(out.report.length, 2);
  for (const foot of out.report) {
    assert.ok(foot.contacts.length >= 1, JSON.stringify(foot));
    assert.ok(foot.before.drift > 0.15, String(foot.before.drift));
    assert.ok(foot.after.drift <= 0.002 * out.height, String(foot.after.drift));
  }
  assert.equal(out.unreachedFrames, 0);
});

// Seen in rendered video as a knee that twitched backwards just after toe-off. Limits fixed before the fix: 1 mm.
test('G6.17 a foot leaving its contact is not pulled back towards the planted spot', () => {
  const motion = sliding(() => 0, 0);
  const creepThenGo = t => 0.1 * t + 8 * Math.max(0, t - 0.5) ** 2;
  for (const key of motion.tracks[0].keyframes) key.transform.position[2] = creepThenGo(key.time);
  const floor = worldOf(motion.rig).positions.get('foot.L')[1] - footRest();
  const out = lockFeet(motion, { ground: () => floor });
  const [, end] = out.report[0].contacts[0];
  const times = timeGrid(1, 30), z = m => { const sample = poseSampler(m); return times.map(t => worldOf(m.rig, sample(t)).positions.get('foot.L')[2]); };
  const source = z(motion), locked = z(out.motion), at = times.findIndex(t => Math.abs(t - end) < 1e-9);
  assert.ok(end > 0.3 && end < 0.8, String(end));
  for (let i = at + 1; i < times.length; i++) {
    assert.ok(locked[i] >= locked[i - 1] - 0.001, `backwards at ${times[i]}: ${locked[i] - locked[i - 1]}`);
    assert.ok(Math.abs(locked[i] - source[i]) <= Math.abs(locked[at] - source[at]) + 0.001, `pulled ${locked[i] - source[i]} at ${times[i]}`);
  }
});

test('G6.17 slope and stair ground: planted feet follow the surface and the pelvis drops', () => {
  for (const [name, ground] of [['slope', (x, z) => 0.3 * z - 0.03], ['stairs', x => x > 0 ? -0.06 : 0]]) {
    const out = lockFeet(sliding(() => 0, 0.1), { ground, height: 0.2 });
    const sample = poseSampler(out.motion), ankle = footRest();
    for (const foot of out.report) for (const [a, b] of foot.contacts) for (const time of [a, (a + b) / 2, b]) {
      const p = worldOf(out.motion.rig, sample(time)).positions.get(foot.boneId);
      assert.ok(Math.abs(p[1] - ground(p[0], p[2]) - ankle) <= 0.002 * out.height, `${name} ${foot.boneId} ${p[1] - ground(p[0], p[2]) - ankle}`);
    }
    assert.ok(out.report.every(f => f.contacts.length && f.after.drift <= 0.002 * out.height), name);
  }
  const drop = lockFeet(sliding(() => 0, 0.1), { ground: () => -0.2, height: 0.4 });
  assert.ok(drop.maxPelvisDrop > 0.05 && drop.unreachedFrames === 0, JSON.stringify([drop.maxPelvisDrop, drop.unreachedFrames]));
});

// Heel lifts while the ball of the foot stays on the floor, and the whole leg drifts forward.
function heelOff(drift = 0.12) {
  const base = targetRig({ aPose: false });
  const rig = createRig([...base.bones, ...['L', 'R'].map(s => ({ id: 'toe.' + s, name: 'toe.' + s, parentId: 'foot.' + s,
    restTransform: { position: [0, -0.04, 0.16] } }))]);
  const rest = worldOf(rig).positions, times = timeGrid(1, 30);
  const poses = times.map(time => {
    const pose = new Map(rig.bones.map(b => [b.id, structuredClone(b.restTransform)]));
    shiftBone(rig, pose, 'hips', [0, -0.08, drift * time]);
    for (const side of ['L', 'R']) {
      const toe = 'toe.' + side, foot = 'foot.' + side;
      const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), 0.8 * time);
      const offset = new T.Vector3(0, -0.04, 0.16).applyQuaternion(q);
      const target = [rest.get(toe)[0] - offset.x, rest.get(toe)[1] - offset.y, rest.get(toe)[2] - offset.z + drift * time];
      const solved = solveRigChainIK(rig, pose, ['hip.' + side, 'knee.' + side, foot], target,
        { pole: [rest.get(foot)[0], rest.get('knee.' + side)[1], 1], endOrientation: q.toArray() });
      for (const id of ['hip.' + side, 'knee.' + side, foot]) pose.set(id, solved.value.poseMap.get(id));
    }
    return pose;
  });
  return { rig, tracks: tracksFromPoses(rig, times, poses), duration: 1, fps: 30 };
}

test('G6.17 toe locking keeps the ball of the foot planted while the heel lifts', () => {
  const motion = heelOff(), out = lockFeet(motion), ankleOnly = lockFeet(motion, { toes: false });
  const limit = 0.002 * out.height, sample = poseSampler(out.motion), floor = worldOf(motion.rig).positions.get('toe.L')[1];
  for (const [i, foot] of out.report.entries()) {
    assert.ok(foot.toe.before.drift > 0.1, String(foot.toe.before.drift));
    assert.ok(foot.toe.after.drift <= limit, `${foot.toe.after.drift} > ${limit}`);
    assert.ok(Math.abs(foot.toe.contacts[0][0]) < 1e-9 && Math.abs(foot.toe.contacts.at(-1)[1] - 1) < 1e-9);
    assert.ok(foot.contacts.at(-1)[1] < 0.9, 'the lifted ankle is not a contact: ' + JSON.stringify(foot.contacts));
    assert.equal(ankleOnly.report[i].toe, null);
    for (const time of timeGrid(1, 30))
      assert.ok(Math.abs(worldOf(out.motion.rig, sample(time)).positions.get(foot.toe.boneId)[1] - floor) <= limit, `height at ${time}`);
  }
  // Without the toe lock the toe keeps sliding after the ankle lock lets go.
  const toeZ = (m, t) => worldOf(m.rig, poseSampler(m)(t)).positions.get('toe.L')[2];
  assert.ok(Math.abs(toeZ(ankleOnly.motion, 1) - toeZ(ankleOnly.motion, 0)) > 10 * limit);
  assert.equal(out.unreachedFrames, 0);
});

test('G6.17 adjustable contact thresholds give the synthetic walk contacts on both feet', async () => {
  const bound = retargetMotion(await walk(), targetRig({ aPose: false }));
  const strict = lockFeet(bound);
  const left = strict.report.find(f => f.boneId === 'foot.L');
  assert.equal(left.contacts.length, 0);
  assert.ok(left.longestRun > 0 && left.longestRun < 0.1, 'reported why: ' + left.longestRun);
  const out = lockFeet(bound, { speedFraction: 0.7 });
  for (const foot of out.report) {
    assert.ok(foot.contacts.length >= 1, foot.boneId);
    assert.ok(foot.after.drift <= 0.002 * out.height, `${foot.boneId} ${foot.after.drift}`);
  }
  assert.throws(() => lockFeet(bound, { speedFraction: NaN }), /thresholds/);
  const said = buildPerformance(await walk(), targetRig({ aPose: false }), { footLock: true }).report.join(' ');
  assert.match(said, /foot\.L: 0 contacts.*needs 0\.1 s/);
});

test('G6.18 retargeted motion survives GLB and project round trips in world space', async () => {
  const out = retargetMotion(await walk(), targetRig());
  const { bytes: data, ids } = await exported(out);
  const external = compareMotion(out, await loadMotion('clip.glb', data), { idMap: ids });
  assert.ok(external.maxPosition <= 1e-5 && external.maxAngleDeg <= 0.05, JSON.stringify(external));
  const project = { ...out, rig: createRig(JSON.parse(JSON.stringify(out.rig.bones))),
    tracks: validateRigAnimationTracks(out.rig, JSON.parse(JSON.stringify(out.tracks))) };
  const saved = compareMotion(out, project);
  assert.ok(saved.maxPosition <= 1e-12 && saved.maxAngleDeg <= 1e-6, JSON.stringify(saved));
});

test('G6.18 GLB round trip preserves skinned and morphed vertex positions', async () => {
  const geometry = new T.BoxGeometry(0.2, 1, 0.2, 1, 4, 1).translate(0, 0.5, 0), n = geometry.attributes.position.count;
  const joints = new Uint16Array(n * 4), weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = geometry.attributes.position.getY(i);
    joints.set([0, 1], i * 4); weights.set([1 - y, y], i * 4);
  }
  geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
  geometry.morphAttributes.position = [new T.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => i % 3 === 0 ? 0.1 : 0), 3)];
  geometry.morphTargetsRelative = true;
  const mesh = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial()), root = new T.Bone(), tip = new T.Bone(), scene = new T.Group();
  mesh.name = 'body'; root.name = 'root'; tip.name = 'tip'; tip.position.y = 0.5;
  root.add(tip); mesh.add(root); scene.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton([root, tip]));
  const bend = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), 1.2);
  const clip = new T.AnimationClip('m', 1, [
    new T.QuaternionKeyframeTrack('tip.quaternion', [0, 1], [0, 0, 0, 1, ...bend.toArray()]),
    new T.NumberKeyframeTrack('body.morphTargetInfluences', [0, 1], [0, 1])]);
  const loaded = await new GLTFLoader().parseAsync((await glb(scene, [clip])).buffer, '');
  const deformed = (object, animation, time) => {
    const mixer = new T.AnimationMixer(object);
    mixer.clipAction(animation).setLoop(T.LoopOnce, 1).play().clampWhenFinished = true;
    mixer.setTime(time);
    object.updateMatrixWorld(true);
    let skin;
    object.traverse(o => { if (o.isSkinnedMesh) skin = o; });
    skin.skeleton.update();
    const points = Array.from({ length: n }, (_, i) => skin.getVertexPosition(i, new T.Vector3()).applyMatrix4(skin.matrixWorld));
    mixer.stopAllAction();
    return points;
  };
  for (const time of [0, 0.37, 1]) {
    const a = deformed(scene, clip, time), b = deformed(loaded.scene, loaded.animations[0], time);
    a.forEach((p, i) => assert.ok(p.distanceTo(b[i]) <= 1e-5, `vertex ${i} at ${time}: ${p.distanceTo(b[i])}`));
  }
});

test('G6.13–18 editor pipeline cleans, binds, locks, closes and checks without changing inputs', async () => {
  const source = await walk(), rig = targetRig({ legs: 0.9 }), before = JSON.stringify(source.tracks);
  const out = buildPerformance(source, rig, { repair: [0.5, 0.6], smooth: 0.2, loopBlend: 0.4, footLock: true, root: 'inPlace', reduce: true });
  assert.equal(JSON.stringify(source.tracks), before);
  validateRigAnimationTracks(rig, out.tracks);
  assert.ok(out.report.some(r => /contacts, slide/.test(r)) && out.report.some(r => /Keys \d+ → \d+/.test(r)), out.report.join(' | '));
  const trip = await checkRoundTrip(out);
  assert.ok(trip.glb.maxPosition <= 1e-5 && trip.glb.maxAngleDeg <= 0.05, JSON.stringify(trip.glb));
  assert.ok(trip.project.maxPosition <= 1e-12);
});

test('G6.13 long captures are resampled to fit the editor key limit', async () => {
  const motion = await loadMotion('long.bvh', bytes(walkBVH(12001, 1 / 60)), { scale: 0.01 });
  assert.ok(motion.tracks[0].keyframes.length <= 10000 && motion.fps < 60);
  assert.ok(motion.warnings.some(w => /Resampled/.test(w)));
});

// Round 5 criteria, fixed before the detector was changed. Units are metres, angles degrees.
const turnKeys = (tracks, id) => tracks.find(t => t.objectId === id).keyframes;
const THIGH = 'mixamorigLeftUpLeg';
const jitter = () => { let seed = 7; return amp => ((seed = seed * 48271 % 2147483647) / 2147483647 * 2 - 1) * amp; };
const wobble = (q, random, deg) => new T.Quaternion().setFromEuler(new T.Euler(
  ...[0, 1, 2].map(() => random(deg) * Math.PI / 180))).multiply(new T.Quaternion().fromArray(q)).toArray();
const noisyWalk = (reference, deg) => {
  const random = jitter();
  return { ...reference, tracks: reference.tracks.map(t => ({ ...t, keyframes: t.keyframes.map(k =>
    ({ ...k, transform: { ...k.transform, quaternion: wobble(k.transform.quaternion, random, deg) } })) })) };
};
const freeze = (motion, id, start, length, random, deg = 0) => {
  const tracks = structuredClone(motion.tracks), keys = turnKeys(tracks, id);
  for (let i = start; i < start + length && i < keys.length; i++) {
    keys[i].transform = structuredClone(keys[start - 1].transform);
    if (deg) keys[i].transform.quaternion = wobble(keys[i].transform.quaternion, random, deg);
  }
  return { ...motion, tracks };
};

test('G6.14 a freeze of 1–8 keys anywhere costs at most 0.02 units after repair', async () => {
  const reference = await walk(), times = timeGrid(reference.duration, reference.fps);
  const bad = [];
  for (let length = 1; length <= 8; length++) for (let start = 3; start <= 48; start++) {
    const broken = freeze(reference, THIGH, start, length);
    const error = compareMotion(reference, repairDropouts(broken, findDropouts(broken)), { times }).maxPosition;
    if (error > 0.02) bad.push([start, length, Number(error.toFixed(3))]);
  }
  assert.deepEqual(bad, []);
});

test('G6.14 noisy frozen values are found and repaired within 2°', async () => {
  const reference = await walk(), times = timeGrid(reference.duration, reference.fps), random = jitter();
  const broken = freeze(noisyWalk(reference, 0.1), THIGH, 20, 8, random, 0.1);
  const found = findDropouts(broken);
  assert.deepEqual(found.map(g => [g.boneId, Math.round(g.start * 30), Math.round(g.end * 30), g.repair]), [[THIGH, 20, 27, true]]);
  assert.ok(compareMotion(reference, repairDropouts(broken, found), { times }).maxAngleDeg <= 2);
});

test('G6.14 dropouts that cannot be interpolated are reported, not silently missed or invented', async () => {
  const reference = await walk(), last = turnKeys(reference.tracks, THIGH).length - 1;
  const cases = [];
  // identity for the last six keys; frozen to the end; frozen for 0.8 s; identity from the first key
  const lost = structuredClone(reference);
  for (let i = last - 5; i <= last; i++) turnKeys(lost.tracks, 'mixamorigRightArm')[i].transform.quaternion = [0, 0, 0, 1];
  cases.push([lost, last - 5, last]);
  cases.push([freeze(reference, THIGH, last - 8, 9), last - 8, last]);
  cases.push([freeze(reference, THIGH, 20, 24), 20, 43]);
  const late = structuredClone(reference);
  for (let i = 0; i <= 4; i++) turnKeys(late.tracks, 'mixamorigRightArm')[i].transform.quaternion = [0, 0, 0, 1];
  cases.push([late, 0, 4]);
  for (const [broken, from, to] of cases) {
    const found = findDropouts(broken);
    assert.deepEqual(found.map(g => [Math.round(g.start * 30), Math.round(g.end * 30), g.repair]), [[from, to, false]]);
    assert.deepEqual(repairDropouts(broken, found).tracks, broken.tracks);
  }
  const long = freeze(reference, THIGH, 20, 24);
  assert.equal(findDropouts(long, { maxSeconds: 1 })[0].repair, true);
});

test('G6.14 clean, noisy, slow and fast walks raise no dropout', async () => {
  for (const frames of [31, 61, 121]) for (const dt of [1 / 120, 1 / 60, 1 / 30, 1 / 20]) {
    const motion = await loadMotion('w.bvh', bytes(walkBVH(frames, dt)), { scale: 0.01 });
    for (const deg of [0, 0.1, 0.5]) assert.deepEqual(findDropouts(noisyWalk(motion, deg)), [], `${frames} ${dt} ${deg}`);
  }
});

test('G6.14 smoothing lowers noise error and resampling reports its own error', async () => {
  const reference = await walk(), times = timeGrid(reference.duration, reference.fps), noisy = noisyWalk(reference, 1);
  const before = compareMotion(reference, noisy, { times }).rmsPosition;
  const after = compareMotion(reference, filterMotion(noisy, { smooth: 1 }), { times }).rmsPosition;
  assert.ok(after <= 0.75 * before, `${after} ${before}`);
  const half = resampleMotion(reference, 15);
  assert.equal(half.motion.tracks[0].keyframes.length, 31);
  assert.ok(half.maxPosition > 0 && half.maxPosition <= 0.01 && half.maxAngleDeg <= 1, JSON.stringify(half.maxPosition));
  const up = resampleMotion(half.motion, 30);
  assert.ok(compareMotion(reference, up.motion, { times }).maxPosition <= 0.01);
  assert.throws(() => resampleMotion(reference, 0), /fps/);
  const out = buildPerformance(reference, targetRig(), { fps: 15 });
  assert.equal(out.tracks[0].keyframes.length, 31);
  assert.ok(out.report.some(line => /Resampled to 15 fps.*source units/.test(line)), out.report.join());
});

test('G6.13 damaged copies of every format fail with a reason or load finite values', async () => {
  const { bytes: glbBytes } = await exported(await walk());
  const fbx = new Uint8Array(readFileSync(new URL('./fixtures/gap6-walk.fbx', import.meta.url)));
  const random = jitter();
  for (const [name, good] of [['a.bvh', bytes(walkBVH(5))], ['a.glb', glbBytes], ['a.fbx', fbx]]) {
    for (let i = 0; i < 60; i++) {
      let data = good.slice();
      if (i % 2) data = data.slice(0, Math.floor(good.length * i / 61));
      else for (let n = 0; n < 4; n++) data[Math.floor((random(0.5) + 0.5) * (data.length - 1))] ^= 0xff;
      try {
        const motion = await loadMotion(name, data);
        for (const t of motion.tracks) for (const k of t.keyframes)
          assert.ok(Object.values(k.transform).flat().every(Number.isFinite), name + ' ' + i);
      } catch (error) {
        assert.ok(error instanceof Error && error.message && error.name !== 'AssertionError', `${name} ${i}: ${error}`);
      }
    }
  }
});

test('G6.13 frame rates, oversized FBX arrays and unsupported formats are handled by name', async () => {
  for (const fps of [24, 60, 120]) {
    const motion = await loadMotion('w.bvh', bytes(walkBVH(fps + 1, 1 / fps)), { scale: 0.01 });
    assert.ok(Math.abs(motion.duration - 1) < 1e-5 && Math.abs(motion.fps - Math.min(60, fps)) < 1e-3, `${fps} ${motion.fps}`);
  }
  const bomb = new Uint8Array(readFileSync(new URL('./fixtures/gap6-walk.fbx', import.meta.url))), view = new DataView(bomb.buffer);
  const at = Buffer.from(bomb).indexOf('KeyValueFloat') + 'KeyValueFloat'.length;
  assert.equal(String.fromCharCode(bomb[at]), 'f');
  view.setUint32(at + 1, 0x0fffffff, true);
  await assert.rejects(loadMotion('a.fbx', bomb), /FBX: .*too large/);
  for (const name of ['a.dae', 'a.asf', 'a.amc', 'a.trc'])
    await assert.rejects(loadMotion(name, bytes('x')), /BVH, FBX, GLB or glTF/);
});
