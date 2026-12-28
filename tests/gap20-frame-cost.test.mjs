// G20.12: frame time is split by leaving parts out, and the scene is exactly as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.core.js';
import { frameCost } from '../app/src/main/assets/js/frame-cost.mjs';

function scene({ jitter = 0, fail = false } = {}) {
  let clock = 0, draws = 0; const root = new T.Group(), all = new T.Scene(), map = new T.Texture(); map.colorSpace = T.SRGBColorSpace;
  const still = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ map })), body = new T.SkinnedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial()), floor = new T.Mesh(), held = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
  still.add(held); root.add(still, body); all.add(root, floor, new T.DirectionalLight());
  const shadowMap = { enabled: true, autoUpdate: true }, seen = (o) => o.layers.mask !== 0;
  const view = { modelRoot: root, scene: all, renderer: { shadowMap, getContext: () => ({ readPixels() {} }) },
    studio: { render() { if (fail && ++draws === 7) throw Error('context lost'); clock += 1 + (jitter ? jitter * (draws++ % 3) : 0) + seen(still) * 4 + seen(held) * 1 + seen(body) * 3 + (still.material.map === map) * 2 + floor.visible * 0.5 + shadowMap.autoUpdate * 1.5; } } };
  const state = () => [still, held, body].map((o) => o.layers.mask).concat(still.material.map === map, floor.visible, shadowMap.autoUpdate, still.material.version);
  return { view, state, now: () => clock };
}
const run = (s, o) => frameCost(s.view, { now: s.now, pause: async () => {}, ...o });
test('each part gets the time it costs and nothing stays changed', async () => {
  const s = scene(), before = s.state(), r = await run(s);
  assert.equal(r.frameMs, 13); assert.deepEqual(r.ms, { geometry: 5, rigs: 3, maps: 2, effects: 2 }); assert.deepEqual(s.state(), before);
});
test('a difference inside the noise is not given a number, and absent parts are named', async () => {
  const s = scene({ jitter: 4 }), r = await run(s); assert.ok(r.noiseMs > 2); assert.equal(r.ms.maps, null);
  const bare = scene(); bare.view.modelRoot.children[1].removeFromParent(); assert.deepEqual((await run(bare)).notUsed, ['rigs']);
});
test('a failed or outdated scan restores the scene, and slow devices stop early', async () => {
  const s = scene({ fail: true }), before = s.state(); await assert.rejects(run(s), /context lost/); assert.deepEqual(s.state(), before);
  await assert.rejects(run(scene(), { still: () => false }), /changed/); assert.equal((await run(scene(), { budgetMs: 1 })).rounds, 3);
});
