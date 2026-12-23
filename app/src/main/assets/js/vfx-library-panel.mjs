// Gap 8 (G8.26): the effect library as a touch panel. Pages link vfx-editor.css (shared controls) and vfx-library.css themselves.
import { make } from './vfx-editor-fields.mjs';

/**
 * mountLibrary(root, { library, getAsset() -> effect|null, setAsset(asset, label), save(name, mimeType, text) }) -> { refresh(), dispose() }
 * library comes from createVfxLibrary(). Call refresh() when the project's effect changes elsewhere.
 */
export function mountLibrary(root, { library, getAsset, setAsset, save, getSheetRecords, setSheetRecords, renderThumbnail }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const button = (textContent, onclick, props) => h('button', { type: 'button', textContent, onclick, ...props });
  const status = h('p', { className: 'vfxe-status', role: 'status' });
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('vfxe-bad-text', bad); };
  const guard = fn => { try { const out = fn(); return out?.catch ? out.catch(error => say(error.message, true)) : out; } catch (error) { say(error.message, true); return null; } };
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
  const back = button('Put back previous effect', () => guard(() => { const prior = previous; const done = apply(prior.asset, 'Put back effect', prior.sheets); const finish = () => { previous = null; back.hidden = true; draw(); }; return done?.then ? done.then(finish) : finish(); }), { hidden: true, className: 'vfxe-wide' });
  const exportMine = button('Export my effects', () => guard(() => download(library.search({ source: 'user' }).map(e => e.id))));

  let applying = false;
  function apply(asset, label, sheets = []) {
    if (applying) throw new Error('Wait for the sprite sheets to load.');
    const old = getAsset(), oldSheets = getSheetRecords?.() ?? [];
    const finish = () => {
      if (controller.signal.aborted) return;
      setAsset(asset, label);
      previous = old && { asset: structuredClone(old), sheets: structuredClone(oldSheets) };
      back.hidden = !previous;
      say(`${label}: ${asset.name}`);
    };
    if (!sheets.length || !setSheetRecords) return finish();
    applying = true;
    return Promise.resolve(setSheetRecords(sheets)).then(finish).finally(() => { applying = false; });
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
    const done = library.save({ ...structuredClone(asset), id: idFor(wanted), name: wanted, tags: tags.value.split(',').map(t => t.trim()).filter(Boolean) }, getSheetRecords ? { sheets: getSheetRecords() } : {});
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
      if (sheets && imported.some(e => !library.sheetRecords(e.id).length)) notes.push('Some legacy sprite sheets lack readable import settings.');
      draw();
      say([`${n} effect${n === 1 ? '' : 's'} imported.`, ...notes].join(' '), notes.length > 0);
    } catch (error) { say(error.message, true); }
    file.value = ''; // so the same file can be picked again
  }

  // ---- list ----
  const list = h('ul', { className: 'vfxl-list', 'aria-label': 'Effects' });
  const pictures = new Map(); // "id revision" -> thumbnail
  const pending = new Map(), jobs = [], controller = new AbortController();
  const rememberPicture = (key,url) => { pictures.delete(key); pictures.set(key,url); while (pictures.size > 148) pictures.delete(pictures.keys().next().value); };
  let working = false;
  const observed = new WeakMap();
  const enqueue = (img, e) => {
    if (!renderThumbnail || controller.signal.aborted) return;
    const key = `${e.id} ${e.revision}`, prior = pictures.get(key);
    if (prior?.startsWith('data:image/png')) { img.title = 'Rendered effect preview'; return; }
    if (pending.has(key)) { pending.get(key).images.add(img); return; }
    const job = { key, e, images: new Set([img]) };
    pending.set(key, job); jobs.push(job);
    if (!working) void drain();
  };
  async function drain() {
    working = true;
    while (jobs.length && !controller.signal.aborted) {
      const { key, e, images } = jobs.shift();
      try {
        if (library.search().find(row => row.id === e.id)?.revision !== e.revision) continue;
        const url = await renderThumbnail(library.get(e.id), library.sheetRecords(e.id), { signal: controller.signal });
        if (!controller.signal.aborted && url?.startsWith('data:image/png')) {
          rememberPicture(key, url);
          for (const img of images) { img.src = url; img.title = 'Rendered effect preview'; }
        }
      } catch {
        for (const img of images) img.title = 'Illustrative swatch; render unavailable';
      } finally { pending.delete(key); }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    working = false;
  }
  const Observer = doc.defaultView?.IntersectionObserver;
  const observer = renderThumbnail && Observer ? new Observer(entries => {
    for (const entry of entries) if (entry.isIntersecting) { const e = observed.get(entry.target); observer.unobserve(entry.target); if (e) enqueue(entry.target, e); }
  }, { rootMargin: '60px' }) : null;
  function observe(img, e) {
    if (pictures.get(`${e.id} ${e.revision}`)?.startsWith('data:image/png')) { img.title = 'Rendered effect preview'; return; }
    if (!renderThumbnail) { img.title = 'Illustrative swatch'; return; }
    if (observer) { observed.set(img, e); observer.observe(img); }
    else enqueue(img, e);
  }
  function picture(e) {
    const key = `${e.id} ${e.revision}`;
    if (!pictures.has(key)) rememberPicture(key, library.thumbnail(e.id));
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
    const img = h('img', { src: picture(e), alt: '', width: 72, height: 72, title: 'Illustrative swatch; render pending' });
    observe(img, e);
    return h('li', {},
      img,
      h('div', { className: 'vfxl-text' }, h('strong', { textContent: e.name }), h('small', { textContent: [...(mine ? ['mine'] : []), ...e.tags].join(', ') })),
      h('div', { className: 'vfxe-bar vfxl-more' },
        button('Apply', () => guard(() => apply(library.get(e.id), 'Applied', library.sheetRecords(e.id))), { className: 'vfxe-primary', 'aria-label': `Apply ${e.name}` }),
        button(e.favourite ? '★' : '☆', () => run(() => library.setFavourite(e.id, !e.favourite)), { 'aria-label': `Favourite ${e.name}`, 'aria-pressed': e.favourite }), ...more));
  }
  function draw() {
    const all = library.tags(), chosen = all.includes(tag.value) ? tag.value : '';
    tag.replaceChildren(h('option', { value: '', textContent: 'All tags' }), ...all.map(t => h('option', { value: t, textContent: t })));
    tag.value = chosen;
    exportMine.disabled = !library.search({ source: 'user' }).length;
    const found = library.search({ text: search.value, tags: chosen ? [chosen] : [], favourites: onlyFavourites });
    const focused = list.contains(doc.activeElement) && doc.activeElement.getAttribute('aria-label');
    observer?.disconnect();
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
  return { refresh, dispose() { controller.abort(); observer?.disconnect(); jobs.length = 0; pending.clear(); pictures.clear(); shell.remove(); } };
}
