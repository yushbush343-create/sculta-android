import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { simOptions } from '../app/src/main/assets/js/vfx-runtime.mjs';
import { VFX_PRESETS } from '../app/src/main/assets/js/vfx-presets.mjs';
import { applyProfile } from '../app/src/main/assets/js/vfx-quality.mjs';
import { createVolume, dispatchVolumeEvents } from '../app/src/main/assets/js/vfx-volume.mjs';
import { createVfxStore } from '../app/src/main/assets/js/vfx-store.mjs';
import { createProject, parseProject, serializeProject } from '../app/src/main/assets/js/project-core.mjs';

test('every preset runs through sim, collisions, interactions, graph hooks and volumes', () => {
  assert.ok(VFX_PRESETS.length >= 20);
  for (const preset of VFX_PRESETS) {
    const { asset } = applyProfile(preset, 'low');
    const sim = createSimulation(asset, simOptions(asset));
    const volumes = asset.volumes.map(createVolume);
    let spawned = 0;
    for (let i = 0; i < 60; i++) {
      sim.step(1 / 30);
      for (const v of volumes) { v.step(1 / 30); dispatchVolumeEvents(v, sim); }
    }
    for (const { pool } of sim.emitters) {
      spawned += pool.count;
      assert.ok(pool.position.subarray(0, pool.count * 3).every(Number.isFinite), preset.id);
    }
    assert.ok(spawned > 0 || sim.stats().spawned > 0 || volumes.length > 0, preset.id);
    sim.dispose(); for (const v of volumes) v.dispose();
  }
});
test('a graph emitter runs inside the simulation', () => {
  const graph = { version: 1, nodes: [{ id: 'v', type: 'vector', params: { value: [0, 3, 0] } }, { id: 'o', type: 'setVelocity', params: {} }],
    edges: [{ from: ['v', 'out'], to: ['o', 'value'] }] };
  const asset = { emitters: [{ id: 'a', graph }] };
  const sim = createSimulation(asset, simOptions({ colliders: [] }));
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  const { pool } = sim.emitters[0];
  assert.ok(pool.count > 0);
  assert.equal(pool.velocity[1], 3);
});
test('the effect is saved in the project and reloaded, and MCP commands edit it', () => {
  const store = createVfxStore();
  store.run('sculta_vfx_add_preset', { id: VFX_PRESETS[0].id });
  assert.equal(store.run('sculta_vfx_get').effect.id, VFX_PRESETS[0].id);
  assert.match(store.run('sculta_vfx_roblox').script, /Sculta/);
  assert.throws(() => store.run('sculta_vfx_set', { effect: '{"version":9}' }), /newer/);
  const project = createProject({ name: 'p', script: 'cube', workspace: { position: [1, 1, 1], target: [0, 0, 0], vfx: store.asset } });
  assert.deepEqual(parseProject(serializeProject(project)).workspace.vfx, store.asset);
});
