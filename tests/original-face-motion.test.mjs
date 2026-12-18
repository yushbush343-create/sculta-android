import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { eachOriginalFaceDetail, fitOriginalFaceDetails, syncOriginalFaceDetails } from '../app/src/main/assets/js/original-face-motion.mjs';
import { animateCharacter, createCharacter, rigCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { buildCharacterExport } from '../app/src/main/assets/js/character-workflow-export.mjs';
import { clips, faces, sample } from '../app/src/main/assets/js/morph.mjs';

const make = () => {
  const character = animateCharacter(rigCharacter(createCharacter({connectedLips:false,face:{eyeSize:.8,eyeSpacing:-.8,mouthWidth:.7}})));
  const { root } = buildCharacterExport(character);
  const body = root.getObjectByName('Body');
  const map = name => root.getObjectByName(name);
  fitOriginalFaceDetails(body, character.facePoints);
  return {root, body, map};
};

test('fitted character blinks each eye independently across sclera, iris, pupil and cornea', () => {
  const {body,map} = make();
  body.morphTargetInfluences = [1, .2, ...Array(9).fill(0)];
  syncOriginalFaceDetails(body, {start:1});
  for (const name of ['Sclera','Iris','Pupil','Cornea']) {
    const part = map(name), g = part.geometry;
    assert.equal(part.morphTargetInfluences[0],.2);
    assert.equal(part.morphTargetInfluences[1],0);
    const [left,right] = g.morphAttributes.position;
    const neutral = g.attributes.position;
    for (let i=0;i<neutral.count;i++) {
      const selected = neutral.getX(i) < 0 ? left : right;
      assert.ok(selected.getZ(i)<0, 'blink retracts this eye beneath skin');
      assert.equal((selected===left ? right : left).getZ(i),0);
    }
  }
  assert.ok(map('Hair').morphTargetInfluences===undefined);
});

test('mouth and teeth follow the same performance keys, preserving independent mouth shapes', () => {
  const {root,body,map} = make();
  const keys = [{time:0,values:Array(12).fill(0)}, {time:1,values:[0,0,0,0,0,1,0,.5,0,0,0,0]}];
  const clip = {name:'Test acting',step:false,keyframes:keys};
  faces.set(body,{performance:{start:2},clips:[clip]});
  body.morphTargetInfluences = sample(clip,.5);
  syncOriginalFaceDetails(body,{start:2});
  const parts = ['Lips','Mouth','Teeth'].map(map);
  assert.equal(parts[0].morphTargetInfluences[3],.5);
  assert.equal(parts[0].morphTargetInfluences[5],.25);
  assert.ok(parts[0].geometry.morphAttributes.position[5].array.some(x=>x!==0), 'AA opens the lips');
  assert.ok(parts[2].geometry.morphAttributes.position[5].array.every(x=>x===0), 'AA does not stretch upper teeth');
  const [exported] = clips({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()});
  assert.equal(exported.tracks.length,8);
  for (const part of parts) {
    const track = exported.tracks.find(t=>t.name===part.uuid+'.morphTargetInfluences');
    assert.deepEqual(Array.from(track.createInterpolant().evaluate(.5)),part.morphTargetInfluences);
  }
});

test('objects coincidentally named Teeth are not changed by fitting', () => {
  const body = new Group(), mesh = new Mesh();
  mesh.name = 'Teeth';
  body.add(mesh);
  const before = mesh.geometry;
  fitOriginalFaceDetails(body,{});
  assert.equal(mesh.geometry,before);
});

test('the complete face from pre-tag Sculta projects can be re-fitted', () => {
  const character = animateCharacter(rigCharacter(createCharacter({connectedLips:false})));
  const {root} = buildCharacterExport(character);
  const body = root.getObjectByName('Body');
  eachOriginalFaceDetail(body, part => { part.userData = {}; });
  fitOriginalFaceDetails(body, character.facePoints);
  assert.equal(root.getObjectByName('Teeth').morphTargetInfluences.length, 10);
});
