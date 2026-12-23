import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmitter, createPool, rng } from '../app/src/main/assets/js/vfx-contract.mjs';
import { interact, FULL_RATE, MAX_CHECKS } from '../app/src/main/assets/js/vfx-collide.mjs';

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
  const p = make(Array(25000).fill([1, 1, 1])), d = def({ separation: 5, neighbours: 32 });
  for (let step = 0; step < 4; step++) { // above FULL_RATE particles take turns; four steps cover everyone once
    const checks = interact(p, d, 1 / 60);
    assert.ok(checks > 0 && checks <= 25000 * 33 / 4, `${checks} checks`);
    for (let i = 0; i < 25000; i++) p.age[i] += 1 / 60;
  }
  assert.ok(p.velocity.every(Number.isFinite));
  const mean = [0, 0, 0]; let moved = 0;
  for (let i = 0; i < 25000; i++) { const v = [...p.velocity.slice(i * 3, i * 3 + 3)]; if (Math.hypot(...v) > .01) moved++; v.forEach((x, k) => { mean[k] += x / 25000; }); }
  assert.equal(moved, 25000);
  assert.ok(Math.hypot(...mean) < .005);
});
test('taking turns gives the same total push as updating every step', () => {
  const r = rng(9), n = FULL_RATE * 2, pts = Array.from({ length: n }, () => [0, 1, 2].map(() => r() * 25));
  const all = make(pts), half = createPool(n / 2), rest = createPool(n / 2), d = def({ separation: 1, neighbours: 32 });
  for (let step = 0; step < 2; step++) { interact(all, d, 1 / 60); for (let i = 0; i < n; i++) all.age[i] += 1 / 60; }
  // The same crowd as two emitters that feel each other: both stay at the full rate.
  pts.forEach((q, i) => { const p = i < n / 2 ? half : rest, k = p.spawn(); p.position.set(q, k * 3); });
  for (let step = 0; step < 2; step++) { interact(half, d, 1 / 60, [rest]); interact(rest, d, 1 / 60, [half]); }
  for (let k = 0; k < n * 3; k++) assert.ok(Math.abs(all.velocity[k] - (k < n * 1.5 ? half.velocity[k] : rest.velocity[k - n * 1.5])) < 1e-5);
});
test('emitters push each other, one way or both ways, and other pools are only read', () => {
  const a = make([[0, 0, 0]]), b = make([[.4, 0, 0]]), d = def({ separation: 10 });
  interact(a, d, .1, [b]);
  assert.ok(a.velocity[0] < -.1);
  assert.deepEqual([...b.velocity], [0, 0, 0]);
  interact(b, d, .1, [a]);
  assert.ok(Math.abs(a.velocity[0] + b.velocity[0]) < 1e-6);
  assert.deepEqual([...a.position, ...b.position], [0, 0, 0, Math.fround(.4), 0, 0]);
  assert.equal(interact(createPool(4), d, .1, [a]), 0);
});
test('two emitters on one spot separate, and a dense neighbour emitter cannot make the work quadratic', () => {
  const a = make([[0, 0, 0]]), b = make([[0, 0, 0]]), other = { ...def({ separation: 10 }), id: 'f' };
  interact(a, def({ separation: 10 }), .1, [b]); interact(b, other, .1, [a]);
  assert.notDeepEqual(a.velocity, b.velocity);
  const crowd = make(Array(25000).fill([1.9, .01, .01])), few = make(Array(1000).fill([.01, .01, .01]));
  assert.ok(interact(few, def({ separation: 1, neighbours: 32 }), 1 / 60, [crowd]) <= 1000 * MAX_CHECKS);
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

test('coincident bursts reuse each expensive direction calculation without changing velocities', () => {
  const p = make(Array(25000).fill([1, 1, 1])), d = def({ separation: 5, neighbours: 32 });
  const dt = 1 / 60, stride = Math.ceil(p.count / FULL_RATE), seen = Math.cos;
  const expected = new Float32Array(p.velocity.length);
  let phase = 0; for (const c of d.id) phase = (phase * 31 + c.charCodeAt(0)) % 997;
  for (let i = 0; i < p.count; i++) {
    if ((Math.round(p.age[i] / dt) + p.id[i]) % stride) continue;
    const h = 1 - 2 * (i + .5) / p.count, r = Math.sqrt(1 - h * h), g = i * 2.399963229728653 + phase;
    const dir = [r * Math.cos(g) * 5, h * 5, r * Math.sin(g) * 5];
    for (let a = 0; a < 3; a++) {
      let sum = 0; for (let j = 0; j < 32; j++) sum += dir[a];
      expected[i * 3 + a] = sum * (dt * stride / 32);
    }
  }
  let calls = 0, checks;
  Math.cos = x => { calls++; return seen(x); };
  try { checks = interact(p, d, dt); } finally { Math.cos = seen; }
  assert.equal(checks, 206250);
  assert.deepEqual(p.velocity, expected);
  assert.ok(calls <= 6250, `${calls} cosine evaluations`);
});
