// Gap 8 (G8.05, G8.18): the sprite-sheet import form on the Materials page.
import { importSpriteSheet, sheetRecord, sheetMaterial, SHEET_LIMITS } from './vfx-assets.mjs';
import { freeId } from './vfx-editor-state.mjs';
import { make } from './vfx-editor-fields.mjs';

// ctx: { doc, say, sheets() -> {id: sheet}, materials() -> list, done(sheet, record, material) }
export function createSheetForm({ doc, say, sheets, materials, done }) {
  const h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const row = (text, input) => { input.setAttribute('aria-label', text); return h('div', { className: 'vfxe-field' }, h('span', { className: 'vfxe-label', textContent: text }), h('div', { className: 'vfxe-controls' }, input)); };
  const number = (value, max) => h('input', { type: 'number', inputMode: 'numeric', min: 0, max, value });
  const select = pairs => { const el = h('select', {}, ...pairs.map(([, text]) => h('option', { textContent: text }))); return { el, get value() { return pairs[Math.max(0, el.selectedIndex)][0]; } }; };
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' }), cols = number('4', 64), rows = number('4', 64), frames = number('', 256), fps = number('24', 240);
  const licence = h('input', { type: 'text', maxLength: 200, placeholder: 'For example: my own work' });
  const order = select([['row', 'Left to right, from the top'], ['column', 'Top to bottom, from the left'], ['row-bottom', 'Left to right, from the bottom']]);
  const blend = select([['alpha', 'Alpha'], ['additive', 'Additive'], ['premultiplied', 'Premultiplied']]);
  const alpha = select([['straight', 'Straight (usual)'], ['premultiplied', 'Premultiplied']]);
  const space = select([['srgb', 'sRGB (usual)'], ['linear', 'Linear']]);
  const results = h('ul', { className: 'vfxe-diagnostics', role: 'status', 'aria-label': 'Import results' });
  frames.placeholder = 'all';
  const whole = input => input.value === '' ? undefined : input.valueAsNumber;
  const go = h('button', { type: 'button', className: 'vfxe-wide', textContent: 'Import', onclick: run });
  async function run() {
    const picked = file.files?.[0];
    results.replaceChildren();
    if (!picked) return say('Choose a picture first.', true);
    if (picked.size > SHEET_LIMITS.bytes) return say(`The file is larger than ${SHEET_LIMITS.bytes / 1048576} MB.`, true);
    go.disabled = true;
    try {
      const bytes = new Uint8Array(await picked.arrayBuffer());
      const id = freeId('sheet', [...Object.keys(sheets()), ...materials().map(m => m.texture?.sheet)]);
      const { ok, sheet, diagnostics } = await importSpriteSheet(bytes, { id, name: picked.name.replace(/\.\w+$/, ''), cols: whole(cols), rows: whole(rows), frames: whole(frames), fps: whole(fps),
        order: order.value, blend: blend.value, alpha: alpha.value, colorSpace: space.value, licence: licence.value.trim() });
      results.replaceChildren(...diagnostics.map(d => h('li', { className: d.severity === 'error' ? 'vfxe-bad-text' : '', textContent: `${d.severity === 'error' ? 'Problem' : 'Check'}: ${d.message}` })));
      if (!ok) return say('The sheet was not imported.', true);
      await done(sheet, sheetRecord(bytes, sheet), sheetMaterial(sheet, freeId('material', materials().map(m => m.id))));
      file.value = '';
    } catch (error) { say(`The sheet was not imported: ${error.message}`, true); }
    finally { go.disabled = false; }
  }
  return h('details', { className: 'vfxe-section' }, h('summary', { textContent: 'Import a sprite sheet' }), h('div', { className: 'vfxe-section-body' },
    row('Picture file (PNG, JPEG or WebP)', file), row('Sheet columns', cols), row('Sheet rows', rows), row('Sheet frames', frames), row('Sheet frames per second', fps),
    row('Frame order', order.el), row('Sheet blend', blend.el), row('Sheet transparency', alpha.el), row('Sheet colours', space.el), row('Licence or source', licence), go, results));
}
