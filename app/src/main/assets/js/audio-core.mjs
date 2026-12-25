// Multi-track audio timeline with offline mixing and spatial (listener/source) panning and
// distance attenuation. PCM in, PCM out: the app decodes files with WebAudio and hands the samples in.
export const LIMITS = { tracks: 16, clips: 128, seconds: 600, assets: 32, minRate: 8000, maxRate: 96000 };
export const MODELS = ['inverse', 'linear', 'exponential'];

const num = (v, name, lo, hi) => {
  if (!Number.isFinite(v) || v < lo || v > hi) throw Error(`Invalid ${name}.`);
  return v;
};
const vec3 = (v, name) => {
  if (!Array.isArray(v) || v.length !== 3 || v.some(x => !Number.isFinite(x) || Math.abs(x) > 1e5)) throw Error(`Invalid ${name}.`);
  return [...v];
};
const id = (v, name) => {
  if (v == null || !String(v).trim() || !/^[\w .-]{1,40}$/.test(String(v))) throw Error(`${name} names use letters, digits, spaces, dots and dashes.`);
  return String(v);
};

// ---- WAV import/export (PCM 8/16/24-bit and 32-bit float) -------------------------------------
export function parseWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = o => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw Error('Not a WAV file.');
  let fmt = null, data = null;
  for (let o = 12; o + 8 <= bytes.length;) {
    const size = v.getUint32(o + 4, true), body = o + 8;
    if (body + size > bytes.length || (tag(o) === 'fmt ' && size < 16)) throw Error('Truncated WAV chunk.');
    // WAVE_FORMAT_EXTENSIBLE keeps the real format in the first bytes of its sub-format field.
    if (tag(o) === 'fmt ') fmt = { format: v.getUint16(body, true) === 0xfffe && size >= 40 ? v.getUint16(body + 24, true) : v.getUint16(body, true), channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    if (tag(o) === 'data') data = [body, size];
    o = body + size + (size & 1);
  }
  if (!fmt || !data) throw Error('WAV file is missing its format or data.');
  const { format, channels, rate, bits } = fmt;
  if (!(format === 1 && [8, 16, 24].includes(bits)) && !(format === 3 && bits === 32)) throw Error('Use 8, 16 or 24-bit PCM or 32-bit float WAV.');
  if (channels < 1 || channels > 2) throw Error('Use mono or stereo audio.');
  if (rate < LIMITS.minRate || rate > LIMITS.maxRate) throw Error('Unsupported sample rate.');
  const width = bits / 8, frames = Math.floor(data[1] / (width * channels));
  if (data[1] % (width * channels)) throw Error("Incomplete WAV frame.");
  if (frames < 1 || frames / rate > LIMITS.seconds) throw Error(`Audio must be under ${LIMITS.seconds} seconds.`);
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const p = data[0] + (i * channels + c) * width;
    out[c][i] = bits === 8 ? (bytes[p] - 128) / 128 : bits === 16 ? v.getInt16(p, true) / 32768
      : bits === 24 ? ((bytes[p] | bytes[p + 1] << 8 | bytes[p + 2] << 16) << 8 >> 8) / 8388608 : v.getFloat32(p, true);
    if (!Number.isFinite(out[c][i])) throw Error('Invalid WAV sample.');
  }
  return { rate, channels: out };
}
export function toWav(left, right, rate) {
  if (!Number.isInteger(rate)) throw Error('Invalid sample rate.');
  num(rate, 'sample rate', LIMITS.minRate, LIMITS.maxRate);
  if (left.length !== right.length || !left.length) throw Error('Invalid audio channels.');
  const n = left.length, bytes = new Uint8Array(44 + n * 4), v = new DataView(bytes.buffer);
  const text = (o, s) => [...s].forEach((c, i) => { bytes[o + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), true);
    v.setInt16(46 + i * 4, Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), true);
  }
  return bytes;
}

