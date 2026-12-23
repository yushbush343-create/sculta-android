// Gap 8 (G8.05): effect editor panel. Pages link vfx-editor.css themselves (the app's CSP allows no inline styles).
// Assets passed to setAsset/onPreview/onSave are shared with the undo history: read them, do not change them.
import * as S from './vfx-editor-state.mjs';
import { emitterLayout, effectLayout, nodeLayout, layoutKey } from './vfx-editor-layout.mjs';
import { make, drawFields } from './vfx-editor-fields.mjs';
import { createBoard } from './vfx-editor-board.mjs';

/**
 * mountVfxEditor(root, { getAsset, setAsset(asset, label), NODE_TYPES, validate, onPreview, listPresets, getPreset, onSave })
 * onPreview(asset) runs on every accepted edit and, once per frame, while a control is dragged.
 * listPresets() -> [{id, name}] and getPreset(id) -> effect may be async. onSave(asset) is optional and adds a Save button.
 */
export function mountVfxEditor(root, { getAsset, setAsset, NODE_TYPES = {}, validate, onPreview = () => {}, listPresets, getPreset, onSave }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const button = (text, onclick, props) => h('button', { type: 'button', textContent: text, onclick, ...props });
  const load = () => getAsset() ?? { id: 'effect', name: 'Effect' };
  const store = S.createStore(load());
  const selection = new Set(), rows = new Map();
  let tab = 'emitters', emitterId = store.asset.emitters[0]?.id ?? null, multi = false, frame = 0, issues = [], boardFor = null, disposed = false;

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
    catch (error) { takeBack(); say(`Not saved: ${error.message}`, true); render(); return false; }
    onPreview(store.asset);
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
  function preview(path, value) {
    stopPreview();
    frame = doc.defaultView.requestAnimationFrame(() => {
      frame = 0;
      guard(() => onPreview(S.normalizeAsset(S.setIn(store.asset, path, value))));
    });
  }
  const graphPath = () => ['emitters', emitterIndex(), 'graph'];
  const commitGraph = (graph, label) => commit(S.setIn(store.asset, graphPath(), graph), label);
  const fieldContext = open => ({ doc, open: new Set(open), guard, preview, get: path => S.getIn(store.asset, path),
    commit: (path, value, label) => commit(S.setIn(store.asset, path, value), label) });

  // Redraws a set of fields only when its structure changes, so typing never loses focus or swallows the next tap.
  function inspector(open) {
    const el = h('div', { className: 'vfxe-inspector' }), context = fieldContext(open);
    let key = null, sync = () => {};
    return { el, show(sections) {
      const next = layoutKey(sections);
      if (next === key) return sync();
      const label = doc.activeElement?.closest('.vfxe-inspector') === el ? doc.activeElement.getAttribute('aria-label') : null;
      sync = drawFields(el, sections, context);
      key = next;
      if (label) [...el.querySelectorAll('[aria-label]')].find(x => x.getAttribute('aria-label') === label)?.focus({ preventScroll: true });
    } };
  }

  // ---- emitters page ----
  const list = h('ul', { className: 'vfxe-list', 'aria-label': 'Emitters' });
  const emitterFields = inspector(['emitter', 'spawn', 'shape']);
  const pick = id => { emitterId = id; render(); };
  const change = (fn, label) => guard(() => {
    const out = fn(), old = emitterId;
    if (out.id) emitterId = out.id;
    if (!commit(out.asset, label)) { emitterId = old; render(); }
  });
  function row(id) {
    const index = () => store.asset.emitters.findIndex(e => e.id === id);
    const name = button('', () => pick(id), { className: 'vfxe-name' });
    const on = h('input', { type: 'checkbox', onchange: () => commit(S.setIn(store.asset, ['emitters', index(), 'enabled'], on.checked), on.checked ? 'Turn emitter on' : 'Turn emitter off') });
    const copy = button('Copy', () => change(() => S.duplicateEmitter(store.asset, id), 'Copy emitter'));
    const remove = button('Delete', () => commit(S.removeEmitter(store.asset, id), 'Delete emitter'));
    return { el: h('li', {}, h('label', { className: 'vfxe-check' }, on), name, copy, remove), sync(e) {
      name.textContent = e.name; name.setAttribute('aria-pressed', e.id === emitterId);
      on.checked = e.enabled; on.setAttribute('aria-label', e.name + ' enabled');
      copy.setAttribute('aria-label', 'Copy ' + e.name); remove.setAttribute('aria-label', 'Delete ' + e.name);
    } };
  }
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
        const asset = S.normalizeAsset(preset);
        // Same document, new contents: the host still knows this effect by its id.
        return { id: asset.emitters[0]?.id, asset: { ...asset, id: store.asset.id } };
      }, replace ? 'Replace with preset' : 'Add preset');
    } catch (error) { say(error.message, true); }
  };
  let presets = [];
  const presetBar = h('div', { className: 'vfxe-bar', hidden: true }, presetSelect,
    button('Add to effect', usePreset(false)), button('Replace effect', usePreset(true)));
  async function loadPresets() {
    if (!listPresets || !getPreset) return;
    try {
      presets = (await listPresets() ?? []).map(p => typeof p === 'string' ? { id: p, name: p } : p);
      presetSelect.replaceChildren(...presets.map(p => h('option', { textContent: String(p.name ?? p.id) })));
      presetBar.hidden = !presets.length;
    } catch (error) { say(`Presets could not be listed: ${error.message}`, true); }
  }
  const emittersPage = h('div', { className: 'vfxe-page vfxe-split' },
    h('div', {}, presetBar, list, button('Add emitter', () => change(() => S.addEmitter(store.asset), 'Add emitter'), { className: 'vfxe-wide' })), emitterFields.el);

  // ---- nodes page ----
  const zoomText = h('output', { className: 'vfxe-zoom' });
  const board = createBoard({ doc, types: NODE_TYPES, validate, selection, say, multi: () => multi, issues: () => issues,
    graph: () => emitter()?.graph ?? null, commit: commitGraph, preview: () => onPreview(store.asset), onSelect: () => render(),
    zoomed: z => { zoomText.textContent = Math.round(z * 100) + '%'; } });
  const owner = h('select', { 'aria-label': 'Emitter whose nodes are shown', onchange: () => pick(store.asset.emitters[owner.selectedIndex]?.id ?? null) });
  const search = h('input', { type: 'search', placeholder: 'Find a node', 'aria-label': 'Find a node', oninput: () => drawResults() });
  const results = h('div', { className: 'vfxe-results' });
  const palette = h('div', { className: 'vfxe-palette', hidden: true }, search, results);
  const addToggle = button('Add node', () => openPalette(palette.hidden), { 'aria-expanded': 'false' });
  function openPalette(open) {
    palette.hidden = !open; addToggle.setAttribute('aria-expanded', open);
    if (open) { search.value = ''; drawResults(); search.focus(); }
  }
  function drawResults() {
    const found = S.searchTypes(NODE_TYPES, search.value), nodes = emitter()?.graph?.nodes ?? [];
    const words = search.value.trim();
    const placed = words ? nodes.filter(n => found.some(t => t.type === n.type)).slice(0, 12) : [];
    let category = null;
    results.replaceChildren(
      ...(placed.length ? [h('h4', { textContent: 'In this graph' })] : []),
      ...placed.map(n => button(`Go to ${S.describeType(NODE_TYPES, n.type).label} (${n.id})`, () => { openPalette(false); goTo(n.id); })),
      ...found.flatMap(t => {
        const heading = t.category === category ? [] : [h('h4', { textContent: category = t.category })];
        return [...heading, button(t.label, () => place(t.type))];
      }),
      ...(found.length ? [] : [h('p', { className: 'vfxe-note', textContent: words ? 'No node matches that.' : 'No node types are available.' })]));
  }
  function place(type) {
    if (!emitter()) return say('Add an emitter first.', true);
    guard(() => {
      const { id, graph } = S.addNode(emitter().graph, type, ...board.spot(), NODE_TYPES);
      selection.clear(); selection.add(id);
      if (commitGraph(graph, 'Add node')) openPalette(false);
    });
  }
  function goTo(id) { selection.clear(); selection.add(id); render(); board.centre(id); }
  const dropNodes = () => selection.size && commitGraph(S.removeNodes(emitter().graph, selection), 'Delete nodes');
  const multiButton = button('Select several', () => { multi = !multi; multiButton.setAttribute('aria-pressed', multi); }, { 'aria-pressed': 'false' });
  const copyNodes = button('Copy', () => guard(() => {
    const { ids, graph } = S.duplicateNodes(emitter().graph, selection);
    selection.clear(); ids.forEach(id => selection.add(id));
    commitGraph(graph, 'Copy nodes');
  }));
  const deleteNodes = button('Delete', dropNodes);
  const nodeFields = inspector(['node', 'inputs']), sockets = h('div', { className: 'vfxe-sockets' }), problems = h('ul', { className: 'vfxe-problems', 'aria-label': 'Graph problems' });
  const nodesPage = h('div', { className: 'vfxe-page' },
    h('div', { className: 'vfxe-bar' }, owner, addToggle), palette, board.el,
    h('div', { className: 'vfxe-bar' }, multiButton, copyNodes, deleteNodes, button('Fit', () => board.fit()),
      button('−', () => board.zoom(1 / 1.25), { 'aria-label': 'Zoom out' }), zoomText, button('+', () => board.zoom(1.25), { 'aria-label': 'Zoom in' })),
    problems, nodeFields.el, sockets);

  function drawNodes() {
    const e = emitter(), graph = e?.graph;
    if (boardFor !== emitterId) { board.reopen(); boardFor = emitterId; }
    issues = S.issuesFor(graph, validate);
    owner.replaceChildren(...store.asset.emitters.map(o => h('option', { textContent: o.name })));
    owner.selectedIndex = emitterIndex();
    board.draw();
    copyNodes.disabled = deleteNodes.disabled = !selection.size;
    problems.replaceChildren(...issues.map(i => {
      const node = graph.nodes.find(n => n.id === i.nodeId);
      return h('li', {}, node ? button(`${S.describeType(NODE_TYPES, node.type).label}: ${i.message}`, () => goTo(node.id)) : h('span', { textContent: i.message }));
    }));
    const only = selection.size === 1 ? graph.nodes.find(n => n.id === [...selection][0]) : null;
    nodeFields.show(only ? nodeLayout(store.asset, emitterId, only.id, NODE_TYPES) : []);
    sockets.replaceChildren(...(only ? graph.edges.filter(w => w.to[0] === only.id || w.from[0] === only.id).map(w => {
      const name = ([id, port]) => `${S.describeType(NODE_TYPES, graph.nodes.find(n => n.id === id)?.type).label} ${port}`;
      return button(`Disconnect ${name(w.from)} → ${name(w.to)}`, () => commitGraph(S.disconnect(emitter().graph, w.to), 'Disconnect nodes'), { className: 'vfxe-wide' });
    }) : []));
  }

  // ---- shell ----
  const effectFields = inspector(['effect']), effectPage = h('div', { className: 'vfxe-page' }, effectFields.el);
  const pages = { emitters: ['Emitters', emittersPage], nodes: ['Nodes', nodesPage], effect: ['Effect', effectPage] };
  const tabs = Object.entries(pages).map(([key, [text]]) => button(text, () => { tab = key; render(); }));
  const undo = button('Undo', () => travel('undo', 'redo')), redo = button('Redo', () => travel('redo', 'undo'));
  const save = onSave ? [button('Save', async () => {
    try { await onSave(store.asset); say('Saved.'); } catch (error) { say(`Not saved: ${error.message}`, true); }
  }, { className: 'vfxe-primary' })] : [];
  const shell = h('section', { className: 'vfxe', 'aria-label': 'Effect editor' },
    h('div', { className: 'vfxe-top' }, h('div', { className: 'vfxe-tabs', role: 'group', 'aria-label': 'Editor pages' }, ...tabs),
      h('div', { className: 'vfxe-bar' }, undo, redo, ...save), status),
    emittersPage, nodesPage, effectPage);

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
    if (tab === 'emitters') {
      for (const [id, r] of rows) if (!asset.emitters.some(e => e.id === id)) { r.el.remove(); rows.delete(id); }
      asset.emitters.forEach((e, i) => {
        if (!rows.has(e.id)) rows.set(e.id, row(e.id));
        const r = rows.get(e.id);
        r.sync(e);
        if (list.children[i] !== r.el) list.insertBefore(r.el, list.children[i] ?? null);
      });
      emitterFields.show(emitterLayout(asset, emitterId));
    } else if (tab === 'nodes') drawNodes();
    else effectFields.show(effectLayout());
  }

  root.append(shell);
  render();
  loadPresets();
  return {
    // Call after the effect changed outside this editor. Our own setAsset calls are recognised and keep the undo history.
    refresh() {
      const next = S.normalizeAsset(load());
      if (JSON.stringify(next) !== JSON.stringify(store.asset)) { store.reset(next); stopPreview(); say(''); }
      render();
    },
    dispose() { disposed = true; stopPreview(); board.dispose(); shell.remove(); }
  };
}
