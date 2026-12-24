// Real WebGL check of the Roblox package. ROOT=app/src/main/assets node tests/gap8-roblox-browser.mjs [run.mjs that exports open()] [output folder]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const { open } = await import(path.resolve(process.argv[2] ?? path.join(import.meta.dirname, 'gap8-browser-kit.mjs'))), out = process.argv[3] ?? path.join(tmpdir(), 'sculta-gap8-roblox');
await mkdir(out, { recursive: true });
const { page, errors, close } = await open();
try {
  for (const [id, flipbooks] of [['fireball', undefined], ['candle', ['emitter:flame', 'emitter:smoke']], ['sparks-embers', ['emitter:embers']]]) {
    const r = await page.evaluate(async ([id, flipbooks]) => {
      const THREE = await import('/vendor/three/build/three.module.js'), { bakeRobloxPackage } = await import('/js/vfx-bake.mjs'), { getPreset } = await import('/js/vfx-presets.mjs');
      let last = 0, rising = true;
      const made = await bakeRobloxPackage({ THREE, asset: getPreset(id), flipbooks, onProgress: p => { rising &&= p >= last; last = p; } });
      let s = ''; for (const v of made.bytes) s += String.fromCharCode(v);
      return { zip: btoa(s), pictures: made.pictures, missing: made.missing, report: made.report, last, rising };
    }, [id, flipbooks]);
    await writeFile(path.join(out, `${id}.zip`), Buffer.from(r.zip, 'base64'));
    assert.ok(r.pictures.some(p => /^(emitter|volume):/.test(p.key)), id); assert.equal(r.last, 1); assert.ok(r.rising);
    // Embers are tiny in a flipbook cell; the report may say so for them, never for the others.
    if (id !== 'sparks-embers') assert.ok(!r.report.losses.some(l => /Almost nothing/.test(l.detail)), id);
    assert.ok(!r.report.losses.some(l => /past the edge/.test(l.detail)), id);
    console.log('ok', id, r.pictures.map(p => p.key).join(' '), JSON.stringify(r.report.counts));
  }
  const stopped = await page.evaluate(async () => {
    const THREE = await import('/vendor/three/build/three.module.js'), { renderFlipbook } = await import('/js/vfx-bake.mjs'), { getPreset } = await import('/js/vfx-presets.mjs');
    const c = new AbortController(); setTimeout(() => c.abort(), 50);
    return renderFlipbook({ THREE, asset: getPreset('candle'), source: 'emitter:flame', signal: c.signal }).then(() => 'finished', e => e.name);
  });
  assert.equal(stopped, 'AbortError');
  const bad = errors.filter(e => !/frame-ancestors|ReadPixels|GPU stall/.test(e));
  assert.deepEqual(bad, []);
  console.log('ok cancel, no shader or page errors');
} finally { await close(); }
