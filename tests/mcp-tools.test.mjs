import {AI_TOOL_NAMES} from '../app/src/main/assets/js/ai-tools.mjs';
import { detailStyles } from '../app/src/main/assets/js/atlas.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCULTA_TOOLS, executeScultaTool } from '../app/src/main/assets/js/mcp-tools.mjs';
import { GAP5_MCP_TOOL_NAMES } from '../app/src/main/assets/js/gap5-rig-host.mjs';
import { GAP7_MCP_TOOL_NAMES } from '../app/src/main/assets/js/gap7-physics-host.mjs';

function context(overrides = {}) {
  return {
    getStatus: () => ({ ready: true, revision: 4 }),
    getScript: () => 'units("mm")\nbox(10, 10, 10)',
    setScript: (script) => ({ saved: true, length: script.length }),
    build: async (script) => ({ success: true, script, revision: 5 }),
    inspect: () => ({ observation: 'one solid', lint: 'no warnings' }),
    render: () => new Uint8Array([137, 80, 78, 71]),
    export: (format) => new Uint8Array([1, 2, 3, format.length]),
    undo: () => ({ undone: true }),
    ...overrides
  };
}

test('publishes the supported Sculta MCP tool catalogue', () => {
  const names = SCULTA_TOOLS.map((tool) => tool.name);
  assert.deepEqual(names, [
    'sculta_status',
    'sculta_get_script',
    'sculta_set_script',
    'sculta_build',
    'sculta_inspect',
    'sculta_render',
    'sculta_export',
    'sculta_material_get',
    'sculta_material_set',
    'sculta_material_preset',
    'sculta_undo', 'sculta_redo', 'sculta_controls', 'sculta_control_use', 'sculta_canvas_view', 'sculta_capabilities', 'sculta_scene', 'sculta_select',
    'sculta_transform', 'sculta_sculpt', 'sculta_paint',
    'sculta_surface_inspect','sculta_surface_preview','sculta_surface_uv','sculta_surface_apply',
    'sculta_surface_layer','sculta_surface_bake','sculta_surface_roblox','sculta_rig', 'sculta_pose',
    'sculta_keyframe', 'sculta_project', 'sculta_landscape_plan', 'sculta_sequence', 'sculta_blocky_character', 'sculta_monster', 'sculta_clothing', 'sculta_unwrap', 'sculta_surface_detail', 'sculta_rollback',
    ...GAP5_MCP_TOOL_NAMES,
    'sculta_cinematic_inspect','sculta_cinematic_set','sculta_cinematic_bake','sculta_roblox_animation_preflight',
    ...GAP7_MCP_TOOL_NAMES,
    'sculta_vfx_audio_presets', 'sculta_vfx_audio_get', 'sculta_vfx_audio_preset', 'sculta_vfx_audio_set', 'sculta_vfx_audio_measure', 'sculta_vfx_presets', 'sculta_vfx_get', 'sculta_vfx_add_preset', 'sculta_vfx_set', 'sculta_vfx_roblox',
    'sculta_vfx_search', 'sculta_vfx_mix', 'sculta_vfx_tune', 'sculta_vfx_vary', 'sculta_vfx_emitters', 'sculta_vfx_emitter_update', 'sculta_vfx_emitter_duplicate', 'sculta_vfx_emitter_remove', 'sculta_vfx_show', 'sculta_add_text', 'sculta_add_tree', 'sculta_scatter', 'sculta_add_shape', 'sculta_draw', 'sculta_quick_motion', 'sculta_flipbook_get', 'sculta_flipbook_edit', 'sculta_flipbook_render', 'sculta_flipbook_to_scene', 'sculta_starter_models', 'sculta_add_starter_model', 'sculta_remesh',
    "sculta_procedural_list_nodes","sculta_procedural_list_presets","sculta_procedural_get_graph","sculta_procedural_validate","sculta_procedural_metrics",
    ...AI_TOOL_NAMES
  ]);
  assert.equal(GAP5_MCP_TOOL_NAMES.length, 37);
  assert.equal(GAP7_MCP_TOOL_NAMES.length, 33);
  assert.equal(SCULTA_TOOLS.length, 151+AI_TOOL_NAMES.length);
  assert.equal(new Set(names).size, names.length);
  assert.ok(SCULTA_TOOLS.every((tool) => tool.inputSchema.type === 'object'));
});

test('returns runtime status and current editor script', async () => {
  assert.deepEqual(await executeScultaTool('sculta_status', {}, context()), {
    ready: true, revision: 4
  });
  assert.equal((await executeScultaTool('sculta_get_script', {}, context())).script,
    'units("mm")\nbox(10, 10, 10)');
});

test('sets a non-empty script through the app context', async () => {
  const result = await executeScultaTool('sculta_set_script', { script: 'box(2,2,2)' }, context());
  assert.deepEqual(result, { saved: true, length: 10 });
});

test('rejects empty and oversized scripts before dispatch', async () => {
  await assert.rejects(
    executeScultaTool('sculta_set_script', { script: '   ' }, context()),
    /non-empty/
  );
  await assert.rejects(
    executeScultaTool('sculta_set_script', { script: 'x'.repeat(1_000_001) }, context()),
    /1 MB/
  );
});