// ---- Timeline authoring ------------------------------------------------------------------------
export function clip(input, assets) {
  const o = { id: id(input.id, 'Clip'), asset: String(input.asset ?? ''), start: input.start ?? 0, offset: input.offset ?? 0,
    duration: input.duration ?? null, gain: input.gain ?? 1, fadeIn: input.fadeIn ?? 0, fadeOut: input.fadeOut ?? 0, loop: input.loop ?? false };
  if (assets && !assets.has(o.asset)) throw Error(`Clip ${o.id} uses an audio file that is not imported.`);
  num(o.start, 'clip start', 0, LIMITS.seconds); num(o.offset, 'clip offset', 0, LIMITS.seconds);
  if (o.duration !== null) num(o.duration, 'clip length', .01, LIMITS.seconds);
  num(o.gain, 'clip gain', 0, 4); num(o.fadeIn, 'fade in', 0, 60); num(o.fadeOut, 'fade out', 0, 60);
  if (typeof o.loop !== 'boolean') throw Error('Invalid loop flag.');
  if (o.loop && o.duration === null) throw Error(`Looping clip ${o.id} needs a length.`);
  return o;
}
export function spatial(input) {
  if (input == null) return null;
  const o = { object: id(input.object, 'Object'), model: input.model ?? 'inverse', ref: input.ref ?? 1, max: input.max ?? 50, rolloff: input.rolloff ?? 1 };
  if (!MODELS.includes(o.model)) throw Error('Unknown attenuation model.');
  num(o.ref, 'reference distance', .01, 1e4); num(o.max, 'maximum distance', .02, 1e5); num(o.rolloff, 'rolloff', 0, 10);
  if (o.max <= o.ref) throw Error('Maximum distance must exceed the reference distance.');
  return o;
}
export function track(input, assets) {
  const o = { id: id(input.id, 'Track'), gain: input.gain ?? 1, pan: input.pan ?? 0, mute: input.mute ?? false, solo: input.solo ?? false,
    clips: (input.clips ?? []).map(c => clip(c, assets)), spatial: spatial(input.spatial) };
  num(o.gain, 'track gain', 0, 4); num(o.pan, 'pan', -1, 1);
  if (typeof o.mute !== 'boolean' || typeof o.solo !== 'boolean') throw Error('Invalid mute or solo flag.');
  if (new Set(o.clips.map(c => c.id)).size !== o.clips.length) throw Error(`Clip names in ${o.id} must be unique.`);
  return o;
}
export function timeline(input = {}, assets) {
  const tracks = (input.tracks ?? []).map(t => track(t, assets));
  if (tracks.length > LIMITS.tracks) throw Error(`Use at most ${LIMITS.tracks} tracks.`);
  if (new Set(tracks.map(t => t.id)).size !== tracks.length) throw Error('Track names must be unique.');
  if (tracks.reduce((n, t) => n + t.clips.length, 0) > LIMITS.clips) throw Error(`Use at most ${LIMITS.clips} clips.`);
  const listener = input.listener ?? {};
  const forward = vec3(listener.forward ?? [0, 0, -1], 'listener forward');
  const up = vec3(listener.up ?? [0, 1, 0], 'listener up');
  norm(cross(norm(forward), norm(up)));
  return {
    master: num(input.master ?? 1, 'master gain', 0, 2), tracks,
    listener: { object: listener.object == null ? null : id(listener.object, 'Listener'), position: vec3(listener.position ?? [0, 0, 0], 'listener position'),
      forward, up }
  };
}

const clipLength = (c, asset) => c.duration ?? Math.max(0, asset.channels[0].length / asset.rate - c.offset);
export function endTime(tl, assets) {
  let end = 0;
  for (const t of tl.tracks) for (const c of t.clips) end = Math.max(end, c.start + clipLength(c, assets.get(c.asset)));
  return end;
}
// Animation frame <-> audio time, so clips can be placed from the animation timeline.
export const frameToTime = (frame, fps) => num(frame, 'frame', 0, 1e6) / num(fps, 'fps', 1, 240);
export const timeToFrame = (time, fps) => Math.round(num(time, 'time', 0, 1e5) * num(fps, 'fps', 1, 240));

// What should be sounding at animation time t, and where in each source file it is.
export function schedule(tl, assets, t) {
  const solo = tl.tracks.some(x => x.solo), out = [];
  for (const tr of tl.tracks) {
    if (tr.mute || (solo && !tr.solo)) continue;
    for (const c of tr.clips) {
      const a = assets.get(c.asset), length = clipLength(c, a);
      if (t < c.start || t >= c.start + length) continue;
      const local = t - c.start, srcLen = a.channels[0].length / a.rate;
      out.push({ track: tr.id, clip: c.id, sourceTime: c.loop ? (c.offset + local) % srcLen : c.offset + local });
    }
  }
  return out;
}

