// Gap 8 G8.28: quality profiles, frame-time governor, memory estimate and background pause.
import { VOLUME_QUALITY } from './vfx-volume.mjs';
import { normalizeAsset } from './vfx-contract.mjs';
import { TierGovernor } from './budget-core.mjs';
import { STRIDE, STRIP_STRIDE, MAX_STRIP_POINTS } from './vfx-render-geometry.mjs';
import { STATE_LAYOUT } from './vfx-gpu-sim.mjs';

// Grid cells along the longest side and ray steps behind each volume quality level in vfx-volume.mjs.


// particles, spawn, volume and renderScale are factors; raySteps is the most steps one pixel may march.
export const PROFILES = Object.freeze({
  low: Object.freeze({ name: 'low', particles: .35, spawn: .35, volume: .5, raySteps: 16, renderScale: .5 }),
  medium: Object.freeze({ name: 'medium', particles: .65, spawn: .65, volume: .75, raySteps: 32, renderScale: .75 }),
  high: Object.freeze({ name: 'high', particles: 1, spawn: 1, volume: 1, raySteps: 64, renderScale: 1 })
});

export function normalizeProfile(input) {
  if (typeof input === 'string') {
    if (!Object.hasOwn(PROFILES, input)) throw new RangeError('Choose low, medium, high or custom.');
    return PROFILES[input];
  }
  if (input?.name !== 'custom') return normalizeProfile(String(input?.name));
  const out = { ...PROFILES.medium, name: 'custom' };
  for (const k of ['particles', 'spawn', 'volume', 'raySteps', 'renderScale']) {
    const v = input[k] ?? out[k], [lo, hi] = k === 'raySteps' ? [8, 128] : [.1, 1];
    if (!Number.isFinite(v) || v < lo || v > hi) throw new RangeError(`Invalid ${k}.`);
    out[k] = k === 'raySteps' ? Math.round(v) : v;
  }
  return out;
}

const atLeastOne = n => Math.max(1, Math.round(n));
// Returns a scaled copy to simulate. Keep the original asset for editing, saving and export.
export function applyProfile(asset, profile) {
  const p = normalizeProfile(profile), a = structuredClone(asset);
  for (const e of a.emitters) {
    e.max = atLeastOne(e.max * p.particles);
    e.spawn.rate *= p.spawn;
    e.spawn.perMetre *= p.spawn;
    for (const b of e.spawn.bursts) b.count = atLeastOne(b.count * p.spawn);
  }
  for (const t of a.timeline.tracks ?? []) if (t.path === 'spawn.rate' || t.path === 'spawn.perMetre') for (const k of t.keys) k.value *= p.spawn;
  for (const t of a.timeline.triggers ?? []) {
    t.count = Math.min(atLeastOne((t.count ?? 1) * p.spawn), a.emitters.find(e => e.id === t.emitter)?.max ?? 1);
  }
  for (const v of a.volumes) {
    const { resolution, raySteps } = VOLUME_QUALITY[v.quality ?? 'low'] ?? VOLUME_QUALITY.low;
    v.resolution = Math.max(8, Math.round((v.resolution ?? resolution) * p.volume));
    v.raySteps = Math.max(8, Math.min(v.raySteps ?? raySteps, p.raySteps));
  }
  return { asset: normalizeAsset(a), settings: { profile: p.name, raySteps: p.raySteps, renderScale: p.renderScale } };
}

// Conservative budget for selected known VFX allocations, including CPU fallback, GPU feedback, and duplicate draw buffers.
// Excludes driver/JS-object overhead, textures not supplied, and unreported render targets; not a hard upper bound or PSS.
export function estimateMemory(asset, profile, { width, height, textureBytes = 0 }) {
  if (!(width > 0) || !(height > 0) || !(textureBytes >= 0) || !Number.isFinite(width * height + textureBytes)) throw new RangeError('Invalid view size.');
  const { asset: a, settings } = applyProfile(asset, profile);
  const out = { particles: 0, trails: 0, volumes: 0, targets: 0, textures: textureBytes };
  for (const e of a.emitters) {
    // Pool 76, GPU double state + GPU and CPU commands (20 each), readback
    // scratch, both JS and GPU instanced draw buffer, shared render scratch.
    out.particles += e.max * (76 + STATE_LAYOUT.stride * 3 + 40 + STRIDE * 8 + 68)
      + e.shape.points.length * 8 + e.forces.reduce((n, f) => n + f.data.length * 8, 0);
    const single=e.render.mode==='ribbon'||e.render.mode==='beam';
    if (single || e.render.mode === 'trail') {
      const points=single?e.max+(e.render.mode==='beam'?3:0):e.render.trailLength;
      const strips=single?1:Math.min(e.max,Math.floor(MAX_STRIP_POINTS/points));
      // Two vertices per point, CPU and uploaded copies; 6 indices per segment
      // conservatively budget 32bit copies; per-trail history plus style/tip metadata.
      out.trails += strips*points*(STRIP_STRIDE*16+48+(single?0:12)) + (single?0:strips*44);
    }
  }
  for (const v of a.volumes) {
    const size = v.size ?? [1, 1, 1], cell = Math.max(...size) / v.resolution;
    const dims = size.map(n => Math.max(4, Math.round(n / cell)) + 2);
    if (v.quality === 'flat') dims[2] = 1;
    out.volumes += dims.reduce((n, d) => n * d, 1) * (20 * 4 + 8);
  }
  // Half-float colour plus depth.
  out.targets = Math.ceil(width * settings.renderScale) * Math.ceil(height * settings.renderScale) * 12;
  out.total = Object.values(out).reduce((n, v) => n + v, 0);
  return out;
}
export function fitProfile(asset, limitBytes, view) {
  for (const name of ['high', 'medium', 'low']) {
    const estimate = estimateMemory(asset, name, view);
    if (estimate.total <= limitBytes || name === 'low') return { profile: PROFILES[name], estimate, fits: estimate.total <= limitBytes };
  }
}

