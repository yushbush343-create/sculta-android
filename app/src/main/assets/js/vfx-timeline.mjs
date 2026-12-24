// Gap 8 G8.20: keyframes on emitter parameters, triggers, scrubbing, frame cache and animation events.
// The player owns a fixed 1/60 s clock, so the same asset and events always give the same frames. It writes
// sampled values into sim.emitters[i].def before each step, which vfx-sim reads live for every path below.
import { ident, normalizeEmitter, vec } from './vfx-contract.mjs';
import { bezierProgress } from './animation-core.mjs';
import { normalizeSfx, cuesBetween } from './vfx-sfx.mjs';

export const TIMELINE_LIMITS = Object.freeze({ tracks: 128, keys: 256, triggers: 256, events: 4096 });
const RATE = 60, DT = 1 / RATE, MAX_STEPS = 15;
// Counts stay out because they size pools; enabled and shape.* because vfx-sim fixes them when it is created.
const PATHS = /^(spawn\.(rate|perMetre)|init\.(lifetime|speed|size|rotation|spin|color|alpha)|transform\.(position|rotation)|forces\.\d{1,2}\.(vector|position|strength|radius|scale)|collision\.(restitution|friction)|interaction\.(radius|separation|attraction)|render\.(soft|stretch|emissive))$/;
export const isAnimatable = path => typeof path === 'string' && PATHS.test(path);
// The settings of one emitter that can have a track, as [path, current value].
export function animatableSettings(def, prefix = '') {
  return Object.entries(def).flatMap(([k, v]) => {
    const path = prefix + k;
    if (isAnimatable(path)) return [[path, v]];
    return v && typeof v === 'object' && /^(spawn|init|transform|forces|forces\.\d+|collision|interaction|render)$/.test(path) ? animatableSettings(v, `${path}.`) : [];
  });
}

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

