import { readWear } from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh } from '../app/src/main/assets/vendor/three/build/three.module.js';
import { fitOriginalFaceDetails } from '../app/src/main/assets/js/original-face-motion.mjs';

test('objects coincidentally named Teeth are not changed by fitting', () => {
  const body = new Group(), mesh = new Mesh();
  mesh.name = 'Teeth';
  body.add(mesh);
  const before = mesh.geometry;
  fitOriginalFaceDetails(body,{});
  assert.equal(mesh.geometry,before);
});

test('teeth and lashes beside a body on the same bones follow the face; another person\'s do not', async () => {
  const { humanExpressions, loadWear, wearNeeds } = await import('../app/src/main/assets/js/human.mjs');
  const { animateCharacter, createCharacter, rigCharacter } = await import('../app/src/main/assets/js/character-workflow.mjs');
  const { buildCharacterExport } = await import('../app/src/main/assets/js/character-workflow-export.mjs');
  const { ownsOriginalFaceDetail, eachOriginalFaceDetail } = await import('../app/src/main/assets/js/original-face-motion.mjs');
  for (const rig of ['light', 'full']) {
    const spec = { name: 'Person', base: 'human', bodyType: 'average', detail: 'game', surface: 512, rig, heightMeters: 1.75, hair: { seed: 1, id: 'hair-side' } };
    await loadWear(wearNeeds(spec), readWear);
    const make = () => buildCharacterExport(animateCharacter(rigCharacter(createCharacter(structuredClone(spec)), {}), { preset: 'wave' })).root;
    const scene = new Group(), one = make(), two = make(), body = one.getObjectByName('Body'), kinds = [];
    scene.add(one, two);
    eachOriginalFaceDetail(body, (part, kind) => { kinds.push(kind); assert.equal(one.getObjectByName(part.name), part, rig + ' touched another person'); });
    assert.deepEqual(kinds.sort(), ['Eyes', 'Lashes', 'Teeth'], rig);
    assert.ok(ownsOriginalFaceDetail(body, one.getObjectByName('Teeth')) && !ownsOriginalFaceDetail(body, two.getObjectByName('Teeth')) && !ownsOriginalFaceDetail(body, one.getObjectByName('Hair')), rig);
    fitOriginalFaceDetails(body, {}, [], humanExpressions(spec));
    assert.equal(one.getObjectByName('Teeth').geometry.morphAttributes.position?.length, 10, rig);
    assert.equal(two.getObjectByName('Teeth').geometry.morphAttributes.position, undefined);
  }
});
