import test from 'node:test';
import assert from 'node:assert/strict';
import { CapsuleGeometry } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { createTear, TEAR_FABRICS } from '../app/src/main/assets/js/tear-sim.mjs';

const g = new CapsuleGeometry(0.15, 0.6, 12, 32).translate(0, 0.5, 0);
const parts = [{ positions: Float32Array.from(g.getAttribute('position').array), indices: Uint32Array.from(g.index.array), selected: true }];
const run = (t, frames) => { for (let i = 0; i < frames; i++) t.step(1 / 60); };
const pull = (t, by, frames = 60, from = [0, 0.5, 0.16]) => { const p = t.nearest(from).point; assert.ok(t.grab(1, p)); t.drag(1, p.map((x, k) => x + by[k])); run(t, frames); };

test('every fabric rests on the body without ripping or slipping', () => {
  for (const fabric of Object.keys(TEAR_FABRICS)) {
    const t = createTear(parts, { fabric }), before = t.surface().positions.slice();
    run(t, 90);
    const { positions } = t.surface();
    let move = 0;
    for (let i = 0; i < 3 * t.info().points; i++) move = Math.max(move, Math.abs(positions[i] - before[i]));
    assert.equal(t.info().torn, 0, fabric);
    assert.ok(move < 0.06, `${fabric} moved ${move}`);
  }
});

test('a small pull stretches and springs back, a long pull rips', () => {
  const soft = createTear(parts, { fabric: 'tights' });
  pull(soft, [0, 0, 0.05]);
  assert.equal(soft.info().torn, 0);
  assert.ok(soft.nearest([0, 0.5, 0.25]).point[2] > 0.18, 'the fabric follows the finger');
  soft.release(1); run(soft, 60);
  assert.ok(soft.nearest([0, 0.5, 0.25]).point[2] < 0.18, 'and springs back');
  for (const fabric of Object.keys(TEAR_FABRICS)) {
    const t = createTear(parts, { fabric });
    pull(t, [0.2, 0, 0.9], 90); t.release(1); run(t, 60);
    const { torn, left } = t.info();
    assert.ok(torn > 0, `${fabric} rips`); assert.ok(left > 30, `${fabric} keeps ${left}%`);
  }
});

test('tights leave threads, cuts and holes work, and the kept part has no spare points', () => {
  const t = createTear(parts, { fabric: 'tights' });
  assert.ok(t.cut([0, 0.5, 0.163], 0.05) > 0); run(t, 60);
  pull(t, [0.3, 0, 0.6], 60, [0.05, 0.6, 0.16]); t.release(1); run(t, 30);
  assert.ok(t.info().threads > 0);
  const { positions, indices } = t.final(), used = new Set(indices);
  assert.equal(used.size, positions.length / 3); assert.ok(positions.every(Number.isFinite));
});

test('a curtain hangs from its top edge', () => {
  const t = createTear(parts, { fabric: 'cotton', shape: 'curtain', size: 1 }); run(t, 120);
  const p = t.surface().positions;
  let top = -1, low = 9; for (let i = 0; i < t.info().points; i++) { top = Math.max(top, p[3 * i + 1]); low = Math.min(low, p[3 * i + 1]); }
  assert.ok(Math.abs(top - 1.03) < 0.01 && low < 0.15, `${top} ${low}`); assert.equal(t.info().torn, 0);
  assert.throws(() => createTear([{ ...parts[0], selected: false }], { what: 'selected' }), /Select a part/);
});