test('builds using the submitted script and returns the build result', async () => {
  const result = await executeScultaTool('sculta_build', { script: 'box(4,4,4)' }, context());
  assert.equal(result.success, true);
  assert.equal(result.revision, 5);
  assert.equal(result.script, 'box(4,4,4)');
});

test('returns geometry inspection details', async () => {
  assert.deepEqual(await executeScultaTool('sculta_inspect', {}, context()), {
    observation: 'one solid', lint: 'no warnings'
  });
});

test('encodes preview and export bytes as base64', async () => {
  const rendered = await executeScultaTool('sculta_render', {}, context());
  assert.equal(rendered.mimeType, 'image/png');
  assert.equal(rendered.data, 'iVBORw==');
  const exported = await executeScultaTool('sculta_export', { format: 'stl' }, context());
  assert.equal(exported.filename, 'sculta-model.stl');
  assert.equal(exported.data, 'AQIDAw==');
});

test('rejects unsupported export formats and unknown tools', async () => {
  await assert.rejects(executeScultaTool('sculta_export', { format: 'exe' }, context()), /Unsupported/);
  await assert.rejects(executeScultaTool('not_a_tool', {}, context()), /Unknown Sculta tool/);
});

test('exposes selected-object material settings through MCP', async () => {
  const calls = [];
  const ctx = context({
    getMaterial: () => ({ color: '#ffffff', metalness: 0.4 }),
    setMaterial: (changes) => { calls.push(changes); return { color: changes.color }; },
    applyMaterialPreset: (name) => ({ preset: name })
  });
  assert.deepEqual(await executeScultaTool('sculta_material_get', {}, ctx), { color: '#ffffff', metalness: 0.4 });
  assert.deepEqual(await executeScultaTool('sculta_material_set', { color: '#ff0000', roughness: 0.2 }, ctx), { color: '#ff0000' });
  assert.deepEqual(calls, [{ color: '#ff0000', roughness: 0.2 }]);
  assert.deepEqual(await executeScultaTool('sculta_material_preset', { name: 'metal' }, ctx), { preset: 'metal' });
});

test('blocky characters reach the app and need review', async () => {
  const args = { style: 'Toon', scale: 110, shirt: '#112233' };
  const seen = [];
  await executeScultaTool('sculta_blocky_character', args, context({ blockyCharacter: async (a) => { seen.push(a); return { success: true }; } }));
  assert.deepEqual(seen, [args]);
  const entry = SCULTA_TOOLS.find((t) => t.name === 'sculta_blocky_character');
  assert.equal(entry.annotations.destructiveHint, true);
  const { blockyStyles, blockyColors } = await import('../app/src/main/assets/js/blocky.mjs');
  assert.deepEqual(entry.inputSchema.properties.style.enum, Object.keys(blockyStyles));
  for (const key of blockyColors) assert.ok(entry.inputSchema.properties[key]);
});

test('monsters reach the app and need review', async () => {
  const args = { kind: 'Hound', size: 120, bulk: 100, detail: 'game' };
  const seen = [];
  await executeScultaTool('sculta_monster', args, context({ monster: async (a) => { seen.push(a); return { success: true }; } }));
  assert.deepEqual(seen, [args]);
  const entry = SCULTA_TOOLS.find((t) => t.name === 'sculta_monster');
  assert.equal(entry.annotations.destructiveHint, true);
  const { monsterKinds, monsterOptions } = await import('../app/src/main/assets/js/monster.mjs');
  assert.deepEqual(entry.inputSchema.properties.kind.enum, Object.keys(monsterKinds));
  for (const [key, rule] of Object.entries(monsterOptions)) {
    const schema = entry.inputSchema.properties[key];
    assert.deepEqual(rule.values ? schema.enum : [schema.minimum, schema.maximum], rule.values ?? [rule.min, rule.max], key);
  }
});

test('unwrap reaches the app and needs review', async () => {
  const args = { target: 'all', size: 512 };
  assert.deepEqual(await executeScultaTool('sculta_unwrap', args, context({ unwrap: (a) => a })), args);
  assert.equal(SCULTA_TOOLS.find((t) => t.name === 'sculta_unwrap').annotations.destructiveHint, true);
});

test('surface detail reaches the app and needs review', async () => {
  const args = { style: 'scars', strength: 60, seed: 2, size: 512 };
  assert.deepEqual(await executeScultaTool('sculta_surface_detail', args, context({ surfaceDetail: (a) => a })), args);
  const entry = SCULTA_TOOLS.find((t) => t.name === 'sculta_surface_detail');
  assert.equal(entry.annotations.destructiveHint, true);
  assert.deepEqual(entry.inputSchema.properties.style.enum, detailStyles);
});

test('clothing reaches the app and needs review', async () => {
  const args = { type: 'shirt', damage: 40, color: '#334455', seed: 2 };
  assert.deepEqual(await executeScultaTool('sculta_clothing', args, context({ clothing: (a) => a })), args);
  assert.equal(SCULTA_TOOLS.find((t) => t.name === 'sculta_clothing').annotations.destructiveHint, true);
});
