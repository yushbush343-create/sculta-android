// Runs the real panel code on a small fake DOM: wiring and logic only. Layout and touch were checked in headless Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVfxLibrary } from '../app/src/main/assets/js/vfx-library.mjs';
import { getPreset } from '../app/src/main/assets/js/vfx-presets.mjs';
import { mountLibrary } from '../app/src/main/assets/js/vfx-library-panel.mjs';

class El {
  constructor(doc, tag) { Object.assign(this, { ownerDocument: doc, tag, children: [], attrs: {}, own: '', value: '' }); this.classList = { toggle() {} }; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  append(...c) { this.children.push(...c.map(x => (typeof x === 'string' ? Object.assign(new El(this.ownerDocument, '#'), { own: x }) : x))); for (const x of this.children) x.parent = this; }
  replaceChildren(...c) { this.children = []; this.append(...c); }
  remove() { this.parent.children = this.parent.children.filter(c => c !== this); }
  set innerHTML(v) { throw Error('innerHTML is not allowed'); }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); } set textContent(v) { this.children = []; this.own = String(v); }
  contains() { return false; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  click() { this.onclick?.(); } focus() {}
}
function setup({ refuse = false, asset = getPreset('rain') } = {}) {
  const map = new Map(), doc = { createElement: t => new El(doc, t), defaultView: { confirm: () => h.confirm } }, root = new El(doc, 'div');
  const h = { asset, applied: [], files: [], confirm: true, refuse };
  h.library = createVfxLibrary({ storage: { getItem: k => map.get(k) ?? null, setItem(k, v) { if (h.refuse) throw Error('disk full'); map.set(k, v); } } });
  h.panel = mountLibrary(root, { library: h.library, getAsset: () => h.asset, setAsset: (a, label) => { h.asset = a; h.applied.push(label); }, save: (...f) => h.files.push(f) });
  h.find = name => root.all().find(e => (e.attrs['aria-label'] ?? e.own) === name && !e.hidden) ?? assert.fail(`nothing called ${name}`);
  h.tap = name => { const b = h.find(name); assert.ok(!b.disabled, `${name} is enabled`); b.click(); };
  h.cards = () => root.all().filter(e => e.tag === 'li').length;
  h.status = () => root.all().find(e => e.attrs.role === 'status').textContent;
  h.type = (name, v) => { const e = h.find(name); e.value = v; e.oninput?.(); e.onchange?.(); };
  h.import = async text => { const e = root.all().find(x => x.type === 'file'); e.files = [{ size: text.length, text: async () => text }]; await e.onchange(); };
  return h;
}

test('search, tag and favourite filters narrow the list', () => {
  const h = setup();
  assert.equal(h.cards(), h.library.search().length);
  h.type('Search effects', 'snow'); assert.equal(h.cards(), h.library.search({ text: 'snow' }).length); assert.ok(h.cards() < 10);
  h.type('Search effects', ''); h.type('Tag', 'fire'); assert.equal(h.cards(), h.library.search({ tags: ['fire'] }).length);
  h.type('Tag', ''); h.tap('Favourite Snow'); h.tap('Favourites only');
  assert.equal(h.cards(), 1); assert.equal(h.library.search({ favourites: true })[0].id, 'snow');
  h.type('Search effects', 'zzz'); assert.equal(h.cards(), 0); h.find('No effect matches.');
});
test('apply replaces the project effect and the previous one can be put back', () => {
  const h = setup(), before = h.asset;
  h.tap('Apply Portal'); assert.equal(h.asset.id, 'portal');
  h.tap('Put back previous effect'); assert.deepEqual(h.asset, before);
});
test('saving makes a user effect, saving the same name again makes a revision that can be restored', () => {
  const h = setup();
  h.type('Name to save as', 'Rain'); h.tap('Save current effect');
  assert.deepEqual(h.library.search({ source: 'user' }).map(e => [e.id, e.name]), [['rain-2', 'Rain']], 'the built-in rain stays');
  h.type('Tags to save, with commas', 'Wet, night'); h.asset = { ...h.asset, duration: 9 }; h.tap('Save current effect');
  assert.equal(h.library.search({ source: 'user' })[0].revision, 2);
  assert.deepEqual(h.library.get('rain-2').tags, ['Wet', 'night']);
  h.type('Revision of Rain', '1'); assert.equal(h.library.get('rain-2').duration, 4);
  h.confirm = false; h.tap('Delete Rain'); assert.equal(h.library.search({ source: 'user' }).length, 1);
  h.confirm = true; h.tap('Delete Rain'); assert.equal(h.library.search({ source: 'user' }).length, 0);
});
test('names without Latin letters still get a usable id', () => {
  const h = setup();
  h.type('Name to save as', '雨'); h.tap('Save current effect');
  h.type('Name to save as', '雪'); h.tap('Save current effect');
  assert.deepEqual(h.library.search({ source: 'user' }).map(e => e.id), ['effect', 'effect-2']);
});
test('export goes to the host and comes back through import', async () => {
  const h = setup();
  h.tap('Export Snow');
  const [name, type, text] = h.files[0];
  assert.equal(name, 'snow.sculta-vfx.json'); assert.equal(type, 'application/json');
  await h.import(text); assert.deepEqual(h.library.search({ source: 'user' }).map(e => e.id), ['snow-2']); assert.match(h.status(), /1 effect imported/);
  await h.import('{'); assert.match(h.status(), /not valid JSON/);
  h.tap('Export my effects'); assert.equal(JSON.parse(h.files[1][2]).effects.length, 1);
});
test('a full device and an empty project are reported, not thrown', () => {
  const h = setup({ refuse: true });
  h.tap('Save current effect'); assert.match(h.status(), /disk full/);
  h.tap('Favourite Snow'); assert.match(h.status(), /disk full/);
  h.refuse = false; h.asset = null; h.tap('Save current effect'); assert.match(h.status(), /Add an effect first/);
});
