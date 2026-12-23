// Gap 8 G8.20: keyframes on emitter parameters, triggers, scrubbing, frame cache and animation events.
// The player owns a fixed 1/60 s clock, so the same asset and events always give the same frames. It writes
// sampled values into sim.emitters[i].def before each step, which vfx-sim reads live for every path below.
import { ident, normalizeEmitter, vec } from './vfx-contract.mjs';
import { bezierProgress } from './animation-core.mjs';

export const TIMELINE_LIMITS = Object.freeze({ tracks: 128, keys: 256, triggers: 256, events: 4096 });
const RATE = 60, DT = 1 / RATE, MAX_STEPS = 15;
// Counts stay out because they size pools; enabled and shape.* because vfx-sim fixes them when it is created.
const PATHS = /^(spawn\.(rate|perMetre)|init\.(lifetime|speed|size|rotation|spin|color|alpha)|transform\.(position|rotation)|forces\.\d{1,2}\.(vector|position|strength|radius|scale)|collision\.(restitution|friction)|interaction\.(radius|separation|attraction)|render\.(soft|stretch|emissive))$/;
export const isAnimatable = path => typeof path === 'string' && PATHS.test(path);

const read = (def, path) => path.split('.').reduce((o, k) => o?.[k], def);
const write = (def, path, value) => {
  const keys = path.split('.'), last = keys.pop();
  keys.reduce((o, k) => o[k], def)[last] = value;
};
const list = (v, max, name) => {
  const x = v ?? [];
  if (!Array.isArray(x) || x.length > max) throw new RangeError(`${name} takes at most ${max} entries.`);
  return x;
};
const uniqueIds = (items, name) => {
  if (new Set(items.map(i => i.id)).size !== items.length) throw new RangeError(`${name} ids must be unique.`);
  return items;
};
const at = (t, duration, name) => {
  if (!Number.isFinite(t) || t < 0 || t > duration) throw new RangeError(`${name} must be inside the effect.`);
  return t;
};
const eventName = name => {
  if (typeof name !== 'string' || !name || name.length > 64) throw new TypeError('Invalid event name.');
  return name;
};

export function normalizeTimeline(input, asset) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid timeline.');
  const emitter = id => {
    const e = asset.emitters.find(x => x.id === id);
    if (!e) throw new RangeError('The timeline points to a missing emitter.');
    return e;
  };
  const used = new Set();
  const tracks = uniqueIds(list(input.tracks, TIMELINE_LIMITS.tracks, 'tracks').map(t => {
    const def = emitter(t.emitter), current = isAnimatable(t.path) ? read(def, t.path) : undefined;
    if (current === undefined) throw new RangeError('This setting cannot be animated.');
    const slot = `${t.emitter}/${t.path}`;
    if (used.has(slot)) throw new RangeError('A setting can only have one track.');
    used.add(slot);
    // The emitter normalizer already knows every range. Drop its bulk data so checking keys stays cheap.
    const probe = structuredClone({ ...def, graph: null, shape: { ...def.shape, points: [] }, forces: def.forces.map(f => ({ ...f, data: [] })) });
    const keys = list(t.keys, TIMELINE_LIMITS.keys, 'keys').map(k => {
      const value = structuredClone(k.value), numbers = Array.isArray(value) ? value : [value];
      if (Array.isArray(current) !== Array.isArray(value) || (Array.isArray(current) && current.length !== value.length) || !numbers.every(Number.isFinite)) {
        throw new TypeError('A key has the wrong kind of value.');
      }
      write(probe, t.path, value);
      normalizeEmitter(probe);
      if (k.ease != null && (!Array.isArray(k.ease) || k.ease.length !== 4 || !k.ease.every(n => Number.isFinite(n) && n >= 0 && n <= 1))) {
        throw new RangeError('Bézier handles need four values from 0 to 1.');
      }
      return { time: at(k.time, asset.duration, 'Key time'), value, ...(k.ease ? { ease: [...k.ease] } : {}) };
    }).sort((a, b) => a.time - b.time);
    if (!keys.length) throw new RangeError('A track needs at least one key.');
    if (keys.some((k, i) => i && k.time === keys[i - 1].time)) throw new RangeError('Two keys share a time.');
    return { id: ident(t.id, 'track'), emitter: t.emitter, path: t.path, ...(t.step === true ? { step: true } : {}), keys };
  }), 'Track');
  const triggers = uniqueIds(list(input.triggers, TIMELINE_LIMITS.triggers, 'triggers').map(t => {
    const count = t.count ?? 1;
    if ((t.time == null) === (t.event == null)) throw new TypeError('A trigger needs a time or an event name.');
    if (!Number.isInteger(count) || count < 1 || count > emitter(t.emitter).max) throw new RangeError('Invalid trigger count.');
    return { id: ident(t.id, 'trigger'), emitter: t.emitter, count, 
      // null: at the emitter. Otherwise a world position.
      position: t.position == null ? null : vec(t.position, [0, 0, 0], 'trigger position'),
      ...(t.time == null ? { event: eventName(t.event) } : { time: at(t.time, asset.duration, 'Trigger time') }) };
  }), 'Trigger');
  return { version: 1, tracks, triggers };
}

