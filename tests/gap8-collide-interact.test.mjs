import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmitter, createPool, rng } from '../app/src/main/assets/js/vfx-contract.mjs';
import { interact, MAX_CHECKS } from '../app/src/main/assets/js/vfx-collide.mjs';

const def = i => normalizeEmitter({ id: 'e', interaction: { enabled: true, radius: 1, ...i } });
const make = points => { const p = createPool(points.length); points.forEach((q, i) => { p.spawn(); p.position.set(q, i * 3); p.id[i] = i + 1; }); return p; };

test('separation pushes a pair apart and attraction pulls it together, only inside the radius', () => {
  for (const [settings, sign] of [[{ separation: 10 }, -1], [{ attraction: 10 }, 1]]) {
    const p = make([[-.2, 0, 0], [.2, 0, 0], [5, 0, 0]]);
    interact(p, def(settings), .1);
    assert.ok(p.velocity[0] * sign > .1);
    assert.ok(Math.abs(p.velocity[0] + p.velocity[3]) < 1e-6);
    assert.deepEqual([...p.velocity.slice(6)], [0, 0, 0]);
  }
});
test('neighbours are found across cell borders and negative coordinates', () => {
  const r = rng(5), pts = Array.from({ length: 300 }, () => [0, 1, 2].map(() => r() * 8 - 4)), p = make(pts);
  interact(p, def({ separation: 1, neighbours: 32 }), 1);
  for (let i = 0; i < 300; i++) {
    // Brute force reference: mean of (1 - d) along the outward direction.
    const a = [0, 0, 0]; let n = 0;
    for (let j = 0; j < 300; j++) if (j !== i) {
      const d = Math.hypot(...pts[i].map((x, k) => x - pts[j][k]));
      if (d < 1) { n++; pts[i].forEach((x, k) => { a[k] += (x - pts[j][k]) / d * (1 - d); }); }
    }
    assert.ok(n <= 32);
    a.forEach((x, k) => assert.ok(Math.abs(p.velocity[i * 3 + k] - (n ? x / n : 0)) < 1e-4));
  }
});
test('25 000 coincident particles stay linear, finite and spread out', () => {
  const p = make(Array(25000).fill([1, 1, 1])), checks = interact(p, def({ separation: 5, neighbours: 32 }), 1 / 60);
  assert.ok(checks <= 25000 * 33, `${checks} checks`);
  assert.ok(p.velocity.every(Number.isFinite));
  const mean = [0, 0, 0]; let moved = 0;
  for (let i = 0; i < 25000; i++) { const v = [...p.velocity.slice(i * 3, i * 3 + 3)]; if (Math.hypot(...v) > .01) moved++; v.forEach((x, k) => { mean[k] += x / 25000; }); }
  assert.equal(moved, 25000);
  assert.ok(Math.hypot(...mean) < .005);
});
test('a crowd just outside the radius cannot make the work quadratic', () => {
  // Two tight piles in neighbouring cells, further apart than the radius: every candidate across is a miss.
  const p = make(Array.from({ length: 8000 }, (_, i) => (i % 2 ? [.01, .01, .01] : [1.9, .01, .01])));
  assert.ok(interact(p, def({ separation: 1, neighbours: 32 }), 1 / 60) <= 8000 * MAX_CHECKS);
  // Inside one cell as well: opposite corners of a cell are further apart than the radius.
  const q = make(Array.from({ length: 8000 }, (_, i) => (i ? [.99, .99, .99] : [.01, .01, .01])));
  assert.ok(interact(q, def({ separation: 1 }), 1 / 60) <= 8000 * MAX_CHECKS);
});
test('acceleration is bounded and results repeat exactly', () => {
  const pts = Array.from({ length: 2000 }, (_, i) => [(i % 13) * .05, (i % 7) * .05, 0]), a = make(pts), b = make(pts);
  interact(a, def({ separation: 100, attraction: 100 }), .1); interact(b, def({ separation: 100, attraction: 100 }), .1);
  assert.deepEqual(a.velocity, b.velocity);
  for (let i = 0; i < 2000; i++) assert.ok(Math.hypot(...a.velocity.slice(i * 3, i * 3 + 3)) <= 10.001);
  assert.deepEqual([...a.position], pts.flat().map(Math.fround));
});
test('disabled, strengthless, tiny and broken pools are safe', () => {
  const p = make([[0, 0, 0], [.1, 0, 0]]);
  assert.equal(interact(p, normalizeEmitter({ id: 'e', interaction: { separation: 5 } }), .1), 0);
  assert.equal(interact(p, def({}), .1), 0);
  assert.equal(interact(make([[0, 0, 0]]), def({ separation: 1 }), .1), 0);
  const bad = make([[NaN, 0, 0], [1e30, 0, 0], [0, 0, 0], [.1, 0, 0]]);
  interact(bad, def({ separation: 1 }), .1);
  assert.ok(bad.velocity.every(Number.isFinite));
});