const HISTORY = 240, STALL_MS = 1000;
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
// Feed it measured work time. The gap between animation frames also works for stepping down, but it never drops
// below the display interval, so with that input the governor may not step back up.
export function createQualityGovernor({ budgetMs = 12, start = 'medium', window = 30, upAfter = 3 } = {}) {
  let profile = normalizeProfile(start), history = [], failed = {};
  const tiers = new TierGovernor([PROFILES.high, PROFILES.medium, PROFILES.low], { budgetMs, window, upAfter,
    start: profile.name === 'custom' ? 'medium' : profile.name, cost: p => p.renderScale ** 2 * (p.particles + p.raySteps / 64) });
  return {
    get profile() { return profile; },
    // Returns the new profile when it changes, else null. Custom is the user's choice and is never changed.
    record(ms) {
      if (!Number.isFinite(ms) || ms < 0) throw new RangeError('Invalid frame time.');
      if (ms > STALL_MS) return null;
      history.push(ms);
      if (history.length > HISTORY) history.shift();
      if (profile.name === 'custom') return null;
      const next = tiers.record(ms);
      if (!next) return null;
      // A level that was too slow twice is not tried again until the user chooses, or the effect would keep switching.
      if (PROFILES[next.name].particles > profile.particles && failed[next.name] > 1) { tiers.set(profile.name); return null; }
      if (next.particles < profile.particles) failed[profile.name] = (failed[profile.name] ?? 0) + 1;
      return profile = next;
    },
    set(value) {
      profile = normalizeProfile(value);
      if (profile.name !== 'custom') tiers.set(profile.name);
      history = []; failed = {};
    },
    stats() {
      const s = [...history].sort((a, b) => a - b);
      return { samples: s.length, median: quantile(s, .5), p95: quantile(s, .95), budgetMs, profile: profile.name };
    }
  };
}

// Frame clock that stands still while the page is hidden or the user paused. target is the document.
export function createLifecycle(target, { onPause = () => {}, onResume = () => {} } = {}) {
  const nativeTarget = target.defaultView;
  let hidden = target.visibilityState === 'hidden', nativePaused = nativeTarget?.scultaNativePaused === true, user = false, last = null, was = hidden || nativePaused;
  const update = () => {
    const paused = hidden || nativePaused || user;
    if (paused === was) return;
    was = paused;
    last = null;
    (paused ? onPause : onResume)();
  };
  const changed = () => { hidden = target.visibilityState === 'hidden'; update(); };
  const nativePause = () => { nativePaused = true; update(); };
  const nativeResume = () => { nativePaused = false; update(); };
  target.addEventListener('visibilitychange', changed);
  nativeTarget?.addEventListener('sculta-native-pause', nativePause);
  nativeTarget?.addEventListener('sculta-native-resume', nativeResume);
  return {
    get paused() { return was; },
    pause() { user = true; update(); },
    resume() { user = false; update(); },
    // now in milliseconds (requestAnimationFrame time); returns seconds to simulate, 0 while paused.
    advance(now) {
      if (was) return 0;
      const dt = last === null ? 0 : Math.min(.1, Math.max(0, (now - last) / 1000));
      last = now;
      return dt;
    },
    resetClock() { last = null; },
    dispose() {
      target.removeEventListener('visibilitychange', changed);
      nativeTarget?.removeEventListener('sculta-native-pause', nativePause);
      nativeTarget?.removeEventListener('sculta-native-resume', nativeResume);
    }
  };
}

