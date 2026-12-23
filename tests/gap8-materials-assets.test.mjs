import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { importSpriteSheet, inspectImage, sheetMaterial } from '../app/src/main/assets/js/vfx-assets.mjs';
import { normalizeMaterial } from '../app/src/main/assets/js/vfx-materials.mjs';

const chunk = (type, body) => { const b = Buffer.alloc(12 + body.length); b.writeUInt32BE(body.length); b.write(type, 4, 'latin1'); Buffer.from(body).copy(b, 8); return b; };
const png = (w, h, { color = 6, extra = [], data = deflateSync(Buffer.alloc((w * 4 + 1) * h)) } = {}) => {
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = color;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', data), chunk('IEND', [])]));
};
// Each cell is filled with its own reading number, so order mistakes show.
const pixels = (cols, rows, cell = 4, paint = n => [n + 1, 0, 0, 200], edge = 0) => {
  const width = cols * cell, rgba = new Uint8ClampedArray(width * rows * cell * 4);
  for (let y = 0; y < rows * cell; y++) for (let x = 0; x < width; x++) {
    const lx = x % cell, ly = y % cell, border = lx === 0 || ly === 0 || lx === cell - 1 || ly === cell - 1;
    rgba.set(border && !edge ? [0, 0, 0, 0] : paint((y / cell | 0) * cols + (x / cell | 0)), (y * width + x) * 4);
  }
  return { width, height: rows * cell, rgba };
};
const run = (image, options, bytes = png(image.width, image.height)) => importSpriteSheet(bytes, { cols: 2, rows: 2, licence: 'CC0-1.0', ...options }, { decode: async () => image });
const codes = (r, severity) => r.diagnostics.filter(d => !severity || d.severity === severity).map(d => d.code);

test('a good sheet imports with no complaints and becomes a material', async () => {
  const r = await run(pixels(2, 2), { id: 'spark', fps: 12, blend: 'additive' });
  assert.deepEqual([r.ok, r.diagnostics], [true, []]);
  assert.deepEqual([r.sheet.frames, r.sheet.cellWidth, r.sheet.colorSpace, r.sheet.source.format], [4, 4, 'srgb', 'png']);
  const m = normalizeMaterial(sheetMaterial(r.sheet));
  assert.deepEqual([m.texture.sheet, m.flipbook.cols, m.flipbook.fps, m.blend], ['spark', 2, 12, 'additive']);
});

