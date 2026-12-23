import { moveJoint, previewSkeleton, validateSkeleton } from './autorig.mjs';

const el = id => document.getElementById('custom-rig-' + id);
const axes = ['x', 'y', 'z'];
const initial = 'Use a single unrigged, Y-up body mesh in Object mode.';
let draft;

function clear(message = initial) {
  draft = null;
  el('fields').disabled = true;
  el('fields').hidden = true;
  el('status').textContent = message;
}

export function refreshCustomRigPreview(mesh, canRig) {
  el('start').disabled = !canRig;
  if (draft && (draft.mesh !== mesh || mesh?.isSkinnedMesh)) clear('Selection changed. Preview the selected body again.');
}

function updateFields() {
  axes.forEach((axis, i) => { el(axis).value = Number(draft.session.joints[el('joint').value][i].toPrecision(7)); });
}

function draw() {
  const { positions, joints } = draft.session;
  const canvas = el('diagram'), ctx = canvas.getContext('2d'), { width, height } = canvas;
  const axis = Number(el('view').value);
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i + axis], y = positions[i + 1];
    lo[0] = Math.min(lo[0], x); hi[0] = Math.max(hi[0], x);
    lo[1] = Math.min(lo[1], y); hi[1] = Math.max(hi[1], y);
  }
  const scale = Math.min((width - 34) / Math.max(hi[0] - lo[0], 1e-6), (height - 34) / (hi[1] - lo[1]));
  const x = v => width / 2 + (v - (lo[0] + hi[0]) / 2) * scale;
  const y = v => height / 2 - (v - (lo[1] + hi[1]) / 2) * scale;
  ctx.fillStyle = '#101c1c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#57706a';
  const step = Math.max(1, Math.ceil(positions.length / 18000)) * 3;
  for (let i = 0; i < positions.length; i += step) ctx.fillRect(x(positions[i + axis]), y(positions[i + 1]), 2, 2);
  ctx.strokeStyle = '#74e7c8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const { from, to } of previewSkeleton(joints)) {
    ctx.moveTo(x(from[axis]), y(from[1]));
    ctx.lineTo(x(to[axis]), y(to[1]));
  }
  ctx.stroke();
  for (const [name, point] of Object.entries(joints)) {
    const active = name === el('joint').value;
    ctx.fillStyle = active ? '#ffb574' : '#74e7c8';
    ctx.beginPath();
    ctx.arc(x(point[axis]), y(point[1]), active ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
  const [issue] = validateSkeleton(joints, positions);
  el('bind').disabled = Boolean(issue);
  const fit = draft.session.fit;
  const result = fit === 'arms-inferred' ? 'Arm positions estimated from the mesh' :
    fit === 'arms-template' ? 'Arms unclear; using a template' : '17 joints';
  const lower = draft.session.lowerFit === 'legs-inferred' ? ' Leg stance estimated from the mesh.' :
    draft.session.lowerFit === 'legs-template' ? ' Leg stance uses the template.' : '';
  el('status').textContent = issue ?? result + ' · ready to bind.' + lower + ' Check front and side before binding.';
}

export function bindCustomRigPreview(getViewport, notify, onBound) {
  clear();
  el('start').onclick = () => {
    clear();
    try {
      draft = getViewport().previewHumanoidRig(el('pose').value);
      el('joint').replaceChildren(...Object.keys(draft.session.joints).map(id => new Option(id, id)));
      el('fields').disabled = false;
      el('fields').hidden = false;
      updateFields();
      draw();
    } catch (error) { clear(error.message); }
  };
  el('pose').onchange = () => { if (draft) clear('Starting pose changed. Preview again.'); };
  el('cancel').onclick = () => clear('Preview cancelled. No changes were made.');
  el('view').onchange = () => { if (draft) draw(); };
  el('joint').onchange = () => { if (draft) { updateFields(); draw(); } };
  el('apply').onclick = () => {
    if (!draft) return;
    try {
      moveJoint(draft.session, el('joint').value, axes.map(axis => el(axis).valueAsNumber), { mirror: el('mirror').checked });
      draw();
    } catch (error) { el('status').textContent = error.message; }
  };
  el('bind').onclick = () => {
    if (!draft || el('start').disabled) return;
    try {
      const rig = getViewport().createAutoRig(3, 'human', draft);
      clear('Corrected skeleton bound.');
      onBound();
      notify('Bound ' + rig.bones.length + ' bones with automatic vertex weights.');
    } catch (error) { el('status').textContent = error.message; }
  };
}