// Zero follows the display. Explicit caps reduce VFX updates, not viewport drawing or physics substeps.
export function normalizeFrameCap(value = 0) {
  if (![0, 30, 60].includes(value)) throw new RangeError('Invalid preview frame cap.');
  return value;
}

// Call shouldFrame(rafTime) on every RAF, then begin/end only for selected frames.
// Uncapped callers can continue to use begin/end directly.
export function createPacer(target, { start = 'medium', auto = true, frameCap = 0, budgetMs = 12, slowMs = 25, now = () => performance.now(), onProfile = () => {}, onPause, onResume } = {}) {
  const governor = createQualityGovernor({ budgetMs, start });
  let began = null, gap = 0, skip = 0, cap = normalizeFrameCap(frameCap);
  let deadline = null, lastRaf = null, rafGap = null, lastPreview = null;
  // Separate telemetry from the adaptive governor: fixed-profile benchmarks must
  // still measure frames. Keep bounded rolling windows; distinguish a selected
  // preview update from a display RAF and from JS work (none measures GPU time).
  const series = {work: [], display: [], preview: []};
  const sample = (name, value) => {
    if (!Number.isFinite(value) || value <= 0 || value > STALL_MS) return;
    const a = series[name]; a.push(value); if (a.length > HISTORY) a.shift();
  };
  const describe = a => {
    const sorted = [...a].sort((x,y)=>x-y);
    return {samples: sorted.length, median: quantile(sorted,.5), p95: quantile(sorted,.95)};
  };
  const clear = () => { began = null; deadline = lastRaf = rafGap = lastPreview = null; gap = 0; };
  const life = createLifecycle(target, { onPause: () => { clear(); onPause?.(); }, onResume });
  function resetClock() { clear(); life.resetClock(); for(const a of Object.values(series)) a.length=0; }
  return {
    auto,
    get profile() { return governor.profile; },
    get paused() { return life.paused; },
    get frameCap() { return cap; },
    set frameCap(value) {
      const next = normalizeFrameCap(value);
      if (next !== cap) { cap = next; resetClock(); }
    },
    resetClock,
    shouldFrame(time) {
      if (life.paused) return false;
      rafGap = lastRaf === null ? 0 : Math.max(0, time - lastRaf);
      lastRaf = time;
      sample('display',rafGap);
      if (!cap) return true;
      const interval = 1000 / cap;
      if (deadline !== null && time + .01 < deadline) return false;
      // Advance the absolute deadline instead of scheduling relative to the last RAF.
      // This avoids drift on 90Hz displays and after skipped or late frames.
      deadline = deadline === null ? time + interval
        : deadline + Math.max(1, Math.floor((time + .01 - deadline) / interval) + 1) * interval;
      return true;
    },
    begin(time) {
      const dt = life.advance(time), t = now();
      if(!life.paused){if(lastPreview !== null) sample('preview',time-lastPreview);lastPreview=time;}
      const elapsed = began === null || life.paused ? 0 : t - began;
      gap = rafGap ?? elapsed;
      rafGap = null;
      began = life.paused ? null : t;
      return dt;
    },
    end() {
      if (began === null) return;
      const work=now()-began; sample('work',work);
      if (skip > 0) { skip--; return; }
      const threshold = cap ? Math.max(slowMs, 1.5 * 1000 / cap) : slowMs;
      const next = this.auto ? governor.record(gap > threshold ? gap : work) : null;
      if (next) { skip = 5; onProfile(next); }
    },
    set(value) { governor.set(value); skip = 5; },
    stats: () => governor.stats(),
    diagnostics: () => Object.fromEntries(Object.entries(series).map(([name, a])=>[name,describe(a)])),
    dispose: () => life.dispose()
  };
}

// The choice belongs to the device, not the project, so it lives in localStorage.
const STORED = 'sculta.vfx.quality';
export const normalizeBackend = value => ['auto','cpu','gpu'].includes(value) ? value : 'auto';
export function readQuality(storage) {
  try {
    const q = JSON.parse(storage.getItem(STORED));
    return { profile: normalizeProfile(q.profile), auto: q.auto !== false, frameCap: [30, 60].includes(q.frameCap) ? q.frameCap : 0, backend: normalizeBackend(q.backend) };
  } catch { return { profile: PROFILES.medium, auto: true, frameCap: 0, backend: 'auto' }; }
}
export function writeQuality(storage, { profile, auto, frameCap = 0, backend = 'auto' }) {
  const value = { profile: normalizeProfile(profile), auto: Boolean(auto), frameCap: normalizeFrameCap(frameCap), backend: normalizeBackend(backend) };
  try { storage.setItem(STORED, JSON.stringify(value)); } catch { /* storage full or blocked: the choice lasts until the app closes */ }
  return value;
}
