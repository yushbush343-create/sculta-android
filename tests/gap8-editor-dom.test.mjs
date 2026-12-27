// Runs the real panel code against a small fake DOM (no browser here). It proves wiring and logic, not layout or touch feel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { mountVfxEditor } from '../app/src/main/assets/js/vfx-editor.mjs';

class El {
  constructor(doc, tag) { Object.assign(this, { ownerDocument: doc, tagName: tag, children: [], attrs: {}, style: {}, dataset: {}, on: {}, parent: null, own: '', hidden: false, disabled: false, value: '' }); this.classes = new Set(); }
  get className() { return [...this.classes].join(' '); } set className(v) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get classList() { const c = this.classes; return { toggle: (n, on) => (on ?? !c.has(n)) ? c.add(n) : c.delete(n), contains: n => c.has(n) }; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); } set textContent(v) { this.replaceChildren(); this.own = String(v); }
  set innerHTML(v) { throw Error('innerHTML is not allowed'); }
  insertBefore(c, ref) { c.remove(); const at = ref ? this.children.indexOf(ref) : this.children.length; this.children.splice(at, 0, c); c.parent = this; }
  append(...cs) { cs.forEach(c => this.insertBefore(c, null)); }
  remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } }
  replaceChildren(...cs) { this.children.forEach(c => { c.parent = null; }); this.children = []; this.own = ''; this.append(...cs); }
  get firstElementChild() { return this.children[0]; } get lastElementChild() { return this.children.at(-1); } get childElementCount() { return this.children.length; }
  get length() { return this.children.length; } get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  contains(e) { for (; e; e = e.parent) if (e === this) return true; return false; }
  matches(sel) { return sel.split(',').some(s => { s = s.trim(); return s[0] === '.' ? this.classes.has(s.slice(1)) : s[0] === '[' ? s.slice(1, -1) in this.attrs : s === this.tagName; }); }
  closest(sel) { for (let e = this; e; e = e.parent) if (e.matches(sel)) return e; return null; }
  querySelectorAll(sel) { return this.children.flatMap(c => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  addEventListener(t, f) { (this.on[t] ??= []).push(f); } removeEventListener(t, f) { this.on[t] = (this.on[t] ?? []).filter(x => x !== f); }
  fire(type, more = {}) {
    let stop = false;
    const e = { type, target: this, timeStamp: more.timeStamp ?? 1e6, detail: 0, preventDefault() {}, stopPropagation() { stop = true; }, ...more };
    for (let el = this; el && !stop; el = el.parent) { el['on' + type]?.(e); for (const f of [...(el.on[type] ?? [])]) f(e); }
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 140 }; }
  get clientWidth() { return 366; } get clientHeight() { return 420; }
  setPointerCapture() {} focus() { this.ownerDocument.activeElement = this; }
}
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };

const TYPES = {
  number: { label: 'Number', category: 'Input', outputs: [{ name: 'out', type: 'float' }], params: { value: { type: 'float', default: 1, min: 0, max: 5 } } },
  add: { label: 'Add', category: 'Math', inputs: [{ name: 'a', type: 'float' }, { name: 'b', type: 'float' }], outputs: [{ name: 'out', type: 'float' }] }
};
const validate = g => g.nodes.filter(n => n.type === 'add' && !g.edges.some(e => e.to[0] === n.id)).map(n => ({ nodeId: n.id, code: 'input', message: 'Input is empty.' }));

