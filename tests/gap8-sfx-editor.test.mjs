import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAsset} from '../app/src/main/assets/js/vfx-contract.mjs';
import {soundLayout} from '../app/src/main/assets/js/vfx-editor-layout.mjs';
import {createStore,addItem,copyItem,removeItem,setIn} from '../app/src/main/assets/js/vfx-editor-state.mjs';
import {mountVfxEditor} from '../app/src/main/assets/js/vfx-editor.mjs';

test('sound layout selects all built-in sounds and clamps numeric fields to sound contract bounds',()=>{
 const a=normalizeAsset({id:'fx',duration:3,sfx:[{id:'cue1',sound:'flame',time:0,gain:.8,pitch:1,enabled:true}]});
 const fields=soundLayout(a,'cue1')[0].fields;
 const select=fields.find(f=>f.label==='Sound');
 assert.equal(select.options.length,20);
 assert.deepEqual(select.options[0],['flame','Flame']);
 assert.ok(fields.find(f=>f.label==='Cue time (s)').max<a.duration);
 assert.deepEqual(fields.filter(f=>['Gain','Pitch'].includes(f.label)).map(({min,max})=>[min,max]),[[0,1],[.5,2]]);
 assert.equal(fields.find(f=>f.label==='Enabled').kind,'check');
 assert.deepEqual(soundLayout(a,'gone'),[]);
});

test('cue add, copy, edit, delete and undo/redo preserve sound data and unique id',()=>{
 const store=createStore({id:'fx',duration:3}), at=['sfx'];
 const added=addItem(store.asset,at,{sound:'flame',time:0,gain:.8,pitch:1,enabled:true},'cue',32,'sound cues');
 store.commit(added.asset,'Add sound');
 const copied=copyItem(store.asset,at,added.id,'cue',32,'sound cues'); store.commit(copied.asset,'Copy sound');
 assert.notEqual(added.id,copied.id); assert.equal(store.asset.sfx.length,2);
 store.commit(setIn(store.asset,['sfx',1,'sound'],'rain'),'Sound');assert.equal(store.asset.sfx[1].sound,'rain');
 store.commit(removeItem(store.asset,at,copied.id),'Delete sound');assert.equal(store.asset.sfx.length,1);
 store.undo(); assert.equal(store.asset.sfx[1].sound,'rain');store.undo();
 assert.equal(store.asset.sfx[1].sound,'flame');store.redo();assert.equal(store.asset.sfx[1].sound,'rain');
});

// DOM coverage runs the actual editor (and its browser-facing callbacks) with
// a lightweight DOM that supports the list/inspector operations used by it.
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


test('editor Sounds page edits, auditions, exports, copies, deletes and undoes via accessible controls',async()=>{
 const auditions=[],exports=[];
 const h=setup({onAudition:c=>auditions.push(c),onExportSound:c=>exports.push(c)});
 h.tap('Sounds');assert.equal(h.button('Preview selected sound').disabled,true);
 h.tap('Add sound cue');assert.equal(h.asset.sfx.length,1);
 h.choose('Sound','Rain');h.type('Cue time (s)',1.5);h.type('Gain',.4);h.type('Pitch',1.5);
 h.tap('Preview selected sound');h.tap('Save source sound WAV');
 assert.deepEqual(auditions,[h.asset.sfx[0]]);assert.deepEqual(exports,auditions);
 const label='cue1: rain at 1.5 s';h.tap('Copy '+label);assert.equal(h.asset.sfx.length,2);
 h.tap('Delete cue2: rain at 1.5 s');assert.equal(h.asset.sfx.length,1);
 h.tap('Undo');assert.equal(h.asset.sfx.length,2);h.tap('Redo');assert.equal(h.asset.sfx.length,1);
 h.labelled(label+' enabled').checked=false;h.labelled(label+' enabled').fire('change');
 assert.equal(h.asset.sfx[0].enabled,false);
 h.editor.dispose();
});
