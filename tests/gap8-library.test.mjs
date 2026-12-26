import test from 'node:test';
import assert from 'node:assert/strict';
import { createVfxLibrary, vfxThumbnail, LIBRARY_KEY } from '../app/src/main/assets/js/vfx-library.mjs';
import { ALL_EFFECTS, getEffect } from '../app/src/main/assets/js/vfx-catalogue.mjs';

const fake = (start = {}) => {
  const map = new Map(Object.entries(start));
  return { map, getItem: k => map.get(k) ?? null, setItem(k, v) { if (this.full) throw Error('QuotaExceededError'); map.set(k, String(v)); } };
};
const mine = (id = 'mine', extra = {}) => ({ ...getEffect('candle'), id, name: 'My flame', ...extra });
const codes = r => r.diagnostics.map(d => d.code);

test('search covers names and tags of built-in and user effects', () => {
  const lib = createVfxLibrary({ storage: fake() });
  assert.equal(lib.search().length, ALL_EFFECTS.length);
  lib.save(mine('blue', { name: 'Azul', tags: ['Special'] }));
  assert.deepEqual(lib.search({ text: 'azul' }).map(e => e.id), ['blue']);
  assert.deepEqual(lib.search({ tags: ['special'] }).map(e => e.id), ['blue']);
  assert.deepEqual(lib.search({ source: 'user' }).map(e => e.id), ['blue']);
  assert.equal(lib.search({ source: 'builtin' }).length, ALL_EFFECTS.length);
  assert.ok(lib.search({ text: 'fire smoke' }).length >= 1);
  assert.deepEqual(lib.search({ text: 'zzz' }), []);
  assert.ok(lib.tags().includes('special') && lib.tags().includes('fire'));
});
test('favourites persist for built-in and user effects', () => {
  const storage = fake(), lib = createVfxLibrary({ storage });
  lib.save(mine());
  lib.setFavourite('rain', true); lib.setFavourite('mine', true); lib.setFavourite('rain', true);
  const again = createVfxLibrary({ storage });
  assert.deepEqual(again.search({ favourites: true }).map(e => e.id).sort(), ['mine', 'rain']);
  again.setFavourite('rain', false); again.remove('mine');
  assert.deepEqual(again.search({ favourites: true }), []);
  assert.throws(() => lib.setFavourite('none', true), /none/);
});
test('saving again adds a revision, and an old revision can be restored', () => {
  const lib = createVfxLibrary({ storage: fake() });
  assert.equal(lib.save(mine('m', { name: 'v1' })).revision, 1);
  assert.equal(lib.save(mine('m', { name: 'v2' })).revision, 2);
  assert.equal(lib.save(mine('m', { name: 'v2' })).revision, 2, 'an unchanged save adds nothing');
  assert.deepEqual(lib.revisions('m').map(r => [r.revision, r.name]), [[2, 'v2'], [1, 'v1']]);
  assert.equal(lib.restore('m', 1).revision, 3);
  assert.equal(lib.get('m').name, 'v1');
  for (let i = 0; i < 9; i++) lib.save(mine('m', { name: 'n' + i }));
  assert.equal(lib.revisions('m').length, 6);
  assert.throws(() => lib.restore('m', 1), /revision/i);
  const a = lib.get('m'); a.name = 'mutated';
  assert.equal(lib.get('m').name, 'n8');
});
test('built-in effects cannot be replaced or removed, and bad effects are refused', () => {
  const lib = createVfxLibrary({ storage: fake() });
  assert.throws(() => lib.save(mine('rain')), /built-in/);
  assert.throws(() => lib.remove('rain'), /built-in/);
  assert.throws(() => lib.save({ emitters: 4 }));
  assert.throws(() => lib.save(mine('m', { materials: [] })), /flame|material/);
  assert.throws(() => lib.get('__proto__'), /__proto__/);
});
test('a full device keeps the earlier library', () => {
  const storage = fake(), lib = createVfxLibrary({ storage });
  lib.save(mine('a')); storage.full = true;
  assert.throws(() => lib.save(mine('b')), /Quota/);
  assert.deepEqual(lib.search({ source: 'user' }).map(e => e.id), ['a']);
});
test('two open libraries on one storage do not overwrite each other', () => {
  const storage = fake(), a = createVfxLibrary({ storage }), b = createVfxLibrary({ storage });
  a.save(mine('a')); b.save(mine('b'));
  assert.deepEqual(a.search({ source: 'user' }).map(e => e.id).sort(), ['a', 'b']);
});
test('damaged storage is reported and kept, never silently discarded', () => {
  let storage = fake({ [LIBRARY_KEY]: '{oops' }), lib = createVfxLibrary({ storage });
  assert.deepEqual(lib.diagnostics().map(d => d.code), ['storage-corrupt']);
  lib.save(mine());
  assert.equal(storage.map.get(LIBRARY_KEY + '.damaged'), '{oops');
  assert.equal(createVfxLibrary({ storage }).get('mine').id, 'mine');

  storage = fake({ [LIBRARY_KEY]: JSON.stringify({ schema: 'sculta.vfx-library', version: 1, favourites: ['rain', 7], effects: [
    { revision: 1, asset: mine('ok') }, { revision: 1, asset: { id: 'bad', emitters: 5 } }, null] }) });
  lib = createVfxLibrary({ storage });
  assert.deepEqual(lib.search({ source: 'user' }).map(e => e.id), ['ok']);
  assert.deepEqual(lib.diagnostics().map(d => [d.code, d.path]), [['effect-invalid', 'effects[1]'], ['effect-invalid', 'effects[2]']]);
  lib.save(mine('new'));
  assert.equal(createVfxLibrary({ storage }).diagnostics().length, 2, 'unreadable entries stay in storage');
});
test('a version 0 library migrates and a newer one is left alone', () => {
  const { version, ...old } = mine('old');
  let storage = fake({ [LIBRARY_KEY]: JSON.stringify([old]) });
  const lib = createVfxLibrary({ storage });
  assert.equal(lib.get('old').version, 1);
  lib.setFavourite('old', true);
  assert.equal(JSON.parse(storage.map.get(LIBRARY_KEY)).version, 1);
  const raw = JSON.stringify({ schema: 'sculta.vfx-library', version: 2, effects: [] });
  storage = fake({ [LIBRARY_KEY]: raw });
  const newer = createVfxLibrary({ storage });
  assert.deepEqual(newer.diagnostics().map(d => d.code), ['storage-newer']);
  assert.throws(() => newer.save(mine()), /newer/);
  assert.equal(storage.map.get(LIBRARY_KEY), raw);
});
test('a package round trips into another library', () => {
  const a = createVfxLibrary({ storage: fake() }), b = createVfxLibrary({ storage: fake() });
  a.save(mine());
  const r = b.importPackage(a.exportPackage(['mine', 'rain']).text);
  assert.deepEqual(r.imported, [{ from: 'mine', id: 'mine' }, { from: 'rain', id: 'rain-2' }]);
  assert.deepEqual(b.get('mine'), a.get('mine'));
  assert.deepEqual({ ...b.get('rain-2'), id: 'rain' }, a.get('rain'));
});
test('packages carry texture dependencies and refuse to go without them', () => {
  const lib = createVfxLibrary({ storage: fake() });
  const png = 'data:image/png;base64,iVBORw0KGgo=', a = mine();
  a.materials[0].texture = { type: 'sheet', sheet: 'sheet' };
  lib.save(a);
  assert.throws(() => lib.exportPackage(['mine']), /sheet/);
  const { text } = lib.exportPackage(['mine'], { textures: { sheet: png, unused: png } });
  assert.deepEqual(JSON.parse(text).dependencies.textures, [{ id: 'sheet', data: png }]);
  const ok = createVfxLibrary({ storage: fake() }).importPackage(text);
  assert.deepEqual(ok.textures, { sheet: png });
  const pkg = JSON.parse(text);
  pkg.dependencies.textures[0].data = 'https://example.com/x.png';
  const bad = createVfxLibrary({ storage: fake() }).importPackage(pkg);
  assert.deepEqual(codes(bad), ['texture-invalid', 'dependency-missing']);
  assert.deepEqual(bad.imported, []);
  // A texture this device already has is enough.
  pkg.dependencies.textures = [];
  assert.equal(createVfxLibrary({ storage: fake() }).importPackage(pkg, { hasTexture: id => id === 'sheet' }).imported.length, 1);
});
test('import conflicts rename, replace or skip', () => {
  const lib = createVfxLibrary({ storage: fake() });
  lib.save(mine('m', { name: 'here' }));
  const pkg = mine('m', { name: 'incoming' });
  assert.deepEqual(lib.importPackage(pkg).imported, [{ from: 'm', id: 'm-2' }]);
  assert.equal(lib.get('m').name, 'here');
  assert.deepEqual(codes(lib.importPackage(pkg, { onConflict: 'skip' })), ['effect-skipped']);
  assert.deepEqual(lib.importPackage(pkg, { onConflict: 'replace' }).imported, [{ from: 'm', id: 'm' }]);
  assert.equal(lib.get('m').name, 'incoming');
  assert.equal(lib.revisions('m').length, 2);
  const long = 'x'.repeat(48);
  lib.save(mine(long));
  assert.equal(lib.importPackage(mine(long)).imported[0].id, 'x'.repeat(46) + '-2');
});
test('malformed packages give diagnostics, keep the good effects and never throw', () => {
  const lib = createVfxLibrary({ storage: fake() });
  const only = input => { const r = lib.importPackage(input); assert.deepEqual(r.imported, []); return codes(r); };
  assert.deepEqual(only('{"a":'), ['package-json']);
  for (const v of [null, 5, 'null', [], {}, { schema: 'other' }]) assert.equal(only(v).length, 1);
  assert.deepEqual(only({ schema: 'sculta.vfx-package', version: 9, effects: [] }), ['package-newer']);
  assert.deepEqual(only({ schema: 'sculta.vfx-package', version: 1, effects: 'x' }), ['package-invalid']);
  assert.deepEqual(only('x'.repeat(17 * 1024 * 1024)), ['package-size']);
  const r = lib.importPackage({ schema: 'sculta.vfx-package', version: 1, effects: [mine('good'), { id: 'b', emitters: [{ id: 'a', max: -1 }] }, { id: 'n', version: 9 }, null] });
  assert.deepEqual(r.imported.map(i => i.id), ['good']);
  assert.deepEqual(r.diagnostics.map(d => d.path), ['effects[1]', 'effects[2]', 'effects[3]']);
  assert.match(r.diagnostics[0].message, /particle limit/);
});
test('thumbnails are deterministic, finite, self-contained swatches that differ per effect', () => {
  const lib = createVfxLibrary({ storage: fake() }), seen = new Set();
  for (const { id } of lib.search()) {
    const url = lib.thumbnail(id), svg = decodeURIComponent(url.split(',')[1]);
    assert.equal(url, vfxThumbnail(getEffect(id)));
    assert.ok(url.startsWith('data:image/svg+xml,') && svg.endsWith('</svg>') && url.length < 24000, id);
    assert.doesNotMatch(svg, /NaN|Infinity|undefined|href|script/);
    seen.add(svg);
  }
  assert.equal(seen.size, ALL_EFFECTS.length);
  assert.match(vfxThumbnail({ emitters: [] }), /svg/);
});