function setup(extra = {}) {
  const frames = [], doc = { activeElement: null, createElement: t => new El(doc, t), createElementNS: (_, t) => new El(doc, t), elementFromPoint: () => doc.under,
    defaultView: Object.assign(new EventTarget(), { requestAnimationFrame: f => frames.push(f), cancelAnimationFrame: n => { if (n) frames[n - 1] = null; } }) };
  const root = new El(doc, 'main'), h = { doc, root, sets: [], previews: [], refuse: false, asset: normalizeAsset({ id: 'fx', emitters: [{ id: 'a', name: '<b>Sparks</b>' }] }) };
  h.editor = mountVfxEditor(root, { getAsset: () => h.asset, setAsset(a, label) { if (h.refuse) throw Error('disk full'); h.asset = a; h.sets.push(label); h.editor.refresh(); },
    NODE_TYPES: TYPES, validate, onPreview: a => h.previews.push(a), ...extra });
  root.querySelectorAll('button').find(b => b.textContent === 'Emitters').fire('click'); // it opens on Quick
  h.flush = () => { frames.splice(0).forEach(f => f?.()); };
  const shown = e => { for (; e; e = e.parent) if (e.hidden) return false; return true; };
  h.all = sel => root.querySelectorAll(sel).filter(shown);
  h.button = name => h.all('button').find(b => (b.attrs['aria-label'] ?? b.textContent) === name) ?? assert.fail('no button ' + name);
  h.tap = name => { const b = h.button(name); assert.equal(b.disabled, false, name + ' is enabled'); b.fire('click'); };
  h.labelled = name => h.all('[aria-label]').find(b => b.attrs['aria-label'] === name) ?? assert.fail('no field ' + name);
  h.type = (name, v) => { const f = h.labelled(name); f.value = String(v); f.fire('change'); return f; };
  h.choose = (name, text) => { const s = h.labelled(name); s.selectedIndex = s.children.findIndex(o => o.textContent === text); assert.ok(s.selectedIndex >= 0); s.fire('change'); };
  h.status = () => root.querySelectorAll('.vfxe-status')[0].textContent;
  return h;
}

test('emitters are added, edited and deleted from the panel, and each edit reaches the host', () => {
  const h = setup();
  h.tap('Add emitter');
  assert.equal(h.asset.emitters.length, 2);
  h.tap('Delete Emitter 1');
  const add = h.button('Add burst'), rate = h.type('Particles per second', 120);
  assert.equal(h.button('Add burst'), add, 'a typed value must not replace the button being tapped');
  h.tap('Add burst');
  h.choose('Shape', 'Box'); h.type('Half size (m) X', 2);
  h.type('Lifetime (s) least', 9); h.type('Spread (°) value', 90);
  h.tap('Add force'); h.choose('Draw as', 'Trail'); h.type('Trail points', 999);
  const e = h.asset.emitters[0];
  assert.deepEqual([e.spawn.rate, e.spawn.bursts.length, e.shape.extent[0], e.forces[0].vector[1], e.render.trailLength], [120, 1, 2, -9.81, 64]);
  assert.deepEqual(e.init.lifetime, [9, 9]);
  assert.ok(Math.abs(e.shape.angle - Math.PI / 2) < 1e-9);
  assert.equal(rate.value, '120');
  h.type('Particles per second', '');
  assert.equal(h.labelled('Particles per second').value, '120', 'an empty box restores the value');
  for (let n = 0; n < 20 && !h.button('Undo').disabled; n++) h.tap('Undo');
  assert.equal(h.asset.emitters.length, 1);
  assert.equal(h.asset.emitters[0].spawn.rate, 20);
  h.tap('Redo'); assert.equal(h.asset.emitters.length, 2);
});

test('a host refusal and an invalid value both leave the panel matching the host', () => {
  const h = setup();
  h.type('Particles per second', 50);
  h.refuse = true;
  h.type('Particles per second', 60);
  assert.match(h.status(), /disk full/);
  assert.equal(h.labelled('Particles per second').value, '50');
  h.tap('Undo'); assert.equal(h.labelled('Particles per second').value, '50');
  h.refuse = false;
  h.tap('Undo'); assert.equal(h.asset.emitters[0].spawn.rate, 20);
  h.tap('Add burst'); h.type('Time (s), within the length', 100);
  assert.match(h.status(), /Not changed/);
  assert.equal(h.labelled('Time (s), within the length').value, '0');
});

