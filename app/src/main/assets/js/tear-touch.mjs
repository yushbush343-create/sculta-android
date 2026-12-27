// Fingers on the running fabric. A touch that misses it still moves the camera.
import * as THREE from '../vendor/three/build/three.module.js';

export function bindTearTouch({ viewport, fabric, mesh, into, tool, onChange = () => {} }) {
  const { canvas, camera } = viewport, host = canvas.parentElement, ray = new THREE.Raycaster(), held = new Map(), size = { pull: 0.03, cut: 0.012, hole: 0.06 };
  const aim = (event) => { const r = canvas.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((event.clientX - r.left) / r.width * 2 - 1, 1 - (event.clientY - r.top) / r.height * 2), camera); return ray; };
  const hit = (event) => { const m = mesh(); if (!m) return null; m.updateMatrixWorld(); m.geometry.boundingSphere = m.geometry.boundingBox = null; return aim(event).intersectObject(m, false)[0]?.point ?? null; };
  const tidy = (p) => [...into([p.x, p.y, p.z])];
  const claim = (event) => { event.stopPropagation(); event.preventDefault(); };
  const down = (event) => {
    if (event.target !== canvas || event.button > 0) return;
    const p = hit(event);
    if (!p) { if (held.size) claim(event); return; }
    claim(event);
    const mode = tool();
    if (mode === 'pull') { if (!fabric.grab(event.pointerId, tidy(p), size.pull)) return; }
    else fabric.cut(tidy(p), size[mode]);
    held.set(event.pointerId, { mode, last: p, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), p) });
    try { canvas.setPointerCapture(event.pointerId); } catch { /* optional in older WebViews */ }
    onChange();
  };
  const move = (event) => {
    const h = held.get(event.pointerId);
    if (!h) return;
    claim(event);
    if (h.mode === 'pull') { const p = aim(event).ray.intersectPlane(h.plane, new THREE.Vector3()); if (p) fabric.drag(event.pointerId, tidy(p)); return; }
    const p = hit(event);
    if (p && h.mode === 'cut') { const a = tidy(h.last), b = tidy(p), steps = Math.min(60, Math.ceil(Math.hypot(...a.map((x, k) => x - b[k])) / size.cut)); for (let i = 1; i <= steps; i++) fabric.cut(a.map((x, k) => x + (b[k] - x) * i / steps), size.cut); }
    if (p) h.last = p;
    onChange();
  };
  const up = (event) => { if (!held.delete(event.pointerId)) return; claim(event); fabric.release(event.pointerId); };
  const list = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]];
  for (const [name, run] of list) host.addEventListener(name, run, { capture: true, passive: false });
  return () => { for (const [name, run] of list) host.removeEventListener(name, run, { capture: true }); for (const id of held.keys()) fabric.release(id); held.clear(); };
}
