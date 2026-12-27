// Gap 8 (G8.05): effect editor panel. Pages link vfx-editor.css themselves (the app's CSP allows no inline styles).
// Assets passed to setAsset/onPreview/onSave are shared with the undo history: read them, do not change them.
import * as S from './vfx-editor-state.mjs';
import * as L from './vfx-editor-layout.mjs';
import * as graphModule from './vfx-graph.mjs';
import { LIMITS } from './vfx-contract.mjs';
import { normalizeVolume } from './vfx-volume.mjs';
import { TIMELINE_LIMITS } from './vfx-timeline.mjs';
import { createSheetForm } from './vfx-editor-sheet.mjs';
import { make, drawFields } from './vfx-editor-fields.mjs';
import { STARTERS, TUNE, addEffect, tuneEffect, varyEffect } from './vfx-tune.mjs';
import { createBoard } from './vfx-editor-board.mjs';

/**
 * mountVfxEditor(root, { getAsset, setAsset(asset, label), NODE_TYPES, validate, onPreview, listPresets, getPreset, onSave })
 * setAsset gets every accepted edit. onPreview(asset) runs at most once per frame while a control is dragged, and with the kept effect when a
 * drag or an edit is taken back, so a host that plays both never builds an effect twice for one edit.
 * nodePorts(graph, node) and collapse(graph, ids, name) come from vfx-graph.mjs by themselves when NODE_TYPES is that module's own list.
 * getSheets() -> {id: sheet} and addSheet(sheet, record), which may be async, switch on sprite-sheet import: see docs/gap8-notes/editor.md.
 * onAudition(cue) optionally plays a selected sound without editing the effect or its timeline.
 * onExportSound(cue) optionally exports its source WAV (not the gain/pitch-adjusted cue).
 * listPresets() -> [{id, name}] and getPreset(id) -> effect may be async. onSave(asset) is optional and adds a Save button.
 */
