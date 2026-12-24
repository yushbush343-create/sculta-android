// Gap 8 (G8.05): the node board. Touch, mouse and keyboard input; every change goes out through ctx.commit(graph, label).
import { CARD_W, ROW, cardHeight, boxOf, freeSpot, moveNodes, connect, zoomAt, pinch, fitView, nodesInBox } from './vfx-editor-state.mjs';
import { make, svg } from './vfx-editor-fields.mjs';

const typeClass = t => /^\w+$/.test(t ?? '') ? 'vfxe-t-' + t.toLowerCase() : '';
const curve = ([a, b], [c, d]) => { const k = Math.max(30, Math.abs(c - a) / 2); return `M${a} ${b}C${a + k} ${b} ${c - k} ${d} ${c} ${d}`; };

// ctx: { doc, types, nodePorts, describe(node), graph(), issues(), selection:Set, multi(), commit, onSelect(), say(text, bad), validate, zoomed(zoom) }
export function createBoard(ctx) {
  const { doc, selection } = ctx, cards = new Map(), fingers = new Map();
  const wires = svg(doc, 'g'), ghost = svg(doc, 'path', { class: 'vfxe-wire vfxe-ghost' });
  const world = make(doc, 'div', { className: 'vfxe-world' }, svg(doc, 'svg', { class: 'vfxe-wires', 'aria-hidden': 'true' }, wires, ghost));
  const lasso = make(doc, 'div', { className: 'vfxe-lasso', hidden: true });
  const hint = make(doc, 'p', { className: 'vfxe-empty', textContent: 'No nodes yet. This emitter uses its plain settings. Add a node to build a graph.' });
  const el = make(doc, 'div', { className: 'vfxe-board', tabIndex: 0, role: 'group', 'aria-label': 'Node board. Drag to pan, pinch to zoom. Tab to focus nodes and ports, Enter to select or wire, Escape to cancel.' }, hint, world, lasso);
  let view = { x: 0, y: 0, zoom: 1 }, drag = null, wire = null, fitted = false, lastPointer = -1e9;

  const graph = () => drag?.moved ?? ctx.graph();
  const setView = v => {
    view = v;
    world.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.zoom})`;
    ctx.zoomed(v.zoom);
  };
  const local = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const toWorld = ([x, y]) => [(x - view.x) / view.zoom, (y - view.y) / view.zoom];
  // Sockets as drawn. Working them out again for every wire of a drag would be slow.
  const shape = n => cards.get(n.id)?.t ?? ctx.describe(n);
  const portAt = ([id, name], out) => {
    const n = graph()?.nodes.find(m => m.id === id);
    if (!n) return null;
    const i = shape(n)[out ? 'outputs' : 'inputs'].findIndex(p => p.name === name);
    return i < 0 ? null : [(n.x ?? 0) + (out ? CARD_W : 0), (n.y ?? 0) + ROW * (i + 1.5)];
  };
  const place = () => {
    for (const n of graph()?.nodes ?? []) {
      const c = cards.get(n.id);
      if (c) { c.el.style.left = (n.x ?? 0) + 'px'; c.el.style.top = (n.y ?? 0) + 'px'; }
    }
    wires.replaceChildren(...(graph()?.edges ?? []).flatMap(e => {
      const a = portAt(e.from, true), b = portAt(e.to, false);
      if (!a || !b) return [];
      const type = shape(graph().nodes.find(n => n.id === e.from[0])).outputs.find(p => p.name === e.from[1])?.type;
      return [svg(doc, 'path', { d: curve(a, b), class: 'vfxe-wire ' + typeClass(type) })];
    }));
  };
  const showGhost = point => {
    const a = wire && portAt(wire.port, wire.out);
    if (!a || !point) return ghost.removeAttribute('d');
    ghost.setAttribute('d', wire.out ? curve(a, point) : curve(point, a));
  };

  function card(n, t, key) {
    const side = (list, out) => make(doc, 'div', { className: out ? 'vfxe-outs' : 'vfxe-ins' },
      ...list.map(p => {
        const b = make(doc, 'button', { type: 'button', className: 'vfxe-port ' + typeClass(p.type), textContent: p.label ?? p.name,
          'aria-label': `${t.label} ${out ? 'output' : 'input'} ${p.label ?? p.name}${p.type ? ', ' + p.type : ''}` });
        b.dataset.port = p.name; b.dataset.out = out ? '1' : '';
        return b;
      }));
    const el = make(doc, 'div', { className: 'vfxe-card' }, make(doc, 'button', { type: 'button', className: 'vfxe-head', textContent: t.label }),
      make(doc, 'div', { className: 'vfxe-ports' }, side(t.inputs, false), side(t.outputs, true)));
    el.dataset.node = n.id;
    return { el, t, key };
  }
  function draw() {
    const nodes = ctx.graph()?.nodes ?? [], issues = ctx.issues(), alive = new Set(nodes.map(n => n.id));
    for (const [id, c] of cards) if (!alive.has(id)) { c.el.remove(); cards.delete(id); }
    for (const id of [...selection]) if (!alive.has(id)) selection.delete(id);
    if (wire && !alive.has(wire.port[0])) wire = null;
    for (const n of nodes) {
      const t = ctx.describe(n), key = JSON.stringify([n.type, t.label, ...[t.inputs, t.outputs].map(side => side.map(p => [p.name, p.label, p.type]))]);
      let c = cards.get(n.id);
      if (c?.key !== key) { c?.el.remove(); c = card(n, t, key); cards.set(n.id, c); world.append(c.el); }
      const bad = issues.filter(i => i.nodeId === n.id).map(i => i.message), head = c.el.firstElementChild;
      c.el.classList.toggle('vfxe-bad', bad.length > 0);
      c.el.classList.toggle('vfxe-on', selection.has(n.id));
      head.setAttribute('aria-pressed', selection.has(n.id));
      head.title = bad.join(' ');
      head.setAttribute('aria-label', c.t.label + (bad.length ? `, problem: ${bad.join(' ')}` : ''));
      for (const b of c.el.querySelectorAll('.vfxe-port')) {
        const pending = !!wire && wire.port[0] === n.id && wire.port[1] === b.dataset.port && wire.out === !!b.dataset.out;
        b.classList.toggle('vfxe-pending', pending);
        b.setAttribute('aria-pressed', pending);
        b.classList.toggle('vfxe-target', !!wire && wire.out !== !!b.dataset.out && wire.port[0] !== n.id);
      }
    }
    hint.hidden = nodes.length > 0;
    place();
    if (!wire) showGhost(null);
    if (!fitted) open();
  }
  function fit() {
    if (!el.clientWidth) return;
    fitted = true;
    setView(fitView(ctx.graph()?.nodes ?? [], shape, el.clientWidth, el.clientHeight));
  }
  // Opens big graphs at their first corner, at full size. The Fit button shows everything.
  function open() {
    fit();
    if (!fitted || view.zoom >= 1) return;
    const least = k => Math.min(...ctx.graph().nodes.map(n => n[k] ?? 0));
    setView({ zoom: 1, x: 24 - least('x'), y: 24 - least('y') });
  }

  function select(ids, add) {
    if (!add) selection.clear();
    for (const id of ids) if (add && ids.length === 1 && selection.has(id)) selection.delete(id); else selection.add(id);
    ctx.onSelect();
  }
  const portOf = target => {
    const b = target?.closest?.('.vfxe-port'), c = b?.closest('.vfxe-card');
    return b && el.contains(b) ? { port: [c.dataset.node, b.dataset.port], out: !!b.dataset.out } : null;
  };
  function join(a, b) {
    wire = null;
    if (a.out === b.out) ctx.say('Wires run from an output on the right to an input on the left.', true);
    else {
      try {
        const [from, to] = a.out ? [a.port, b.port] : [b.port, a.port];
        ctx.commit(connect(ctx.graph(), from, to, ctx.types, ctx.validate, ctx.nodePorts), 'Connect nodes');
      } catch (error) { ctx.say(error.message, true); }
    }
    draw();
  }
  function tapPort(p) {
    if (wire) return wire.port.join() === p.port.join() && wire.out === p.out ? cancel() : join(wire, p);
    wire = p;
    ctx.say(p.out ? 'Now tap an input to connect.' : 'Now tap an output to connect.');
    draw();
  }
  function cancel() {
    drag = null; wire = null; lasso.hidden = true;
    draw();
  }
  // finger: where a finger tapped. Sockets are 44 px at 100%, so a tap on a smaller one first zooms in on it.
  function tap(target, add, finger) {
    const c = target.closest?.('.vfxe-card'), small = finger && view.zoom < 1 && c, p = small && add ? null : portOf(target);
    if (small && !add && (p || view.zoom < .5)) {
      if (!p) select([c.dataset.node], false);
      setView(zoomAt({ ...view, x: view.x + el.clientWidth / 2 - finger[0], y: view.y + el.clientHeight / 2 - finger[1] }, 1 / view.zoom, el.clientWidth / 2, el.clientHeight / 2));
      if (p) ctx.say('Zoomed in. Tap the socket now.');
      return;
    }
    if (p) tapPort(p);
    else if (c) select([c.dataset.node], add);
    else if (wire) cancel();
    else if (!add) select([], false);
  }

  el.addEventListener('pointerdown', e => {
    if (e.button || e.target.closest('.vfxe-board') !== el) return;
    lastPointer = e.timeStamp;
    el.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, local(e));
    if (fingers.size === 2) {
      // A second finger turns whatever the first was doing into a pinch.
      if (drag?.moved || drag?.kind === 'wire') { if (drag.kind === 'wire') wire = null; cancel(); }
      lasso.hidden = true;
      drag = { kind: 'pinch' };
    }
    if (fingers.size > 1) return;
    const at = local(e), port = portOf(e.target), c = e.target.closest('.vfxe-card'), add = ctx.multi() || e.shiftKey;
    drag = { id: e.pointerId, target: e.target, start: at, add, started: false, view, port, node: c?.dataset.node,
      kind: port ? 'wire' : c ? 'move' : add ? 'lasso' : 'pan' };
  });
  el.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    const at = local(e), before = [...fingers.values()];
    fingers.set(e.pointerId, at);
    if (drag?.kind === 'pinch') {
      if (fingers.size === 2) setView(pinch(view, before, [...fingers.values()]));
      return;
    }
    if (drag?.id !== e.pointerId) return;
    const dx = at[0] - drag.start[0], dy = at[1] - drag.start[1];
    if (!drag.started) {
      if (Math.hypot(dx, dy) < 8) return;
      drag.started = true;
      if (drag.kind === 'wire') { wire = drag.port; draw(); }
      if (drag.kind === 'move' && !selection.has(drag.node)) select([drag.node], drag.add);
    }
    if (drag.kind === 'pan') setView({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
    if (drag.kind === 'move') { drag.moved = moveNodes(ctx.graph(), selection, dx / view.zoom, dy / view.zoom); place(); }
    if (drag.kind === 'wire') showGhost(toWorld(at));
    if (drag.kind === 'lasso') {
      lasso.hidden = false;
      const s = lasso.style, a = drag.start;
      s.left = Math.min(a[0], at[0]) + 'px'; s.top = Math.min(a[1], at[1]) + 'px';
      s.width = Math.abs(dx) + 'px'; s.height = Math.abs(dy) + 'px';
    }
  });
  const release = e => {
    if (!fingers.delete(e.pointerId)) return;
    lastPointer = e.timeStamp;
    if (drag?.kind === 'pinch') { if (!fingers.size) drag = null; return; }
    if (drag?.id !== e.pointerId) return;
    const d = drag;
    if (e.type !== 'pointerup') return cancel();
    drag = null; lasso.hidden = true;
    if (!d.started) return tap(d.target, d.add, e.pointerType !== 'mouse' && e.pointerType && d.start);
    if (d.kind === 'move') ctx.commit(d.moved, 'Move nodes');
    if (d.kind === 'lasso') {
      const ids = nodesInBox(ctx.graph()?.nodes ?? [], shape, toWorld(d.start), toWorld(local(e)));
      ids.forEach(id => selection.add(id)); ctx.onSelect();
    }
    if (d.kind === 'wire') {
      const over = portOf(doc.elementFromPoint(e.clientX, e.clientY));
      if (over && over.port.join() !== d.port.port.join()) join(d.port, over); else cancel();
    }
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
  // Keyboard and assistive-technology focus can reach clipped cards. Bring
  // the focused control into view without changing the graph or scrolling the
  // surrounding panel; pointer-driven focus must not move the board mid-drag.
  el.addEventListener('focusin', e => {
    if (fingers.size || !e.target.closest?.('.vfxe-card')) return;
    const bounds = el.getBoundingClientRect(), item = e.target.getBoundingClientRect();
    const width = el.clientWidth, height = el.clientHeight;
    if (item.left >= bounds.left + 4 && item.right <= bounds.left + width - 4 &&
        item.top >= bounds.top + 4 && item.bottom <= bounds.top + height - 4) return;
    const [x, y] = toWorld([(item.left + item.right) / 2 - bounds.left, (item.top + item.bottom) / 2 - bounds.top]);
    const zoom = Math.min(view.zoom, 1);
    el.scrollLeft = el.scrollTop = 0;
    setView({ zoom, x: width / 2 - x * zoom, y: height / 2 - y * zoom });
  });
  // Keyboards and screen readers click without a pointer. Clicks that follow a pointer were handled above.
  el.addEventListener('click', e => { if (e.timeStamp - lastPointer > 700 || e.detail === 0) tap(e.target, ctx.multi() || e.shiftKey); });
  el.addEventListener('wheel', e => { e.preventDefault(); setView(zoomAt(view, Math.exp(-e.deltaY / 400), ...local(e))); }, { passive: false });
  el.addEventListener('keydown', e => {
    const step = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (e.key === 'Escape' && (wire || drag)) cancel();
    else if (step && selection.size) ctx.commit(moveNodes(ctx.graph(), selection, ...step), 'Move nodes');
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  // Android can pause its activity without forwarding pointercancel. Roll
  // back uncommitted graph edits, release capture and forget every finger.
  const nativePause = () => {
    const ids = [...fingers.keys()];
    fingers.clear(); cancel();
    for(const id of ids) if(el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
  };
  doc.defaultView?.addEventListener?.('sculta-native-pause',nativePause);
  const watch = new ResizeObserver(() => { if (!fitted) open(); });
  watch.observe(el);

  return {
    el, draw, fit,
    zoom: factor => setView(zoomAt(view, factor, el.clientWidth / 2, el.clientHeight / 2)),
    // Another emitter's graph: forget the old view and any half-made wire.
    reopen() { fitted = false; wire = null; drag = null; selection.clear(); },
    // World position for a new card: near the top of what is visible, below any card already there.
    spot(t) {
      const [x, y] = toWorld([el.clientWidth / 2, 24]);
      return freeSpot(ctx.graph()?.nodes ?? [], shape, x - CARD_W / 2, y, cardHeight(t));
    },
    reveal(id) {
      const [x0, y0, x1, y1] = boxOf(ctx.graph().nodes.find(n => n.id === id), shape), { x, y, zoom } = view;
      if (x0 * zoom + x < 0 || y0 * zoom + y < 0 || x1 * zoom + x > el.clientWidth || y1 * zoom + y > el.clientHeight) this.centre(id);
    },
    centre(id) {
      const n = ctx.graph().nodes.find(m => m.id === id);
      const zoom = Math.max(view.zoom, 1);
      setView({ zoom, x: el.clientWidth / 2 - ((n.x ?? 0) + CARD_W / 2) * zoom, y: el.clientHeight / 2 - ((n.y ?? 0) + ROW) * zoom });
    },
    dispose() { watch.disconnect(); doc.defaultView?.removeEventListener?.('sculta-native-pause', nativePause); }
  };
}