test('column and bottom-up sheets are rewritten in reading order', async () => {
  const reds = r => [0, 1, 2, 3, 4, 5].map(f => r.sheet.rgba[(((f / 3 | 0) * 4 + 1) * 12 + (f % 3) * 4 + 1) * 4]);
  const opt = { cols: 3, rows: 2 };
  assert.deepEqual(reds(await run(pixels(3, 2), opt)), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(reds(await run(pixels(3, 2), { ...opt, order: 'column' })), [1, 4, 2, 5, 3, 6]);
  assert.deepEqual(reds(await run(pixels(3, 2), { ...opt, order: 'row-bottom' })), [4, 5, 6, 1, 2, 3]);
});

test('bad options and layouts are errors that name the problem', async () => {
  const image = pixels(2, 2);
  const cases = [[{ cols: 3 }, 'grid-mismatch'], [{ cols: 0 }, 'grid-invalid'], [{ rows: 1.5 }, 'grid-invalid'], [{ frames: 5 }, 'frames-invalid'],
    [{ frames: 0 }, 'frames-invalid'], [{ order: 'spiral' }, 'order-invalid'], [{ colorSpace: 'p3' }, 'color-space-invalid'],
    [{ blend: 'multiply' }, 'blend-invalid'], [{ fps: -1 }, 'fps-invalid'], [{ id: '../x' }, 'id-invalid'], [{ alpha: 'maybe' }, 'alpha-invalid']];
  for (const [options, code] of cases) {
    const r = await run(image, options);
    assert.deepEqual([r.ok, r.sheet, codes(r, 'error')], [false, null, [code]], JSON.stringify(options));
    assert.ok(r.diagnostics[0].message.length > 10);
  }
  assert.deepEqual(codes(await run(image, { cols: 0, blend: 'x', fps: NaN }), 'error'), ['grid-invalid', 'blend-invalid', 'fps-invalid']);
  assert.equal((await importSpriteSheet(png(8, 8), null, {})).ok, false);
});

test('malformed files stop before the decoder runs', async () => {
  let decoded = 0;
  const good = png(8, 8), decode = async () => { decoded++; return pixels(2, 2); };
  const cases = [[new Uint8Array(0), 'file-empty'], [new TextEncoder().encode('<svg></svg> not an image'), 'format-unknown'], [good.slice(0, 20), 'file-truncated'],
    [good.slice(0, good.length - 6), 'file-truncated'], [png(0, 8), 'size-invalid'], [png(60000, 60000, { data: [] }), 'size-too-large'],
    [png(8, 8, { extra: [chunk('acTL', Buffer.alloc(8))] }), 'animated-image'], ['text', 'file-invalid']];
  for (const [bytes, code] of cases) assert.deepEqual(codes(await importSpriteSheet(bytes, { cols: 2, rows: 2, licence: 'x' }, { decode })), [code]);
  assert.equal(decoded, 0);
  for (let i = 0; i < good.length; i++) {
    const broken = good.slice(); broken[i] ^= 0xff;
    assert.equal(typeof (await importSpriteSheet(broken, { cols: 2, rows: 2 }, { decode })).ok, 'boolean');
  }
});

test('decoder failures and lies are reported', async () => {
  const go = decode => importSpriteSheet(png(8, 8), { cols: 2, rows: 2, licence: 'x' }, { decode });
  assert.deepEqual(codes(await go(async () => { throw new Error('boom'); })), ['decode-failed']);
  assert.deepEqual(codes(await go(async () => pixels(1, 1))), ['decode-mismatch']);
  assert.deepEqual(codes(await go(async () => ({ width: 8, height: 8, rgba: new Uint8Array(3) }))), ['decode-mismatch']);
});

test('suspicious pictures import with a warning', async () => {
  const cell = 4;
  assert.deepEqual(codes(await run(pixels(2, 2, cell, n => (n === 1 ? [0, 0, 0, 0] : [9, 0, 0, 255]))), 'warning'), ['blank-frame']);
  assert.deepEqual(codes(await run(pixels(2, 2, cell, n => (n === 3 ? [0, 0, 0, 0] : [9, 0, 0, 255]))), 'warning'), ['trailing-blank']);
  assert.deepEqual(codes(await run(pixels(2, 2, cell, () => [0, 0, 0, 0])), 'error'), ['sheet-blank']);
  assert.deepEqual(codes(await run(pixels(2, 2, cell, n => [n, 0, 0, 255], 1)), 'warning'), ['opaque-alpha', 'edge-bleed']);
  assert.deepEqual(codes(await run(pixels(2, 2, cell, () => [255, 0, 0, 100]), { alpha: 'premultiplied', blend: 'premultiplied' }), 'warning'), ['premultiplied-glow']);
  assert.deepEqual(codes(await run(pixels(2, 2, cell, () => [50, 0, 0, 100]), { alpha: 'premultiplied', blend: 'alpha' }), 'error'), ['alpha-blend-mismatch']);
  assert.deepEqual(codes(await run(pixels(2, 2), { licence: undefined }), 'warning'), ['licence-missing']);
  const gamma = Buffer.alloc(4); gamma.writeUInt32BE(100000);
  assert.deepEqual(codes(await run(pixels(2, 2), {}, png(8, 8, { extra: [chunk('gAMA', gamma)] }))), ['color-space-mismatch']);
});

test('JPEG and WebP headers give their size and alpha', () => {
  const jpeg = new Uint8Array([255, 216, 255, 224, 0, 4, 0, 0, 255, 192, 0, 11, 8, 0, 16, 0, 32, 1, 1, 17, 0, 255, 217]);
  assert.deepEqual((({ format, width, height, alpha }) => [format, width, height, alpha])(inspectImage(jpeg)), ['jpeg', 32, 16, false]);
  const webp = Buffer.alloc(30); webp.write('RIFF'); webp.writeUInt32LE(22, 4); webp.write('WEBPVP8X', 8); webp.writeUInt32LE(10, 16);
  webp[20] = 0x10; webp.writeUIntLE(63, 24, 3); webp.writeUIntLE(31, 27, 3);
  assert.deepEqual((({ format, width, height, alpha }) => [format, width, height, alpha])(inspectImage(new Uint8Array(webp))), ['webp', 64, 32, true]);
  webp[20] = 2;
  assert.equal(inspectImage(new Uint8Array(webp)).animated, true);
});
