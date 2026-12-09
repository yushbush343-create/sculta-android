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