const clipName = name => {
  if (typeof name !== 'string' || name.length > 256) throw new TypeError('Invalid clip name.');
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
  // Moments in the model's animation, in seconds of that clip. Without a clip name they apply to every clip.
  const markers = uniqueIds(list(input.markers, TIMELINE_LIMITS.triggers, 'markers').map(m => ({
    id: ident(m.id, 'marker'), name: eventName(m.name), time: at(m.time, 3600, 'Marker time'), ...(m.clip == null ? {} : { clip: clipName(m.clip) })
  })), 'Marker');
  return { version: 1, tracks, triggers, ...(markers.length ? { markers } : {}) };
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
// volumes (from createVolume) share this clock, so pause, scrub, reset and loop cover them too. The player does not
// dispose them. onVolumeTick(volume, sim) hands their events on (dispatchVolumeEvents).
// onSeekFrame(sim, time) runs 30 times per second over the last second of a scrub, so the renderer can rebuild trails.
export function createTimelinePlayer(asset, { createSimulation, simOptions = {}, events = [], volumes = [], onVolumeTick = () => {}, onSeekFrame = null, onSfx = null, onSfxStop = () => {}, onMarker = null, onTrigger = null, beforeStep = null, onRewind = () => {} } = {}) {
  const timeline = normalizeTimeline(asset.timeline, asset);
  const sounds = onSfx ? normalizeSfx(asset.sfx, asset.duration) : [];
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
  // Gas has to be simulated tick by tick; baked noise fields can jump.
  const gas = volumes.filter(v => v.solver), fields = volumes.filter(v => !v.solver);
  const repeats = asset.loop ? gas.filter(v => v.def.kind === 'explosion' || v.def.delay + v.def.duration < asset.duration) : [];
  // script: the events of the last replay(), while nothing else has moved the player.
  let frame = 0, carry = 0, playing = true, log = [], script = null;
  const live = () => { if (script) { script = null; log = log.filter(e => e.frame < frame); } };
  const rewind = () => { onRewind(sim); sim.reset(); for (const v of volumes) v.reset(); frame = 0; };

  const send = (name,heardLive=false) => {
    const hit = timeline.triggers.filter(t => t.event === name);
    for (const t of hit) {sim.trigger(t.emitter, t.count, t.position ?? undefined);if(heardLive)onTrigger?.({type:'burst',emitter:t.emitter,time:frame/RATE,count:t.count,position:t.position??null,name});}
    return hit.length;
  };
  const advance = (replay,liveStep=false) => {
    beforeStep?.(sim,frame/RATE);
    const looped = asset.loop ? frame % length : Math.min(frame, length);
    for (const { t, target } of tracks) {
      write(target.def, t.path, sampleTrack(t, looped * DT));
      if (t.path.startsWith('transform.')) target.setTransform(target.def.transform.position, target.def.transform.rotation);
    }
    for (const t of timed) if (t.frame === looped) sim.trigger(t.emitter, t.count, t.position ?? undefined);
    for (const name of scheduled.get(frame) ?? []) { send(name,liveStep); if(liveStep)onMarker?.({type:'marker',name,time:frame/RATE,count:1}); }
    if (replay) for (const e of log) if (e.frame === frame) send(e.name);
    if (looped === 0 && frame) for (const v of repeats) v.reset();
    sim.step(DT);
    for (const v of gas) { v.step(DT); onVolumeTick(v, sim); }
    frame++;
  };
  const travel = (target, replay) => {
    while (frame < target) {
      const left = target - frame;
      if (onSeekFrame && left <= RATE && left % 2 === 0) onSeekFrame(sim, frame / RATE);
      advance(replay);
    }
    for (const v of fields) v.seek(frame / RATE);
  };
  const player = {
    sim, timeline, volumes,
    get duration() { return asset.duration; },
    get loop() { return asset.loop; },
    get time() { return frame / RATE; },
    get playing() { return playing; },
    get ended() { return !asset.loop && frame >= length && sim.emitters.every(e => !e.pool.count); },
    play() { playing = true; },
    pause() { playing = false; onSfxStop(); },
    // At most MAX_STEPS per call: a stalled frame slows the effect down instead of freezing the app.
    step(dt) {
      if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid time step.');
      if (!playing) return;
      const before = frame;
      carry += dt;
      let n = 0;
      while (carry >= DT - 1e-9 && n < MAX_STEPS) { if (!n) live(); n++; carry -= DT; advance(false,true); }
      if (carry >= DT) carry = 0;
      if (n) for (const v of fields) v.step(n * DT);
      if (sounds.length && n) for (const hit of cuesBetween(sounds, before / RATE, frame / RATE, asset.duration, asset.loop)) onSfx(hit.cue, hit.time);
    },
    // shortcut: backward scrubs replay from 0, use createSimulationCache for long heavy effects.
    seek(time) {
      if (!Number.isFinite(time) || time < 0 || time > 600) throw new RangeError('Invalid time.');
      onSfxStop();
      const target = Math.round(time * RATE);
      carry = 0;
      live();
      if (target < frame) log = log.filter(e => e.frame < target);
      if (!beforeStep && !tracks.length && !timed.length && !scheduled.size && !log.length && !gas.length) {
        // The simulation has its own snapshots; only the last second is walked when trails want it.
        const near = onSeekFrame ? Math.max(0, target - RATE) : target;
        if (target < frame || near > frame) { sim.seek(near / RATE); frame = near; }
        travel(target, false);
      } else if (target < frame) { rewind(); travel(target, true); }
      else travel(target, false);
      if(onSfx)sim.drainEvents?.();
    },
    reset() { onSfxStop(); carry = 0; script = null; log = []; rewind(); },
    // The state at a time when only these events happened. Moving forward with the same list continues from here.
    replay(time, list) {
      onSfxStop();
      const target = Math.round(at(time, 3600, 'Replay time') * RATE);
      carry = 0;
      if (script !== list || target < frame) { rewind(); log = list.map(e => ({ name: eventName(e.name), frame: Math.round(e.time * RATE) })); script = list; }
      travel(target, true);
      if(onSfx)sim.drainEvents?.();
    },
    // Fires a named event now. Returns how many triggers listened. Kept so scrubbing back replays it.
    fire(name) {
      live();
      name=eventName(name);
      const hits = send(name,playing);
      if(playing)onMarker?.({type:'marker',name,time:frame/RATE,count:1});
      if (hits) { log.push({ name, frame }); if (log.length > TIMELINE_LIMITS.events) log.shift(); }
      return hits;
    },
    dispose() { onSfxStop(); sim.dispose(); }
  };
  return player;
}

const checkMarkers = (markers, duration) => {
  if (!(duration > 0) || !Number.isFinite(duration)) throw new RangeError('Invalid animation length.');
  return list(markers, TIMELINE_LIMITS.triggers, 'markers').map(m => ({ name: eventName(m.name), time: at(m.time, duration, 'Marker time') }));
};
// Live sync: call update(animationTime) each frame. Markers in (previous, now] fire once. A jump back of more
// than `wrap` seconds (half the clip) counts as a loop; a smaller one is a scrub and fires nothing.
export function createAnimationSync(player, { markers, duration, loop = true, wrap = duration / 2 }) {
  const marks = checkMarkers(markers, duration).sort((a, b) => a.time - b.time);
  let last = null;
  const fire = (lo, hi, closed) => { for (const m of marks) if ((m.time > lo || (closed && m.time === lo)) && m.time <= hi) player.fire(m.name); };
  return {
    update(time) {
      if (!Number.isFinite(time)) throw new RangeError('Invalid animation time.');
      const now = Math.min(duration, Math.max(0, time));
      if (last === null) { if (now === 0) fire(0, 0, true); }
      else if (now >= last) fire(last, now, false);
      else if (loop && last - now > wrap) { fire(last, duration, false); fire(0, now, true); }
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
  let bytes = 0, full = false, disposed = false;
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
    clear() { frames.length = 0; bytes = 0; full = disposed; },
    dispose() { if (disposed) return; disposed = true; player.dispose(); frames.length = 0; bytes = 0; full = true; }
  };
}

// Connects the markers to the model shown in the viewport. Call update() once per frame, before player.step().
// view: importedClips, importedClip, animationCurrentTime, animationPlaying and describeAnimation() of ScultaViewport.
// While the model plays, markers fire live and the effect keeps its own clock. When the stopped model is scrubbed the
// effect is paused and shown as it would be at that moment of the clip. Returns true when it scrubbed.
export function createModelFollower(player, view) {
  let sync = null, script = [], clip, playing = false, last = view.animationCurrentTime;
  const prepare = () => {
    clip = view.importedClips?.[view.importedClip] ?? null;
    const { duration } = view.describeAnimation(), name = clip?.name ?? '';
    const markers = (player.timeline.markers ?? []).filter(m => (m.clip ?? name) === name && m.time <= duration);
    sync = markers.length ? createAnimationSync(player, { markers, duration, wrap: 0 }) : null;
    script = markers.length ? eventsFromAnimation(markers, { duration, until: duration, loop: false }) : [];
  };
  return {
    update() {
      if (!player.timeline.markers?.length) return false;
      const time = view.animationCurrentTime, moved = time !== last, started = view.animationPlaying && !playing;
      // The frame on which playback ended. A drag of the time slider also stops playback, but it jumps.
      const stopped = !view.animationPlaying && playing && time >= last && time - last < .25;
      last = time; playing = view.animationPlaying;
      // The clip can be edited while it is stopped, so look at it again on every start and scrub.
      if (started || (view.importedClips?.[view.importedClip] ?? null) !== clip || (moved && !playing && !stopped)) prepare();
      if (started) player.play();
      if (playing || stopped) { sync?.update(time); return false; }
      if (!moved || !sync) return false;
      player.pause();
      player.replay(time, script);
      return true;
    }
  };
}
// Markers for a clip baked from animation-editor strips: every pass of every strip, on the sequence's own time line.
export function markersForSequence(strips, markers, name) {
  const out = [];
  for (const s of strips) {
    const mine = markers.filter(m => (m.clip ?? s.clip.name) === s.clip.name && m.time <= s.clip.duration);
    if (!mine.length || (s.weight ?? 1) === 0) continue;
    const start = s.start ?? 0, speed = s.speed ?? 1, repeat = s.repeat ?? 1, until = start + s.clip.duration * repeat / speed;
    for (const e of eventsFromAnimation(mine, { duration: s.clip.duration, until, speed, offset: start })) {
      // A pass that would begin exactly where the strip ends is not part of it.
      if (e.time >= until - 1e-9 && !mine.some(m => m.name === e.name && m.time === s.clip.duration)) continue;
      out.push(e);
    }
  }
  if (out.length > TIMELINE_LIMITS.triggers) throw new RangeError('Too many markers.');
  return out.sort((a, b) => a.time - b.time).map((e, i) => ({ id: `seq${i + 1}`, name: e.name, time: e.time, clip: clipName(name) }));
}

// Dragging shows recorded frames at once; letting go (seek) simulates the real state. Draw from `view`.
// makeCache() builds a simulation cache with its own player; it is called after the first drag. Leave it out for
// effects with volumes, which are not recorded.
export function createScrubber(player, makeCache = null) {
  let shown = null, cache = null, wanted = false, disposed = false;
  return {
    get view() { return shown ?? player.sim; },
    get time() { return shown?.time ?? player.time; },
    get duration() { return player.duration; },
    get loop() { return player.loop; },
    get playing() { return player.playing; },
    get ended() { return player.ended; },
    get timeline() { return player.timeline; },
    play() { if (shown) this.seek(shown.time); player.play(); },
    pause() { player.pause(); },
    step(dt) { if (player.playing) shown = null; player.step(dt); },
    scrub(time) { wanted = true; shown = cache?.frame(time) ?? null; if (!shown) player.seek(time); },
    seek(time) { shown = null; player.seek(time); },
    reset() { shown = null; player.reset(); },
    fire: name => player.fire(name),
    // Records n more frames; call it while the effect is paused. True when there is nothing left to do.
    bake(n) {
      if (disposed || !wanted || !makeCache) return true;
      cache ??= makeCache();
      return cache.bake(n);
    },
    dispose() { if (disposed) return; disposed = true; cache?.dispose?.(); shown = cache = null; player.dispose(); }
  };
}
