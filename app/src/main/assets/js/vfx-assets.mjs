// Gap 8 sprite-sheet and flipbook importer (phase G8.18). Problems come back as diagnostics, never as a thrown error.
import { BLEND_MODES } from './vfx-contract.mjs';
import { MATERIAL_LIMITS } from './vfx-materials.mjs';

export const SHEET_LIMITS = Object.freeze({ side: 4096, bytes: 32 * 1024 * 1024 });
// Where frame i sits in the file, as a cell number in reading order from the top left.
export const FRAME_ORDERS = Object.freeze({
  row: (i, cols) => i,
  column: (i, cols, rows) => (i % rows) * cols + Math.floor(i / rows),
  'row-bottom': (i, cols, rows) => (rows - 1 - Math.floor(i / cols)) * cols + i % cols
});
const issue = (severity, code, message) => ({ severity, code, message });
const fail = (code, message) => Object.assign(new Error(message), { code });
const text = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

function inspectPng(b, v) {
  let at = 8, info = null, colorSpace = null, alpha = false, animated = false;
  while (at + 12 <= b.length) {
    const size = v.getUint32(at), type = text(b, at + 4, 4), body = at + 8;
    if (body + size + 4 > b.length) break;
    if (!info && type !== 'IHDR') throw fail('file-invalid', 'The PNG does not start with its size.');
    if (type === 'IHDR') {
      if (size !== 13) throw fail('file-invalid', 'The PNG size block is damaged.');
      info = { width: v.getUint32(body), height: v.getUint32(body + 4) };
      alpha = b[body + 9] === 4 || b[body + 9] === 6;
    } else if (type === 'tRNS') alpha = true;
    else if (type === 'acTL') animated = true;
    else if (type === 'sRGB') colorSpace = 'srgb';
    else if (type === 'iCCP') colorSpace ??= 'profile';
    else if (type === 'gAMA' && size === 4 && v.getUint32(body) === 100000) colorSpace ??= 'linear';
    else if (type === 'IEND') return { format: 'png', ...info, alpha, animated, colorSpace };
    at = body + size + 4;
  }
  throw fail('file-truncated', 'The PNG is cut off before its end.');
}
function inspectJpeg(b, v) {
  for (let at = 2; at + 4 <= b.length;) {
    if (b[at] !== 255) throw fail('file-invalid', 'The JPEG has a damaged block.');
    const marker = b[at + 1];
    if (marker === 255) { at++; continue; }
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker) && at + 9 <= b.length) {
      return { format: 'jpeg', width: v.getUint16(at + 7), height: v.getUint16(at + 5), alpha: false, animated: false, colorSpace: null };
    }
    at += 2 + v.getUint16(at + 2);
  }
  throw fail('file-truncated', 'The JPEG is cut off before its size.');
}
function inspectWebp(b, v) {
  if (b.length < 30 || v.getUint32(4, true) + 8 > b.length) throw fail('file-truncated', 'The WebP is cut off before its end.');
  const type = text(b, 12, 4), u24 = at => b[at] | b[at + 1] << 8 | b[at + 2] << 16;
  const out = (width, height, alpha, animated = false) => ({ format: 'webp', width, height, alpha, animated, colorSpace: null });
  if (type === 'VP8X') return out(u24(24) + 1, u24(27) + 1, !!(b[20] & 16), !!(b[20] & 2));
  if (type === 'VP8 ') return out(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff, false);
  if (type === 'VP8L' && b[20] === 0x2f) { const bits = v.getUint32(21, true); return out((bits & 0x3fff) + 1, (bits >>> 14 & 0x3fff) + 1, !!(bits >>> 28 & 1)); }
  throw fail('file-invalid', 'The WebP has an unknown first block.');
}
// Reads only the header, so a huge or damaged picture is refused before anything decodes it.
export function inspectImage(bytes) {
  if (!(bytes instanceof Uint8Array)) throw fail('file-invalid', 'The picture must be given as bytes.');
  if (!bytes.length) throw fail('file-empty', 'The file is empty.');
  if (bytes.length > SHEET_LIMITS.bytes) throw fail('file-too-large', `The file is larger than ${SHEET_LIMITS.bytes / 1048576} MB.`);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (text(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return inspectPng(bytes, v);
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) return inspectJpeg(bytes, v);
  if (text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 4) === 'WEBP') return inspectWebp(bytes, v);
  throw fail('format-unknown', 'Only PNG, JPEG and WebP sprite sheets can be imported.');
}

