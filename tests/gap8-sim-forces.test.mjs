import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, FIXED_STEP } from '../app/src/main/assets/js/vfx-sim.mjs';
import { curlNoise } from '../app/src/main/assets/js/vfx-sim-forces.mjs';

const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not within ${e} of ${b}`);
// One particle at `at` with velocity `speed` along +X, moved by `forces` for `ticks`.
const fly = (forces, { at = [0, 0, 0], speed = 0, ticks = 60, emitter = {}, asset = {} } = {}) => {
  const s = createSimulation({ duration: 100, ...asset, emitters: [{ id: 'a', max: 1, shape: { type: 'point', angle: 0, direction: [1, 0, 0] },
    spawn: { rate: 0, bursts: [{ time: 0, count: 1 }] }, init: { lifetime: [100, 100], speed: [speed, speed] }, transform: { position: at }, forces, ...emitter }] });
  for (let i = 0; i < ticks; i++) s.step(FIXED_STEP);
  const p = s.emitters[0].pool;
  return { x: [...p.position], v: [...p.velocity], s };
};

test('gravity matches free fall and defaults to earth', () => {
  const g = fly([{ type: 'gravity', vector: [0, -10, 0] }]);
  near(g.v[1], -10); near(g.x[1], -5, .1);
  near(fly([{ type: 'gravity' }]).v[1], -9.81);
});
test('drag decays speed exponentially and never speeds up', () => {
  near(fly([{ type: 'drag', strength: 2 }], { speed: 10 }).v[0], 10 * Math.exp(-2), 1e-2);
  near(fly([{ type: 'drag', strength: -5 }], { speed: 10 }).v[0], 10);
});
test('wind carries particles up to wind speed, stable at any strength', () => {
  near(fly([{ type: 'wind', vector: [0, 0, 3], strength: 1000 }]).v[2], 3);
  near(fly([{ type: 'wind', vector: [0, 0, 3], strength: 1 }]).v[2], 3 * (1 - Math.exp(-1)), 1e-2);
});
test('attraction pulls in, a negative strength pushes out, and radius limits it', () => {
  assert.ok(fly([{ type: 'attract', strength: 2 }], { at: [2, 0, 0], ticks: 10 }).v[0] < 0);
  assert.ok(fly([{ type: 'attract', strength: -2 }], { at: [2, 0, 0], ticks: 10 }).v[0] > 0);
  assert.deepEqual(fly([{ type: 'attract', strength: 2, radius: 1 }], { at: [2, 0, 0] }).v, [0, 0, 0]);
  assert.ok(fly([{ type: 'attract' }]).x.every(Number.isFinite));
});
test('vortex turns particles counter-clockwise about its axis', () => {
  const v = fly([{ type: 'vortex', vector: [0, 1, 0], strength: 5 }], { at: [1, 0, 0], ticks: 1 }).v;
  near(v[0], 0); near(v[1], 0); near(v[2], -5 * .8 / 60, 1e-4);
  assert.deepEqual(fly([{ type: 'vortex' }]).v, [0, 0, 0]);
});
test('noise and turbulence are smooth, bounded and repeatable', () => {
  for (const type of ['noise', 'turbulence']) {
    const a = fly([{ type, strength: 3 }], { at: [.3, .4, .5] }), b = fly([{ type, strength: 3 }], { at: [.3, .4, .5] });
    assert.deepEqual(a.v, b.v);
    assert.ok(Math.hypot(...a.v) > .01 && Math.hypot(...a.v) < 20);
    const c = fly([{ type, strength: 3 }], { at: [.3, .4, .5], ticks: 1 }).v, d = fly([{ type, strength: 3 }], { at: [.3001, .4, .5], ticks: 1 }).v;
    c.forEach((x, k) => near(x, d[k], 1e-3));
  }
});
test('turbulence is divergence free', () => {
  const h = 1e-4, out = [0, 0, 0], at = (p, k) => { curlNoise(p[0], p[1], p[2], 5, out); return out[k]; };
  for (const p of [[.3, .7, .2], [-4.6, 2.2, 9.1], [12.5, -3.3, .9]]) {
    let div = 0;
    for (let k = 0; k < 3; k++) { const a = [...p], b = [...p]; a[k] += h; b[k] -= h; div += (at(a, k) - at(b, k)) / (2 * h); }
    near(div, 0, 1e-3);
  }
});
test('vector field interpolates between cells and stops at its edge', () => {
  // two cells along X spanning -1..1: +Y push grows from 0 to 6
  const f = [{ type: 'field', dims: [2, 1, 1], data: [0, 0, 0, 0, 6, 0], radius: 1 }];
  const push = x => fly(f, { at: [x, 0, 0], ticks: 1 }).v[1] * 60;
  near(push(-1), 0); near(push(0), 3); near(push(1), 6); near(push(1.5), 0);
  assert.throws(() => fly([{ type: 'field', dims: [2, 2, 2], data: [1, 2, 3] }]), /field/);
  assert.throws(() => fly([{ type: 'field', dims: [1.5, 2, 1], data: Array(9).fill(0) }]), /field/);
});
test('force positions follow a local emitter and the effect root', () => {
  const pull = [{ type: 'attract', position: [0, 1, 0], strength: 1 }];
  assert.ok(fly(pull, { at: [50, 0, 0], ticks: 5, emitter: { space: 'local' } }).v[1] > 0);
  assert.deepEqual(fly(pull, { at: [50, 0, 0], ticks: 5 }).v, [0, 0, 0]);
  const s = createSimulation({ emitters: [{ id: 'a', max: 1, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }] }, init: { speed: [0, 0] }, forces: pull }] });
  s.setTransform([50, 0, 0]);
  s.step(FIXED_STEP);
  assert.ok(s.emitters[0].pool.velocity[1] > 0);
});
