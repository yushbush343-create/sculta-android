// Gap 8 G8.29: draws one emitter or volume into a Roblox flipbook sheet, writes the PNGs and packs the export.
// THREE is passed in. The effect is drawn by the same runtime as the viewport, on a small canvas of its own.
import { normalizeAsset } from './vfx-contract.mjs';
import { createRuntime } from './vfx-runtime.mjs';
import { generateTexture, normalizeMaterial } from './vfx-materials.mjs';
import { streamPNG } from './surface-stream.mjs';
import { synthesizeSound, encodeWav } from './vfx-sfx-synth.mjs';
import { renderAudioDocument, encodeAudioWav } from './vfx-audio-document.mjs';
import { bakeDescriptor, exportRoblox, packVfx, robloxGrid } from './vfx-roblox.mjs';

// Square, 8-bit sRGB with straight alpha. A canvas would not do: it loses the colour of nearly clear pixels.
export async function encodePng(rgba, size) {
  const parts = [];
  await streamPNG(size, true, (x, y, w, h) => {
    const tile = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) { const from = ((y + j) * size + x) * 4; tile.set(rgba.subarray(from, from + w * 4), j * w * 4); }
    return tile;
  }, part => { parts.push(part); });
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

// frames, before: premultiplied RGBA cells, top row first. `before` are the pictures just ahead of the first one, for joining a loop.
export function finishSheet({ sheet, cols, cell, padding, fade }, frames, before = []) {
  const rgba = new Uint8ClampedArray(sheet * sheet * 4), px = [0, 0, 0, 0];
  let edge = 0, seen = 0;
  frames.forEach((frame, i) => {
    const join = before[i - (frames.length - fade)], w = join ? (i - (frames.length - fade) + 1) / (fade + 1) : 0;
    const ox = i % cols * cell, oy = Math.floor(i / cols) * cell, sum = [0, 0, 0], clear = [];
    let weight = 0;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const from = (y * cell + x) * 4, to = ((oy + y) * sheet + ox + x) * 4, rim = Math.min(x, y, cell - 1 - x, cell - 1 - y);
      for (let k = 0; k < 4; k++) px[k] = join ? frame[from + k] * (1 - w) + join[from + k] * w : frame[from + k];
      // Additive light has colour but no alpha of its own.
      const a = Math.round(Math.max(...px));
      if (rim === padding) { seen++; if (a > 24) edge++; }
      if (a && rim >= padding) {
        for (let k = 0; k < 3; k++) { rgba[to + k] = px[k] / a * 255; sum[k] += px[k]; }
        rgba[to + 3] = a; weight += a;
      } else clear.push(to);
    }
    // Clear pixels take the picture's average colour, or filtering would draw a dark line around it.
    if (weight) for (const to of clear) for (let k = 0; k < 3; k++) rgba[to + k] = sum[k] / weight * 255;
  });
  return { rgba, clipped: seen ? edge / seen : 0 };
}

const pause = () => new Promise(done => setTimeout(done));

