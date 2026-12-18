import test from 'node:test';
import assert from 'node:assert/strict';
import { mirrorWeights, normalizeRows, paintWeights, poseReport, skinPositions, smoothWeights, toDense, toInfluences, vertexNeighbors } from '../app/src/main/assets/js/weights.mjs';
import { quaternionBetween } from '../app/src/main/assets/js/ik.mjs';

// A tube along x from 0 to 1 with a ring of 4 vertices at each of 11 stations. Bone 0 covers the left, bone 1 the right.
function tube() {
  const pos = [], idx = [], n = 11;
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) pos.push(i / 10, Math.cos(k * Math.PI / 2) * .05, Math.sin(k * Math.PI / 2) * .05);
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < 4; k++) {
    const a = i * 4 + k, b = i * 4 + (k + 1) % 4, c = a + 4, d = b + 4;
    idx.push(a, b, c, b, d, c);
  }
  return { positions: Float32Array.from(pos), indices: idx, count: n * 4 };
}
const hard = (count) => { const w = new Float32Array(count * 2); for (let v = 0; v < count; v++) w[v * 2 + (v < count / 2 ? 0 : 1)] = 1; return w; };
const sums = (w, B) => Array.from({ length: w.length / B }, (_, v) => w.slice(v * B, v * B + B).reduce((a, b) => a + b, 0));
const near1 = (w, B) => sums(w, B).every((s) => Math.abs(s - 1) < 1e-5);

