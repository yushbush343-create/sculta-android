// Gap 8 G8.20 and G8.28 controls: play, scrub, bursts, keys and model-animation events, and the quality choice.
// Styling comes from vfx-editor.css (.vfxe). The host calls refresh() once per frame while its panel is open.
import { make } from './vfx-editor-fields.mjs';
import { animatableSettings, normalizeTimeline, removeKey, upsertKey } from './vfx-timeline.mjs';
import { PROFILES, normalizeProfile, normalizeFrameCap, normalizeBackend } from './vfx-quality.mjs';

const FRAME = 1 / 60;
const clock = t => t.toFixed(2);
// A loop shows its position inside one pass.
const playhead = p => (p.loop ? p.time % p.duration : Math.min(p.time, p.duration));
const freeId = (items, stem) => { let n = 1; while (items.some(i => i.id === stem + n)) n++; return stem + n; };
const words = path => path.replace(/\./g, ' ').replace(/([A-Z])/g, ' $1').toLowerCase();

// getPlayer() returns a timeline player or scrubber, or null. With getAsset and setAsset(asset) bursts and keys can be
// edited; with getModel() (the viewport, or null) events can be placed on the model's animation.
export function mountTransport(root, { getPlayer, getAsset = null, setAsset = null, getModel = () => null }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  const button = (text, onclick, label = text) => h('button', { type: 'button', textContent: text, 'aria-label': label, onclick: guard(onclick) });
  const status = h('p', { className: 'vfxe-status', role: 'status' });
  function guard(fn) { return (...a) => { status.textContent = ''; try { fn(...a); } catch (error) { status.textContent = error.message; } }; }

  let dragging = false, resume = false, wanted = null, shownPlayer, shownAsset;
  const play = button('Pause', () => {
    const p = getPlayer();
    if (!p) return;
    if (p.playing && !p.ended) p.pause();
    else { if (!p.loop && p.time >= p.duration) p.reset(); p.play(); }
    refresh();
  });
  const jump = by => () => { const p = getPlayer(); if (p) { p.pause(); p.seek(Math.min(p.duration, Math.max(0, playhead(p) + by))); refresh(); } };
  const slider = h('input', { type: 'range', min: '0', step: String(FRAME), value: '0', 'aria-label': 'Effect time' });
  slider.style.width = '100%';
  const time = h('output', { className: 'vfxe-note' });
  const marks = h('div', { 'aria-hidden': 'true' });
  Object.assign(marks.style, { position: 'relative', height: '8px', margin: '0 8px' });
  // Only the newest position is simulated, once per frame, however many events the drag sends.
  slider.addEventListener('input', () => {
    const p = getPlayer();
    if (!p) return;
    if (!dragging) { dragging = true; resume = p.playing; p.pause(); }
    wanted = Number(slider.value);
  });
  slider.addEventListener('change', guard(() => {
    const p = getPlayer(), at = Number(slider.value);
    const again = resume;
    dragging = resume = false; wanted = null;
    if (!p) return;
    p.seek(Math.min(at, p.duration));
    if (again) p.play();
    refresh();
  }));
  const bar = h('div', { className: 'vfxe-bar' }, play, button('Restart', () => { getPlayer()?.reset(); refresh(); }),
    button('◀', jump(-FRAME), 'One frame back'), button('▶', jump(FRAME), 'One frame forward'), time);
  const panel = h('div', { className: 'vfxe' }, bar, slider, marks);

  let loop, body, emitter, kind, count, event, setting, value, add, list;
  const options = (select, entries) => {
    const old = select.value;
    select.replaceChildren(...entries.map(([v, text]) => h('option', { value: v, textContent: text })));
    select.value = entries.some(([v]) => v === old) ? old : entries[0]?.[0] ?? '';
  };
  const selected = () => getAsset().emitters.find(e => e.id === emitter.value);
  const edit = (change, message) => {
    const asset = getAsset(), timeline = normalizeTimeline(asset.timeline, asset), next = { markers: [], ...timeline, ...change(timeline, asset) };
    setAsset({ ...asset, timeline: normalizeTimeline(next, asset) });
    drawAsset();
    status.textContent = message;
  };
  const fill = () => { const v = selected() && animatableSettings(selected()).find(([p]) => p === setting.value)?.[1]; value.value = v === undefined ? '' : [v].flat().map(n => Number(n.toFixed(4))).join(', '); };
  const fields = () => {
    for (const [el, on] of [[count, kind.value !== 'key'], [event, kind.value === 'model'], [setting, kind.value === 'key'], [value, kind.value === 'key']]) el.parentElement.hidden = !on;
    add.textContent = kind.value === 'model' ? 'Add at the model’s time' : kind.value === 'key' ? 'Set key here' : 'Add burst here';
  };
  function insert() {
    const p = getPlayer(), id = emitter.value;
    if (!p || !id) throw new Error('Add an emitter first.');
    const at = Math.min(p.duration, Math.round(playhead(p) / FRAME) * FRAME), n = Number(count.value);
    if (kind.value === 'burst') edit(t => ({ triggers: [...t.triggers, { id: freeId(t.triggers, 'burst'), emitter: id, time: at, count: n }] }), `Burst added at ${clock(at)} s.`);
    else if (kind.value === 'model') {
      const model = getModel(), name = event.value.trim();
      if (!model?.describeAnimation().duration) throw new Error('Open or animate a model first.');
      if (!name) throw new Error('Give the event a name, for example land.');
      const when = model.animationCurrentTime, clip = model.importedClips?.[model.importedClip]?.name;
      edit(t => ({ markers: [...t.markers ?? [], { id: freeId(t.markers ?? [], 'marker'), name, time: when, ...(clip == null ? {} : { clip }) }],
        // The same event at a second moment needs only the marker.
        triggers: [...t.triggers.filter(x => x.event !== name || x.emitter !== id), { id: t.triggers.find(x => x.event === name && x.emitter === id)?.id ?? freeId(t.triggers, 'burst'), emitter: id, event: name, count: n }] }),
      `“${name}” added at ${clock(when)} s of the model animation.`);
    } else {
      const numbers = value.value.split(',').map(Number), scalar = !Array.isArray(animatableSettings(selected()).find(([x]) => x === setting.value)?.[1]);
      const key = { time: at, value: scalar && numbers.length === 1 ? numbers[0] : numbers };
      edit(t => {
        const old = t.tracks.find(x => x.emitter === id && x.path === setting.value) ?? { id: freeId(t.tracks, 'track'), emitter: id, path: setting.value, keys: [] };
        return { tracks: [...t.tracks.filter(x => x !== old), upsertKey(old, key)] };
      }, `Key set at ${clock(at)} s.`);
    }
  }
  if (getAsset && setAsset) {
    const label = (text, el) => h('label', { className: 'vfxe-field' }, h('span', { className: 'vfxe-label', textContent: text }), el);
    loop = h('input', { type: 'checkbox', onchange: guard(() => setAsset({ ...getAsset(), loop: loop.checked })) });
    bar.append(h('label', { className: 'vfxe-check' }, loop, 'Loop'));
    emitter = h('select', { onchange: guard(() => { settings(); fill(); }) });
    kind = h('select', { onchange: guard(fields) });
    count = h('input', { type: 'number', min: '1', step: '1', value: '20', inputMode: 'numeric' });
    event = h('input', { type: 'text', maxLength: 64, value: 'land' });
    setting = h('select', { onchange: guard(fill) });
    value = h('input', { type: 'text', inputMode: 'text' });
    add = h('button', { type: 'button', className: 'vfxe-primary vfxe-wide', onclick: guard(insert) });
    list = h('ul', { className: 'vfxe-list' });
    options(kind, [['burst', 'Burst'], ['key', 'Key a setting'], ['model', 'Burst on a model animation event']]);
    body = h('details', { className: 'vfxe-section' }, h('summary', { textContent: 'Bursts, keys and model events' }),
      h('div', { className: 'vfxe-section-body' }, label('Emitter', emitter), label('Add', kind), label('Particles', count), label('Event name', event), label('Setting', setting), label('Value', value), add, list));
    panel.append(body);
    fields();
  }
  panel.append(status);
  root.append(panel);

  const settings = () => options(setting, selected() ? animatableSettings(selected()).map(([p]) => [p, words(p)]) : []);
  function drawAsset() {
    const asset = shownAsset = getAsset();
    body.hidden = !asset;
    if (!asset) return;
    loop.checked = asset.loop;
    options(emitter, asset.emitters.map(e => [e.id, e.name]));
    settings(); fill();
    let t;
    try { t = normalizeTimeline(asset.timeline, asset); } catch (error) { status.textContent = error.message; list.replaceChildren(); return; }
    const named = id => asset.emitters.find(e => e.id === id).name;
    const row = (text, at, remove) => h('li', {}, at === null ? h('span', { className: 'vfxe-name', textContent: text })
      : h('button', { type: 'button', className: 'vfxe-name', textContent: text, 'aria-label': `Go to ${text}`, onclick: guard(() => { const p = getPlayer(); p?.pause(); p?.seek(at); refresh(); }) }),
    h('button', { type: 'button', textContent: 'Remove', 'aria-label': `Remove ${text}`, onclick: guard(() => edit(remove, 'Removed.')) }));
    list.replaceChildren(
      ...t.triggers.map(x => row(x.event === undefined ? `${clock(x.time)} s: ${x.count} from ${named(x.emitter)}` : `On “${x.event}”: ${x.count} from ${named(x.emitter)}`, x.time ?? null,
        now => ({ triggers: now.triggers.filter(y => y.id !== x.id) }))),
      ...(t.markers ?? []).map(x => row(`Model ${clock(x.time)} s: “${x.name}”${x.clip ? ` in ${x.clip}` : ''}`, null, now => ({ markers: now.markers.filter(y => y.id !== x.id) }))),
      ...t.tracks.flatMap(x => x.keys.map(k => row(`${clock(k.time)} s: ${words(x.path)} of ${named(x.emitter)} = ${[k.value].flat().map(n => Number(n.toFixed(3))).join(', ')}`, k.time,
        now => ({ tracks: now.tracks.flatMap(y => (y.id !== x.id ? [y] : y.keys.length > 1 ? [removeKey(y, k.time)] : [])) }))))
    );
  }
  function drawMarks(p) {
    const times = [...p.timeline?.triggers.flatMap(t => t.time ?? []) ?? [], ...p.timeline?.tracks.flatMap(t => t.keys.map(k => k.time)) ?? []];
    const cues = (getAsset?.()?.sfx ?? []).filter(c => c.enabled).map(c => c.time);
    marks.replaceChildren(...[...times.map(t=>[t,false]), ...cues.map(t=>[t,true])].map(([t,sound]) => {
      const tick = h('span');
      Object.assign(tick.style, { position: 'absolute', left: `${100 * t / p.duration}%`, width: '2px', height: '8px', background: sound ? '#e5a74f' : 'var(--accent)' });
      return tick;
    }));
  }
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  function refresh() {
    const p = getPlayer();
    panel.hidden = !p && !(getAsset?.());
    for (const el of [play, slider]) el.disabled = !p;
    if (body && getAsset() !== shownAsset) drawAsset();
    if (!p) return;
    if (p !== shownPlayer) { shownPlayer = p; slider.max = String(p.duration); drawMarks(p); }
    if (dragging) {
      if (wanted !== null) {
        const at = Math.min(wanted, p.duration);
        wanted = null;
        guard(() => (p.scrub ? p.scrub(at) : p.seek(at)))();
      }
    } else slider.value = String(playhead(p));
    setText(play, p.playing && !p.ended ? 'Pause' : 'Play');
    play.setAttribute('aria-label', play.textContent);
    const text = `${clock(dragging ? Number(slider.value) : playhead(p))} / ${clock(p.duration)} s`;
    setText(time, text);
    if (!p.playing || dragging) slider.setAttribute('aria-valuetext', text);
  }
  refresh();
  return { refresh, dispose() { panel.remove(); } };
}

