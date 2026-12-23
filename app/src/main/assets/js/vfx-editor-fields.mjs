// Gap 8 (G8.05): draws inspector layouts from vfx-editor-layout.mjs. Asset text only ever goes through textContent or value.
import { sampleGradient } from './vfx-contract.mjs';
import { setIn, setRange, addPoint, movePoint, removePoint, toHex, fromHex } from './vfx-editor-state.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const clamp = (v, lo, hi) => Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, v));
const show = v => String(Number((v ?? 0).toFixed(4)));
let serial = 0;

export function make(doc, tag, props = {}, ...children) {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.includes('-') || k === 'role') el.setAttribute(k, v);
    else el[k] = v;
  }
  el.append(...children);
  return el;
}
export function svg(doc, tag, attrs = {}, ...children) {
  const el = doc.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

// ctx: { doc, get(path), commit(path, value, label), preview(path, value), open:Set }. Returns sync(), which reloads every value.
export function drawFields(root, sections, ctx) {
  const { doc } = ctx, syncs = [];
  const h = (tag, props, ...c) => make(doc, tag, props, ...c);

  function field(f) {
    const get = () => f.stale ? f.fallback : ctx.get(f.path) ?? f.fallback, scale = f.scale ?? 1;
    const commit = v => ctx.commit(f.path, v, f.label);
    // One number box. read/write work in stored units; the box shows value * scale.
    const box = (label, read, write, lo = f.min, hi = f.max) => {
      const input = h('input', { type: 'number', step: 'any', inputMode: 'decimal', 'aria-label': label });
      const sync = () => { input.value = show(read() * scale); };
      input.addEventListener('change', () => {
        const typed = input.valueAsNumber / scale;
        // The box shows a rounded value, so leave the stored one alone unless the text really changed.
        if (!Number.isFinite(typed) || input.value === show(read() * scale)) return sync();
        const v = clamp(f.whole ? Math.round(typed) : typed, lo, hi);
        write(v); sync();
      });
      syncs.push(sync);
      return input;
    };
    const line = (...controls) => h('div', { className: 'vfxe-field' }, h('span', { className: 'vfxe-label', textContent: f.label }), h('div', { className: 'vfxe-controls' }, ...controls));

    switch (f.kind) {
      case 'note': return h('p', { className: 'vfxe-note', textContent: f.label });
      case 'add': return h('button', { type: 'button', className: 'vfxe-wide', textContent: f.label,
        onclick: () => commit([...ctx.get(f.path), structuredClone(f.make)]) });
      case 'item': return h('div', { className: 'vfxe-item' }, h('strong', { textContent: f.label }), h('button', {
        type: 'button', textContent: 'Remove', 'aria-label': 'Remove ' + f.label.toLowerCase(),
        onclick: () => ctx.commit(f.remove, ctx.get(f.remove).filter((_, i) => i !== f.index), 'Remove ' + f.label.toLowerCase())
      }));
      case 'check': {
        const input = h('input', { type: 'checkbox', onchange: () => commit(input.checked) });
        syncs.push(() => { input.checked = get() === true; });
        return h('label', { className: 'vfxe-check' }, input, h('span', { textContent: f.label }));
      }
      case 'select': {
        const input = h('select', { 'aria-label': f.label, onchange: () => commit(f.options[input.selectedIndex][0]) },
          ...f.options.map(([, text]) => h('option', { textContent: text })));
        syncs.push(() => { input.selectedIndex = f.options.findIndex(o => o[0] === get()); });
        return line(input);
      }
      case 'text': case 'tags': {
        const tags = f.kind === 'tags';
        const input = h('input', { type: 'text', 'aria-label': f.label, maxLength: f.max ?? 600,
          onchange: () => commit(tags ? [...new Set(input.value.split(',').map(t => t.trim()).filter(Boolean))].slice(0, 16) : input.value) });
        syncs.push(() => { input.value = tags ? get().join(', ') : get() ?? ''; });
        return line(input);
      }
      case 'number': return line(box(f.label, get, commit));
      case 'slider': {
        const input = h('input', { type: 'range', min: f.min, max: f.max, step: (f.max - f.min) / 200, 'aria-label': f.label,
          oninput: () => { number.value = show(input.valueAsNumber * scale); ctx.preview(f.path, input.valueAsNumber); },
          onchange: () => commit(input.valueAsNumber) });
        const number = box(f.label + ' value', get, commit);
        syncs.push(() => { input.value = get(); });
        return line(input, number);
      }
      case 'vector': return line(...get().map((_, i) => box(`${f.label} ${'XYZW'[i] ?? i + 1}`, () => get()[i], v => commit(setIn(get(), [i], v)))));
      case 'range': return line(...['least', 'most'].map((word, i) => box(`${f.label} ${word}`, () => get()[i], v => commit(setRange(get(), i, v)))));
      case 'color': return line(...color(f.label, get, v => ctx.preview(f.path, v), commit));
      default: return points(f, get, commit, line);
    }
  }

  function color(label, get, preview, commit) {
    const swatch = h('input', { type: 'color', 'aria-label': label,
      oninput: () => preview(fromHex(swatch.value, toHex(get()).intensity)),
      onchange: () => commit(fromHex(swatch.value, toHex(get()).intensity)) });
    const bright = h('input', { type: 'number', step: 'any', min: 1, max: 16, inputMode: 'decimal', 'aria-label': label + ' brightness', title: 'Brightness',
      onchange: () => {
        const now = toHex(get()).intensity, v = clamp(bright.valueAsNumber || 1, 1, 16);
        commit(get().map(c => Math.min(16, c / now * v)));
      } });
    syncs.push(() => { const c = toHex(get()); swatch.value = c.hex; bright.value = show(c.intensity); });
    return [swatch, bright];
  }

  // Curve and gradient editor. Everything a drag can do is also possible with the boxes below the picture.
  function points(f, get, commit) {
    const isCurve = f.kind === 'curve', W = 320, H = isCurve ? 140 : 64, M = 14, id = 'vfxe-g' + ++serial;
    let chosen = 0, live = null, top = 1, bottom = 0;
    const now = () => live ?? get(), at = () => now()[Math.min(chosen, now().length - 1)];
    const X = t => M + t * (W - 2 * M), Y = v => H - M - (v - bottom) / (top - bottom) * (H - 2 * M);
    const path = svg(doc, isCurve ? 'polyline' : 'rect', isCurve ? { class: 'vfxe-line' } : { x: M, y: 8, width: W - 2 * M, height: 30, rx: 5, fill: `url(#${id})` });
    const ramp = svg(doc, 'linearGradient', { id }), dots = svg(doc, 'g');
    const picture = svg(doc, 'svg', { viewBox: `0 0 ${W} ${H}`, class: 'vfxe-plot', 'aria-hidden': 'true' }, svg(doc, 'defs', {}, ramp), path, dots);

    const choose = h('select', { 'aria-label': f.label + ' point', onchange: () => { chosen = choose.selectedIndex; sync(); } });
    const put = next => { live = null; commit(next); };
    const box = (label, read, write) => {
      const input = h('input', { type: 'number', step: 'any', inputMode: 'decimal', 'aria-label': `${f.label} ${label}`, title: label });
      input.addEventListener('change', () => { if (Number.isFinite(input.valueAsNumber) && input.value !== show(read())) write(input.valueAsNumber); sync(); });
      return { input, sync: () => { input.value = show(read()); } };
    };
    const time = box('time', () => now()[chosen][0], v => put(movePoint(now(), chosen, v, now()[chosen][1], f.min, f.max)));
    const value = isCurve ? box('value', () => now()[chosen][1], v => put(movePoint(now(), chosen, now()[chosen][0], v, f.min, f.max))) : null;
    const recolor = c => setIn(now(), [chosen], [at()[0], ...c]);
    const swatches = isCurve ? [value.input] : color(f.label + ' colour', () => at().slice(1), c => ctx.preview(f.path, recolor(c)), c => put(recolor(c)));
    const add = h('button', { type: 'button', textContent: 'Add point', onclick: () => ctx.guard(() => {
      const next = addPoint(now()); chosen = next.index; put(next.points);
    }) });
    const remove = h('button', { type: 'button', textContent: 'Remove point', onclick: () => { const gone = chosen; chosen--; put(removePoint(now(), gone)); } });

    function sync() {
      const p = now();
      chosen = clamp(chosen, 0, p.length - 1);
      if (isCurve && !live) {
        const values = p.map(k => k[1]);
        top = f.max <= 1 ? f.max : Math.max(1, Math.max(...values) * 1.25);
        bottom = Math.min(0, ...values);
      }
      if (isCurve) path.setAttribute('points', p.map(([t, v]) => X(t) + ',' + Y(v)).join(' '));
      // Browsers blend stops in sRGB; the effect blends linear light, so show samples of the real ramp.
      else ramp.replaceChildren(...Array.from({ length: 33 }, (_, i) => svg(doc, 'stop', { offset: i / 32, 'stop-color': toHex(sampleGradient(p, i / 32)).hex })));
      while (dots.childElementCount > p.length) dots.lastElementChild.remove();
      while (dots.childElementCount < p.length) dots.append(svg(doc, 'g', { class: 'vfxe-dot', 'data-i': dots.childElementCount }, svg(doc, 'circle', { r: 22, class: 'vfxe-hit' }), svg(doc, 'circle', { r: 7 })));
      [...dots.children].forEach((g, i) => {
        g.setAttribute('transform', `translate(${X(p[i][0])} ${isCurve ? Y(p[i][1]) : 48})`);
        g.classList.toggle('vfxe-on', i === chosen);
      });
      if (choose.length !== p.length) choose.replaceChildren(...p.map((_, i) => h('option', { textContent: `Point ${i + 1}` })));
      choose.selectedIndex = chosen;
      const end = chosen === 0 || chosen === p.length - 1;
      time.input.disabled = remove.disabled = end;
      time.sync(); value?.sync();
    }
    picture.addEventListener('pointerdown', e => {
      const dot = e.target.closest('.vfxe-dot');
      if (!dot || live) return;
      e.preventDefault();
      chosen = Number(dot.dataset.i); live = get(); sync(); colorSync();
      picture.setPointerCapture(e.pointerId);
      const start = live, move = ev => {
        if (ev.pointerId !== e.pointerId) return;
        const r = picture.getBoundingClientRect(), k = W / r.width;
        const v = bottom + (H - M - (ev.clientY - r.top) * k) / (H - 2 * M) * (top - bottom);
        live = movePoint(live, chosen, ((ev.clientX - r.left) * k - M) / (W - 2 * M), v, f.min, f.max);
        sync(); ctx.preview(f.path, live);
      };
      const end = ev => {
        if (ev.pointerId !== e.pointerId) return;
        for (const [n, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) picture.removeEventListener(n, fn);
        const done = live; live = null;
        if (ev.type === 'pointercancel') { ctx.preview(f.path, start); sync(); }
        else if (done !== start) commit(done);
      };
      for (const [n, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) picture.addEventListener(n, fn);
    });
    // color() registers its own sync before this one; a new chosen point has to refresh it too.
    const mine = syncs.at(-1), colorSync = () => { if (!isCurve) mine(); };
    choose.addEventListener('change', colorSync);
    syncs.push(() => { sync(); colorSync(); });
    return h('div', { className: 'vfxe-points', role: 'group', 'aria-label': f.label }, h('span', { className: 'vfxe-label', textContent: f.label }), picture,
      h('div', { className: 'vfxe-controls' }, choose, time.input, ...swatches), h('div', { className: 'vfxe-controls' }, add, remove));
  }

  root.replaceChildren(...sections.map(s => {
    const body = h('div', { className: 'vfxe-section-body' }, ...s.fields.map(field));
    const box = h('details', { className: 'vfxe-section', open: ctx.open.has(s.key), ontoggle: () => { ctx.open[box.open ? 'add' : 'delete'](s.key); } },
      h('summary', { textContent: s.title }), body);
    return box;
  }));
  const sync = () => syncs.forEach(fn => fn());
  sync();
  return sync;
}