function readOptions(input, out) {
  const o = input !== null && typeof input === 'object' ? input : {}, error = (code, message) => out.push(issue('error', code, message));
  const { cols, rows } = o, whole = n => Number.isInteger(n) && n >= 1 && n <= MATERIAL_LIMITS.grid, grid = whole(cols) && whole(rows);
  const frames = o.frames ?? (grid ? cols * rows : 1), order = o.order ?? 'row', colorSpace = o.colorSpace ?? 'srgb', blend = o.blend ?? 'alpha';
  const alpha = o.alpha ?? 'straight', fps = o.fps ?? 24, id = o.id ?? 'sheet';
  if (!grid) error('grid-invalid', `Columns and rows must be whole numbers from 1 to ${MATERIAL_LIMITS.grid}.`);
  else if (!Number.isInteger(frames) || frames < 1 || frames > Math.min(cols * rows, MATERIAL_LIMITS.frames)) {
    error('frames-invalid', `A ${cols} by ${rows} grid holds 1 to ${Math.min(cols * rows, MATERIAL_LIMITS.frames)} usable frames, not ${frames}.`);
  }
  if (!Object.hasOwn(FRAME_ORDERS, order)) error('order-invalid', `Frame order must be one of: ${Object.keys(FRAME_ORDERS).join(', ')}.`);
  if (!['srgb', 'linear'].includes(colorSpace)) error('color-space-invalid', 'Colour space must be srgb or linear.');
  if (!BLEND_MODES.includes(blend)) error('blend-invalid', `Blend mode must be one of: ${BLEND_MODES.join(', ')}.`);
  if (!['straight', 'premultiplied'].includes(alpha)) error('alpha-invalid', 'Alpha must be straight or premultiplied.');
  if (!Number.isFinite(fps) || fps < 0 || fps > 240) error('fps-invalid', 'Speed must be 0 to 240 frames per second.');
  if (typeof id !== 'string' || !/^[A-Za-z0-9_.-]{1,48}$/.test(id)) error('id-invalid', 'The id can hold letters, numbers, dots, dashes and underscores, up to 48.');
  if (alpha === 'premultiplied' && BLEND_MODES.includes(blend) && blend !== 'premultiplied') {
    error('alpha-blend-mismatch', `Premultiplied pixels need the premultiplied blend mode, not ${blend}.`);
  }
  return { id, cols, rows, frames, order, colorSpace, blend, alpha, fps, name: String(o.name ?? id).slice(0, 80), licence: o.licence ? String(o.licence).slice(0, 200) : '' };
}

// Copies the used frames into reading order and gathers what the pixel checks need.
function readFrames(image, o) {
  const { width, height, rgba } = image, cw = width / o.cols, ch = height / o.rows, out = new Uint8ClampedArray(rgba.length), blank = [];
  let clear = false, glow = false, bleed = false;
  for (let i = 0; i < o.frames; i++) {
    const from = FRAME_ORDERS[o.order](i, o.cols, o.rows), sx = from % o.cols * cw, sy = Math.floor(from / o.cols) * ch, dx = i % o.cols * cw, dy = Math.floor(i / o.cols) * ch;
    let empty = true;
    for (let y = 0; y < ch; y++) {
      const start = ((sy + y) * width + sx) * 4, row = rgba.subarray(start, start + cw * 4);
      out.set(row, ((dy + y) * width + dx) * 4);
      for (let x = 0; x < cw; x++) {
        const p = x * 4, a = row[p + 3];
        if (a < 255) clear = true;
        if (Math.max(row[p], row[p + 1], row[p + 2]) > a + 1) glow = true;
        if (a || (o.alpha === 'premultiplied' && (row[p] || row[p + 1] || row[p + 2]))) {
          empty = false;
          if (a > 8 && (x === 0 || y === 0 || x === cw - 1 || y === ch - 1)) bleed = true;
        }
      }
    }
    if (empty) blank.push(i);
  }
  return { rgba: out, blank, clear, glow, bleed };
}

