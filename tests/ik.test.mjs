import test from 'node:test';
import assert from 'node:assert/strict';
import { chainLengths, createLimbControl, currentPose, fkFromPositions, fkPositions, flexion, limitCone, quaternionBetween, rotateByQuaternion, setTarget, solveChain, solveTwoBone, switchMode } from '../app/src/main/assets/js/ik.mjs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const close = (a, b, eps = 1e-6) => assert.ok(dist(a, b) < eps, `${a.map((v) => v.toFixed(4))} vs ${b.map((v) => v.toFixed(4))}`);
const arm = () => ({ root: [0, 1.4, 0], mid: [.3, 1.4, 0], tip: [.6, 1.4, 0] });
const bent = () => ({ root: [0, 1.4, 0], mid: [.28, 1.2, .1], tip: [.4, 1.5, .35] });

test('quaternionBetween rotates one direction onto another, including opposite and equal vectors', () => {
  for (const [a, b] of [[[1, 0, 0], [0, 1, 0]], [[0, 0, 1], [1, 1, 0]], [[1, 0, 0], [-1, 0, 0]], [[0, 1, 0], [0, 1, 0]]]) {
    const r = rotateByQuaternion(quaternionBetween(a, b), a), n = Math.hypot(...b);
    close(r, b.map((v) => v / n), 1e-9);
  }
  assert.throws(() => quaternionBetween([0, 0, 0], [1, 0, 0]), RangeError);
});

test('IK keeps bone lengths and puts the tip on a reachable target', () => {
  const lengths = [.3, .3];
  for (const target of [[.4, 1.2, .1], [.1, 1.6, .2], [-.3, 1.4, 0], [.2, .9, .2]]) {
    const s = solveTwoBone([0, 1.4, 0], lengths, target, [0, 1.4, 1]);
    assert.ok(Math.abs(dist(s.root, s.mid) - .3) < 1e-9 && Math.abs(dist(s.mid, s.tip) - .3) < 1e-9);
    close(s.tip, target, 1e-6);
    assert.ok(s.reached);
  }
});

test('the elbow bends toward the pole', () => {
  const toward = (pole) => solveTwoBone([0, 1.4, 0], [.3, .3], [.4, 1.4, 0], pole).mid;
  assert.ok(toward([.2, 1.4, 1])[2] > 0);
  assert.ok(toward([.2, 1.4, -1])[2] < 0);
  assert.ok(toward([.2, 3, 0])[1] > 1.4);
});

test('an unreachable target leaves the limb straight and pointing at it', () => {
  const s = solveTwoBone([0, 1.4, 0], [.3, .3], [3, 1.4, 0], [0, 1.4, 1]);
  assert.equal(s.reached, false);
  close(s.tip, [.6, 1.4, 0], 1e-6);
  assert.ok(flexion(s) < 1e-3);
});

test('a target at the root, or a pole on the limb line, still solves', () => {
  const a = solveTwoBone([0, 1.4, 0], [.3, .3], [0, 1.4, 0], [0, 1.4, 1]);
  assert.ok([...a.mid, ...a.tip].every(Number.isFinite));
  const b = solveTwoBone([0, 1.4, 0], [.3, .3], [.4, 1.4, 0], [.5, 1.4, 0]);
  assert.ok([...b.mid, ...b.tip].every(Number.isFinite));
  assert.throws(() => solveTwoBone([0, 0, 0], [0, .3], [1, 0, 0], [0, 1, 0]), RangeError);
  assert.throws(() => solveTwoBone([0, 0], [.3, .3], [1, 0, 0], [0, 1, 0]), TypeError);
});

test('an elbow limit keeps the bend inside the range', () => {
  const limits = { min: .1, max: 1.2 };
  const s = solveTwoBone([0, 1.4, 0], [.3, .3], [.05, 1.4, .02], [0, 1.4, 1], limits);
  assert.ok(flexion(s) <= 1.2 + 1e-6, `flexion ${flexion(s)}`);
  const straight = solveTwoBone([0, 1.4, 0], [.3, .3], [.59, 1.4, 0], [0, 1.4, 1], limits);
  assert.ok(flexion(straight) >= .1 - 1e-6);
  assert.ok(Math.abs(dist(s.mid, s.tip) - .3) < 1e-9, 'lengths still hold when limited');
});

test('FK from positions reproduces them exactly', () => {
  const c = bent(), restDirs = [[1, 0, 0], [1, 0, 0]], l = chainLengths(c);
  const back = fkPositions(c.root, restDirs, l, fkFromPositions(c, restDirs));
  close(back.mid, c.mid, 1e-9); close(back.tip, c.tip, 1e-9);
});