test('curves and gradients: boxes, points, dragging and live preview', () => {
  const h = setup(), group = h.labelled('Size over life'), press = (g, t) => g.querySelectorAll('button').find(b => b.textContent === t).fire('click');
  press(group, 'Add point'); h.type('Size over life value', 3);
  assert.deepEqual(h.asset.emitters[0].over.size, [[0, 1], [.5, 3], [1, 1]]);
  const plot = group.querySelectorAll('.vfxe-plot')[0], n = h.sets.length;
  plot.querySelectorAll('.vfxe-hit')[1].fire('pointerdown', { pointerId: 1 });
  plot.fire('pointermove', { pointerId: 1, clientX: 14 + .75 * 292, clientY: 126 });
  const seen = h.previews.length; h.flush();
  assert.equal(h.previews.length, seen + 1); assert.equal(h.sets.length, n, 'a drag is one edit');
  plot.fire('pointerup', { pointerId: 1 });
  assert.deepEqual(h.asset.emitters[0].over.size[1].map(v => +v.toFixed(3)), [.75, 0]);
  press(group, 'Remove point'); assert.equal(h.asset.emitters[0].over.size.length, 2);
  const ramp = h.labelled('Colour over life');
  press(ramp, 'Add point'); press(ramp, 'Add point');
  h.type('Colour over life colour', '#ff0000');
  assert.equal(h.asset.emitters[0].over.color.filter(s => s[2] === 0).length, 1);
  while (!h.button('Undo').disabled) h.tap('Undo'); // the chosen point disappears under the editor
  assert.equal(h.asset.emitters[0].over.color.length, 2);
});

test('presets merge or replace, as one undo step each', async () => {
  const h = setup({ listPresets: async () => [{ id: 'fire', name: 'Fire' }, 'odd'], getPreset: async id => id === 'odd' ? null : { id: 'fire', name: 'Fire', emitters: [{ id: 'a', name: 'Flame' }] } });
  await new Promise(setImmediate);
  h.labelled('Preset').selectedIndex = 0;
  h.tap('Add to effect'); await new Promise(setImmediate);
  assert.deepEqual(h.asset.emitters.map(e => e.name), ['<b>Sparks</b>', 'Flame']);
  h.tap('Replace effect'); await new Promise(setImmediate);
  assert.deepEqual([h.asset.id, h.asset.name, h.asset.emitters.length], ['fx', 'Fire', 1]);
  h.tap('Undo'); assert.equal(h.asset.emitters.length, 2);
  h.labelled('Preset').selectedIndex = 1;
  h.tap('Add to effect'); await new Promise(setImmediate);
  assert.match(h.status(), /could not be opened/);
});

test('nodes: create by search, wire by tap and by drag, highlight errors, move, multi-select, pinch', () => {
  const h = setup(); h.tap('Nodes');
  const place = (q, name) => { h.tap('Add node'); const s = h.labelled('Find a node'); s.value = q; s.fire('input'); h.tap(name); };
  place('input', 'Number'); place('math', 'Add');
  const graph = () => h.asset.emitters[0].graph, cards = () => h.all('.vfxe-card'), board = h.all('.vfxe-board')[0];
  let time = 1000;
  const touch = (type, target, x, y, id = 1) => target.fire(type, { pointerId: id, clientX: x, clientY: y, button: 0, detail: 1, timeStamp: time += 10 });
  const tap = el => { touch('pointerdown', el, 5, 5); touch('pointerup', board, 5, 5); touch('click', board, 5, 5); };
  const drag = (el, dx, dy) => { touch('pointerdown', el, 5, 5); touch('pointermove', board, 5 + dx, 5 + dy); touch('pointerup', board, 5 + dx, 5 + dy); };
  assert.deepEqual(cards().map(c => c.classes.has('vfxe-bad')), [false, true]);
  h.button('Add: Input is empty.');
  const out = cards()[0].querySelectorAll('.vfxe-port')[0], [a, b, sum] = cards()[1].querySelectorAll('.vfxe-port');
  tap(out); assert.ok(a.classes.has('vfxe-target')); tap(b);
  assert.deepEqual(graph().edges, [{ from: ['n1', 'out'], to: ['n2', 'b'] }]);
  assert.equal(cards()[1].classes.has('vfxe-bad'), false);
  h.doc.under = out; drag(a, 60, 0);
  assert.equal(graph().edges.length, 2, 'dragging backwards from an input works too');
  h.doc.under = sum; drag(a, 60, 0); assert.match(h.status(), /itself/); assert.equal(graph().edges.length, 2);
  const x = graph().nodes[0].x, n = h.sets.length;
  drag(cards()[0].querySelectorAll('.vfxe-head')[0], 50, 0);
  assert.equal(graph().nodes[0].x, x + 50); assert.equal(h.sets.length, n + 1);
  h.type('Value value', 3); assert.equal(graph().nodes[0].params.value, 3);
  h.tap('Select several'); drag(board, 3000, 3000); tap(cards()[1].querySelectorAll('.vfxe-head')[0]); tap(cards()[1].querySelectorAll('.vfxe-head')[0]);
  assert.ok(cards()[1].classes.has('vfxe-on'));
  const before = graph(), zoom = parseFloat(h.all('.vfxe-zoom')[0].textContent);
  touch('pointerdown', board, 100, 100, 1); touch('pointerdown', board, 200, 100, 2); touch('pointermove', board, 250, 100, 2);
  touch('pointerup', board, 100, 100, 1); touch('pointerup', board, 250, 100, 2);
  assert.ok(parseFloat(h.all('.vfxe-zoom')[0].textContent) > zoom * 1.4); assert.deepEqual(graph(), before);
  h.all('.vfxe-card')[1].fire('keydown', { key: 'Delete' });
  assert.ok((graph()?.nodes.length ?? 0) < 2);
  board.fire('keydown', { key: 'z', ctrlKey: true }); assert.deepEqual(graph(), before);
});

