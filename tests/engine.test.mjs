import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadSculta } from '../app/src/main/assets/engine/sculta-edge.mjs';

const DEFAULT_FLANGE = `units("mm")
flange = box(80, 40, 8)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(10, 20))
  | cut(cyl(3, 20), at=[(-28,-12,0), (-28,12,0), (28,-12,0), (28,12,0)])
`;

test('default flange evaluates strictly and produces a fresh preview', async () => {
  const wasm = await readFile(new URL('../app/src/main/assets/engine/sculta.wasm', import.meta.url));
  const engine = await loadSculta(new Response(wasm));
  const session = engine.createSession();

  const result = session.eval(DEFAULT_FLANGE, { strict: true });
  assert.ok(result, 'strict eval should return a result');

  const png = session.exportScenePngBytes(720, 'quad');
  assert.ok(png instanceof Uint8Array, 'renderer should return PNG bytes');
  assert.ok(png.byteLength > 1000, 'rendered preview should contain image data');

  const inspection = session.inspect();
  assert.ok(inspection, 'geometry inspection should return a report');
  const lint = session.lint();
  assert.equal(typeof lint.clean, 'boolean', 'craftsmanship lint should expose clean status');

  if (typeof session.markRendered === 'function') {
    session.markRendered();
    if (typeof session.syncStatus === 'function') {
      assert.equal(session.syncStatus().stale_render, false, 'markRendered should clear render staleness');
    }
  }
});


test('fork WASM exports the complete named scene as a valid GLB 2.0 file', async () => {
  const wasm = await readFile(new URL('../app/src/main/assets/engine/sculta.wasm', import.meta.url));
  const engine = await loadSculta(new Response(wasm));
  const session = engine.createSession();

  try {
    session.eval(`units("mm")
base = box(10, 10, 2)
handle = box(2, 2, 8) | move(0, 0, 5)
`, { strict: true });

    const glb = session.exportSceneBytes('glb');
    assert.ok(glb instanceof Uint8Array, 'scene export should return binary bytes');
    assert.equal(new TextDecoder().decode(glb.subarray(0, 4)), 'glTF', 'GLB magic should be present');

    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    assert.equal(view.getUint32(4, true), 2, 'GLB version should be 2');
    assert.equal(view.getUint32(8, true), glb.byteLength, 'GLB header should report the exact file size');

    const jsonLength = view.getUint32(12, true);
    const jsonText = new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)).trim();
    const document = JSON.parse(jsonText);
    const names = (document.nodes || []).map((node) => node.name).filter(Boolean);
    assert.ok(names.includes('base'), 'scene GLB should preserve the base part name');
    assert.ok(names.includes('handle'), 'scene GLB should preserve the handle part name');
  } finally {
    session.free();
  }
});
