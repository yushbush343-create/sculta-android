import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { GLTFExporter } from '../app/src/main/assets/vendor/three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from '../app/src/main/assets/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { parseBVH } from '../app/src/main/assets/js/bvh-motion.mjs';

const source = readFileSync(new URL('./fixtures/gap6-hinge.bvh', import.meta.url), 'utf8');

function checkTip(root, clip, time, expected, joint = 'Hinge') {
  const mixer = new T.AnimationMixer(root);
  mixer.clipAction(clip).setLoop(T.LoopOnce, 1).play().clampWhenFinished = true;
  mixer.setTime(time);
  const tip = root.getObjectByName(joint).children[0].getWorldPosition(new T.Vector3());
  assert.ok(tip.distanceTo(new T.Vector3(...expected)) < 1e-6, tip.toArray().join(','));
  mixer.stopAllAction();
}

test('BVH preserves ordered rotations, frame time, root offset and unit conversion', () => {
  const group = parseBVH(source);
  assert.ok(group.children[0].isBone);
  assert.equal(group.animations[0].duration, 0.125);
  checkTip(group, group.animations[0], 0, [1,5,3]);
  checkTip(group, group.animations[0], 1/16, [0,2,2]);
  checkTip(group, group.animations[0], 2/16, [4,3,4]);
  const z = parseBVH(source, { up: 'Z', scale: 0.5 });
  checkTip(z, z.animations[0], 2/16, [2,2,-1.5]);
});

test('BVH through binary glTF preserves sampled world motion', async () => {
  globalThis.FileReader ??= class {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer();
      this.onloadend();
    }
  };
  const group = parseBVH(source.replace('Hinge', 'Rig:Hinge'));
  const bytes = await new GLTFExporter().parseAsync(group, { binary: true, animations: group.animations });
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes, '');
  const d = 3 * Math.SQRT1_2;
  checkTip(scene, animations[0], 1/32, [2-d,2+d,2.5], 'RigHinge');
  checkTip(scene, animations[0], 2/16, [4,3,4], 'RigHinge');
});

test('BVH rejects corrupt, unsupported and excessive input', () => {
  for (const bad of [
    source + '0', source.trim().slice(0,-2), source.replace('90', 'NaN'),
    source.replace('90', '0x90'), source.replace('90','1e400'),
    source.replace('Hinge', 'Base'), source.replace('Zrotation','Yrotation'),
    source.replace('Frames: 3','Frames: 999999999'), source.replace('0.0625','0'),
    source.replace('End Site','ROOT Other'), source.replace('0 0 0 0','0 0\n0 0')
  ]) assert.throws(() => parseBVH(bad), /BVH/);
  for (const opts of [{ scale: 0 }, { scale: Infinity }, { up: 'W' }])
    assert.throws(() => parseBVH(source, opts), /BVH/);
});

test('BVH bounds depth and total keys before allocating motion buffers', () => {
  const extra = i => 'JOINT J' + i + ' { OFFSET 0 1 0 CHANNELS 3 Xrotation Yrotation Zrotation ';
  const hierarchy = n => source.replace('End Site',
    Array.from({ length: n }, (_, i) => extra(i)).join('') + 'End Site')
    .replace('MOTION', '}'.repeat(n) + '\nMOTION');
  assert.throws(() => parseBVH(hierarchy(65)), /hierarchy limit/);
  assert.throws(() => parseBVH(hierarchy(10).replace('Frames: 3', 'Frames: 100000')), /too large/);
});

test('BVH bounds clip duration, rotations, scaled offsets and composed local translations', () => {
  const row = '0 0 0 0 0 0 0 0 0\n';
  const long = source.split('Frames:')[0] + 'Frames: 62\nFrame Time: 60\n' + row.repeat(62);
  assert.throws(() => parseBVH(long), /duration/);
  assert.throws(() => parseBVH(source.replace('90', '1e8')), /rotation/);
  assert.throws(() => parseBVH(source, { scale: 1e6 }), /offset/);
  assert.throws(() => parseBVH(source.replace('2 0 -1', '1000000 0 -1')), /translation/);
  assert.throws(() => parseBVH(source.replace('Frames: 3', 'Frames: 3.0')), /integer/);
});

test('BVH rejects ambiguous GLTF bindings and repeated terminal nodes', () => {
  for (const name of ['__proto__', 'constructor', 'Base.', 'EndSite_2', 'Joint_marker_Base']) {
    assert.throws(() => parseBVH(source.replace('Hinge', name)), /bone name/);
  }
  const extra = 'End Site { OFFSET 1 0 0 } ';
  assert.throws(() => parseBVH(source.replace('End Site', extra + 'End Site')), /End Site/);
  assert.throws(() => parseBVH(source.replace('JOINT', extra + 'JOINT')), /End Site/);
  const namespaced = parseBVH(source.replace('Hinge', 'Rig:Hinge'));
  assert.ok(namespaced.getObjectByName('RigHinge'));
  checkTip(namespaced, namespaced.animations[0], 2/16, [4,3,4], 'RigHinge');
});
