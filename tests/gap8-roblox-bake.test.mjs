// G8.29 flipbook framing, pictures and the export package. Drawing itself needs WebGL: see gap8-roblox-browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { VFX_PRESETS, getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { packVfx, unpackVfx, bakeDescriptor, mapToRoblox, exportRoblox, robloxGrid } from '../app/src/main/assets/js/vfx-roblox.mjs';
import { finishSheet, encodePng, materialImage } from '../app/src/main/assets/js/vfx-bake.mjs';

const fx = (emitter = {}, extra = {}) => normalizeAsset({ id: 'fx', emitters: [{ id: 'a', ...emitter }], ...extra });
const tex = s => s.match(/Texture = (.+),/g) ?? [];

test('every preset survives two .sculta round trips byte for byte', () => {
  for (const p of VFX_PRESETS) {
    const bytes = packVfx(getPreset(p.id)), back = unpackVfx(bytes);
    assert.deepEqual(packVfx(back), bytes, p.id);
    for (const k of ['emitters', 'volumes', 'materials', 'colliders', 'parameters']) assert.deepEqual(back[k], normalizeAsset(getPreset(p.id))[k], p.id + k);
  }
});
test('flipbook sheets are 1024 px, the only size Roblox documents as playing', () => {
  const b = bakeDescriptor(fx(), 'emitter:a');
  assert.equal(b.sheet, 1024); assert.equal(b.sheet % b.cols, 0);
  assert.throws(() => bakeDescriptor(fx(), 'emitter:a', { sheet: 2048 }));
});
test('framing is measured: a force that bends the path moves the camera', () => {
  const still = { spawn: { rate: 30 }, init: { speed: [0, 0], size: [.1, .1], lifetime: [1, 1] } };
  const a = bakeDescriptor(fx(still), 'emitter:a').camera;
  const b = bakeDescriptor(fx({ ...still, forces: [{ type: 'wind', vector: [10, 0, 0], strength: 2 }] }), 'emitter:a').camera;
  assert.ok(a.width < .6 && Math.abs(a.center[0]) < .01, JSON.stringify(a));
  assert.ok(b.width > 3 && b.center[0] > 1, JSON.stringify(b));
  assert.ok(a.width > .1, 'includes the clear border');
});
test('an explosion plays once even when the effect loops; volumes use their real default size', () => {
  const asset = normalizeAsset({ id: 'x', volumes: [{ id: 'v', kind: 'explosion' }, { id: 's', kind: 'smoke' }] });
  const v = bakeDescriptor(asset, 'volume:v'), s = bakeDescriptor(asset, 'volume:s');
  assert.equal(v.mode, 'OneShot'); assert.equal(v.frames[0].time, 0); assert.ok(v.camera.width >= 6);
  assert.equal(s.mode, 'Loop'); assert.ok(s.frames[0].time >= s.duration, 'starts a whole cycle in'); assert.ok(s.camera.height >= 3);
  assert.ok(s.fade > 0 && v.fade === 0);
});
test('missing image ids are listed at the top of the script; chosen flipbooks replace the emitter', () => {
  const asset = fx({ render: { material: 'soot' }, forces: [{ type: 'vortex' }] }, { materials: [{ id: 'soot', texture: { type: 'smoke' }, flipbook: { cols: 5, rows: 2, mode: 'loop', fps: 10 } }] });
  const plain = exportRoblox(asset);
  assert.match(plain.script, /\["material:soot"\] = "", -- ImageA\.png/);
  assert.deepEqual(tex(plain.script), ['Texture = image("material:soot"),']);
  assert.match(plain.script, /ParticleFlipbookLayout\.Grid4x4/); assert.match(plain.script, /FlipbookFramerate = NumberRange\.new\(16, 16\)/);
  const flat = exportRoblox(asset, { flipbooks: ['emitter:a'] });
  assert.deepEqual(flat.images, [{ key: 'emitter:a', file: 'ImageA.png' }]);
  assert.match(flat.script, /FlipbookBlendFrames = true/);
  const done = exportRoblox(asset, { flipbooks: ['emitter:a'], bakes: { 'emitter:a': 'rbxassetid://12' } });
  assert.deepEqual(done.images, []); assert.match(done.script, /Texture = "rbxassetid:\/\/12"/);
  assert.throws(() => mapToRoblox(asset, { flipbooks: ['emitter:zz'] }), /Nothing to bake/);
});
test('an emitter that only other emitters start is reported and offered as a flipbook', () => {
  const r = mapToRoblox(normalizeAsset({ id: 'x', emitters: [{ id: 'a', links: [{ on: 'death', emitter: 'b' }] }, { id: 'b', spawn: { rate: 0 } }] }));
  assert.ok(r.losses.some(l => l.emitter === 'b' && l.feature === 'links' && l.level === 'lost'));
  assert.deepEqual(r.bakes.map(b => b.source), ['emitter:a', 'emitter:b']);
});
test('sheet grids that do not divide 1024 are repacked, and sprite sheets that cannot be are reported', () => {
  assert.deepEqual(robloxGrid(3), 2); assert.equal(robloxGrid(16), 4); assert.equal(robloxGrid(200), 8);
  const r = mapToRoblox(fx({ render: { material: 'm' } }, { materials: [{ id: 'm', texture: { type: 'sheet', sheet: 's' }, flipbook: { cols: 3, rows: 3 } }] }));
  assert.ok(r.losses.some(l => l.feature === 'material.flipbook' && l.level === 'lost'));
});

