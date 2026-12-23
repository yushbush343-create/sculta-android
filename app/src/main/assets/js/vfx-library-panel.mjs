// Gap 8 (G8.26): the effect library as a touch panel. Pages link vfx-editor.css (shared controls) and vfx-library.css themselves.
import { make } from './vfx-editor-fields.mjs';

/**
 * mountLibrary(root, { library, getAsset() -> effect|null, setAsset(asset, label), save(name, mimeType, text) }) -> { refresh(), dispose() }
 * library comes from createVfxLibrary(). Call refresh() when the project's effect changes elsewhere.
 */
export function mountLibrary(root, { library, getAsset, setAsset, save }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const button = (textContent, onclick, props) => h('button', { type: 'button', textContent, onclick, ...props });
  const status = h('p', { className: 'vfxe-status', role: 'status' });
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('vfxe-bad-text', bad); };
  const guard = fn => { try { return fn(); } catch (error) { say(error.message, true); return null; } };
  const run = fn => guard(() => { fn(); draw(); });
  let onlyFavourites = false, previous = null, shownId = null;

  // ---- find ----
  const search = h('input', { type: 'search', placeholder: 'Search effects', 'aria-label': 'Search effects', oninput: () => guard(draw) });
  const tag = h('select', { 'aria-label': 'Tag', onchange: () => guard(draw) });
  const favourites = button('Favourites only', () => { onlyFavourites = !onlyFavourites; favourites.setAttribute('aria-pressed', onlyFavourites); guard(draw); }, { 'aria-pressed': 'false' });

  // ---- save, import, export ----
  const name = h('input', { type: 'text', maxLength: 80, 'aria-label': 'Name to save as' });
  const tags = h('input', { type: 'text', maxLength: 400, placeholder: 'Tags, with commas', 'aria-label': 'Tags to save, with commas' });
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'Effect package file', onchange: () => importFile() });
  const back = button('Put back previous effect', () => run(() => { apply(previous, 'Put back effect'); previous = null; back.hidden = true; }), { hidden: true, className: 'vfxe-wide' });
  const exportMine = button('Export my effects', () => guard(() => download(library.search({ source: 'user' }).map(e => e.id))));

  function apply(asset, label) {
    const old = getAsset();
    setAsset(asset, label);
    previous = old && structuredClone(old);
    back.hidden = !previous;
    say(`${label}: ${asset.name}`);
  }
  // The same name again is a new revision of that effect; any other name is a new effect.
  function idFor(wanted) {
    const same = library.search({ source: 'user' }).find(e => e.name === wanted);
    if (same) return same.id;
    const base = wanted.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 44) || 'effect', used = new Set(library.search().map(e => e.id));
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    return id;
  }
  function saveCurrent() {
    const asset = getAsset();
    if (!asset) throw new Error('Add an effect first.');
    const wanted = name.value.trim() || asset.name;
    const done = library.save({ ...structuredClone(asset), id: idFor(wanted), name: wanted, tags: tags.value.split(',').map(t => t.trim()).filter(Boolean) });
    say(`Saved ${done.name}, revision ${done.revision}.`);
  }
  function download(ids) {
    const out = library.exportPackage(ids);
    save(out.name, 'application/json', out.text);
    say(`Exported ${out.name}.`);
  }
  async function importFile() {
    const picked = file.files?.[0];
    if (!picked) return;
    try {
      if (picked.size > 16 * 1024 * 1024) throw new Error('This package is larger than 16 MiB.');
      const text = await picked.text(), { imported, textures, diagnostics } = library.importPackage(text), n = imported.length, sheets = Object.keys(textures).length;
      const notes = diagnostics.map(d => d.message);
      // shortcut: the app has no sprite-sheet store yet, so such materials draw as soft dots; pass the sheets on once one exists.
      if (sheets) notes.push(`${sheets} sprite sheet${sheets > 1 ? 's' : ''} could not be kept.`);
      draw();
      say([`${n} effect${n === 1 ? '' : 's'} imported.`, ...notes].join(' '), notes.length > 0);
    } catch (error) { say(error.message, true); }
    file.value = ''; // so the same file can be picked again
  }

  // ---- list ----
  const list = h('ul', { className: 'vfxl-list', 'aria-label': 'Effects' });
  const pictures = new Map(); // "id revision" -> thumbnail
  function picture(e) {
    const key = `${e.id} ${e.revision}`;
    if (!pictures.has(key)) pictures.set(key, library.thumbnail(e.id));
    return pictures.get(key);
  }
  function card(e) {
    const mine = e.source === 'user', revisions = mine ? library.revisions(e.id) : [];
    const more = [button('Export', () => guard(() => download([e.id])), { 'aria-label': `Export ${e.name}` })];
    if (revisions.length > 1) {
      const pick = h('select', { 'aria-label': `Revision of ${e.name}`, onchange: () => run(() => { library.restore(e.id, Number(pick.value)); say(`Restored revision ${pick.value} of ${e.name}.`); }) },
        ...revisions.map(r => h('option', { value: String(r.revision), textContent: `Revision ${r.revision}` })));
      more.push(pick);
    }
    if (mine) more.push(button('Delete', () => {
      if (doc.defaultView.confirm(`Delete ${e.name} and its revisions from the library?`)) run(() => { library.remove(e.id); pictures.clear(); say(`Deleted ${e.name}.`); });
    }, { 'aria-label': `Delete ${e.name}` }));
    return h('li', {},
      h('img', { src: picture(e), alt: '', width: 72, height: 72 }),
      h('div', { className: 'vfxl-text' }, h('strong', { textContent: e.name }), h('small', { textContent: [...(mine ? ['mine'] : []), ...e.tags].join(', ') })),
      h('div', { className: 'vfxe-bar vfxl-more' },
        button('Apply', () => guard(() => apply(library.get(e.id), 'Applied')), { className: 'vfxe-primary', 'aria-label': `Apply ${e.name}` }),
        button(e.favourite ? '★' : '☆', () => run(() => library.setFavourite(e.id, !e.favourite)), { 'aria-label': `Favourite ${e.name}`, 'aria-pressed': e.favourite }), ...more));
  }
  function draw() {
    const all = library.tags(), chosen = all.includes(tag.value) ? tag.value : '';
    tag.replaceChildren(h('option', { value: '', textContent: 'All tags' }), ...all.map(t => h('option', { value: t, textContent: t })));
    tag.value = chosen;
    exportMine.disabled = !library.search({ source: 'user' }).length;
    const found = library.search({ text: search.value, tags: chosen ? [chosen] : [], favourites: onlyFavourites });
    const focused = list.contains(doc.activeElement) && doc.activeElement.getAttribute('aria-label');
    list.replaceChildren(...found.map(card));
    empty.hidden = found.length > 0;
    // A redraw replaces the pressed button, so give its successor the focus back.
    if (focused) [...list.querySelectorAll('[aria-label]')].find(x => x.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
  }
  const empty = h('p', { className: 'vfxe-note', textContent: 'No effect matches.', hidden: true });

  const shell = h('section', { className: 'vfxe vfxl', 'aria-label': 'Effect library' },
    h('div', { className: 'vfxe-bar' }, search, tag, favourites), status, back, list, empty,
    h('div', { className: 'vfxl-save' }, name, tags, button('Save current effect', () => run(saveCurrent), { className: 'vfxe-primary' })),
    h('div', { className: 'vfxe-bar' }, button('Import effects', () => file.click()), exportMine, file));
  function refresh() {
    const asset = getAsset();
    if (asset?.id !== shownId) { shownId = asset?.id; name.value = asset?.name ?? ''; tags.value = asset?.tags?.join(', ') ?? ''; }
  }
  root.append(shell);
  refresh();
  guard(draw);
  const [damaged] = guard(library.diagnostics) ?? [];
  if (damaged) say(damaged.message, true);
  return { refresh, dispose() { shell.remove(); } };
}