export function upsertKey(track, key) {
  const old = track.keys.find(k => k.time === key.time);
  return { ...track, keys: [...track.keys.filter(k => k.time !== key.time), { ...(old?.ease ? { ease: old.ease } : {}), ...key }].sort((a, b) => a.time - b.time) };
}
export function removeKey(track, time) {
  if (track.keys.length < 2) throw new RangeError('Delete the track instead of its last key.');
  return { ...track, keys: track.keys.filter(k => k.time !== time) };
}

export function sampleTrack(track, time) {
  const { keys } = track;
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].time <= time) i++;
  const a = keys[i], b = keys[i + 1];
  const copy = v => (Array.isArray(v) ? [...v] : v);
  if (!b || time <= a.time || track.step) return copy(a.value);
  const u = (time - a.time) / (b.time - a.time), w = a.ease ? bezierProgress(a.ease, u) : u;
  const mix = (x, y) => x + (y - x) * w;
  return Array.isArray(a.value) ? a.value.map((v, k) => mix(v, b.value[k])) : mix(a.value, b.value);
}

// events: [{name, time}] fired deterministically, for example from eventsFromAnimation().
export function createTimelinePlayer(asset, { createSimulation, simOptions = {}, events = [] } = {}) {
  const timeline = normalizeTimeline(asset.timeline, asset);
  if (!Array.isArray(events) || events.length > TIMELINE_LIMITS.events) throw new RangeError('Too many events.');
  const sim = createSimulation(asset, simOptions);
  const length = Math.max(1, Math.round(asset.duration * RATE));
  const timed = timeline.triggers.filter(t => t.time !== undefined).map(t => ({ ...t, frame: Math.min(length - 1, Math.round(t.time * RATE)) }));
  const scheduled = new Map();
  for (const e of events) {
    const f = Math.round(at(e.time, 3600, 'Event time') * RATE);
    scheduled.set(f, [...(scheduled.get(f) ?? []), eventName(e.name)]);
  }
  const tracks = timeline.tracks.map(t => ({ t, target: sim.emitters.find(e => e.def.id === t.emitter) })).filter(x => x.target);
  let frame = 0, carry = 0, playing = true, log = [];

  const send = name => {
    const hit = timeline.triggers.filter(t => t.event === name);
    for (const t of hit) sim.trigger(t.emitter, t.count, t.position ?? undefined);
    return hit.length;
  };
  const advance = replay => {
    const looped = asset.loop ? frame % length : Math.min(frame, length);
    for (const { t, target } of tracks) {
      write(target.def, t.path, sampleTrack(t, looped * DT));
      if (t.path.startsWith('transform.')) target.setTransform(target.def.transform.position, target.def.transform.rotation);
    }
    for (const t of timed) if (t.frame === looped) sim.trigger(t.emitter, t.count, t.position ?? undefined);
    for (const name of scheduled.get(frame) ?? []) send(name);
    if (replay) for (const e of log) if (e.frame === frame) send(e.name);
    sim.step(DT);
    frame++;
  };
  const player = {
    sim, timeline,
    get time() { return frame / RATE; },
    get playing() { return playing; },
    get ended() { return !asset.loop && frame >= length && sim.emitters.every(e => !e.pool.count); },
    play() { playing = true; },
    pause() { playing = false; },
    // At most MAX_STEPS per call: a stalled frame slows the effect down instead of freezing the app.
    step(dt) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid time step.');
      if (!playing) return;
      carry += dt;
      let n = 0;
      while (carry >= DT - 1e-9 && n++ < MAX_STEPS) { carry -= DT; advance(false); }
      if (carry >= DT) carry = 0;
    },
    // shortcut: backward scrubs replay from 0, use createSimulationCache for long heavy effects.
    seek(time) {
      if (!Number.isFinite(time) || time < 0 || time > 600) throw new RangeError('Invalid time.');
      const target = Math.round(time * RATE);
      carry = 0;
      if (target < frame) log = log.filter(e => e.frame < target);
      if (!tracks.length && !timed.length && !scheduled.size && !log.length) {
        if (target !== frame) sim.seek(target / RATE);
        frame = target;
        return;
      }
      if (target < frame) { sim.reset(); frame = 0; while (frame < target) advance(true); }
      else while (frame < target) advance(false);
    },
    // Fires a named event now. Returns how many triggers listened. Kept so scrubbing back replays it.
    fire(name) {
      const hits = send(eventName(name));
      if (hits) { log.push({ name, frame }); if (log.length > TIMELINE_LIMITS.events) log.shift(); }
      return hits;
    },
    dispose() { sim.dispose(); }
  };
  return player;
}