test('finished sheets have clear borders, straight alpha, no dark fringe and a joined loop', () => {
  const d = { sheet: 8, cols: 2, rows: 2, cell: 4, padding: 1, fade: 1 };
  const frame = (r, a) => { const f = new Uint8Array(64); for (let i = 0; i < 16; i++) f.set([r, 0, 0, a], i * 4); return f; };
  const { rgba, clipped } = finishSheet(d, [frame(64, 128), frame(100, 0), frame(0, 0), frame(200, 200)], [frame(0, 0)]);
  const at = (x, y) => [...rgba.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
  assert.deepEqual(at(1, 1), [128, 0, 0, 128]);
  assert.deepEqual(at(0, 0), [128, 0, 0, 0], 'clear, but keeps the colour next to it');
  assert.deepEqual(at(5, 1), [255, 0, 0, 100], 'additive light becomes alpha');
  assert.deepEqual(at(5, 5), [255, 0, 0, 100], 'half way back to the frame before the first');
  assert.ok(clipped > 0);
});
test('the PNG holds exactly the pixels, straight alpha included', async () => {
  const n = 64, px = Uint8ClampedArray.from({ length: n * n * 4 }, (_, i) => (i * 37) & 255), png = await encodePng(px, n);
  const b = Buffer.from(png), parts = [];
  assert.equal(b.toString('latin1', 1, 4), 'PNG'); assert.equal(b.readUInt32BE(16), n);
  for (let at = 8; at < b.length;) { const len = b.readUInt32BE(at); if (b.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + len)); at += len + 12; }
  const raw = inflateSync(Buffer.concat(parts)), out = new Uint8ClampedArray(px.length), row = n * 4;
  for (let y = 0; y < n; y++) { assert.equal(raw[y * (row + 1)], 1); for (let x = 0; x < row; x++) out[y * row + x] = (raw[y * (row + 1) + 1 + x] + (x < 4 ? 0 : out[y * row + x - 4])) & 255; }
  assert.deepEqual(out, px);
});
test('material pictures: stills fit Roblox, flipbooks become 1024 px square grids, imported sheets are left to the person', () => {
  assert.equal(materialImage({ id: 'm', texture: { type: 'glow', size: 32 } }).size, 64);
  const book = materialImage({ id: 'm', texture: { type: 'smoke' }, flipbook: { cols: 5, rows: 2 } });
  assert.equal(book.size, 1024); assert.equal(book.rgba.length, 1024 * 1024 * 4);
  assert.equal(materialImage({ id: 'm', texture: { type: 'sheet', sheet: 's' } }), null);
});
