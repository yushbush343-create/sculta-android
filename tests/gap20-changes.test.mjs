// G20.14: exact change receipts, and previews that go stale.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import { sceneState, sceneToken, sceneChanges } from '../app/src/main/assets/js/scene-changes.mjs';
import { createAccess, changePreview } from '../app/src/main/assets/js/mcp-access.mjs';

const make = () => {
  const root = new T.Group(), cube = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ color: 0xff0000 })), ball = new T.Mesh(new T.SphereGeometry(1, 8, 6), new T.MeshStandardMaterial());
  cube.name = 'cube'; ball.name = 'ball'; root.add(cube, ball);
  return { modelRoot: root, selectedObject: cube, animationTracks: new Map(), cube, ball };
};
test('a receipt names every changed object, field, cost and frame, and nothing else', () => {
  const v = make(), read = (parts) => sceneState(v, parts); let a = read({ script: 'a' });
  assert.equal(sceneToken(a), sceneToken(read({ script: 'a' })));
  const step = (run, parts = { script: 'a' }) => { a = read({ script: 'a' }); run(); const b = read(parts); assert.notEqual(sceneToken(a), sceneToken(b)); return sceneChanges(a, b); };
  let d = step(() => { v.cube.position.x = 2; });
  assert.deepEqual(d.counts, { added: 0, removed: 0, changed: 1 }); assert.deepEqual(d.changed[0].fields, { position: { before: [0, 0, 0], after: [2, 0, 0] } }); assert.equal(d.affectedFrames, 'None'); assert.deepEqual(d.cost, { vertices: 0, triangles: 0, geometryBytes: 0 });
  d = step(() => { v.cube.material.color.set(0x00ff00); v.cube.material.roughness = 0.2; }); assert.deepEqual(d.changed[0].fields, { materials: ['color', 'roughness'] });
  d = step(() => { v.cube.geometry.attributes.position.needsUpdate = true; }); assert.deepEqual(d.changed[0].fields, { buffers: ['position'] });
  d = step(() => { v.cube.geometry = new T.BoxGeometry(1, 1, 1, 2, 2, 2); }); assert.deepEqual(d.changed[0].geometry, { before: [24, 12], after: [54, 48] }); assert.equal(d.cost.triangles, 36);
  const bytes = Object.values(v.ball.geometry.attributes).reduce((n, x) => n + x.array.byteLength, v.ball.geometry.index.array.byteLength);
  d = step(() => v.ball.removeFromParent()); assert.equal(d.removed[0].name, 'ball'); assert.equal(d.cost.geometryBytes, -bytes);
  const key = (time, x) => ({ time, transform: { position: [x, 0, 0] } });
  d = step(() => v.animationTracks.set('cube', { keyframes: [key(0, 0), key(1, 1), key(2, 2)] })); assert.deepEqual(d.affectedFrames, { from: 0, to: 2, keyframes: 3, tracks: 1 });
  d = step(() => v.animationTracks.set('cube', { keyframes: [key(0, 0), key(1, 5), key(2, 2)] })); assert.deepEqual(d.affectedFrames, { from: 1, to: 1, keyframes: 1, tracks: 1 });
  d = step(() => {}, { script: 'b' }); assert.deepEqual(d.projectData, ['script']); assert.deepEqual(d.counts, { added: 0, removed: 0, changed: 0 });
  d = step(() => { for (let i = 0; i < 30; i++) v.modelRoot.add(new T.Group()); }); assert.equal(d.counts.added, 30); assert.equal(d.added.length, 20);
});
test('an old preview, an edit during review and a denied edit all leave the project alone', async () => {
  const v = make(); let mode = 'always', ran = 0, meddle = null; const args = { operation: 'move', x: 1, y: 0, z: 0 };
  const access = createAccess({ mode: () => mode, target: () => 't', changed() {}, state: () => sceneState(v), preview: (n, a) => changePreview(v.cube, n, a), snapshot: async () => 0, restore: async () => {},
    review: async () => { meddle?.(); return mode !== 'deny'; }, run: async () => { ran++; v.cube.position.x += 1; return { success: true }; } });
  const seen = await access.call('sculta_transform', { ...args, previewOnly: true }); assert.equal(ran, 0);
  const done = await access.call('sculta_transform', { ...args, sceneToken: seen.sceneToken });
  assert.deepEqual(done.sceneChanges.changed[0].fields.position, { before: seen.impact.changes[0].before, after: seen.impact.changes[0].after });
  await assert.rejects(access.call('sculta_transform', { ...args, sceneToken: seen.sceneToken }), /Preview again/);
  await assert.rejects(access.call('sculta_transform', { ...args, sceneToken: 'x' }), /Invalid argument/);
  mode = 'review'; meddle = () => { v.ball.visible = false; }; // not the selected object
  await assert.rejects(access.call('sculta_transform', args), /changed/); assert.equal(ran, 1);
});
