// Runs the benchmark effects through the real simulation, materials, colliders and volumes. Skips a module that is not merged yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { VFX_PRESETS } from '../app/src/main/assets/js/vfx-presets.mjs';

const url = name => new URL(`../app/src/main/assets/js/${name}`, import.meta.url);
const needs = (...names) => ({ skip: names.filter(n => !existsSync(url(n))).map(n => `${n} is not merged`).join(', ') || false });

test('every effect emits, stays inside its limits, near the origin and off the floor', needs('vfx-sim.mjs', 'vfx-collide.mjs'), async () => {
  const { createSimulation } = await import(url('vfx-sim.mjs')), { createColliders } = await import(url('vfx-collide.mjs'));
  for (const p of VFX_PRESETS) {
    const colliders = createColliders(p.colliders);
    const sim = createSimulation(p, { collide: (...a) => colliders.collide(...a) }), reach = p.id === 'clouds' ? 90 : 20;
    const seconds = p.loop ? Math.min(20, Math.max(8, p.duration)) : p.duration + 2;
    for (let i = 0; i < seconds * 60; i++) {
      sim.step(1 / 60);
      for (const { def, pool } of sim.emitters) for (let k = 0; k < pool.count * 3; k++) {
        assert.ok(Math.abs(pool.position[k]) < reach, `${p.id}/${def.id} strays to ${pool.position[k]}`);
        if (k % 3 === 1 && def.collision.enabled) assert.ok(pool.position[k] >= -.01, `${p.id}/${def.id} falls through the floor`);
      }
    }
    const stats = sim.stats();
    for (const e of stats.emitters) assert.ok(e.spawned > 0 && e.dropped === 0, `${p.id}/${e.id} spawned ${e.spawned}, dropped ${e.dropped}`);
    if (!p.loop) assert.equal(stats.live, 0, `${p.id} never finishes`);
    sim.dispose();
  }
});
test('every material is accepted by the material module', needs('vfx-materials.mjs'), async () => {
  const { normalizeMaterial } = await import(url('vfx-materials.mjs'));
  for (const p of VFX_PRESETS) for (const m of p.materials) assert.doesNotThrow(() => normalizeMaterial(m), `${p.id}/${m.id}`);
});
test('every volume steps as the kind it was authored as', needs('vfx-volume.mjs', 'vfx-volume-solver.mjs'), async () => {
  const { createVolume, normalizeVolume } = await import(url('vfx-volume.mjs'));
  for (const v of VFX_PRESETS.flatMap(p => p.volumes)) {
    assert.equal(normalizeVolume(v).kind, v.type);
    const volume = createVolume(v);
    volume.step(1 / 30); volume.dispose();
  }
});
