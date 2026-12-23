import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { clips, frames, mask, prepare } from '../gap6-skeletal.mjs';

assert.equal(mask.length, 64);
assert.equal(frames.length, 257);
const tracks = clips.flat();
const input = tracks.flatMap(({keyframes}) => {
  assert.equal(keyframes.length, 65);
  return keyframes.map(({time, transform: t}) =>
    [time, ...t.position, ...t.quaternion, ...t.scale].join(' '));
}).join('\n');
const data = execFileSync(process.argv[2], {
  input, maxBuffer: 2 ** 21, stdio: ['pipe', 'pipe', 'inherit']
});
assert.equal(data.length, frames.length * tracks.length * 10 * 4);
const values = new Float32Array(data.buffer, data.byteOffset, data.length / 4);
const ozz = prepare('ozz', track => {
  const index = tracks.indexOf(track);
  // Each group of four joints stores four floats per channel.
  return t => {
    const offset = (t * 64 * tracks.length + (index & ~3)) * 10 + index % 4;
    const channels = Array.from({length: 10}, (_, c) => values[offset + 4 * c]);
    return { position: channels.slice(0, 3), quaternion: channels.slice(3, 7), scale: channels.slice(7) };
  };
});
const sculta = prepare('sculta');
let maxWorldError = 0, maxPositionError = 0, sumSquares = 0, count = 0;
for (const time of frames) {
  for (const weight of [0, .5, 1, time / 4]) {
    const reference = sculta(time, weight);
    const measured = ozz(time, weight);
    for (const [joint, matrix] of reference.entries()) {
      const delta = matrix.elements.map((n, k) => n - measured[joint].elements[k]);
      maxWorldError = Math.max(maxWorldError, ...delta.map(Math.abs));
      const distance = Math.hypot(...delta.slice(12, 15));
      maxPositionError = Math.max(maxPositionError, distance);
      sumSquares += distance ** 2;
      count++;
    }
  }
}
console.log({ count, maxWorldError, maxPositionError, rmsPositionError: Math.sqrt(sumSquares / count) });
assert.ok(Number.isFinite(maxWorldError) && maxWorldError < .01);
