import test from 'node:test';
import assert from 'node:assert/strict';
import { FABRICS, clipping, createGarment, fabricSettings, fitGarment, maxStretch, selfCollisions, simulate } from '../app/src/main/assets/js/clothing.mjs';

function grid(n, size, y, x0 = 0) {
  const positions = [], indices = [], step = size / (n - 1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) positions.push(x0 + i * step - size / 2, y, j * step - size / 2);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i;
    indices.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
  }
  return { positions, indices };
}
const ball = [{ a: [0, 0, 0], b: [0, 0, 0], radius: .3 }];

test('fabrics are validated and overridable', () => {
  assert.equal(fabricSettings('silk').bend, FABRICS.silk.bend);
  assert.equal(fabricSettings('silk', { bend: .5 }).bend, .5);
  assert.throws(() => fabricSettings('tinfoil'), /Unknown fabric/);
  assert.throws(() => fabricSettings('silk', { shine: 1 }), /Unknown fabric setting/);
  assert.throws(() => fabricSettings('silk', { bend: 2 }), RangeError);
});

test('garments reject bad arrays and pins', () => {
  const g = grid(3, 1, 0);
  assert.throws(() => createGarment([0, 0], g.indices), TypeError);
  assert.throws(() => createGarment(g.positions, [0, 1, 99]), RangeError);
  assert.throws(() => createGarment(g.positions, g.indices, { pinned: [99] }), RangeError);
});

test('fitting pushes clipped vertices out and leaves clear and pinned ones alone', () => {
  const g = grid(5, .4, .1);
  const garment = createGarment(g.positions, g.indices, { pinned: [0] });
  const before = Float32Array.from(garment.positions);
  assert.ok(clipping(garment.positions, ball).length > 0);
  const moved = fitGarment(garment, ball, .005);
  assert.ok(moved > 0);
  assert.equal(clipping(garment.positions, ball).length, 0);
  assert.deepEqual([...garment.positions.slice(0, 3)], [...before.slice(0, 3)]);
  assert.equal(fitGarment(garment, ball, .005), 0, 'a second fit has nothing to move');
});

test('a sheet pinned on top of the body drapes around it without clipping', () => {
  const n = 14, g = grid(n, .9, .31);
  const garment = createGarment(g.positions, g.indices, { pinned: [6 * n + 6, 6 * n + 7, 7 * n + 6, 7 * n + 7], fabric: 'silk' });
  const result = simulate(garment, ball, { steps: 150 });
  assert.ok(result.finite);
  assert.equal(result.clipped, 0);
  const ys = [...garment.positions].filter((_, i) => i % 3 === 1);
  assert.ok(Math.min(...ys) < .2, 'the edges drape down the sides');
  assert.ok(Math.min(...ys) > -.6, 'the sheet is held up by its pins');
});

test('pinned edges hold and the cloth hangs from them', () => {
  const n = 10, g = grid(n, .8, 1);
  const pins = Array.from({ length: n }, (_, i) => i);
  const garment = createGarment(g.positions, g.indices, { pinned: pins, fabric: 'cotton' });
  const rest = Float32Array.from(garment.positions);
  const result = simulate(garment, [], { steps: 120 });
  assert.ok(result.finite);
  pins.forEach((i) => assert.deepEqual([...garment.positions.slice(i * 3, i * 3 + 3)], [...rest.slice(i * 3, i * 3 + 3)]));
  const lowest = Math.min(...[...garment.positions].filter((_, i) => i % 3 === 1));
  assert.ok(lowest < 1 - .3, 'the free rows hang down');
  assert.ok(maxStretch(garment, rest) < 1.6, 'the fabric does not tear apart');
});

test('stiffer fabric stretches less under the same load', () => {
  const stretch = (fabric) => {
    const n = 10, g = grid(n, .8, 1);
    const garment = createGarment(g.positions, g.indices, { pinned: [0, n - 1], fabric });
    const rest = Float32Array.from(garment.positions);
    simulate(garment, [], { steps: 100, iterations: 2 });
    return maxStretch(garment, rest);
  };
  assert.ok(stretch('leather') < stretch('silk'));
});

test('self-collision counts close non-neighbours and ignores connected vertices', () => {
  const two = grid(4, .3, 0), upper = grid(4, .3, .004);
  const idx = [...two.indices, ...upper.indices.map((i) => i + 16)];
  const pos = [...two.positions, ...upper.positions];
  assert.ok(selfCollisions(Float32Array.from(pos), idx, .01).length >= 16);
  assert.equal(selfCollisions(Float32Array.from(two.positions), two.indices, .5 / 3 * .2).length, 0);
});

test('a layer dropped onto another keeps a gap when self-collision is on', () => {
  const lower = grid(8, .4, 0), upper = grid(8, .4, .03);
  const garment = createGarment([...lower.positions, ...upper.positions], [...lower.indices, ...upper.indices.map((i) => i + 64)],
    { pinned: Array.from({ length: 64 }, (_, i) => i), fabric: 'cotton', overrides: { thickness: .012 } });
  const result = simulate(garment, [], { steps: 80 });
  assert.ok(result.finite);
  let minGap = Infinity;
  for (let i = 0; i < 64; i++) minGap = Math.min(minGap, garment.positions[(i + 64) * 3 + 1] - garment.positions[i * 3 + 1]);
  assert.ok(minGap > .005, `layers should not pass through each other, gap was ${minGap}`);
});

test('a vertex exactly on a capsule axis is pushed outward, not along the axis',()=>{
  const cap={a:[0,-1,0],b:[0,1,0],radius:.25};
  const garment=createGarment([0,0,0,.7,0,0,0,0,1],[0,1,2]);
  fitGarment(garment,[cap]);
  assert.deepEqual(clipping(garment.positions,[cap]),[]);
});

test('cloth self-collision separates coincident unconnected layers',()=>{
  const g=createGarment([0,0,0,1,0,0,0,0,1,0,0,0],[0,1,2],{pinned:[0,1,2]});
  simulate(g,[],{steps:1,iterations:1,gravity:0});
  assert.ok(Math.hypot(...g.positions.slice(9))>=g.fabric.thickness*1.9);
});

test('malformed garment indices and non-finite step settings are rejected',()=>{
  assert.throws(()=>createGarment([0,0,0,1,0,0,0,1,0],[-1,1,2]),/indices/);
  assert.throws(()=>simulate(createGarment([0,0,0,1,0,0,0,1,0],[0,1,2]),[],{dt:NaN}),/step/);
});
