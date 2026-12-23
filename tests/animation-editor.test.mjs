import test from 'node:test';
import assert from 'node:assert/strict';
import { EASES, bezierEase, blendPoses, checkSequence, createClip, createEditableTrack, evaluateSequence, removeKeyframe, sampleClip, sampleEditable, sequenceDuration, setKeyCurve, setKeyframe, stripLength } from '../app/src/main/assets/js/animation-editor.mjs';

const kf = (time, x, extra = {}) => ({ time, transform: { position: [x, 0, 0], ...extra } });
const x = (pose, id) => pose[id].position[0];
const slide = (id, from, to, d = 1) => createEditableTrack(id, [kf(0, from), kf(d, to)]);
const clipOf = (name, id, from, to, d = 1) => createClip(name, [slide(id, from, to, d)]);

test('Bézier ease is monotonic, hits both ends, and linear handles give a straight line', () => {
  assert.equal(bezierEase(.42, 0, .58, 1, 0), 0);
  assert.equal(bezierEase(.42, 0, .58, 1, 1), 1);
  let last = -1;
  for (let i = 0; i <= 20; i++) { const v = bezierEase(.42, 0, .58, 1, i / 20); assert.ok(v >= last); last = v; }
  assert.ok(Math.abs(bezierEase(0, 0, 1, 1, .3) - .3) < 1e-3);
  assert.ok(bezierEase(.42, 0, .58, 1, .25) < .25, 'ease in starts slowly');
});

test('default keys sample linearly and eased keys sample on the curve', () => {
  const lin = slide('a', 0, 10);
  assert.ok(Math.abs(sampleEditable(lin, .25).position[0] - 2.5) < 1e-9);
  const eased = setKeyCurve(lin, 0, 'easeIn');
  assert.ok(sampleEditable(eased, .25).position[0] < 2.5);
  assert.ok(Math.abs(sampleEditable(eased, 1).position[0] - 10) < 1e-9);
  assert.equal(sampleEditable(createEditableTrack('e'), 1), null);
});

test('hold keeps the left value until the next key', () => {
  const held = setKeyCurve(slide('a', 0, 10), 0, 'hold');
  const out = { ...held, curves: { ...held.curves, '1': EASES.hold } };
  assert.equal(sampleEditable(out, .9).position[0], 0);
  assert.equal(sampleEditable(out, 1).position[0], 10);
});

test('curve edits validate handles and keys, and removing a key drops its curve', () => {
  const t = slide('a', 0, 10);
  assert.throws(() => setKeyCurve(t, 5, 'easeIn'), /No keyframe/);
  assert.throws(() => setKeyCurve(t, 0, 'bouncy'), /Unknown ease/);
  assert.throws(() => setKeyCurve(t, 0, { out: [2, 0] }), RangeError);
  const partial = setKeyCurve(setKeyCurve(t, 0, 'easeInOut'), 0, { out: [.1, 0] });
  assert.deepEqual(partial.curves['0'].out, [.1, 0]);
  assert.deepEqual(partial.curves['0'].in, EASES.easeInOut.in);
  const gone = removeKeyframe(partial, 0);
  assert.equal(gone.track.keyframes.length, 1);
  assert.equal(gone.curves['0'], undefined);
  assert.throws(() => removeKeyframe(gone, 0), /No keyframe/);
  const withEase = setKeyframe(t, kf(.5, 4), 'easeOut');
  assert.equal(withEase.track.keyframes.length, 3);
  assert.ok(withEase.curves['0.5']);
});

test('clips sample every track and reject duplicate targets', () => {
  const clip = createClip('walk', [slide('a', 0, 10, 2), slide('b', 5, 5, 1)]);
  assert.equal(clip.duration, 2);
  const pose = sampleClip(clip, 1);
  assert.ok(Math.abs(x(pose, 'a') - 5) < 1e-9 && x(pose, 'b') === 5);
  assert.throws(() => createClip('bad', [slide('a', 0, 1), slide('a', 0, 1)]), /same object/);
  assert.throws(() => createClip('', []), TypeError);
});