// source: 'emitter:id' or 'volume:id'. like: the viewport's renderer, so the picture has the same tone mapping.
export async function renderFlipbook({ THREE, asset: input, source, like = null, signal, onProgress = () => {}, sheets = {} }) {
  const full = normalizeAsset(input), d = bakeDescriptor(full, source), asset = structuredClone(full), [kind, id] = source.split(/:(.*)/s);
  if (kind === 'volume') asset.emitters = [], asset.timeline = {};
  // The other emitters keep running, because they can start this one, but draw nothing.
  for (const e of asset.emitters) { e.render.soft = 0; if (e.id !== id) e.over.alpha = [[0, 0], [1, 0]]; }
  for (const v of asset.volumes) if (kind === 'volume' && v.id === id) v.enabled = true;
  if (kind === 'volume') asset.volumes = asset.volumes.filter(v => v.id === id).map(v => ({ ...v, links: [] }));
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  let runtime = null;
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(d.cell, d.cell, false);
    renderer.setClearColor(0, 0);
    renderer.toneMapping = like?.toneMapping ?? THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = like?.toneMappingExposure ?? 1.12;
    const { center, width } = d.camera, half = width / 2, scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-half, half, half, -half, width * .01, width * 4);
    camera.position.set(center[0], center[1], center[2] + width * 2);
    camera.updateMatrixWorld();
    runtime = createRuntime({ THREE, scene, camera, renderer, asset, quality: 'high', sheets });
    const gl = renderer.getContext(), row = d.cell * 4;
    const capture = () => {
      if (kind === 'emitter') for (const o of scene.children) if (o.name.startsWith('volume:')) o.visible = false;
      renderer.render(scene, camera);
      const up = new Uint8Array(row * d.cell), out = new Uint8Array(up.length);
      gl.readPixels(0, 0, d.cell, d.cell, gl.RGBA, gl.UNSIGNED_BYTE, up);
      if (gl.isContextLost()) throw new Error('The graphics chip stopped while baking. Try again with other apps closed.');
      for (let y = 0; y < d.cell; y++) out.set(up.subarray(y * row, (y + 1) * row), (d.cell - 1 - y) * row);
      return out;
    };
    const step = d.duration / d.frames.length, first = d.frames[0].time;
    const times = [...Array.from({ length: d.fade }, (_, i) => first - (d.fade - i) * step), ...d.frames.map(f => f.time)], shots = [];
    let now = 0, ticks = 0;
    runtime.frame(0);
    for (const time of times) {
      while (now < time - 1e-6) {
        const dt = Math.min(1 / 30, time - now);
        runtime.frame(dt);
        now += dt;
        if (++ticks % 8 === 0) { await pause(); signal?.throwIfAborted(); }
      }
      shots.push(capture());
      onProgress(shots.length / times.length);
      await pause();
      signal?.throwIfAborted();
    }
    const { rgba, clipped } = finishSheet(d, shots.slice(d.fade), shots.slice(0, d.fade));
    // Specks smaller than a pixel all but vanish, which is as useless as an empty sheet.
    let blank = true;
    for (let i = 3; i < rgba.length && blank; i += 4) blank = rgba[i] < 32;
    return { source, descriptor: d, rgba, size: d.sheet, clipped, blank };
  } finally {
    runtime?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

// The picture behind a material, or null for an imported sheet, which the person already has as a file.
export function materialImage(def, sheets = {}) {
  const m = normalizeMaterial(def);
  if (m.texture.type === 'sheet') {
    const s = Object.hasOwn(sheets, m.texture.sheet) ? sheets[m.texture.sheet] : null;
    if (!s?.rgba) return null;
    const f = m.flipbook, size = f ? 1024 : Math.min(1024, Math.max(s.width, s.height));
    // Existing Roblox mapping retains imported grid dimensions. Preserve each cell's boundaries.
    if (f && (size % f.cols || size % f.rows || f.cols !== s.cols || f.rows !== s.rows)) return null;
    const rgba = new Uint8ClampedArray(size * size * 4), cols = f?.cols ?? 1, rows = f?.rows ?? 1;
    const cellW = size / cols, cellH = size / rows, srcW = s.width / cols, srcH = s.height / rows;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cellW), cy = Math.floor(y / cellH);
      const sx = cx * srcW + Math.min(srcW - 1, Math.floor((x % cellW + .5) * srcW / cellW));
      const sy = cy * srcH + Math.min(srcH - 1, Math.floor((y % cellH + .5) * srcH / cellH));
      const from = (sy * s.width + sx) * 4, to = (y * size + x) * 4, a = s.rgba[from + 3];
      for (let c = 0; c < 3; c++) {
        let v = s.rgba[from+c] / 255;
        if (s.premultiplied) v = a ? Math.min(1, v * 255 / a) : 0;
        rgba[to+c] = 255 * (s.colorSpace === 'linear' ? (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055) : v);
      }
      rgba[to+3] = a;
    }
    return { size, rgba };
  }
  const side = m.flipbook && robloxGrid(m.flipbook.frames);
  const { width: size, data: rgba } = generateTexture({ ...m.texture, size: side ? 1024 / side : Math.max(64, m.texture.size) },
    side ? { ...m.flipbook, cols: side, rows: side, frames: side * side } : null);
  // The preview multiplies these as linear light; Roblox reads pictures as sRGB.
  for (let i = 0; i < rgba.length; i++) if (i % 4 < 3) { const v = rgba[i] / 255; rgba[i] = 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055); }
  return { size, rgba };
}

