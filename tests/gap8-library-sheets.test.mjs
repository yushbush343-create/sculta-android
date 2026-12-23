import test from 'node:test';
import assert from 'node:assert/strict';
import { createVfxLibrary } from '../app/src/main/assets/js/vfx-library.mjs';
import { getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { createVfxStore } from '../app/src/main/assets/js/vfx-store.mjs';

// Real 1x1 PNG with a complete IHDR/IDAT/IEND; its pixels are irrelevant to the storage tests.
const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFPsAAAAASUVORK5CYII=';
const record = (name = 'Original') => ({ data, options: { id: 'sheet', name, cols: 1, rows: 1, frames: 1, fps: 6, colorSpace: 'srgb', blend: 'alpha', alpha: 'straight', order: 'row', licence: 'test original fixture' } });
const effect = () => {
  const a = { ...getPreset('candle'), id: 'mine' };
  a.materials[0].texture = { type: 'sheet', sheet: 'sheet' };
  a.materials[0].flipbook = { cols: 1, rows: 1, frames: 1, fps: 6 };
  return a;
};
const mem = () => ({ map: new Map(), getItem(k) { return this.map.get(k) ?? null; }, setItem(k,v) { this.map.set(k,v); } });

test('sheet originals travel with an effect through save, reload, export and import without recoding', () => {
  const storage = mem(), lib = createVfxLibrary({ storage }), r = record();
  lib.save(effect(), { sheets: [r] });
  const again = createVfxLibrary({ storage });
  assert.deepEqual(again.sheetRecords('mine'), [r]);
  const exported = again.exportPackage(['mine']).text;
  const dest = createVfxLibrary({ storage: mem() });
  assert.deepEqual(dest.importPackage(exported).imported, [{ from: 'mine', id: 'mine' }]);
  assert.deepEqual(dest.sheetRecords('mine'), [r]);
  assert.deepEqual(dest.get('mine'), again.get('mine'));
});
test('same sheet id with different metadata remains independent across revisions and effects', () => {
  const lib = createVfxLibrary({ storage: mem() });
  const original = record(), changed = record('Edited');
  assert.equal(lib.save(effect(), { sheets: [original] }).revision, 1);
  assert.equal(lib.save(effect(), { sheets: [changed] }).revision, 2);
  lib.save({ ...effect(), id: 'elsewhere' }, { sheets: [changed] });
  lib.restore('mine', 1);
  assert.deepEqual(lib.sheetRecords('mine'), [original]);
  assert.deepEqual(lib.sheetRecords('elsewhere'), [changed]);
  const copy = createVfxLibrary({ storage: mem() });
  const imported = copy.importPackage(lib.exportPackage(['mine','elsewhere']).text);
  assert.equal(imported.imported.length, 2);
  assert.deepEqual(copy.sheetRecords('mine'), [original]);
  assert.deepEqual(copy.sheetRecords('elsewhere'), [changed]);
});
test('missing or invalid sheet records refuse explicit save and do not delete prior effects', () => {
  const lib = createVfxLibrary({ storage: mem() });
  lib.save(effect(),{sheets:[record()]});
  assert.throws(()=>lib.save(effect(),{sheets:[]}),/missing/i);
  assert.throws(()=>lib.save(effect(),{sheets:[{...record(),data:'data:image/png;base64,iVBORw0KGgo='}]}),/sheet/i);
  assert.deepEqual(lib.sheetRecords('mine'),[record()]);
});
test('store restores a whole set of sheets atomically, leaves old records if decode fails', async () => {
  const store = createVfxStore(), a = record();
  store.set(effect());
  await store.mergeSheets([a], { decode: async () => ({ width:1, height:1, rgba:new Uint8Array([20,40,60,255]) }) });
  assert.deepEqual(store.sheetRecords(),[a]);
  assert.deepEqual(Array.from(store.sheets.sheet.rgba),[20,40,60,255]);
  await assert.rejects(store.mergeSheets([record('New'),{...record(), options:{...a.options,id:'other'},data:'bad'}]),/sheet/i);
  assert.deepEqual(store.sheetRecords(),[a]);
});