// ---- Spatial audio -------------------------------------------------------------------------------
export function attenuation(model, distance, { ref = 1, max = 50, rolloff = 1 } = {}) {
  if (!(distance >= 0)) throw Error('Invalid distance.');
  const d = Math.min(Math.max(distance, ref), max);
  if (model === 'inverse') return ref / (ref + rolloff * (d - ref));
  if (model === 'linear') return Math.max(0, 1 - Math.min(1, rolloff) * (d - ref) / (max - ref));
  if (model === 'exponential') return Math.pow(d / ref, -rolloff);
  throw Error('Unknown attenuation model.');
}
// Position relative to the listener: pan -1 (left) .. 1 (right), distance in metres. The listener's
// right-hand vector is forward x up, so a source on the listener's right pans right.
export function relative(listener, position) {
  const f = norm(listener.forward), u = norm(listener.up);
  const r = norm(cross(f, u)), d = position.map((x, i) => x - listener.position[i]);
  const distance = Math.hypot(...d);
  const pan = distance < 1e-6 ? 0 : Math.max(-1, Math.min(1, dot(d, r) / distance));
  return { distance, pan };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); if (l < 1e-9) throw Error('Direction vectors cannot be zero.'); return a.map(x => x / l); };

// Live preview numbers for a listener position: what each spatial track would sound like right now.
export function preview(tl, positions) {
  return tl.tracks.filter(t => t.spatial).map(t => {
    const p = positions[t.spatial.object];
    if (!p) return { track: t.id, missing: true };
    const { distance, pan } = relative(tl.listener, p);
    return { track: t.id, distance, pan, gain: attenuation(t.spatial.model, distance, t.spatial) };
  });
}

// ---- Offline mix ------------------------------------------------------------------------------------
// positionAt(objectName, seconds) supplies animated source/listener positions for spatial tracks.
export function mix(tl, assets, { rate = 44100, duration = null, positionAt = null } = {}) {
  num(rate, 'sample rate', LIMITS.minRate, LIMITS.maxRate);
  const length = duration ?? endTime(tl, assets);
  num(length, 'mix length', .01, LIMITS.seconds);
  if (!Number.isInteger(rate) || length * rate > 12000000) throw Error('Invalid or oversized mix.');
  const frames = Math.ceil(length * rate), L = new Float32Array(frames), R = new Float32Array(frames);
  const solo = tl.tracks.some(t => t.solo), block = 256;
  for (const tr of tl.tracks) {
    if (tr.mute || (solo && !tr.solo)) continue;
    for (const c of tr.clips) {
      const a = assets.get(c.asset), step = a.rate / rate, srcFrames = a.channels[0].length;
      const first = Math.max(0, Math.floor(c.start * rate)), len = Math.floor(clipLength(c, a) * rate);
      const right = a.channels[a.channels.length > 1 ? 1 : 0];
      let g = 1, pan = tr.pan;
      for (let i = 0; i < len && first + i < frames; i++) {
        const out = first + i, local = i / rate;
        if (tr.spatial && positionAt && i % block === 0) {
          const t = out / rate, listener = { ...tl.listener, position: tl.listener.object ? positionAt(tl.listener.object, t) ?? tl.listener.position : tl.listener.position };
          const p = positionAt(tr.spatial.object, t);
          if (p) { const rel = relative(listener, p); g = attenuation(tr.spatial.model, rel.distance, tr.spatial); pan = Math.max(-1, Math.min(1, tr.pan + rel.pan)); }
        }
        let pos = c.offset * a.rate + i * step;
        if (c.loop) pos %= srcFrames;
        const i0 = pos | 0, f = pos - i0, i1 = c.loop ? (i0 + 1) % srcFrames : Math.min(srcFrames - 1, i0 + 1);
        if (i0 >= srcFrames) break; // a one-shot ends with its source; a loop wraps instead
        const sl = a.channels[0][i0] * (1 - f) + a.channels[0][i1] * f, sr = right[i0] * (1 - f) + right[i1] * f;
        const total = len / rate;
        let env = c.gain;
        if (c.fadeIn > 0 && local < c.fadeIn) env *= local / c.fadeIn;
        if (c.fadeOut > 0 && local > total - c.fadeOut) env *= Math.max(0, (total - local) / c.fadeOut);
        const w = env * tr.gain * g * tl.master, angle = (pan + 1) * Math.PI / 4;
        // Mono sources pan with equal power; stereo sources balance their two sides (unity at centre).
        const k = a.channels.length === 1 ? 1 : Math.SQRT2;
        L[out] += sl * w * Math.cos(angle) * k;
        R[out] += sr * w * Math.sin(angle) * k;
      }
    }
  }
  return { left: L, right: R, rate };
}

export function peak(channel) {
  let m = 0;
  for (let i = 0; i < channel.length; i++) m = Math.max(m, Math.abs(channel[i]));
  return m;
}
// First sample where a channel rises above `threshold`, as seconds. Used to verify clip placement.
export function onset(channel, rate, threshold = .02) {
  for (let i = 0; i < channel.length; i++) if (Math.abs(channel[i]) > threshold) return i / rate;
  return null;
}
