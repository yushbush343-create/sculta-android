import test from 'node:test';
import assert from 'node:assert/strict';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { simOptions } from '../app/src/main/assets/js/vfx-runtime.mjs';

test('every benchmark effect exposes a working, editable lifecycle graph', () => {
  for (const preset of VFX_PRESETS) {
    const asset = getPreset(preset.id);
    const main = asset.emitters[0];
    assert.ok(main.graph?.nodes.some(n => n.type === 'curve'), preset.id);
    assert.ok(main.graph?.nodes.some(n => n.type === 'setAlpha'), preset.id);
    const control = asset.parameters.find(p => p.id === preset.id + '-opacity');
    assert.ok(control, preset.id);
    const a = createSimulation(asset, simOptions(asset));
    control.value = 0;
    const b = createSimulation(asset, simOptions(asset));
    let visible = false;
    for (let i = 0; i < 120; i++) {
      a.step(1 / 60); b.step(1 / 60);
      const pa = a.emitters[0].pool, pb = b.emitters[0].pool;
      assert.equal(pa.count, pb.count, preset.id);
      for (let j = 0; j < pa.count; j++) {
        assert.equal(pb.color[j * 4 + 3], 0, preset.id);
        visible ||= pa.color[j * 4 + 3] > 0;
        assert.equal(pa.position[j * 3], pb.position[j * 3], preset.id);
      }
      if (visible) break;
    }
    assert.ok(visible, preset.id);
    a.dispose(); b.dispose();
  }
});

test('different presets have independent parameter IDs and graph settings', async () => {
  const { mergePreset, sectionProblems } = await import('../app/src/main/assets/js/vfx-editor-state.mjs');
  const snow = getPreset('snow'), rain = getPreset('rain');
  const merged = mergePreset(snow, rain).asset;
  assert.equal(merged.parameters.length, 2);
  assert.deepEqual(sectionProblems(merged), []);
  assert.equal(merged.emitters[0].graph.nodes.find(n => n.type === 'parameter').params.name, 'snow-opacity');
  assert.equal(merged.emitters[snow.emitters.length].graph.nodes.find(n => n.type === 'parameter').params.name, 'rain-opacity');
});
