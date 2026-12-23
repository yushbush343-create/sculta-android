import test from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Mesh } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { createAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';
import { createRig } from '../app/src/main/assets/js/rigging-core.mjs';
import { autoVolumeName } from '../app/src/main/assets/js/limb.mjs';
import { toWav } from '../app/src/main/assets/js/audio-core.mjs';
import { insertBlink } from '../app/src/main/assets/js/performance-face.mjs';
import { active, clips, faces, sample } from '../app/src/main/assets/js/morph.mjs';
import { bindVoice } from '../app/src/main/assets/js/voice-guide.mjs';

// Exercise the actual voice bake handler. Only platform interfaces are stubbed.
function bakeGuide(t, view) {
  const controls = {};
  const platform = {
    document: { getElementById: id => controls[id] ??= {} },
    window: { NativeBridge: { chooseVoice() {} } },
    AudioContext: class {
      resume() {}
      createBuffer(_, length, rate) { return { duration: length / rate, copyToChannel() {} }; }
    }
  };
  for (const [name, value] of Object.entries(platform)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name]);
    globalThis[name] = value;
  }
  bindVoice(() => view, () => {});
  controls['acting-audio'].onclick();
  // Synthetic energy burst from .2 to .4 s. This does not test phoneme alignment.
  const pcm = new Float32Array(4000).fill(.25, 1600, 3200);
  window.onNativeVoice(Buffer.from(toWav(pcm, pcm, 8000)).toString('base64'));
  controls['acting-bake'].onclick();
  assert.equal(active(view.selectedObject).name, 'Voice 1', controls['acting-guide'].textContent);
  controls['acting-clear'].onclick();
}

test('voice bake preserves blink and grin through scrubs and elbow corrective export', t => {
  const mesh = new Mesh();
  const id = 'elbow';
  const rig = createRig([{ id, name: 'Elbow', parentId: null }]);
  const rest = rig.bones[0].restTransform;
  const bend = { ...rest, quaternion: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] };
  const track = createAnimationTrack(id, [{time: 0, transform: rest}, {time: .25, transform: bend}]);
  const state = { rig, bones: new Map([[id, new Bone()]]), tracks: new Map([[id, track]]) };
  mesh.userData.scultaVolumes = [{id, amount: 1, axis: [1, 0, 0], spread: 1.25}];
  mesh.morphTargetDictionary = { [autoVolumeName(id)]: 0 };
  const view = {
    modelRoot: mesh, selectedObject: mesh, riggedMeshes: new Map([[mesh, state]]),
    animationTracks: new Map(), stopAnimation() {}, seekAnimation() {}
  };

  // Reserve slot zero for the rig. Facial channels start at one.
  const values = Array(11).fill(0);
  values[4] = .75;
  const base = {name: 'Grin', keyframes: [{time: 0, values}]};
  base.keyframes = insertBlink(base, .15, 1, values, sample);
  faces.set(mesh, {performance: {start: 1}, active: 0, clips: [base]});
  const original = structuredClone(base);
  bakeGuide(t, view);
  const voice = active(mesh);
  const peak = sample(voice, .25);
  assert.deepEqual(peak.slice(0, 6), [0, 1, 1, 0, .75, 0]);
  assert.ok(Math.abs(peak[6] - .702) < .0001);
  assert.deepEqual(peak.slice(7), [0, 0, 0, .75 * peak[6]]);
  for (const time of [.5, 0, .125, .45]) {
    assert.equal(sample(voice, time)[6], 0);
    assert.deepEqual(sample(voice, .25), peak);
  }

  const exported = clips(view).find(c => c.name === voice.name);
  const morphs = exported.tracks.filter(k => k.name === mesh.uuid + '.morphTargetInfluences');
  assert.equal(morphs.length, 1);
  const at = morphs[0].createInterpolant();
  for (const time of [.25, .5, 0, .25]) {
    const [elbow, ...face] = at.evaluate(time);
    assert.ok(Math.abs(elbow - (time === 0 ? 0 : .5)) < 1e-6);
    assert.deepEqual(face, sample(voice, time).slice(1).map(Math.fround));
  }
  assert.deepEqual(base, original);
  assert.deepEqual(sample(voice, .25), peak);
});
