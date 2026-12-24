// The transport and quality panels against a small fake DOM: wiring and logic only. The browser run is in the notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createSimulation } from '../app/src/main/assets/js/vfx-sim.mjs';
import { createTimelinePlayer } from '../app/src/main/assets/js/vfx-timeline.mjs';
import { PROFILES } from '../app/src/main/assets/js/vfx-quality.mjs';
import { mountTransport, mountQuality } from '../app/src/main/assets/js/vfx-transport.mjs';

class El {
  constructor(tag) { Object.assign(this, { tagName: tag, ownerDocument: doc, children: [], attrs: {}, style: {}, on: {}, hidden: false, disabled: false, value: '', own: '' }); }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...c) { for (const x of c) { const e = typeof x === 'string' ? Object.assign(new El('#text'), { own: x }) : x; e.parentElement = this; this.children.push(e); } }
  replaceChildren(...c) { this.children = []; this.append(...c); }
  remove() { this.parentElement.children = this.parentElement.children.filter(c => c !== this); }
  get textContent() { return this.own + this.children.map(c => c.textContent).join(''); } set textContent(v) { this.children = []; this.own = v; }
  addEventListener(t, f) { (this.on[t] ??= []).push(f); }
  fire(t) { this['on' + t]?.(); for (const f of this.on[t] ?? []) f(); }
  all(tag) { return this.children.flatMap(c => [...(c.tagName === tag ? [c] : []), ...c.all(tag)]); }
}
const doc = { createElement: t => new El(t) };
const button = (root, name) => root.all('button').find(b => (b.attrs['aria-label'] ?? b.textContent) === name) ?? assert.fail(`no button ${name}`);
const field = (root, name) => root.all('label').find(l => l.children[0].textContent === name).children[1];

function setup(extra = {}) {
  const root = new El('div'), h = { root, asset: normalizeAsset({ id: 'fx', duration: 2, emitters: [{ id: 'a', name: 'Sparks', spawn: { rate: 30 } }] }), model: null };
  const start = () => { h.player = createTimelinePlayer(h.asset, { createSimulation }); };
  start();
  h.ui = mountTransport(root, { getPlayer: () => h.player, getAsset: () => h.asset, setAsset(a) { h.asset = normalizeAsset(a); start(); }, getModel: () => h.model, ...extra });
  h.slider = root.all('input').find(i => i.type === 'range');
  h.drag = v => { h.slider.value = String(v); h.slider.fire('input'); };
  h.status = () => root.all('p').at(-1).textContent;
  return h;
}