test('an outside change resets history, and dispose removes the panel and pending previews', () => {
  const h = setup();
  h.type('Particles per second', 50);
  h.asset = normalizeAsset({ id: 'other', emitters: [] });
  h.editor.refresh();
  assert.equal(h.button('Undo').disabled, true);
  h.tap('Nodes'); h.tap('Add node'); h.tap('Number'); assert.match(h.status(), /emitter first/);
  h.tap('Effect'); h.type('Effect name', 'New'); assert.equal(h.asset.name, 'New');
  h.editor.dispose(); h.flush();
  assert.equal(h.root.children.length, 0);
});

test('lost node-board capture rolls back a moved node and permits the next stroke', () => {
  const h = setup(); h.tap('Nodes'); h.tap('Add node'); h.tap('Number');
  const board = h.all('.vfxe-board')[0], head = h.all('.vfxe-head')[0];
  const graph = () => h.asset.emitters[0].graph;
  const before = structuredClone(graph()), touch = (type, target, x, id = 1) => target.fire(type, { pointerId: id, clientX: x, clientY: 10, button: 0, detail: 1, timeStamp: 1000 + x });
  touch('pointerdown', head, 10); touch('pointermove', board, 60);
  touch('lostpointercapture', board, 60);
  touch('pointerdown', head, 10, 2); touch('pointermove', board, 40, 2); touch('pointerup', board, 40, 2);
  assert.equal(graph().nodes[0].x, before.nodes[0].x + 30);
  h.tap('Undo'); assert.deepEqual(graph(), before);
});

test('curve drag capture loss rolls back live preview; a second finger cannot commit another drag', () => {
  const h = setup(), group = h.labelled('Size over life');
  group.querySelectorAll('button').find(b => b.textContent === 'Add point').fire('click');
  const plot = group.querySelectorAll('.vfxe-plot')[0], point = plot.querySelectorAll('.vfxe-hit')[1];
  const count = h.sets.length, before = structuredClone(h.asset.emitters[0].over.size);
  point.fire('pointerdown', { pointerId: 1 }); plot.fire('pointermove', { pointerId: 1, clientX: 180, clientY: 90 });
  point.fire('pointerdown', { pointerId: 2 }); plot.fire('pointerup', { pointerId: 2 });
  assert.equal(h.sets.length, count);
  plot.fire('lostpointercapture', {pointerId: 1}); h.flush();
  assert.deepEqual(h.asset.emitters[0].over.size, before);
  plot.querySelectorAll('.vfxe-hit')[1].fire('pointerdown', { pointerId: 3 });
  plot.fire('pointermove', { pointerId: 3, clientX: 210, clientY: 90 });
  plot.fire('pointerup', { pointerId: 3 });
  assert.equal(h.sets.length, count + 1);
});