// decode(bytes, header) -> {width, height, rgba} with straight 8-bit pixels, top row first.
export async function importSpriteSheet(bytes, options, { decode = decodeInBrowser } = {}) {
  const diagnostics = [], add = (severity, code, message) => diagnostics.push(issue(severity, code, message));
  const stop = () => ({ ok: false, sheet: null, diagnostics }), failed = () => diagnostics.some(d => d.severity === 'error');
  const o = readOptions(options, diagnostics);
  let head;
  try { head = inspectImage(bytes); } catch (e) { add('error', e.code ?? 'file-invalid', e.message); return stop(); }
  const { width, height } = head;
  if (!width || !height) add('error', 'size-invalid', `The picture is ${width} by ${height} pixels.`);
  else if (Math.max(width, height) > SHEET_LIMITS.side) add('error', 'size-too-large', `The picture is ${width} by ${height} pixels. The limit is ${SHEET_LIMITS.side} on a side.`);
  if (head.animated) add('error', 'animated-image', 'This is an animated picture. Export its frames as one sheet first.');
  if (failed()) return stop();
  if (width % o.cols || height % o.rows) {
    add('error', 'grid-mismatch', `${width} by ${height} pixels cannot be split evenly into ${o.cols} columns and ${o.rows} rows.`);
    return stop();
  }
  let image;
  try { image = await decode(bytes, head); } catch (e) { add('error', 'decode-failed', `The picture could not be decoded: ${e?.message ?? e}`); return stop(); }
  if (image?.width !== width || image.height !== height || !ArrayBuffer.isView(image.rgba) || image.rgba.length !== width * height * 4) {
    add('error', 'decode-mismatch', `The decoder did not return the ${width} by ${height} pixels the file promises.`);
    return stop();
  }
  const f = readFrames(image, o);
  if (f.blank.length === o.frames) { add('error', 'sheet-blank', 'Every frame is fully transparent.'); return stop(); }
  let used = o.frames;
  while (f.blank.includes(used - 1)) used--;
  const middle = f.blank.filter(i => i < used);
  if (middle.length) add('warning', 'blank-frame', `Frames ${middle.map(i => i + 1).join(', ')} are empty. Check the grid and the frame order.`);
  if (used < o.frames) add('warning', 'trailing-blank', `The last ${o.frames - used} frames are empty. Use a frame count of ${used} to avoid a gap.`);
  if (!f.clear && o.blend !== 'additive') add('warning', 'opaque-alpha', 'No pixel is transparent, so particles will show as squares. Additive blending may suit this sheet.');
  if (f.bleed && o.cols * o.rows > 1) add('warning', 'edge-bleed', 'Some frames touch the edge of their cell and may look cut off.');
  if (o.alpha === 'premultiplied' && f.glow) add('warning', 'premultiplied-glow', 'Some colours are brighter than their alpha. That is right for glowing art, but it can also mean the pixels are really straight alpha.');
  if (head.colorSpace && head.colorSpace !== o.colorSpace) {
    add('warning', 'color-space-mismatch', head.colorSpace === 'profile' ? 'The file has its own colour profile, so colours can shift on import.' : `The file says ${head.colorSpace} but it is imported as ${o.colorSpace}.`);
  }
  if (!o.licence) add('warning', 'licence-missing', 'No licence was noted for this sheet.');
  const { rgba } = f;
  return { ok: true, diagnostics, sheet: { id: o.id, name: o.name, width, height, cols: o.cols, rows: o.rows, frames: o.frames, cellWidth: width / o.cols, cellHeight: height / o.rows,
    fps: o.fps, colorSpace: o.colorSpace, blend: o.blend, premultiplied: o.alpha === 'premultiplied', rgba, source: { format: head.format, bytes: bytes.length, order: o.order, licence: o.licence } } };
}

export const sheetMaterial = (sheet, id = sheet.id) => ({ id, name: sheet.name, blend: sheet.blend, texture: { type: 'sheet', sheet: sheet.id, premultiplied: sheet.premultiplied },
  flipbook: { cols: sheet.cols, rows: sheet.rows, frames: sheet.frames, fps: sheet.fps } });

// What a project stores for a sheet: the original file and how to read it, so nothing is lost by encoding it again.
export function sheetRecord(bytes, sheet) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  const { id, name, cols, rows, frames, fps, colorSpace, blend, premultiplied, source } = sheet;
  return { options: { id, name, cols, rows, frames, fps, colorSpace, blend, alpha: premultiplied ? 'premultiplied' : 'straight', order: source.order, licence: source.licence },
    data: `data:image/${source.format};base64,${btoa(binary)}` };
}
// Gives the same answer as importSpriteSheet. Records come from project files, so they are checked like any import.
export async function restoreSheet(record, tools) {
  const match = typeof record?.data === 'string' && record.data.length <= SHEET_LIMITS.bytes * 1.4 && /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(record.data);
  let bytes;
  try { bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)); }
  catch { return { ok: false, sheet: null, diagnostics: [issue('error', 'record-invalid', 'The saved sprite sheet cannot be read.')] }; }
  return importSpriteSheet(bytes, record.options, tools);
}

// shortcut: a 2D canvas stores premultiplied pixels, so colour under alpha 0 is lost and faint pixels lose precision;
// pass a real decoder for glowing premultiplied art.
async function decodeInBrowser(bytes, { format, width, height }) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: `image/${format}` }), { premultiplyAlpha: 'none' });
  try {
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, rgba: context.getImageData(0, 0, width, height).data };
  } finally { bitmap.close(); }
}