const checkMarkers = (markers, duration) => {
  if (!(duration > 0) || !Number.isFinite(duration)) throw new RangeError('Invalid animation length.');
  return list(markers, TIMELINE_LIMITS.triggers, 'markers').map(m => ({ name: eventName(m.name), time: at(m.time, duration, 'Marker time') }));
};
// Live sync: call update(animationTime) each frame. Markers in (previous, now] fire once. A jump back of more
// than half the clip counts as a loop; a smaller one is a scrub and fires nothing.
export function createAnimationSync(player, { markers, duration, loop = true }) {
  const marks = checkMarkers(markers, duration).sort((a, b) => a.time - b.time);
  let last = null;
  const fire = (lo, hi, closed) => { for (const m of marks) if ((m.time > lo || (closed && m.time === lo)) && m.time <= hi) player.fire(m.name); };
  return {
    update(time) {
      if (!Number.isFinite(time)) throw new RangeError('Invalid animation time.');
      const now = Math.min(duration, Math.max(0, time));
      if (last === null) { if (now === 0) fire(0, 0, true); }
      else if (now >= last) fire(last, now, false);
      else if (loop && last - now > duration / 2) { fire(last, duration, false); fire(0, now, true); }
      last = now;
    },
    reset() { last = null; }
  };
}
// Baked sync: turn clip markers into player events so scrubbing and export stay deterministic.
export function eventsFromAnimation(markers, { duration, until, speed = 1, offset = 0, loop = true }) {
  const marks = checkMarkers(markers, duration), out = [];
  if (!(speed > 0) || !Number.isFinite(speed) || !(until >= 0) || !(until <= 3600) || !(offset >= 0)) throw new RangeError('Invalid animation timing.');
  for (let pass = 0; ; pass++) {
    const start = offset + pass * duration / speed;
    if (start > until || (pass && !loop)) break;
    for (const m of marks) {
      const time = start + m.time / speed;
      if (time <= until) out.push({ name: m.name, time });
    }
    if (out.length > TIMELINE_LIMITS.events) throw new RangeError('Too many events.');
  }
  return out.sort((a, b) => a.time - b.time);
}

// Recorded frames for instant scrubbing and playback. Give it its own player: baking moves that player's time.
// frame(t) has the shape the renderer syncs from (time, emitters:[{def,pool}]).
export function createSimulationCache(player, asset, { fps = 30, maxBytes = 32 * 1024 * 1024 } = {}) {
  if (![15, 30, 60].includes(fps)) throw new RangeError('Cache at 15, 30 or 60 frames per second.');
  if (!(maxBytes > 0)) throw new RangeError('Invalid cache size.');
  const key = JSON.stringify(asset), frames = [];
  const total = Math.max(1, Math.round(asset.duration * fps)) + (asset.loop ? 0 : 1);
  let bytes = 0, full = false;
  const capture = pool => {
    const out = { capacity: pool.count, count: pool.count };
    for (const k of Object.keys(pool)) if (ArrayBuffer.isView(pool[k])) out[k] = pool[k].slice(0, pool[k].length / pool.capacity * pool.count);
    return out;
  };
  const size = pool => Object.values(pool).reduce((n, v) => n + (v.byteLength ?? 0), 0);
  return {
    get complete() { return frames.length === total; },
    get bytes() { return bytes; },
    // Records up to n frames, so a caller can spread the work. Returns true when there is nothing left to do.
    bake(n = 4) {
      while (n-- > 0 && !full && frames.length < total) {
        player.seek(frames.length / fps);
        const pools = player.sim.emitters.map(e => capture(e.pool)), cost = pools.reduce((s, p) => s + size(p), 0);
        if (bytes + cost > maxBytes) { full = true; break; }
        bytes += cost;
        frames.push(pools);
      }
      return full || frames.length === total;
    },
    // null when that moment was not recorded (still baking, or the size limit was reached).
    frame(time) {
      const t = asset.loop ? time % asset.duration : Math.min(time, asset.duration);
      const index = Math.min(total - 1, Math.floor(t * fps + 1e-6)), pools = frames[index];
      if (!pools) return null;
      return { time: index / fps, emitters: pools.map((pool, i) => {
        const def = structuredClone(asset.emitters.find(e => e.id === player.sim.emitters[i].def.id));
        for (const tr of player.timeline.tracks) if (tr.emitter === def.id) write(def, tr.path, sampleTrack(tr, index / fps));
        return { def, pool };
      }) };
    },
    matches: other => JSON.stringify(other) === key,
    clear() { frames.length = 0; bytes = 0; full = false; }
  };
}
