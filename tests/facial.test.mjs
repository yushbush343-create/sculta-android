import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFaceFeatures, asymmetry, checkFaceLoops, expressionDrift, FEATURES, localScale, rebaseMorph } from '../app/src/main/assets/js/facial.mjs';

const marks = { eye: [.3, 1, .8], brow: [.3, 1.2, .8], nose: [0, .7, 1], mouth: [0, .4, .85], cheek: [.5, .6, .6], jaw: [.6, .2, .3], chin: [0, .05, .8] };

// Four mirrored pairs around the eyes, nose and mouth.
const pts = [[.3, 1, .8], [-.3, 1, .8], [.45, 1.05, .8], [-.45, 1.05, .8], [.1, .7, 1], [-.1, .7, 1], [.2, .4, .85], [-.2, .4, .85]];
const flat = () => Float32Array.from(pts.flat());
const pairs = [[0, 1], [2, 3], [4, 5], [6, 7]];

test('features keep a symmetric face symmetric', () => {
  const out = applyFaceFeatures(flat(), marks, { eyeSpacing: .8, noseWidth: -.6, mouthWidth: .7, eyeSize: .5, lipFullness: 1 }, 1);
  assert.ok(asymmetry(out, pairs) < 1e-5);
});

test('eye spacing moves the eyes apart and a negative value brings them together', () => {
  const wide = applyFaceFeatures(flat(), marks, { eyeSpacing: 1 }, 1);
  const narrow = applyFaceFeatures(flat(), marks, { eyeSpacing: -1 }, 1);
  assert.ok(wide[0] > .3 && wide[3] < -.3);
  assert.ok(narrow[0] < .3 && narrow[3] > -.3);
});

test('vertices far from the feature are untouched', () => {
  const out = applyFaceFeatures(flat(), marks, { chinLength: 1 }, 1);
  assert.ok(Math.abs(out[0] - .3) < 1e-6 && Math.abs(out[1] - 1) < 1e-6);
});

test('protected vertices are not moved', () => {
  const out = applyFaceFeatures(flat(), marks, { eyeSpacing: 1 }, 1, (i) => i === 0);
  assert.ok(Math.abs(out[0] - .3) < 1e-6);
  assert.ok(out[3] < -.3);
});

test('invalid settings and landmarks are rejected', () => {
  assert.throws(() => applyFaceFeatures(flat(), marks, { bigEars: .5 }, 1), /Unknown face feature/);
  assert.throws(() => applyFaceFeatures(flat(), marks, { eyeSize: 2 }, 1), RangeError);
  assert.throws(() => applyFaceFeatures(flat(), { ...marks, eye: null }, {}, 1), TypeError);
  assert.throws(() => applyFaceFeatures(flat(), marks, {}, 0), RangeError);
});

test('every feature moves something near its landmark', () => {
  for (const name of Object.keys(FEATURES)) {
    const f = FEATURES[name], c = marks[f.landmark];
    const probe = Float32Array.from([c[0] + .02, c[1] + .02, c[2] + .02]);
    const out = applyFaceFeatures(probe, marks, { [name]: 1 }, 1);
    assert.ok(out.some((v, i) => v !== probe[i]), name);
  }
});

test('a blink morph still closes the eye after the eyes are enlarged once it is rebased', () => {
  // upper lid, lower lid, eye centre
  const before = Float32Array.from([.3, 1.1, .8, .3, .9, .8, .3, 1, .8]);
  const tri = [0, 1, 2];
  const blink = Float32Array.from([0, -.2, 0, 0, 0, 0, 0, 0, 0]);
  const after = applyFaceFeatures(before, marks, { eyeSize: 1 }, 1);
  const naive = Math.abs((after[1] + blink[1]) - after[4]);
  const scales = localScale(tri, before, after);
  const rebased = rebaseMorph(blink, scales);
  const fixed = Math.abs((after[1] + rebased[1]) - after[4]);
  assert.ok(after[1] - after[4] > .2, 'lids moved apart');
  assert.ok(fixed < naive, `rebased gap ${fixed} should beat naive ${naive}`);
  assert.ok(Math.abs(expressionDrift(blink, rebased)) > 0);
});

test('local scale of an unchanged mesh is one', () => {
  const scales = localScale([0, 1, 2], flat(), flat());
  assert.deepEqual([...scales.slice(0, 3)], [1, 1, 1]);
});

test('rebasing requires matching counts', () => {
  assert.throws(() => rebaseMorph(new Float32Array(6), new Float32Array(3)), RangeError);
});

test('loop check accepts an even ring and flags short, repeated and uneven rings', () => {
  const ring = Array.from({ length: 10 }, (_, i) => [Math.cos(i * .628), Math.sin(i * .628), 0]).flat();
  const p = Float32Array.from(ring);
  const ids = [...Array(10).keys()];
  assert.deepEqual(checkFaceLoops(p, { eyelid: ids }), []);
  assert.match(checkFaceLoops(p, { lip: [0, 1, 2] })[0], /at least 8/);
  assert.match(checkFaceLoops(p, { lip: [0, 0, 1, 2, 3, 4, 5, 6] })[0], /repeats/);
  const bad = Float32Array.from(p); bad[3] = bad[0] + .001; bad[4] = bad[1];
  assert.match(checkFaceLoops(bad, { eyelid: ids })[0], /uneven/);
});

test('eye and lip rings cannot contain missing or co-located vertices', () => {
  const positions=Array.from({length:8},(_,i)=>[Math.cos(i*Math.PI/4),0,Math.sin(i*Math.PI/4)]).flat();
  assert.ok(checkFaceLoops(positions,{eye:[0,1,2,3,4,5,6,8]}).length);
  assert.ok(checkFaceLoops(new Float32Array(24),{lip:[0,1,2,3,4,5,6,7]}).length);
});

test('narrowing nose and mouth does not push near-center vertices across the centerline',()=>{
  const marks={
    eye:[.15,.55,.3],brow:[.15,.66,.3],nose:[0,.4,.3],mouth:[0,.22,.3],
    cheek:[.2,.36,.25],jaw:[.2,.1,.2],chin:[0,0,.3]
  };
  const raw=new Float32Array([-.003,.4,.3,0,.4,.3,.003,.4,.3,-.003,.22,.3,0,.22,.3,.003,.22,.3]);
  for(const feature of ['noseWidth','mouthWidth']){
    const result=applyFaceFeatures(raw,marks,{[feature]:-1},1);
    for(const offset of [0,9]){
      assert.ok(result[offset]<0&&result[offset+6]>0,feature);
      assert.equal(result[offset+3],0);
    }
  }
});