test('only a player is needed; play, pause, step, restart and the readout follow it', () => {
  const h = setup({ getAsset: null, setAsset: null });
  h.player.step(.05); h.ui.refresh();
  assert.ok(Number(h.slider.value) > 0); assert.equal(h.slider.max, '2');
  button(h.root, 'Pause').fire('click'); assert.equal(h.player.playing, false);
  const t = h.player.time; button(h.root, 'One frame forward').fire('click'); assert.ok(Math.abs(h.player.time - t - 1 / 60) < 1e-9);
  button(h.root, 'One frame back').fire('click'); assert.ok(Math.abs(h.player.time - t) < 1e-9);
  button(h.root, 'Restart').fire('click'); assert.equal(h.player.time, 0);
  assert.match(h.root.all('output')[0].textContent, /^0\.00 \/ 2\.00 s$/);
  button(h.root, 'Play').fire('click'); assert.equal(h.player.playing, true);
  h.player = null; h.ui.refresh(); assert.equal(h.slider.disabled, true);
});
test('a drag seeks once per frame to the newest position and playback resumes on release', () => {
  const h = setup();
  let seeks = 0; const seek = h.player.seek; h.player.seek = t => { seeks++; seek(t); };
  h.drag(.2); h.drag(.6); h.drag(1);
  assert.equal(seeks, 0); assert.equal(h.player.playing, false);
  h.ui.refresh(); h.ui.refresh();
  assert.equal(seeks, 1); assert.ok(Math.abs(h.player.time - 1) < 1e-9);
  h.slider.fire('change'); assert.equal(h.player.playing, true);
});
test('bursts, keys and the loop switch are written to the effect and can be removed', () => {
  const h = setup();
  h.player.pause(); h.player.seek(.5);
  field(h.root, 'Particles').value = '12'; button(h.root, 'Add burst here').fire('click');
  assert.deepEqual(h.asset.timeline.triggers.map(t => [t.emitter, t.time, t.count]), [['a', .5, 12]]);
  field(h.root, 'Add').value = 'key'; field(h.root, 'Add').fire('change');
  field(h.root, 'Setting').value = 'spawn.rate'; field(h.root, 'Setting').fire('change');
  assert.equal(field(h.root, 'Value').value, '30');
  field(h.root, 'Value').value = '80'; button(h.root, 'Set key here').fire('click');
  h.player.seek(1); field(h.root, 'Value').value = 'abc'; button(h.root, 'Set key here').fire('click');
  assert.match(h.status(), /wrong kind/);
  assert.equal(h.asset.timeline.tracks[0].keys.length, 1);
  field(h.root, 'Setting').value = 'init.color'; field(h.root, 'Value').value = '1, 0, 0'; button(h.root, 'Set key here').fire('click');
  assert.deepEqual(h.asset.timeline.tracks[1].keys[0].value, [1, 0, 0]);
  for (let i = 0; i < 3; i++) h.root.all('button').find(b => b.textContent === 'Remove').fire('click');
  assert.deepEqual([h.asset.timeline.tracks, h.asset.timeline.triggers], [[], []]);
  const loop = h.root.all('input').find(i => i.type === 'checkbox'); loop.checked = false; loop.fire('change');
  assert.equal(h.asset.loop, false);
});
test('a model event needs an animated model and stores the moment and the clip', () => {
  const h = setup();
  field(h.root, 'Add').value = 'model'; field(h.root, 'Add').fire('change');
  button(h.root, 'Add at the model’s time').fire('click'); assert.match(h.status(), /model first/);
  h.model = { importedClips: [{ name: 'Jump' }], importedClip: 0, animationCurrentTime: .4, describeAnimation: () => ({ duration: 1 }) };
  button(h.root, 'Add at the model’s time').fire('click');
  h.model.animationCurrentTime = .8; button(h.root, 'Add at the model’s time').fire('click');
  assert.deepEqual(h.asset.timeline.markers.map(m => [m.name, m.time, m.clip]), [['land', .4, 'Jump'], ['land', .8, 'Jump']]);
  assert.equal(h.asset.timeline.triggers.length, 1, 'one reaction, two moments');
});
test('the quality panel offers four levels, custom sliders and says when it was lowered', () => {
  const root = new El('div'), sent = [];
  const q = mountQuality(root, { value: { profile: PROFILES.medium, auto: true }, onChange: v => sent.push(v) });
  const select = root.all('select')[0];
  assert.deepEqual(select.all('option').map(o => o.value), ['low', 'medium', 'high', 'custom']);
  const cap = root.all('select').find(s => s.attrs['aria-label'] === 'Preview frame cap');
  assert.deepEqual(cap.all('option').map(o => o.value), ['0', '30', '60']);
  cap.value = '30'; cap.fire('change'); assert.equal(sent.at(-1).frameCap, 30);
  const backend=root.all('select').find(s=>s.attrs['aria-label']==='Particle backend');
  assert.deepEqual(backend.all('option').map(o=>o.value),['auto','cpu','gpu']);
  backend.value='gpu';backend.fire('change');assert.equal(sent.at(-1).backend,'gpu');
  select.value = 'custom'; select.fire('change');
  assert.equal(sent.at(-1).profile.name, 'custom');assert.equal(sent.at(-1).backend,'gpu'); assert.equal(sent.at(-1).profile.particles, PROFILES.medium.particles);
  const particles = root.all('input').find(i => i.attrs['aria-label'] === 'Particle limit');
  particles.value = '.4'; particles.fire('change'); assert.equal(sent.at(-1).profile.particles, .4);
  select.value = 'high'; select.fire('change');
  q.show(PROFILES.low); assert.match(root.all('p')[0].textContent, /Running at low/);
  q.show(PROFILES.high); assert.equal(root.all('p')[0].textContent, '');
});
