// node --expose-gc scripts/gap6-skeletal.mjs
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { compileAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import { REVISION, Matrix4, Quaternion, Vector3, QuaternionKeyframeTrack,
  VectorKeyframeTrack } from '../app/src/main/assets/vendor/three/build/three.module.js';

assert.equal(REVISION, '180');
const joints = 64;
const keyTimes = Array.from({length: 65}, (_, i) => i / 16);
const frames = Array.from({length: 257}, (_, i) => i / 64);
const mask = Array.from({length: joints}, (_, j) => [0, .25, .75, 1][j % 4]);
const clips = [0, 1].map(layer => mask.map((_, j) => ({
  objectId: 'bone' + j,
  keyframes: keyTimes.map((time, i) => {
    const phase = time * 3 + layer + j;
    const angle = .4 * Math.sin(phase);
    const sign = i % 2 ? -1 : 1;
    return { time, transform: {
      position: [.05 * Math.cos(phase), .15, .02 * Math.sin(phase)],
      quaternion: [0, 0, sign * Math.sin(angle), sign * Math.cos(angle)],
      scale: [1, 1 + .03 * Math.sin(phase), 1]
    }};
  })
})));

function threeSampler({keyframes}) {
  const channel = (Type, name) => new Type('.' + name, keyframes.map(k => k.time),
    keyframes.flatMap(k => k.transform[name])).createInterpolant();
  const p = channel(VectorKeyframeTrack, 'position');
  const q = channel(QuaternionKeyframeTrack, 'quaternion');
  const s = channel(VectorKeyframeTrack, 'scale');
  return t => ({position: p.evaluate(t), quaternion: q.evaluate(t), scale: s.evaluate(t)});
}

// Identical blending and forward kinematics for all sampling backends.
function prepare(name, sampler = name === 'three' ? threeSampler : compileAnimationTrack) {
  const [base, overlay] = clips.map(clip => clip.map(sampler));
  const world = mask.map(() => new Matrix4());
  const position = new Vector3(), scale = new Vector3(), temp = new Vector3();
  const rotation = new Quaternion(), target = new Quaternion();
  return (time, weight) => {
    for (let j = 0; j < joints; j++) {
      const a = base[j](time), b = overlay[j](time), w = mask[j] * weight;
      position.fromArray(a.position).lerp(temp.fromArray(b.position), w);
      rotation.fromArray(a.quaternion).normalize().slerp(target.fromArray(b.quaternion).normalize(), w);
      scale.fromArray(a.scale).lerp(temp.fromArray(b.scale), w);
      world[j].compose(position, rotation, scale);
      if (j) world[j].premultiply(world[(j - 1) >> 1]);
    }
    return world;
  };
}

function memory() {
  global.gc();
  const {heapUsed, arrayBuffers} = process.memoryUsage();
  return heapUsed + arrayBuffers;
}
function median(values) {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
}
function measure(name) {
  prepare(name)(1, .5);
  const before = memory();
  const setups = [], instances = [];
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    instances.push(prepare(name));
    setups.push(performance.now() - start);
  }
  const retainedBytes = (memory() - before) / instances.length;
  const durations = [];
  let checksum = 0;
  for (let round = 0; round < 10; round++) {
    const render = instances[round % instances.length];
    const start = performance.now();
    for (const t of frames) checksum += render(t, t / 4).at(-1).elements[12];
    if (round >= 3) durations.push(performance.now() - start);
  }
  assert.ok(Number.isFinite(checksum));
  return { name, retainedBytes, setupMs: median(setups), sweepMs: median(durations), checksum };
}

export { clips, frames, mask, prepare };

function main() {
  assert.ok(global.gc, 'Run node with --expose-gc');
  if (process.argv[2]) {
    console.log(JSON.stringify(measure(process.argv[2])));
  } else {
    const sculta = prepare('sculta'), three = prepare('three');
    let maxWorldError = 0;
    for (const time of [...frames, -1, 5, 2, .0625 - 1e-8, .0625 + 1e-8, 0]) {
      for (const weight of [0, .5, 1]) {
        const a = sculta(time, weight), b = three(time, weight);
        for (let j = 0; j < joints; j++) {
          for (let k = 0; k < 16; k++) {
            const error = Math.abs(a[j].elements[k] - b[j].elements[k]);
            maxWorldError = Math.max(maxWorldError, error);
          }
        }
      }
    }
    assert.ok(maxWorldError < 1e-5, String(maxWorldError));
    const results = ['sculta', 'three'].map(name => JSON.parse(execFileSync(process.execPath,
      ['--expose-gc', process.argv[1], name], {encoding: 'utf8'})));
    console.log({node: process.version, revision: REVISION, maxWorldError, results});
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
