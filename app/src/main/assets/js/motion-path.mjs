// Gap 6 (G6.16): hand editing of the travel path. A few points spread over the clip can be dragged; the
// whole path can be scaled and turned. The hips are moved by the difference only, so travel is never doubled.
import { poseSampler, timeGrid, tracksFromPoses } from './motion-core.mjs';
import { shiftBone, trajectoryOf } from './motion-root.mjs';

export const PATH_POINTS = 5;

// Catmull-Rom through evenly timed values; u runs from 0 to 1.
function through(values, u) {
  const last = values.length - 1, x = Math.min(last, Math.max(0, u * last));
  const i = Math.min(last - 1, Math.floor(x)), t = x - i;
  const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map(n => values[Math.min(last, Math.max(0, n))]);
  return b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t +
    (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t));
}

// offsets: [dx, dz] per control point, added after scaling and turning about the start.
export function editTrajectory(trajectory, { scale = 1, yawDeg = 0, offsets } = {}) {
  if (![scale, yawDeg, ...(offsets ?? []).flat()].every(Number.isFinite)) throw new Error('Path values must be numbers.');
  if (offsets && offsets.length < 2) throw new Error('A path edit needs at least two points.');
  const a = yawDeg * Math.PI / 180, end = trajectory.at(-1).time || 1;
  return trajectory.map(({ time, position: [x, , z] }) => {
    const [dx, dz] = offsets ? through(offsets, time / end) : [0, 0];
    return { time, position: [scale * (x * Math.cos(a) + z * Math.sin(a)) + dx, 0, scale * (z * Math.cos(a) - x * Math.sin(a)) + dz] };
  });
}

export function retravel(motion, hips, path) {
  const from = trajectoryOf(motion, hips), to = editTrajectory(from, path);
  const times = timeGrid(motion.duration, motion.fps), sample = poseSampler(motion);
  const poses = times.map((time, i) => {
    const pose = sample(time), d = to[i].position.map((v, k) => v - from[i].position[k]);
    shiftBone(motion.rig, pose, hips, d);
    return pose;
  });
  return { ...motion, tracks: tracksFromPoses(motion.rig, times, poses) };
}

// Where each control point sits before any drag.
export const controlPoints = (trajectory, count = PATH_POINTS) =>
  Array.from({ length: count }, (_, i) => trajectory[Math.round(i * (trajectory.length - 1) / (count - 1))]);

const HTML = `
  <summary>Travel path</summary>
  <p>Top view: right is +X, down is +Z. Show the path, then drag its points or type an offset.</p>
  <button type="button" data-p="show">Show path</button>
  <svg data-p="view" class="motion-path" role="img" aria-label="Travel path seen from above"></svg>
  <label>Travel length multiplier <input type="number" data-p="scale" value="1" step="0.1"></label>
  <label>Travel direction (degrees) <input type="number" data-p="turn" value="0" step="15"></label>
  <label>Point <select data-p="point"></select></label>
  <label>Point offset X <input type="number" data-p="x" value="0" step="0.1"></label>
  <label>Point offset Z <input type="number" data-p="z" value="0" step="0.1"></label>
  <button type="button" data-p="reset">Reset path</button>`;

const SVG = 'http://www.w3.org/2000/svg';

// source() → trajectory of the motion as it would be applied without path edits.
export function installPathEditor({ parent, source, onError }) {
  const panel = document.createElement('details');
  panel.innerHTML = HTML;
  parent.append(panel);
  const get = name => panel.querySelector(`[data-p="${name}"]`);
  const view = get('view');
  const zero = () => Array.from({ length: PATH_POINTS }, () => [0, 0]);
  let offsets = zero(), trajectory = null, box = null;
  for (let i = 0; i < PATH_POINTS; i++) get('point').add(new Option(i === 0 ? 'Start' : i === PATH_POINTS - 1 ? 'End' : `Point ${i + 1}`, i));

  const value = () => ({ scale: get('scale').valueAsNumber, yawDeg: get('turn').valueAsNumber, offsets: offsets.map(o => o.slice()) });
  const untouched = () => get('scale').valueAsNumber === 1 && get('turn').valueAsNumber === 0 && offsets.flat().every(v => !v);
  const shape = (name, attributes) => {
    const node = view.appendChild(document.createElementNS(SVG, name));
    for (const [key, v] of Object.entries(attributes)) node.setAttribute(key, v);
    return node;
  };
  function draw() {
    const i = Number(get('point').value);
    get('x').value = Number(offsets[i][0].toFixed(3));
    get('z').value = Number(offsets[i][1].toFixed(3));
    view.replaceChildren();
    if (!trajectory) return;
    const edited = editTrajectory(trajectory, value()), line = list => list.map(s => `${s.position[0]},${s.position[2]}`).join(' ');
    const [x, z, size] = box;
    view.setAttribute('viewBox', `${x} ${z} ${size} ${size}`);
    shape('polyline', { points: line(trajectory), class: 'before', 'stroke-width': size / 200 });
    shape('polyline', { points: line(edited), class: 'after', 'stroke-width': size / 120 });
    controlPoints(edited).forEach(({ position }, n) => shape('circle',
      { cx: position[0], cy: position[2], r: size / 22, 'data-point': n, class: n === i ? 'chosen' : 'point' }));
  }
  // The frame stays fixed while dragging, so the point stays under the finger.
  function frame() {
    const points = [...trajectory, ...editTrajectory(trajectory, value())].map(s => s.position);
    const xs = points.map(p => p[0]), zs = points.map(p => p[2]);
    const size = 1.5 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 0.5);
    box = [(Math.max(...xs) + Math.min(...xs) - size) / 2, (Math.max(...zs) + Math.min(...zs) - size) / 2, size];
  }
  const guard = action => async event => {
    try { await action(event); } catch (error) { onError(error.message); }
  };
  get('show').onclick = guard(async () => { trajectory = await source(); frame(); draw(); });
  for (const name of ['scale', 'turn']) get(name).onchange = guard(() => { if (trajectory) frame(); draw(); });
  get('point').onchange = guard(draw);
  for (const name of ['x', 'z']) get(name).onchange = guard(() => {
    const i = Number(get('point').value), next = [get('x').valueAsNumber, get('z').valueAsNumber];
    if (!next.every(Number.isFinite)) throw new Error('Path offsets must be numbers.');
    offsets[i] = next;
    if (trajectory) frame();
    draw();
  });
  let held = null;
  const at = event => new DOMPoint(event.clientX, event.clientY).matrixTransform(view.getScreenCTM().inverse());
  view.onpointerdown = event => {
    const n = event.target.dataset?.point;
    if (n === undefined) return;
    event.preventDefault();
    view.setPointerCapture(event.pointerId);
    held = { n: Number(n), from: at(event), offset: offsets[Number(n)].slice() };
    get('point').value = n;
    draw();
  };
  view.onpointermove = event => {
    if (!held) return;
    const p = at(event);
    offsets[held.n] = [held.offset[0] + p.x - held.from.x, held.offset[1] + p.y - held.from.y];
    draw();
  };
  view.onpointerup = view.onpointercancel = () => { held = null; };

  function reset() {
    offsets = zero();
    get('scale').value = 1;
    get('turn').value = 0;
    get('point').value = 0;
    trajectory = null;
    draw();
  }
  get('reset').onclick = guard(async () => { reset(); trajectory = await source(); frame(); draw(); });
  draw();
  return { element: panel, reset, value: () => untouched() ? null : value() };
}