test('focus moves a clipped graph port into the visible graph; wire states are accessible', () => {
  const h = setup(); h.tap('Nodes'); h.tap('Add node'); h.tap('Number'); h.tap('Add node'); h.tap('Add');
  const board = h.all('.vfxe-board')[0], ports = h.all('.vfxe-port');
  const world = h.all('.vfxe-world')[0], before = world.style.transform;
  // A port at the far boundary, as if a keyboard Tab reached a zoomed/clipped button.
  ports[0].getBoundingClientRect = () => ({left: 900, right: 992, top: -120, bottom: -76});
  ports[0].fire('focusin');
  assert.notEqual(world.style.transform, before);
  ports[0].fire('click'); assert.equal(ports[0].getAttribute('aria-pressed'), 'true');
  ports[1].fire('click'); assert.equal(ports[0].getAttribute('aria-pressed'), 'false');
});

test('native activity pause cancels board and curve gestures even without lostpointercapture', () => {
  const h = setup(); h.tap('Nodes'); h.tap('Add node'); h.tap('Number');
  const board=h.all('.vfxe-board')[0], head=h.all('.vfxe-head')[0];
  const graph=()=>h.asset.emitters[0].graph, before=structuredClone(graph());
  const touch=(type,target,x,id=1)=>target.fire(type,{pointerId:id,clientX:x,clientY:10,button:0,detail:1,timeStamp:1000+x});
  touch('pointerdown',head,10);touch('pointermove',board,60);
  h.doc.defaultView.dispatchEvent(new Event('sculta-native-pause'));
  touch('pointerdown',head,10,2);touch('pointermove',board,40,2);touch('pointerup',board,40,2);
  assert.equal(graph().nodes[0].x,before.nodes[0].x+30);
  h.tap('Emitters'); const group=h.labelled('Size over life');
  group.querySelectorAll('button').find(b=>b.textContent==='Add point').fire('click');
  const plot=group.querySelectorAll('.vfxe-plot')[0], beforeCurve=structuredClone(h.asset.emitters[0].over.size);
  plot.querySelectorAll('.vfxe-hit')[1].fire('pointerdown',{pointerId:1});
  plot.fire('pointermove',{pointerId:1,clientX:180,clientY:90});
  h.doc.defaultView.dispatchEvent(new Event('sculta-native-pause'));
  assert.deepEqual(h.asset.emitters[0].over.size,beforeCurve);
  const n=h.sets.length;
  plot.querySelectorAll('.vfxe-hit')[1].fire('pointerdown',{pointerId:2});
  plot.fire('pointermove',{pointerId:2,clientX:210,clientY:90});
  plot.fire('pointerup',{pointerId:2});
  assert.equal(h.sets.length,n+1);h.editor.dispose();
});

test('the Quick page adds ready parts, multiplies the look and makes variations, each as one undo step', () => {
  const h = setup(); h.tap('Quick');
  const size = () => h.asset.emitters[0].init.size[1], start = size();
  h.type('Size', 1); assert.ok(Math.abs(size() - start * 2) < 1e-9); assert.equal(h.labelled('Size').value, '0');
  h.tap('Undo'); assert.equal(size(), start);
  h.tap('Add fire'); assert.equal(h.asset.emitters.length, 2);
  h.labelled('What to change').value = h.asset.emitters[1].id; h.type('Amount', -1);
  assert.equal(h.asset.emitters[0].spawn.rate, normalizeAsset({ id: 'x', emitters: [{ id: 'a' }] }).emitters[0].spawn.rate);
  const before = h.asset; h.tap('Surprise me'); assert.notDeepEqual(h.asset, before); h.tap('Undo'); assert.deepEqual(h.asset, before);
});