export function mountVfxEditor(root, { getAsset, setAsset, NODE_TYPES = {}, validate, onPreview = () => {}, listPresets, getPreset, onSave,
  nodePorts = NODE_TYPES === graphModule.NODE_TYPES ? graphModule.nodePorts : undefined, collapse = NODE_TYPES === graphModule.NODE_TYPES ? graphModule.collapseToSubgraph : undefined,
  getSheets = () => ({}), addSheet, inspect, onAudition, onExportSound }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const button = (text, onclick, props) => h('button', { type: 'button', textContent: text, onclick, ...props });
  const load = () => getAsset() ?? { id: 'effect', name: 'Effect' };
  const store = S.createStore(load());
  const selection = new Set();
  let tab = 'quick', emitterId = store.asset.emitters[0]?.id ?? null, sub = null, chosenKey = 0, multi = false, frame = 0, issues = [], boardFor = null, disposed = false;

  const status = h('p', { className: 'vfxe-status', role: 'status' });
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('vfxe-bad-text', bad); };
  const guard = fn => { try { return fn(); } catch (error) { say(error.message, true); return null; } };
  const emitter = () => store.asset.emitters.find(e => e.id === emitterId);
  const emitterIndex = () => store.asset.emitters.findIndex(e => e.id === emitterId);

  // ---- changes ----
  const stopPreview = () => { doc.defaultView.cancelAnimationFrame(frame); frame = 0; };
  function publish(label, takeBack) {
    stopPreview();
    try { setAsset(store.asset, label); }
    catch (error) { takeBack(); onPreview(store.asset); say(`Not saved: ${error.message}`, true); render(); return false; }
    render();
    return true;
  }
  function commit(next, label) {
    let changed;
    try { changed = store.commit(next, label); }
    catch (error) { stopPreview(); onPreview(store.asset); say(`Not changed: ${error.message}`, true); render(); return false; }
    if (!changed) { stopPreview(); onPreview(store.asset); render(); return false; }
    say(label);
    return publish(label, () => store.rollback());
  }
  function travel(name, back) {
    const label = store[name]();
    if (label === null) return;
    const text = `${name === 'undo' ? 'Undo' : 'Redo'}: ${label}`;
    say(text);
    publish(text, () => store[back]());
  }
  function preview(next) {
    stopPreview();
    frame = doc.defaultView.requestAnimationFrame(() => {
      frame = 0;
      guard(() => onPreview(S.tidy(next(store.asset))));
    });
  }
  const edit = (next, label) => { const asset = guard(() => next(store.asset)); return asset ? commit(asset, label) : (render(), false); };
  const graphPath = () => ['emitters', emitterIndex(), 'graph'];
  const view = () => emitter()?.graph ? S.viewOf(emitter().graph, sub) : null;
  const describe = n => S.describeNode(NODE_TYPES, view(), n, nodePorts);
  const commitGraph = (graph, label) => commit(S.setIn(store.asset, graphPath(), S.putView(emitter().graph, sub, graph)), label);
  // Problems name the graph they are in; '' is the main one.
  const problemsOf = graph => S.issuesFor(S.putView(emitter().graph, sub, graph), validate);
  const fieldContext = open => ({ doc, open: new Set(open), guard, preview, asset: () => store.asset, commit: edit,
    choose: k => { chosenKey = k; render(); }, act: () => placeParameter() });

  // Redraws a set of fields only when its structure changes, so typing never loses focus or swallows the next tap.
  function inspector(open) {
    const el = h('div', { className: 'vfxe-inspector' }), context = fieldContext(open);
    let key = null, sync = () => {};
    return { el, show(sections) {
      const next = L.layoutKey(sections);
      if (next === key) return sync();
      const label = doc.activeElement?.closest('.vfxe-inspector') === el ? doc.activeElement.getAttribute('aria-label') : null;
      sync = drawFields(el, sections, context);
      key = next;
      if (label) [...el.querySelectorAll('[aria-label]')].find(x => x.getAttribute('aria-label') === label)?.focus({ preventScroll: true });
    } };
  }

  // ---- lists ----
  const change = (fn, label, pick) => guard(() => {
    const out = fn(store.asset);
    if (out.id) pick(out.id);
    if (!commit(out.asset, label)) render();
  });
  // One list of {id, name} entries with the inspector of the chosen one.
  // o: { word, items(asset), at, canSwitch, open, adds:[[text, asset => {id, asset}]], copy, remove, layout(asset, id), chosen, choose }
  function collection(o) {
    const rows = new Map(), list = h('ul', { className: 'vfxe-list', 'aria-label': `${o.word}s` }), fields = inspector(o.open), lower = o.word.toLowerCase();
    let own = null, index = 0;
    const chosen = o.chosen ?? (() => own), pick = o.choose ?? (id => { own = id; });
    const choose = id => { pick(id); chosenKey = 0; };
    function row(id) {
      const name = button('', () => { choose(id); render(); }, { className: 'vfxe-name' });
      const on = o.canSwitch && h('input', { type: 'checkbox', onchange: () => commit(S.setIn(store.asset, [...o.at, o.items(store.asset).findIndex(e => e.id === id), 'enabled'], on.checked), `Turn ${lower} ${on.checked ? 'on' : 'off'}`) });
      const copy = o.copy && button('Copy', () => change(a => o.copy(a, id), `Copy ${lower}`, choose));
      const remove = button('Delete', () => edit(a => o.remove(a, id), `Delete ${lower}`));
      return { el: h('li', {}, ...(on ? [h('label', { className: 'vfxe-check' }, on)] : []), name, ...(copy ? [copy] : []), remove), sync(e) {
        const text = o.title?.(e) ?? L.itemName(e, o.word);
        name.textContent = text; name.setAttribute('aria-pressed', e.id === chosen());
        if (on) { on.checked = e.enabled !== false; on.setAttribute('aria-label', text + ' enabled'); }
        copy?.setAttribute('aria-label', 'Copy ' + text); remove.setAttribute('aria-label', 'Delete ' + text);
        remove.disabled = o.locked?.(e) ?? false;
      } };
    }
    const adds = h('div', { className: 'vfxe-bar vfxe-adds' }, ...o.adds.map(([text, fn]) => button(text, () => change(fn, text, choose))));
    return { chosen, choose, el: h('div', { className: 'vfxe-split' }, h('div', {}, ...(o.before ?? []), list, adds, ...(o.after ?? [])), fields.el), show(asset) {
      const items = o.items(asset);
      // After a delete or a rename the entry in the same place takes over.
      if (!items.some(e => e.id === chosen())) pick(items[Math.min(index, items.length - 1)]?.id ?? null);
      index = Math.max(0, items.findIndex(e => e.id === chosen()));
      for (const [id, r] of rows) if (!items.some(e => e.id === id)) { r.el.remove(); rows.delete(id); }
      items.forEach((e, i) => {
        if (!rows.has(e.id)) rows.set(e.id, row(e.id));
        const r = rows.get(e.id);
        r.sync(e);
        if (list.children[i] !== r.el) list.insertBefore(r.el, list.children[i] ?? null);
      });
      fields.show(o.layout(asset, chosen()));
    } };
  }
  const pick = id => { emitterId = id; render(); };
  const item = (at, prefix, max, what) => ({ items: a => S.getIn(a, at) ?? [], at, copy: (a, id) => S.copyItem(a, at, id, prefix, max, what), remove: (a, id) => S.removeItem(a, at, id),
    make: extra => a => S.addItem(a, at, typeof extra === 'function' ? extra(a) : extra, prefix, max, what) });

  // ---- emitters page ----
  const presetSelect = h('select', { 'aria-label': 'Preset' });
  const usePreset = replace => async () => {
    const id = presets[presetSelect.selectedIndex]?.id;
    if (id === undefined) return;
    try {
      const preset = await getPreset(id);
      if (disposed) return;
      if (!preset) throw new Error('That preset could not be opened.');
      change(() => {
        if (!replace) return S.mergePreset(store.asset, preset);
        const asset = S.tidy(preset);
        // Same document, new contents: the host still knows this effect by its id.
        return { id: asset.emitters[0]?.id, asset: { ...asset, id: store.asset.id } };
      }, replace ? 'Replace with preset' : 'Add preset', id => { emitterId = id; });
    } catch (error) { say(error.message, true); }
  };
  let presets = [];
  const presetBar = h('div', { className: 'vfxe-bar', hidden: true }, presetSelect,
    button('Add to effect', usePreset(false)), button('Replace effect', usePreset(true)));
  async function loadPresets() {
    if (!listPresets || !getPreset) return;
    try {
      presets = (await listPresets() ?? []).map(p => typeof p === 'string' ? { id: p, name: p } : p);
      const option = p => h('option', { textContent: String(p.name ?? p.id) }), groups = new Map();
      for (const p of presets) groups.set(p.group ?? '', [...groups.get(p.group ?? '') ?? [], p]);
      presets = [...groups.values()].flat(); // the menu's order, so an index finds its preset
      presetSelect.replaceChildren(...[...groups].flatMap(([label, list]) => label ? [h('optgroup', { label }, ...list.map(option))] : list.map(option)));
      presetBar.hidden = !presets.length;
    } catch (error) { say(`Presets could not be listed: ${error.message}`, true); }
  }
  const emitters = collection({ word: 'Emitter', items: a => a.emitters, at: ['emitters'], canSwitch: true, open: ['emitter', 'spawn', 'shape'], before: [presetBar],
    adds: [['Add emitter', S.addEmitter]], copy: S.duplicateEmitter, remove: S.removeEmitter, layout: L.emitterLayout, chosen: () => emitterId, choose: id => { emitterId = id; } });

  // ---- quick page: the whole effect at once ----
  // Each slider multiplies what is there and springs back to the middle, so it can be used again and again.
  const factor = input => 2 ** Number(input.value), quickAll = h('select', { 'aria-label': 'What to change' });
  const quickTarget = () => quickAll.value || null;
  const quickRow = (key, text) => {
    const shown = h('output', { textContent: '×1' });
    const input = h('input', { type: 'range', min: '-2', max: '2', step: '.05', value: '0', 'aria-label': text,
      oninput: () => { const by = factor(input); shown.textContent = `×${+by.toFixed(2)}`; preview(a => tuneEffect(a, { [key]: by }, quickTarget())); },
      onchange: () => { const by = factor(input); input.value = '0'; shown.textContent = '×1'; if (by !== 1) edit(a => tuneEffect(a, { [key]: by }, quickTarget()), `${text} ×${+by.toFixed(2)}`); else stopPreview(); } });
    return h('label', { className: 'vfxe-quick' }, h('span', { textContent: text }), input, shown);
  };
  const quickColor = h('input', { type: 'color', value: '#ff8030', 'aria-label': 'New colour',
    oninput: () => preview(a => tuneEffect(a, { color: quickColor.value }, quickTarget())),
    onchange: () => edit(a => tuneEffect(a, { color: quickColor.value }, quickTarget()), 'Recolour') });
  const quickEdits = [quickAll, ...Object.entries(TUNE).map(([key, text]) => quickRow(key, text)), h('label', { className: 'vfxe-quick' }, h('span', { textContent: 'Colour' }), quickColor),
    button('Surprise me', () => edit(a => varyEffect(a, Math.floor(Math.random() * 2 ** 31)), 'New variation'), { className: 'vfxe-wide' })];
  const quickPage = h('div', { className: 'vfxe-page' }, h('h3', { textContent: 'Add a part' }),
    h('div', { className: 'vfxe-starters' }, ...Object.entries(STARTERS).map(([text, id]) => button(text, () => change(a => addEffect(a, id), `Add ${text.toLowerCase()}`, made => { emitterId = made; }), { 'aria-label': `Add ${text.toLowerCase()}` }))),
    h('h3', { textContent: 'Change the look' }), ...quickEdits);
  function drawQuick(asset) {
    const keep = quickAll.value;
    quickAll.replaceChildren(h('option', { value: '', textContent: 'Whole effect' }), ...asset.emitters.map(e => h('option', { value: e.id, textContent: e.name })));
    quickAll.value = asset.emitters.some(e => e.id === keep) ? keep : '';
    for (const el of quickEdits) for (const control of el.matches('label') ? el.querySelectorAll('input') : [el]) control.disabled = !asset.emitters.length;
  }

  // ---- materials, volumes, colliders, timeline and parameters ----
  const material = item(['materials'], 'material', LIMITS.materials, 'materials');
  const materials = collection({ ...material, word: 'Material', open: ['material', 'picture', 'flipbook'], adds: [['Add material', material.make({ texture: { type: 'smoke' } })]],
    layout: (a, id) => L.materialLayout(a, id, { sheets: getSheets(), emitter: emitter() }),
    after: addSheet ? [createSheetForm({ doc, say, sheets: getSheets, materials: () => store.asset.materials, async done(sheet, record, def) {
      await addSheet(sheet, record);
      if (!disposed) change(() => ({ id: def.id, asset: { ...store.asset, materials: [...store.asset.materials, def] } }), 'Import sprite sheet', id => materials.choose(id));
    } })] : [] });
  const volume = item(['volumes'], 'volume', LIMITS.volumes, 'volumes');
  const volumes = collection({ ...volume, word: 'Volume', canSwitch: true, open: ['volume'], layout: L.volumeLayout,
    adds: [['Add smoke', volume.make({ kind: 'smoke' })], ['Add fire', volume.make({ kind: 'fire' })], ['Add fog', volume.make({ kind: 'fog' })]] });
  const collider = item(['colliders'], 'collider', LIMITS.colliders, 'colliders');
  const colliders = collection({ ...collider, word: 'Collider', canSwitch: true, open: ['collider'], layout: L.colliderLayout,
    adds: [['Add ground', collider.make({ type: 'plane' })], ['Add sphere', collider.make({ type: 'sphere', radius: .5 })], ['Add box', collider.make({ type: 'box' })]] });
  const needEmitter = a => a.emitters.find(e => e.id === emitterId) ?? a.emitters[0] ?? (() => { throw new RangeError('Add an emitter first.'); })();
  const named = id => store.asset.emitters.find(e => e.id === id)?.name ?? id;
  const track = item(['timeline', 'tracks'], 'track', TIMELINE_LIMITS.tracks, 'tracks');
  const tracks = collection({ ...track, copy: null, word: 'Track', open: ['track'], title: t => `${named(t.emitter)}: ${L.animatableSettings(store.asset, t.emitter).find(s => s.path === t.path)?.label ?? t.path}`,
    adds: [['Add track', a => S.addTrack(a, needEmitter(a), L.animatableSettings(a, needEmitter(a).id))]], layout: (a, id) => L.trackLayout(a, id, { chosen: chosenKey }) });
  const trigger = item(['timeline', 'triggers'], 'trigger', TIMELINE_LIMITS.triggers, 'triggers');
  const triggers = collection({ ...trigger, copy: null, word: 'Trigger', open: ['trigger'], title: t => `${named(t.emitter)}: ${t.count ?? 1} ${t.time != null ? `at ${+t.time.toFixed(2)} s` : `on "${t.event}"`}`,
    adds: [['Add trigger', trigger.make(a => { const e = needEmitter(a); return { emitter: e.id, time: 0, count: Math.min(10, e.max) }; })]], layout: L.triggerLayout });
  const sound = item(['sfx'], 'cue', 32, 'sound cues');
  const soundAction = (label, run) => run && button(label, () => {
    const cue = store.asset.sfx.find(c => c.id === sounds.chosen());
    if (!cue) return;
    guard(() => Promise.resolve(run(structuredClone(cue))).catch(error => say(error.message, true)));
  }, { className: 'vfxe-wide', disabled: true });
  const audition = soundAction('Preview selected sound', onAudition);
  const exportSound = soundAction('Save source sound WAV', onExportSound);
  const sounds = collection({ ...sound, word: 'Sound cue', canSwitch: true, open: ['sound'], layout: L.soundLayout,
    title: c => `${c.id}: ${c.sound} at ${+c.time.toFixed(3)} s`,
    adds: [['Add sound cue', sound.make({ sound: 'flame', time: 0, gain: .8, pitch: 1, enabled: true })]],
    after: [audition, exportSound].filter(Boolean) });
  const parameter = item(['parameters'], 'parameter', LIMITS.parameters, 'parameters');
  const parameters = collection({ ...parameter, copy: null, word: 'Parameter', open: ['parameter'], items: S.parameterList, title: p => p.id, locked: p => !!p.emitters,
    adds: [['Add parameter', a => {
      const id = S.freeId('parameter', S.parameterList(a).map(p => p.id));
      const out = parameter.make({ type: 'float', value: 0, min: 0, max: 1 })(a);
      return { id, asset: S.setIn(out.asset, ['parameters', out.asset.parameters.length - 1, 'id'], id) };
    }]], layout: (a, id) => L.parameterLayout(a, id, { emitter: emitter() }) });
  function placeParameter() {
    const p = S.parameterList(store.asset).find(x => x.id === parameters.chosen()), at = graphPath();
    edit(a => {
      const nodes = a.emitters[at[1]].graph?.nodes ?? [], spec = S.describeType(NODE_TYPES, 'parameter');
      const { id, graph } = S.addNode(a.emitters[at[1]].graph, 'parameter', ...S.freeSpot(nodes, n => S.describeNode(NODE_TYPES, a.emitters[at[1]].graph, n, nodePorts), 0, 0, S.cardHeight(spec)), NODE_TYPES);
      const { type, value, min, max } = p;
      return S.setIn(a, at, S.setIn(graph, ['nodes', graph.nodes.findIndex(n => n.id === id), 'params'], { name: p.id, type, value, min, max }));
    }, 'Add parameter node');
  }

  // ---- nodes page ----
  const zoomText = h('output', { className: 'vfxe-zoom' });
  const board = createBoard({ doc, types: NODE_TYPES, nodePorts, describe, selection, say, multi: () => multi, issues: () => issues,
    validate: validate && (graph => problemsOf(graph).filter(i => i.graph === (sub ?? ''))), graph: view, commit: commitGraph, onSelect: () => render(),
    zoomed: z => { zoomText.textContent = Math.round(z * 100) + '%'; } });
  const owner = h('select', { 'aria-label': 'Emitter whose nodes are shown', onchange: () => { sub = null; pick(store.asset.emitters[owner.selectedIndex]?.id ?? null); } });
  const level = h('select', { 'aria-label': 'Graph shown', onchange: () => { openGraph(level.selectedIndex ? Object.keys(emitter().graph.subgraphs)[level.selectedIndex - 1] : null); } });
  const openGraph = id => { sub = id; board.reopen(); render(); };
  const search = h('input', { type: 'search', placeholder: 'Find a node', 'aria-label': 'Find a node', oninput: () => drawResults() });
  const results = h('div', { className: 'vfxe-results' });
  const palette = h('div', { className: 'vfxe-palette', hidden: true }, search, results);
  const addToggle = button('Add node', () => openPalette(palette.hidden), { 'aria-expanded': 'false' });
  function openPalette(open) {
    palette.hidden = !open; addToggle.setAttribute('aria-expanded', open);
    if (open) { search.value = ''; drawResults(); search.focus(); }
  }
  function drawResults() {
    const nodes = view()?.nodes ?? [];
    // Ports belong inside a subgraph, and a subgraph is placed by its name.
    const found = S.searchTypes(NODE_TYPES, search.value).filter(t => t.type !== 'subgraph' && (sub || !['input', 'output'].includes(t.type) || !Object.hasOwn(NODE_TYPES, 'subgraph')));
    const groups = Object.keys(emitter()?.graph?.subgraphs ?? {}).filter(id => id !== sub && id.toLowerCase().includes(search.value.trim().toLowerCase()));
    const words = search.value.trim();
    const placed = words ? nodes.filter(n => found.some(t => t.type === n.type)).slice(0, 12) : [];
    let category = null;
    results.replaceChildren(
      ...(placed.length ? [h('h4', { textContent: 'In this graph' })] : []),
      ...placed.map(n => button(`Go to ${describe(n).label} (${n.id})`, () => { openPalette(false); goTo(n.id); })),
      ...(groups.length ? [h('h4', { textContent: 'Subgraphs' })] : []), ...groups.map(id => button(id, () => place('subgraph', { graph: id }))),
      ...found.flatMap(t => {
        const heading = t.category === category ? [] : [h('h4', { textContent: category = t.category })];
        return [...heading, button(t.label, () => place(t.type))];
      }),
      ...(found.length || groups.length ? [] : [h('p', { className: 'vfxe-note', textContent: words ? 'No node matches that.' : 'No node types are available.' })]));
  }
  function place(type, params) {
    if (!emitter()) return say('Add an emitter first.', true);
    guard(() => {
      const made = S.addNode(view(), type, 0, 0, NODE_TYPES), k = made.graph.nodes.length - 1;
      const node = { ...made.graph.nodes[k], ...(params && { params }) };
      [node.x, node.y] = board.spot(S.describeNode(NODE_TYPES, made.graph, node, nodePorts));
      selection.clear(); selection.add(made.id);
      if (commitGraph(S.setIn(made.graph, ['nodes', k], node), 'Add node')) { openPalette(false); board.reveal(made.id); }
    });
  }
  // Problems can be in another graph than the one shown.
  function visit(issue) {
    if ((issue.graph || null) !== sub) openGraph(issue.graph || null);
    if (issue.nodeId) goTo(issue.nodeId);
  }
  function goTo(id) { selection.clear(); selection.add(id); render(); board.centre(id); }
  const dropNodes = () => selection.size && commitGraph(S.removeNodes(view(), selection), 'Delete nodes');
  const multiButton = button('Select several', () => { multi = !multi; multiButton.setAttribute('aria-pressed', multi); }, { 'aria-pressed': 'false' });
  const copyNodes = button('Copy', () => guard(() => {
    const { ids, graph } = S.duplicateNodes(view(), selection);
    selection.clear(); ids.forEach(id => selection.add(id));
    commitGraph(graph, 'Copy nodes');
  }));
  const deleteNodes = button('Delete', dropNodes);
  const group = button('Make subgraph', () => guard(() => {
    const out = collapse(emitter().graph, [...selection], 'group');
    selection.clear(); selection.add(out.id);
    if (commit(S.setIn(store.asset, graphPath(), out.graph), 'Make subgraph')) board.reveal(out.id);
  }));
  const subName = h('input', { type: 'text', maxLength: 48, 'aria-label': 'Subgraph name', onchange: () => guard(() => {
    const from = sub, to = subName.value.trim(), next = S.renameSubgraph(emitter().graph, from, to);
    sub = to;
    if (!commit(S.setIn(store.asset, graphPath(), next), 'Rename subgraph')) { sub = from; render(); }
  }) });
  const subBar = h('div', { className: 'vfxe-bar', hidden: true }, button('Back to main graph', () => openGraph(null)), subName,
    button('Delete subgraph', () => guard(() => {
      const next = S.removeSubgraph(emitter().graph, sub);
      sub = null; board.reopen();
      commit(S.setIn(store.asset, graphPath(), next), 'Delete subgraph');
    })));
  // What the first living particle carries on each output of the chosen node, and inside it for a subgraph.
  const values = h('output', { className: 'vfxe-note', 'aria-label': 'Live values' });
  const readValues = button('Read live values', () => {
    const id = [...selection][0], show = v => Array.isArray(v) ? v.map(x => +x.toFixed(3)).join(', ') : typeof v === 'number' ? String(+v.toFixed(3)) : String(v);
    const found = guard(() => inspect(emitterId));
    values.textContent = !found ? 'No living particle to read.' : Object.entries(found).filter(([path]) => path === id || path.startsWith(id + '/'))
      .flatMap(([path, ports]) => Object.entries(ports).map(([port, v]) => `${path} ${port}: ${show(v)}`)).join('; ') || 'This node has no outputs.';
  }, { className: 'vfxe-wide', hidden: true });
  const nodeFields = inspector(['node', 'inputs']), sockets = h('div', { className: 'vfxe-sockets' }), problems = h('ul', { className: 'vfxe-problems', 'aria-label': 'Graph problems' });
  const nodesPage = h('div', { className: 'vfxe-page' },
    h('div', { className: 'vfxe-bar' }, owner, level, addToggle), subBar, palette, board.el,
    h('div', { className: 'vfxe-bar' }, multiButton, copyNodes, deleteNodes, group, button('Fit', () => board.fit()),
      button('−', () => board.zoom(1 / 1.25), { 'aria-label': 'Zoom out' }), zoomText, button('+', () => board.zoom(1.25), { 'aria-label': 'Zoom in' })),
    problems, nodeFields.el, readValues, values, sockets);

  function drawNodes() {
    if (sub && !Object.hasOwn(emitter()?.graph?.subgraphs ?? {}, sub)) { sub = null; boardFor = null; }
    if (boardFor !== emitterId) { board.reopen(); boardFor = emitterId; }
    const graph = view(), all = S.issuesFor(emitter()?.graph, validate), subs = Object.keys(emitter()?.graph?.subgraphs ?? {});
    issues = all.filter(i => i.graph === (sub ?? ''));
    level.hidden = !subs.length; subBar.hidden = !sub;
    level.replaceChildren(...['Main graph', ...subs].map(textContent => h('option', { textContent })));
    level.selectedIndex = sub ? subs.indexOf(sub) + 1 : 0;
    subName.value = sub ?? '';
    group.hidden = !collapse || !!sub; group.disabled = !selection.size;
    owner.replaceChildren(...store.asset.emitters.map(o => h('option', { textContent: o.name })));
    owner.selectedIndex = emitterIndex();
    board.draw();
    copyNodes.disabled = deleteNodes.disabled = !selection.size;
    problems.replaceChildren(...all.map(i => {
      const body = i.graph ? S.viewOf(emitter().graph, i.graph) : emitter().graph, node = body.nodes.find(n => n.id === i.nodeId);
      const text = (i.graph ? i.graph + ' → ' : '') + (node ? S.describeNode(NODE_TYPES, body, node, nodePorts).label + ': ' : '') + i.message;
      return h('li', {}, node ? button(text, () => visit(i)) : h('span', { textContent: text }));
    }));
    const only = selection.size === 1 ? graph.nodes.find(n => n.id === [...selection][0]) : null;
    readValues.hidden = !only || !!sub || !inspect;
    if (values.dataset.node !== (only?.id ?? '')) { values.dataset.node = only?.id ?? ''; values.textContent = ''; }
    nodeFields.show(only ? L.nodeLayout(store.asset, emitterId, only.id, NODE_TYPES, { view: graph, at: sub ? ['subgraphs', sub] : [], nodePorts }) : []);
    const inner = only?.type === 'subgraph' && subs.includes(only.params?.graph) ? only.params.graph : null;
    sockets.replaceChildren(...(inner ? [button(`Open ${inner}`, () => openGraph(inner), { className: 'vfxe-wide' })] : []), ...(only ? graph.edges.filter(w => w.to[0] === only.id || w.from[0] === only.id).map(w => {
      const name = ([id, port]) => `${describe(graph.nodes.find(n => n.id === id)).label} ${port}`;
      return button(`Disconnect ${name(w.from)} → ${name(w.to)}`, () => commitGraph(S.disconnect(view(), w.to), 'Disconnect nodes'), { className: 'vfxe-wide' });
    }) : []));
  }

  // ---- shell ----
  const effectFields = inspector(['effect']), page = (...parts) => h('div', { className: 'vfxe-page' }, ...parts), heading = textContent => h('h3', { textContent });
  const lists = { emitters: [emitters], materials: [materials], volumes: [volumes], colliders: [colliders], timeline: [tracks, triggers], effect: [parameters], sounds: [sounds] };
  const pages = { quick: ['Quick', quickPage], emitters: ['Emitters', page(emitters.el)], nodes: ['Nodes', nodesPage], materials: ['Materials', page(materials.el)], volumes: ['Volumes', page(volumes.el)],
    colliders: ['Colliders', page(colliders.el)], timeline: ['Timeline', page(heading('Animated settings'), tracks.el, heading('Triggers'), triggers.el)],
    effect: ['Effect', page(effectFields.el, heading('Exposed parameters'), parameters.el)], sounds: ['Sounds', h('div', { className: 'vfxe-page vfxe-sounds' }, sounds.el)] };
  const tabs = Object.entries(pages).map(([key, [text]]) => button(text, () => { tab = key; render(); }));
  const undo = button('Undo', () => travel('undo', 'redo')), redo = button('Redo', () => travel('redo', 'undo'));
  const save = onSave ? [button('Save', async () => {
    try { await onSave(store.asset); say('Saved.'); } catch (error) { say(`Not saved: ${error.message}`, true); }
  }, { className: 'vfxe-primary' })] : [];
  const shell = h('section', { className: 'vfxe', 'aria-label': 'Effect editor' },
    h('div', { className: 'vfxe-top' }, h('div', { className: 'vfxe-tabs', role: 'group', 'aria-label': 'Editor pages' }, ...tabs),
      h('div', { className: 'vfxe-bar' }, undo, redo, ...save), status),
    ...Object.values(pages).map(([, el]) => el));

  shell.addEventListener('keydown', e => {
    const typing = e.target.matches('input, select') && !['checkbox', 'range'].includes(e.target.type);
    const key = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey;
    if (typing) return;
    if (command && (key === 'z' || key === 'y')) travel(...(key === 'y' || e.shiftKey ? ['redo', 'undo'] : ['undo', 'redo']));
    else if ((key === 'delete' || key === 'backspace') && nodesPage.contains(e.target) && selection.size) dropNodes();
    else return;
    // The app has its own undo keys; this edit is ours.
    e.preventDefault(); e.stopPropagation();
  });

  function render() {
    if (disposed) return;
    const asset = store.asset;
    if (!emitter()) emitterId = asset.emitters[0]?.id ?? null;
    undo.disabled = !store.canUndo; redo.disabled = !store.canRedo;
    Object.entries(pages).forEach(([key, [, page]], i) => { page.hidden = key !== tab; tabs[i].setAttribute('aria-pressed', key === tab); });
    if (tab === 'quick') drawQuick(asset); else if (tab === 'nodes') drawNodes(); else lists[tab].forEach(l => l.show(asset));
    if (tab === 'effect') effectFields.show(L.effectLayout());
    for (const action of [audition, exportSound]) if (action) action.disabled = !store.asset.sfx?.some(c => c.id === sounds.chosen());
  }

  root.append(shell);
  render();
  loadPresets();
  return {
    // Call after the effect changed outside this editor. Our own setAsset calls are recognised and keep the undo history.
    refresh() {
      const next = S.tidy(load());
      if (JSON.stringify(next) !== JSON.stringify(store.asset)) { store.reset(next); stopPreview(); say(''); }
      render();
    },
    commitReviewed(next,label) { if(disposed) throw Error('Effect editor closed.'); return commit(next,label); },
    dispose() { disposed = true; stopPreview(); board.dispose(); shell.remove(); }
  };
}