const README = (pictures, missing, report, sounds) => ['Sculta effect for Roblox. Nothing here has been checked in Roblox Studio.', '',
  '1. In Studio open the Asset Manager and import every PNG as an image. Copy each image id.',
  '2. Add a ModuleScript under ReplicatedStorage and paste the text of Effect.txt into it.',
  '3. At the top of the script put each id between the quotes of its line:', ...pictures.map(p => `   ${p.file} is ${p.key}`), ...missing.map(k => `   ${k}: upload your own picture, it is not in this package`),
  ...(sounds.length ? ['Audio: upload each WAV as your own audio asset in Creator Dashboard or Studio; wait for moderation and ensure the experience has permission. Enter its audio id in AUDIO (blank stays silent).', ...sounds.map(s => `   ${s.file}: ${s.key}`)] : []),
  ...(report.customAudio ? ['CustomSound.wav is your editable audio document rendered to WAV. It is not automatically timed by Effect.txt. Upload it separately with appropriate permissions, then play the audio asset with a Roblox Sound you create at the desired time.'] : []),
  '4. In a LocalScript: require(game.ReplicatedStorage.ModuleScript).new(workspace, CFrame.new(0, 5, 0)):play()', '',
  'Effect.json is the editable Sculta effect.', '', 'What differs from the preview:',
  ...report.losses.map(l => `- ${l.emitter ?? 'effect'}, ${l.feature} (${l.level}): ${l.detail}`), ''].join('\n');

// Everything in one ZIP: script, pictures, editable effect, report. flipbooks defaults to the volumes, which show nothing otherwise.
export async function bakeRobloxPackage({ THREE, asset, flipbooks = asset.volumes.filter(v => v.enabled !== false).map(v => `volume:${v.id}`), target, like, signal, onProgress = () => {}, sheets = {}, sheetRecords }) {
  const { bundle } = await import('./surface-roblox.mjs');
  const { script, report, images, sounds } = exportRoblox(asset, { target, flipbooks }), text = s => new TextEncoder().encode(s), files = {}, pictures = [], missing = [];
  for (const [i, { key, file }] of images.entries()) {
    const progress = p => onProgress((i + p) / images.length);
    const made = key.startsWith('material:') ? materialImage(asset.materials.find(m => `material:${m.id}` === key), sheets)
      : await renderFlipbook({ THREE, asset, source: key, like, signal, onProgress: progress, sheets });
    signal?.throwIfAborted();
    if (!made) { missing.push(key); continue; }
    const emitter = key.startsWith('emitter:') ? key.slice(8) : null;
    if (made.blank) report.losses.push({ emitter, feature: 'flipbook', level: 'lost', detail: `Almost nothing of ${key} can be seen in its picture; it is too small or too faint. Keep it as particles.` });
    // A volume fills its box by design, so only particles can miss the frame.
    if (emitter && made.clipped > .02) report.losses.push({ emitter, feature: 'flipbook', level: 'approximate', detail: `Part of ${key} reaches past the edge of its picture.` });
    files[file] = await encodePng(made.rgba, made.size);
    pictures.push({ key, file });
    progress(1);
  }
  for (const { key, file } of sounds) {
    signal?.throwIfAborted();
    files[file] = encodeWav(synthesizeSound(key, {sampleRate: 22050, seed: 1}), 22050);
  }
  if (report.customAudio) {
    signal?.throwIfAborted();
    const {samples,sampleRate} = renderAudioDocument(asset.audio);
    files[report.customAudio.file] = encodeAudioWav(samples,sampleRate);
    signal?.throwIfAborted();
  }
  if (!images.length) onProgress(1);
  for (const level of Object.keys(report.counts)) report.counts[level] = report.losses.filter(l => l.level === level).length;
  Object.assign(files, { 'Effect.txt': text(script), 'Effect.json': packVfx(asset, sheetRecords), 'Report.json': text(JSON.stringify(report, null, 2)), 'README.txt': text(README(pictures, missing, report, sounds)) });
  return { bytes: bundle(files, 64 * 1024 * 1024, {audio: sounds.length > 0 || !!report.customAudio}), report, pictures, sounds, missing };
}