test('switching FK to IK and back does not move the limb', () => {
  const control = createLimbControl(bent());
  const before = currentPose(control);
  switchMode(control, 'ik');
  const inIk = currentPose(control);
  close(inIk.mid, before.mid, 1e-6); close(inIk.tip, before.tip, 1e-6);
  switchMode(control, 'fk');
  const after = currentPose(control);
  close(after.mid, before.mid, 1e-6); close(after.tip, before.tip, 1e-6);
});

test('moving the IK target, then switching to FK, keeps the moved pose', () => {
  const control = createLimbControl(arm());
  switchMode(control, 'ik');
  setTarget(control, [.2, 1.1, .3]);
  const moved = currentPose(control);
  close(moved.tip, [.2, 1.1, .3], 1e-6);
  switchMode(control, 'fk');
  close(currentPose(control).tip, moved.tip, 1e-6);
  assert.throws(() => setTarget(control, [0, 0, 0]), /Switch to IK/);
  assert.throws(() => switchMode(control, 'ragdoll'), RangeError);
});

test('IK influence blends between the stored FK pose and the solved pose', () => {
  const control = createLimbControl(arm());
  switchMode(control, 'ik');
  const fkTip = fkPositions(control.root, control.restDirs, control.lengths, control.fk).tip;
  setTarget(control, [.1, 1.1, .2]);
  control.influence = 0; close(currentPose(control).tip, fkTip, 1e-9);
  control.influence = .5;
  const half = currentPose(control).tip, full = solveTwoBone(control.root, control.lengths, control.target, control.pole).tip;
  close(half, [(fkTip[0] + full[0]) / 2, (fkTip[1] + full[1]) / 2, (fkTip[2] + full[2]) / 2], 1e-9);
});

test('a longer chain reaches its target with lengths and root preserved', () => {
  const pts = [[0, 0, 0], [0, .3, 0], [0, .6, 0], [0, .9, 0], [0, 1.2, 0]];
  const out = solveChain(pts, [.5, .7, .2]);
  close(out[0], pts[0]);
  close(out.at(-1), [.5, .7, .2], 1e-3);
  out.slice(1).forEach((p, i) => assert.ok(Math.abs(dist(p, out[i]) - .3) < 1e-6));
  const far = solveChain(pts, [0, 5, 0]);
  close(far.at(-1), [0, 1.2, 0], 1e-9);
  assert.throws(() => solveChain([[0, 0, 0]], [1, 1, 1]), RangeError);
});

test('a cone limit leaves directions inside alone and clamps those outside', () => {
  const axis = [0, 1, 0], inside = [.1, 1, 0];
  close(limitCone(inside, axis, .8), inside.map((v) => v / Math.hypot(...inside)), 1e-9);
  const out = limitCone([1, 0, 0], axis, .5);
  assert.ok(Math.abs(Math.acos(out[1]) - .5) < 1e-9);
  assert.ok(Math.abs(Math.hypot(...out) - 1) < 1e-9);
  assert.ok(Number.isFinite(limitCone([0, -1, 0], axis, .5)[0]));
});

test('FABRIK can move a tip onto the previous joint of a straight chain',()=>{
  const pose=solveChain([[0,0,0],[1,0,0],[2,0,0]],[1,0,0]);
  close(pose.at(-1),[1,0,0],.001);
  assert.ok(pose.flat().every(Number.isFinite));
});

test('an exact folded IK limit cannot produce non-finite joint positions',()=>{
  const pose=solveTwoBone([0,0,0],[1,1],[.4,0,0],[0,1,0],{min:Math.PI,max:Math.PI});
  close(pose.tip,[0,0,0]);
  assert.ok(Math.abs(dist(pose.root,pose.mid)-1)<1e-6);
});

test('straight chains fold onto internal joints without stretching or singularities',()=>{
  const points=[0,1,2,3].map(y=>[0,y,0]);
  for(const y of [0,1,1.5,2,2.95]){
    const goal=[0,y,0];
    const solved=solveChain(points,goal);
    close(solved[0],points[0]);
    close(solved.at(-1),goal,2e-4);
    for(let i=1;i<solved.length;i++) assert.ok(Math.abs(dist(solved[i],solved[i-1])-1)<1e-6);
  }
});
test('a bent chain can reach the prior penultimate joint',()=>{
  const points=[[0,0,0],[0,1,0],[1,1,0],[2,1,0]];
  close(solveChain(points,points[2]).at(-1),points[2],2e-4);
});