test('dense and influence forms round-trip, keeping the strongest four', () => {
  const inf = [{ boneIndices: [2, 0, 1, 3], weights: [.5, .3, .1, .1] }];
  const dense = toDense(inf, 6);
  assert.ok(Math.abs(dense[2] - .5) < 1e-6);
  const back = toInfluences(dense, 6)[0];
  assert.deepEqual(back.boneIndices.slice(0, 2), [2, 0]);
  assert.ok(Math.abs(back.weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const six = new Float32Array([.3, .2, .2, .1, .1, .1]);
  assert.equal(toInfluences(six, 6)[0].boneIndices.length, 4);
});

test('painting raises the bone weight inside the brush and keeps every row normalized', () => {
  const { positions, count } = tube(), w = hard(count);
  const touched = paintWeights(w, 2, positions, 1, [.3, 0, 0], .2, .6, 'add');
  assert.ok(touched > 0 && near1(w, 2));
  const v = 3 * 4;
  assert.ok(w[v * 2 + 1] > 0 && w[v * 2] < 1);
  assert.equal(w[0 * 2 + 1], 0, 'far vertices are untouched');
});

test('subtract removes weight and replace moves toward the target', () => {
  const { positions, count } = tube(), w = new Float32Array(count * 2).fill(.5);
  paintWeights(w, 2, positions, 0, [.1, 0, 0], .15, 1, 'subtract');
  assert.ok(w[1 * 4 * 2] < .01 && near1(w, 2));
  const sole = hard(count);
  paintWeights(sole, 2, positions, 0, [.1, 0, 0], .15, 1, 'subtract');
  assert.ok(sole[1 * 4 * 2] < .3 && near1(sole), 'a sole influence transfers to another available bone');
  const r = hard(count);
  paintWeights(r, 2, positions, 1, [.2, 0, 0], .1, .5, 'replace');
  const got = r[2 * 4 * 2 + 1];
  assert.ok(got > .1 && got <= .5 + 1e-6 && near1(r, 2), `weight moved toward the target, got ${got}`);
});

test('painting rejects bad input and respects protected vertices', () => {
  const { positions, count } = tube(), w = hard(count);
  assert.throws(() => paintWeights(w, 2, positions, 5, [0, 0, 0], .1, .5), RangeError);
  assert.throws(() => paintWeights(w, 2, positions, 0, [0, 0, 0], 0, .5), RangeError);
  assert.throws(() => paintWeights(w, 2, positions, 0, [0, 0, 0], .1, 2), RangeError);
  assert.throws(() => paintWeights(w, 2, positions, 0, [0, 0, 0], .1, .5, 'blur'), RangeError);
  paintWeights(w, 2, positions, 1, [.3, 0, 0], .5, 1, 'add', { protect: () => true });
  assert.deepEqual([...w], [...hard(count)]);
});

test('normalizing fixes negative and zero rows', () => {
  const w = new Float32Array([-1, 0, 0, 0, 2, 2]);
  normalizeRows(w, 2);
  assert.deepEqual([...w.slice(0, 2)], [1, 0]);
  assert.deepEqual([...w.slice(2, 4)], [1, 0]);
  assert.deepEqual([...w.slice(4)], [.5, .5]);
});

test('smoothing softens the hard seam, stays normalized, and honours protection', () => {
  const { indices, count } = tube(), w = hard(count), nb = vertexNeighbors(indices, count);
  const seam = 5 * 4, before = w[seam * 2];
  smoothWeights(w, 2, nb, { iterations: 3, factor: .6 });
  assert.ok(near1(w, 2));
  assert.ok(w[seam * 2] < before && w[seam * 2] > 0);
  const p = hard(count);
  smoothWeights(p, 2, nb, { iterations: 3, protect: () => true });
  assert.deepEqual([...p], [...hard(count)]);
  assert.throws(() => smoothWeights(w, 2, nb, { factor: 2 }), RangeError);
});

test('mirroring copies one side onto the other with bones swapped', () => {
  const x = new Float32Array([.7, .3, 0, 1]);
  mirrorWeights(x, 2, [[0, 1]], [1, 0], 'left');
  assert.ok(Math.abs(x[2] - .3) < 1e-6 && Math.abs(x[3] - .7) < 1e-6);
  assert.throws(() => mirrorWeights(x, 2, [[0, 1]], [0]), RangeError);
});

test('skinning with no pose leaves the mesh alone and a bone rotation moves only its weighted vertices', () => {
  const { positions, count } = tube(), w = hard(count);
  assert.deepEqual([...skinPositions(positions, w, 2, {})], [...positions]);
  const q = quaternionBetween([1, 0, 0], [0, 1, 0]);
  const posed = skinPositions(positions, w, 2, { 1: { pivot: [.5, 0, 0], rotation: q } });
  assert.deepEqual([...posed.slice(0, 3)], [...positions.slice(0, 3)]);
  const last = (count - 1) * 3;
  assert.ok(posed[last + 1] > .3, 'the right end swings up');
});

test('a 90 degree bend with a hard seam tears, and smoothing the weights repairs it', () => {
  const { positions, indices, count } = tube(), q = quaternionBetween([1, 0, 0], [0, 1, 0]);
  const pose = { 1: { pivot: [.5, 0, 0], rotation: q } };
  const hardWeights = hard(count);
  const bad = poseReport(positions, indices, hardWeights, 2, pose);
  assert.ok(bad.issues.length > 0 || bad.worstStretch > 1.3, 'hard seam is flagged');
  const soft = hard(count);
  smoothWeights(soft, 2, vertexNeighbors(indices, count), { iterations: 8, factor: .9 });
  const good = poseReport(positions, indices, soft, 2, pose);
  assert.ok(good.worstStretch < bad.worstStretch, `smoothed ${good.worstStretch} vs hard ${bad.worstStretch}`);
});

test('unweighted vertices bind to the root rather than collapsing to zero on export', () => {
  assert.deepEqual(toInfluences(new Float32Array(2), 2), [{ boneIndices: [0,0,0,0], weights: [1,0,0,0] }]);
});

test('a centerline vertex can mirror its own sides without overwriting the source row', () => {
  const w = new Float32Array([.75,.25]);
  mirrorWeights(w,2,[[0,0]],[1,0]);
  assert.deepEqual([...w],[.25,.75]);
});

test('an invalid brush center cannot poison vertex weights', () => {
  const w = new Float32Array([.5,.5]);
  assert.throws(() => paintWeights(w,2,[0,0,0],0,[NaN,0,0],.2,.5), /center/);
  assert.deepEqual([...w],[.5,.5]);
});

test('removing a sole dense weight transfers it to another bone and counts only changed vertices',()=>{
  const pos=[0,0,0], two=new Float32Array([1,0]), one=new Float32Array([1]);
  assert.equal(paintWeights(two,2,pos,0,pos,1,1,'subtract'),1);
  assert.deepEqual([...two],[0,1]);
  assert.equal(paintWeights(two,2,pos,0,pos,1,1,'subtract'),0);
  assert.equal(paintWeights(one,1,pos,0,pos,1,1,'subtract'),0);
  assert.deepEqual([...one],[1]);
});

test('a malformed root cannot drop the only influence on subtraction',()=>{
  const w=Float32Array.of(1,0);
  assert.equal(paintWeights(w,2,[0,0,0],0,[0,0,0],1,1,'subtract',{root:.5}),1);
  assert.deepEqual([...w],[0,1]);
});
test('invalid smoothing settings leave the weights intact',()=>{
  const w=Float32Array.of(1,0,0,1);
  const neighbors=[new Set([1]),new Set([0])];
  for(const options of [{factor:NaN},{iterations:1.5},{iterations:-1}]){
    assert.throws(()=>smoothWeights(w,2,neighbors,options),RangeError);
    assert.deepEqual([...w],[1,0,0,1]);
  }
});