const LEVELS = [['particles', 'Particle limit', .1, 1, .05], ['spawn', 'Spawn rate', .1, 1, .05], ['volume', 'Smoke detail', .1, 1, .05],
  ['raySteps', 'Smoke steps', 8, 128, 1], ['renderScale', 'Picture size', .1, 1, .05]];
// value: {profile, auto, frameCap} from readQuality(). onChange gets the same shape. show(profile, note) reports what is in use.
export function mountQuality(root, { value, onChange }) {
  const doc = root.ownerDocument, h = (tag, props, ...c) => make(doc, tag, props, ...c);
  let { profile, auto, frameCap = 0, backend = 'auto' } = value;
  const select = h('select', { 'aria-label': 'Effect quality' }, ...[...Object.keys(PROFILES), 'custom'].map(n => h('option', { value: n, textContent: n[0].toUpperCase() + n.slice(1) })));
  const cap = h('select', { 'aria-label': 'Preview frame cap' }, ...[[0, 'Display refresh'], [30, '30 fps'], [60, '60 fps']].map(([n, title]) => h('option', { value: String(n), textContent: title })));
  const backendSelect = h('select', { 'aria-label': 'Particle backend' }, ...[['auto','Auto (recommended)'],['cpu','CPU'],['gpu','GPU preferred']].map(([value,textContent])=>h('option',{value,textContent})));
  const backendField = h('label', { className:'vfxe-field' }, h('span',{className:'vfxe-label'},'Particle simulation'), backendSelect);
  const box = h('input', { type: 'checkbox' });
  const check = h('label', { className: 'vfxe-check' }, box, 'Lower it when slow');
  const note = h('p', { className: 'vfxe-note' }), custom = h('div', { className: 'vfxe-section-body' });
  const sliders = LEVELS.map(([key, text, min, max, step]) => {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': text });
    input.addEventListener('change', () => { profile = normalizeProfile({ ...profile, name: 'custom', [key]: Number(input.value) }); send(); });
    const caption = h('span', { className: 'vfxe-label' });
    custom.append(h('label', { className: 'vfxe-field' }, caption, input));
    return [key, v => { input.value = String(v); caption.textContent = `${text} ${key === 'raySteps' ? v : `${Math.round(v * 100)}%`}`; }];
  });
  const draw = () => {
    select.value = profile.name; box.checked = auto; cap.value = String(frameCap); backendSelect.value = backend;
    custom.hidden = profile.name !== 'custom'; check.hidden = !custom.hidden;
    for (const [key, set] of sliders) set(profile[key]);
  };
  const send = () => { note.textContent = ''; draw(); onChange({ profile, auto, frameCap, backend }); };
  select.addEventListener('change', () => { profile = normalizeProfile(select.value === 'custom' ? { ...profile, name: 'custom' } : select.value); send(); });
  box.addEventListener('change', () => { auto = box.checked; send(); });
  cap.addEventListener('change', () => { frameCap = normalizeFrameCap(Number(cap.value)); send(); });
  backendSelect.addEventListener('change', () => {backend=normalizeBackend(backendSelect.value);send();});
  const panel = h('div', { className: 'vfxe' }, h('div', { className: 'vfxe-bar' }, select, check, cap), backendField, custom, note);
  root.append(panel);
  draw();
  return {
    show(used, text = '') { const line = (used.name === profile.name ? '' : `Running at ${used.name} to keep up. `) + text; if (note.textContent !== line) note.textContent = line; },
    dispose() { panel.remove(); }
  };
}