test('blending mixes shared objects, keeps unshared ones, and can be masked', () => {
  const a = { hip: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, arm: { position: [1, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } };
  const b = { hip: { position: [10, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, arm: { position: [11, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, leg: a.hip };
  const half = blendPoses(a, b, .5);
  assert.equal(x(half, 'hip'), 5);
  assert.ok(half.leg);
  const masked = blendPoses(a, b, 1, ['hip']);
  assert.equal(x(masked, 'hip'), 10);
  assert.equal(x(masked, 'arm'), 1);
  assert.throws(() => blendPoses(a, b, NaN), TypeError);
});

test('rotation blends along the shortest arc', () => {
  const r = (q) => ({ position: [0, 0, 0], quaternion: q, scale: [1, 1, 1] });
  const s = Math.SQRT1_2;
  const mid = blendPoses({ a: r([0, 0, 0, 1]) }, { a: r([0, 0, s, s]) }, .5).a.quaternion;
  assert.ok(Math.abs(Math.hypot(...mid) - 1) < 1e-9);
  assert.ok(Math.abs(mid[2] - Math.sin(Math.PI / 8)) < 1e-6);
});

test('a strip plays at its start time, scales with speed, and loops', () => {
  const walk = clipOf('walk', 'a', 0, 10, 1);
  const strips = [{ clip: walk, start: 2, speed: 2, repeat: 2 }];
  assert.equal(stripLength(strips[0]), 1);
  assert.deepEqual(evaluateSequence(strips, 1), {});
  assert.ok(Math.abs(x(evaluateSequence(strips, 2.25), 'a') - 5) < 1e-9, 'half speed in: t=.25*2=.5');
  assert.ok(Math.abs(x(evaluateSequence(strips, 2.75), 'a') - 5) < 1e-9, 'second loop');
  assert.equal(x(evaluateSequence(strips, 3), 'a'), 10);
  assert.deepEqual(evaluateSequence(strips, 3.5), {});
  assert.equal(sequenceDuration(strips), 3);
});

test('overlapping strips crossfade by their blend envelopes', () => {
  const a = clipOf('idle', 'a', 0, 0, 4), b = clipOf('run', 'a', 10, 10, 4);
  const strips = [{ clip: a, start: 0, blendOut: 2 }, { clip: b, start: 2, blendIn: 2 }];
  assert.equal(x(evaluateSequence(strips, 1), 'a'), 0);
  assert.ok(Math.abs(x(evaluateSequence(strips, 3), 'a') - 5) < 1e-9, 'halfway through the overlap is an even mix of 0 and 10');
  assert.equal(x(evaluateSequence(strips, 5), 'a'), 10);
});

test('a lone fading strip blends from the rest pose', () => {
  const rest = { a: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } };
  const strips = [{ clip: clipOf('run', 'a', 10, 10, 2), start: 0, blendIn: 2 }];
  assert.ok(Math.abs(x(evaluateSequence(strips, 1, rest), 'a') - 5) < 1e-9);
});

test('strip weight and mask limit the effect', () => {
  const rest = { a: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, b: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } };
  const clip = createClip('both', [slide('a', 10, 10), slide('b', 10, 10)]);
  const pose = evaluateSequence([{ clip, start: 0, weight: .5, mask: ['a'] }], .5, rest);
  assert.equal(x(pose, 'a'), 5);
  assert.equal(x(pose, 'b'), 0);
});

test('sequence validation reports every kind of mistake and blocks evaluation', () => {
  const clip = clipOf('c', 'a', 0, 1);
  const issues = checkSequence([{ clip, start: -1 }, { clip, start: 0, speed: 0 }, { clip, start: 0, repeat: 0 }, { clip, start: 0, blendIn: .8, blendOut: .8 }, { clip, start: 0, weight: 2 }, { clip: createClip('empty', []), start: 0 }]);
  assert.equal(issues.length, 6);
  assert.throws(() => evaluateSequence([{ clip, start: -1 }], 0), RangeError);
  assert.deepEqual(checkSequence([{ clip, start: 0 }]), []);
});

test('a held segment snaps to the next key at its exact time even inside a track', () => {
  let held = createEditableTrack('a', [kf(0, 0), kf(1, 10), kf(2, 20)]);
  held = setKeyCurve(setKeyCurve(held, 0, 'hold'), 1, 'hold');
  assert.equal(sampleEditable(held, .999).position[0], 0);
  assert.equal(sampleEditable(held, 1).position[0], 10);
});

test('a fractional repeat ends at the matching part of the clip', () => {
  const strip = { clip: clipOf('walk', 'a', 0, 10), start: 0, repeat: 1.5 };
  assert.ok(Math.abs(x(evaluateSequence([strip], 1.5), 'a') - 5) < 1e-8);
  assert.equal(x(evaluateSequence([{...strip,repeat:2}], 2), 'a'), 10);
});

test('zero-weight or fully faded-out strips never invent an unkeyed pose', () => {
  const clip = clipOf('walk', 'a', 0, 10);
  assert.deepEqual(evaluateSequence([{ clip, start: 0, weight: 0 }], .5), {});
  assert.deepEqual(evaluateSequence([{ clip, start: 0, blendOut: .4 }], 1), {});
});

test('invalid strip timings and non-finite playheads are rejected', () => {
  const strip = { clip: clipOf('walk', 'a', 0, 10), start: 0 };
  for (const change of [{ speed: Infinity }, { repeat: Infinity }, { blendIn: -.1 }, { weight: NaN }, { start: Infinity }]) {
    assert.ok(checkSequence([{...strip,...change}]).length > 0, JSON.stringify(change));
  }
  assert.throws(() => evaluateSequence([strip], NaN), /finite/);
});
