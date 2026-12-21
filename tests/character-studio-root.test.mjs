import test from 'node:test';
import assert from 'node:assert/strict';
import { animateCharacter, createCharacter, rigCharacter } from '../app/src/main/assets/js/character-workflow.mjs';
import { buildCharacterExport } from '../app/src/main/assets/js/character-workflow-export.mjs';
import { preflight } from '../app/src/main/assets/js/preflight.mjs';

// Studio drops skin influence on the root bone (create.roblox.com/docs/art/modeling/rig-a-humanoid-model).
for (const bodyType of ['average', 'child']) test(`${bodyType} export has an unweighted Root at the origin for Studio`, () => {
  const c = animateCharacter(rigCharacter(createCharacter({ name: 'R', bodyType })));
  const { root } = buildCharacterExport(c, { correctives: true });
  const body = root.getObjectByName('Body'), bones = body.skeleton.bones;
  const top = bones.filter(b => !bones.includes(b.parent));
  assert.deepEqual(top.map(b => b.name), ['Root']);
  assert.equal(top[0].position.length(), 0);
  const ri = bones.indexOf(top[0]), j = body.geometry.attributes.skinIndex, w = body.geometry.attributes.skinWeight;
  for (let k = 0; k < j.array.length; k++) assert.ok(j.array[k] !== ri || w.array[k] === 0);
  const { warnings } = preflight({ modelRoot: root, animationTracks: new Map(), riggedMeshes: new Map() }, 'roblox');
  assert.ok(!warnings.some(x => /Root (pivot|has skin)/.test(x)), warnings.join('\n'));
});
