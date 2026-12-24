import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createSurfaceFollower, effectBounds } from '../app/src/main/assets/js/vfx-runtime.mjs';
import { emitterLayout } from '../app/src/main/assets/js/vfx-editor-layout.mjs';

const param = p => normalizeAsset({ parameters: [{ id: 'p', ...p }] }).parameters[0];
test('parameters are typed, bounded and stable when saved again', () => {
  for (const p of [{ value: 'junk' }, { type: 'banana' }, { value: {} }, { type: 'float', min: 5, max: 1 }, { type: 'bool', value: 1 }, { type: 'color', value: [1, 2] }, { min: 0, max: 1, value: 2 }]) assert.throws(() => param(p), JSON.stringify(p));
  assert.equal(param({ default: 3 }).value, 3); assert.equal(param({ min: 2 }).value, 2);
  assert.deepEqual([param({ value: true }).type, param({ value: [1, 2, 3] }).type, param({}).type], ['bool', 'vec3', 'float']);
  for (const p of [{ value: 4, max: 9 }, { type: 'color' }, { type: 'bool' }]) assert.deepEqual(param(param(p)), param(p));
});
test('an emitter follows the named mesh, its replacement, and copes when it goes', () => {
  const scene = new THREE.Scene(), box = x => { const m = new THREE.Mesh(new THREE.BoxGeometry(.1, .1, .1)); m.name = 'Hand'; m.position.x = x; scene.add(m); m.updateMatrixWorld(); return m; };
  const asset = { emitters: [{ id: 'a', max: 500, shape: { type: 'mesh', follow: 'Hand' }, spawn: { rate: 60 }, init: { lifetime: [9, 9], speed: [0, 0] } }] };
  const s = createSimulation(asset), follow = createSurfaceFollower(s, scene), born = () => { follow(); s.step(1 / 60); const { pool: p } = s.emitters[0]; return p.position[(p.count - 1) * 3]; };
  let hand = box(5); assert.ok(Math.abs(born() - 5) < .06);
  hand.position.x = 6; hand.updateMatrixWorld(); assert.ok(Math.abs(born() - 6) < .06);
  assert.ok(Math.abs(effectBounds(normalizeAsset(asset), scene).center[0] - 6) < .1);
  scene.remove(hand); assert.equal(born(), 0);
  hand = box(7); assert.ok(Math.abs(born() - 7) < .06);
});
test('every field pattern button writes a force the contract accepts', () => {
  const asset = normalizeAsset({ emitters: [{ id: 'a', forces: [{ type: 'field', strength: 7 }] }] });
  const set = emitterLayout(asset, 'a').flatMap(s => s.fields).filter(f => f.kind === 'set');
  assert.equal(set.length, 5);
  for (const f of set) { const n = structuredClone(asset); n.emitters[0].forces[0] = f.make; assert.equal(normalizeAsset(n).emitters[0].forces[0].strength, 7); assert.equal(f.make.data.length, 1536); }
});
