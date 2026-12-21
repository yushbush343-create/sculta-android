import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { animateCharacter, createCharacter, openCharacter, poseAt, rigCharacter, saveCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { buildCharacterExport, exportCharacterBinaryFbx } from '../app/src/main/assets/js/character-workflow-export.mjs';

const reopened = () => openCharacter(saveCharacter(animateCharacter(rigCharacter(createCharacter({ name: 'Mira' })))));

test('the reopened character exports a named, weighted skeleton with its own animated take', () => {
  const c = reopened();
  const bytes = exportCharacterBinaryFbx(c);
  assert.ok(bytes instanceof Uint8Array);
  const text = new TextDecoder().decode(bytes);
  for (const value of ['Kaydara FBX Binary', 'Skin\0\x01Deformer', 'shoulder.L\0\x01Model',
    'head\0\x01Model', 'Hair\0\x01Model', 'wave\0\x01AnimStack', 'KeyTime', 'KeyValueFloat']) {
    assert.ok(text.includes(value), value);
  }
  const { root, clips } = buildCharacterExport(c);
  const body = root.getObjectByName('Body');
  assert.equal(body.skeleton.bones.length, 18); // 17 rig bones + unweighted Root
  assert.equal(body.geometry.attributes.skinWeight.count, c.influences.length);
  assert.equal(root.getObjectByName('Hair').parent.name, 'head');
  for (const name of ['Sclera', 'Iris', 'Pupil', 'Cornea', 'Mouth', 'Teeth']) {
    const feature = root.getObjectByName(name);
    assert.equal(feature.parent.name, 'head');
    assert.ok(text.includes(name + '\0\x01Geometry'), name);
  }
  const cornea = root.getObjectByName('Cornea').material;
  assert.equal(cornea.transparent, true);
  assert.equal(cornea.depthWrite, false);
  const qtrack = clips[0].tracks.find(t => t.name === body.skeleton.getBoneByName('shoulder.L').uuid + '.quaternion');
  const expected = poseAt(c, 7 / 30).find(b => b.boneId === 'shoulder.L').transform.quaternion;
  const got = Array.from(qtrack.createInterpolant().evaluate(7 / 30));
  assert.ok(Math.abs(new T.Quaternion().fromArray(got).dot(new T.Quaternion().fromArray(expected)) - 1) < 1e-6);
  assert.equal(clips[0].duration, c.clip.duration);
});

test('original character export keeps Float32 key times strictly increasing', () => {
  const c=reopened();
  const editable=c.clip.tracks[0];
  const first=editable.track.keyframes[0].transform;
  const key=.5+1e-9;
  editable.track.keyframes=[{time:0,transform:first},{time:key,transform:{...first,position:[3,0,0]}}];
  const track=buildCharacterExport(c).clips[0].tracks[0];
  assert.ok(track.times.every((time,i)=>i===0||time>track.times[i-1]));
  assert.equal(track.createInterpolant().evaluate(Math.fround(key))[0],3);
});
