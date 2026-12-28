// G20.17: a simulation take of a minute lives in chunks, can be looked through, cut, and recovered.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../app/src/main/assets/vendor/three/build/three.module.js';
import { createModelSim } from '../app/src/main/assets/js/model-sim.mjs';
import { createTake, TAKE } from '../app/src/main/assets/js/sim-take.mjs';

const memoryStore = () => {
  let about = null, list = null; const chunks = new Map();
  return { chunks, full: false, async read() { return about && list?.length ? { ...structuredClone(about), chunks: structuredClone(list) } : null; }, async chunk(n) { return structuredClone(chunks.get(n)); },
    async clear(next) { about = next ? structuredClone(next) : null; list = null; chunks.clear(); },
    async write(l, n, frames, dropped) { if (this.full) throw Error('Storage is full.'); list = structuredClone(l); chunks.set(n, structuredClone(frames)); for (const d of dropped) chunks.delete(d); } };
};
function setup(at = 3, store = memoryStore()) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.1), new THREE.MeshStandardMaterial()), root = new THREE.Group(), scene = new THREE.Scene(), added = [];
  mesh.position.y = at; mesh.name = 'block'; root.add(mesh); scene.add(root);
  const v = { modelRoot: root, scene, selectedObject: mesh, modifierStacks: new Map(), animationObjectId: (o) => o.uuid, stopAnimation() {}, seekAnimation() {},
    insertLibraryMesh: (m) => { added.push(m); root.add(m); }, commitGeometry: (m, p) => m.geometry.setAttribute('position', new THREE.BufferAttribute(p, 3)),
    swapMeshes: (out, add, tracks) => { for (const m of out) m.removeFromParent(); added.push(...add); v.tracks = tracks; } };
  return { store, mesh, v, added, scene, sim: createModelSim(() => v, { openStore: async () => store }) };
}
const settle = () => new Promise((r) => setTimeout(r));
const minute = async (s, kind = 'soft') => { await settle(); s.sim.start(kind); for (let i = 0; i < 13; i++) s.sim.step(5); return s.sim.pause(); };
const points = (s) => s.scene.children.at(-1).geometry.getAttribute('position').array.slice();

test('a take keeps the last minute, and each looked-up moment is the one that was simulated', async () => {
  const s = setup(); await settle(); s.sim.start('soft'); s.sim.step(5); s.sim.step(2.5);
  const { seconds } = s.sim.pause(), then = points(s); let r;
  for (let i = 0; i < 12; i++) r = s.sim.step(5);
  assert.ok(r.take.onDisk); assert.ok(r.take.to - r.take.from >= TAKE.seconds - 0.1 && r.take.to - r.take.from <= TAKE.seconds + TAKE.chunk + 0.5, JSON.stringify(r.take));
  const seen = await s.sim.scrub(seconds); assert.ok(Math.abs(seen.take.at - seconds) < 1 / 12);
  const now = points(s); assert.ok(now.every((x, i) => Math.abs(x - then[i]) < 0.05));
  await assert.rejects(s.sim.scrub(r.take.from - 1), /time/);
  assert.equal(s.sim.step(0.1).take.at, undefined);
});
test('a chosen part of the take becomes the animation', async () => {
  const s = setup(), r = await minute(s), from = r.take.from + 2, to = from + 20;
  const kept = await s.sim.end(true, { animate: true, from, to });
  assert.ok(Math.abs(kept.seconds - 20) < 0.3, JSON.stringify(kept)); assert.equal(s.added.length, kept.frames); assert.equal(s.sim.active, false);
  await settle(); assert.equal(await s.store.read(), null);
});
test('a cut-off take comes back on the same model only', async () => {
  const s = setup(), r = await minute(s); s.sim.pause(); await settle(); await settle();
  const other = setup(4, s.store); await assert.rejects(other.sim.recover(), /another model/); assert.ok(await s.store.read());
  const again = setup(3, s.store), back = await again.sim.recover();
  assert.ok(back.recovered && Math.abs(back.take.to - r.take.to) < 0.1 && back.take.from === r.take.from, JSON.stringify(back));
  assert.equal(again.mesh.layers.mask, 0); assert.throws(() => again.sim.play(), /cannot run on/); assert.ok(again.sim.active);
  const early = await again.sim.scrub(back.take.from + 1); assert.ok(early.take.at < back.take.from + 1.1);
  const kept = await again.sim.end(true, { animate: true }); assert.ok(kept.seconds > 59, JSON.stringify(kept)); assert.equal(again.mesh.layers.mask, 1);
  await assert.rejects(setup(3, s.store).sim.recover(), /no take/);
});
test('full storage leaves the last seconds usable and says so', async () => {
  const s = setup(); s.store.full = true; await minute(s); await settle();
  const r = s.sim.pause(); assert.equal(r.take.onDisk, false); assert.match(r.take.note, /full/); assert.ok(r.take.to - r.take.from < 8.1);
  assert.ok(s.sim.end(true, { animate: true }).seconds > 7.5);
});
test('a missing chunk is reported, Put back removes the take, and big takes lose their oldest part', async () => {
  const s = setup(), r = await minute(s); await settle(); s.store.chunks.delete([...s.store.chunks.keys()][1]);
  await assert.rejects(s.sim.end(true, { animate: true, from: r.take.from, to: r.take.from + 9 }), /missing/); assert.ok(s.sim.active);
  s.sim.end(false); await settle(); await settle(); assert.equal(await s.store.read(), null); assert.equal(s.mesh.layers.mask, 1);
  const held = [], store = { clear: async () => {}, write: async (l, n, f, dropped) => { held.push(n); for (const d of dropped) held.splice(held.indexOf(d), 1); } }, take = createTake(store, {}), heavy = new ArrayBuffer(TAKE.bytes / 4);
  for (let t = 0; t < 14; t++) take.push({ time: t, surfaces: [{ positions: new Uint8Array(heavy) }] });
  await take.flush(); assert.ok(take.from > 0 && held.length === 1, String(held));
});
