// Run after preparing the app's vendored Three.js. No renderer or mixer involved.
import assert from 'node:assert/strict';
import { compileAnimationTrack, createAnimationTrack, sampleAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import { InterpolateDiscrete, REVISION, QuaternionKeyframeTrack, VectorKeyframeTrack } from '../app/src/main/assets/vendor/three/build/three.module.js';

assert.equal(REVISION, '180');
// Binary fractions avoid timestamp rounding at stepped boundaries. Include
// antipodal quaternion representations and nonuniform scales.
const keys = Array.from({ length: 65 }, (_, i) => {
  const sign = i % 2 ? -1 : 1;
  return {
    time: i / 16,
    transform: {
      position: [Math.sin(i), i / 4, Math.cos(i)],
      quaternion: [0, sign * Math.sin(i / 8), 0, sign * Math.cos(i / 8)],
      scale: [1 + i / 100, 1, 1 - i / 100]
    }
  };
});
const times = Array.from({ length: 257 }, (_, i) => i / 64);
const channels = ['position', 'quaternion', 'scale'];

function compare(step) {
  const track = createAnimationTrack('root', keys, step);
  const curves = channels.map(channel => {
    const Track = channel === 'quaternion' ? QuaternionKeyframeTrack : VectorKeyframeTrack;
    const curve = new Track('.' + channel, keys.map(k => k.time), keys.flatMap(k => k.transform[channel]));
    if (step) curve.setInterpolation(InterpolateDiscrete);
    return curve.createInterpolant();
  });
  const legacy = time => sampleAnimationTrack(track, time);
  const compiled = compileAnimationTrack(track);
  const three = time => ({
    position: curves[0].evaluate(time),
    quaternion: curves[1].evaluate(time),
    scale: curves[2].evaluate(time)
  });
  let maxComponent = 0, maxRadians = 0;
  for (const time of times) {
    const a = legacy(time), b = three(time);
    assert.deepEqual(compiled(time), a);
    for (const channel of ['position', 'scale']) {
      a[channel].forEach((x, i) => {
        maxComponent = Math.max(maxComponent, Math.abs(x - b[channel][i]));
      });
    }
    const q = a.quaternion, r = b.quaternion;
    const dot = q.reduce((sum, v, i) => sum + v * r[i], 0);
    const cosine = Math.abs(dot) / (Math.hypot(...q) * Math.hypot(...r));
    maxRadians = Math.max(maxRadians, 2 * Math.acos(Math.min(1, cosine)));
  }
  assert.ok(maxComponent < 1e-6 && maxRadians < 1e-6, JSON.stringify({ maxComponent, maxRadians }));
  // Include public API validation and allocation, exclude track setup.
  const durations = { legacy: [], compiled: [], three: [] };
  for (let round = 0; round < 10; round++) {
    const entries = Object.entries({ legacy, compiled, three });
    if (round % 2) entries.reverse();
    for (const [name, sample] of entries) {
      let checksum = 0;
      const start = performance.now();
      for (const time of times) {
        const pose = sample(time);
        checksum += pose.position[0] + pose.quaternion[3] + pose.scale[2];
      }
      const elapsed = performance.now() - start;
      assert.ok(Number.isFinite(checksum));
      if (round >= 3) durations[name].push(elapsed);
    }
  }
  const median = values => values.sort((a, b) => a - b)[3];
  return { step, maxComponent, maxRadians, legacyMedianMs: median(durations.legacy),
    compiledMedianMs: median(durations.compiled), threeMedianMs: median(durations.three) };
}

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch,
  three: REVISION, keys: keys.length, samples: times.length, results: [compare(false), compare(true)] }, null, 2));
