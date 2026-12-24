// Gap 8 G8.29: .sculta effect files, Roblox mapping, Luau export, flipbook bake descriptors and the loss report.
// Drawing a flipbook needs WebGL and lives in vfx-bake.mjs; this file decides its size, camera and timing.
// Property names and limits follow Roblox/creator-docs (read 2026-12-23). Nothing here has been run in Studio.
import { normalizeAsset, sampleCurve, sampleGradient } from './vfx-contract.mjs';
import { createTimelinePlayer, normalizeTimeline, sampleTrack } from './vfx-timeline.mjs';
import { createSimulation } from './vfx-sim.mjs';
import { validateGraph } from './vfx-graph.mjs';
import { simOptions } from './vfx-runtime.mjs';
import { inspectImage, SHEET_LIMITS, FRAME_ORDERS } from './vfx-assets.mjs';
import { normalizeMaterial } from './vfx-materials.mjs';
import { normalizeVolume } from './vfx-volume.mjs';
import { robloxFlipbookLayoutName } from './vfx-volume-solver.mjs';

const FORMAT = 'sculta-vfx', FORMAT_VERSION = 1, FILE_LIMIT = 25 * 1024 * 1024;
const checksum = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };
const checked = input => { const a = normalizeAsset(input); return { ...a, timeline: normalizeTimeline(a.timeline, a) }; };

// Original encoded sprite sheets travel with an effect, without allocating decoded pixel buffers.
function packageSheets(asset, records) {
  if (!Array.isArray(records)) throw new TypeError('Invalid sprite sheet records.');
  const required = new Set(asset.materials.filter(m => m.texture?.type === 'sheet').map(m => m.texture.sheet)), found = new Set();
  const out = [];
  for (const record of records) {
    const o = record?.options, id = o?.id;
    if (!required.has(id)) continue; // unrelated project textures do not travel
    if (found.has(id)) throw new TypeError('Duplicate sprite sheet: ' + id);
    found.add(id);
    const match = typeof record.data === 'string' && record.data.length <= FILE_LIMIT && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(record.data);
    try {
      if (!match) throw new Error();
      const raw = Uint8Array.from(atob(match[2]), c => c.charCodeAt(0)), image = inspectImage(raw);
      const whole = v => Number.isInteger(v) && v >= 1 && v <= 64;
      if (raw.length > SHEET_LIMITS.bytes || image.format !== match[1] || image.animated || image.width > SHEET_LIMITS.side || image.height > SHEET_LIMITS.side ||
        !whole(o.cols) || !whole(o.rows) || image.width % o.cols || image.height % o.rows ||
        !Number.isInteger(o.frames) || o.frames < 1 || o.frames > Math.min(256, o.cols * o.rows) ||
        !Object.hasOwn(FRAME_ORDERS, o.order) || !['linear', 'srgb'].includes(o.colorSpace) ||
        !['alpha','additive','premultiplied'].includes(o.blend) || !['straight','premultiplied'].includes(o.alpha) ||
        (o.alpha === 'premultiplied' && o.blend !== 'premultiplied') || !Number.isFinite(o.fps) || o.fps < 0 || o.fps > 240) throw new Error();
      for (const m of asset.materials.filter(m => m.texture?.sheet === id)) {
        if (m.flipbook && (m.flipbook.cols !== o.cols || m.flipbook.rows !== o.rows || m.flipbook.frames > o.frames)) throw new Error();
        if ((m.texture.premultiplied === true) !== (o.alpha === 'premultiplied')) throw new Error();
      }
    } catch { throw new TypeError('Invalid sprite sheet or material grid: ' + id); }
    out.push(record);
  }
  for (const id of required) if (!found.has(id)) throw new TypeError('Missing sprite sheet: ' + id);
  return out;
}
export function packVfx(input, records) {
  const asset = checked(input), version = records === undefined ? FORMAT_VERSION : 2;
  const content = version === 1 ? asset : { asset, sheetRecords: packageSheets(asset, records) };
  const bytes = new TextEncoder().encode(JSON.stringify({ format: FORMAT, version, checksum: checksum(JSON.stringify(content)), ...(version === 1 ? { asset } : content) }));
  if (bytes.length > FILE_LIMIT) throw new RangeError('This effect is too large to save (25 MiB limit).');
  return bytes;
}
export function unpackVfxPackage(bytes) {
  if (bytes.length > FILE_LIMIT) throw new RangeError('This effect file is too large (25 MiB limit).');
  let file;
  try { file = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new TypeError('This effect file is damaged or not a Sculta effect.'); }
  if (file?.format !== FORMAT) throw new TypeError('This is not a Sculta effect file.');
  if (![FORMAT_VERSION, 2].includes(file.version)) throw new RangeError('This effect was made by a newer Sculta.');
  const content = file.version === 1 ? file.asset : { asset: file.asset, sheetRecords: file.sheetRecords };
  if (checksum(JSON.stringify(content) ?? '') !== file.checksum) throw new TypeError('This effect file is damaged.');
  const asset = checked(file.asset);
  return { asset, sheetRecords: file.version === 1 ? [] : packageSheets(asset, file.sheetRecords) };
}
export function unpackVfx(bytes) { return unpackVfxPackage(bytes).asset; }

const STUD = .28; // metres, the scale r15-editor.mjs uses
const studs = m => m / STUD, degrees = r => r * 180 / Math.PI;
const LIMIT = { life: 20, fps: 30, rate: { desktop: 400, mobile: 100 } };
export const ROBLOX_PROPERTIES = Object.freeze({
  Part: ['Name', 'Size', 'Anchored', 'CanCollide', 'CanQuery', 'CanTouch', 'CastShadow', 'Transparency'],
  Attachment: ['Name', 'Position'],
  ParticleEmitter: ['Name', 'Acceleration', 'Brightness', 'Color', 'Drag', 'EmissionDirection', 'Enabled', 'FlipbookBlendFrames', 'FlipbookFramerate', 'FlipbookLayout',
    'FlipbookMode', 'FlipbookSizeX', 'FlipbookSizeY', 'FlipbookStartRandom', 'Lifetime', 'LightEmission', 'LightInfluence', 'LockedToPart', 'Orientation',
    'Rate', 'Rotation', 'RotSpeed', 'Shape', 'ShapeInOut', 'ShapeStyle', 'Size', 'Speed', 'SpreadAngle', 'Squash', 'Texture', 'Transparency'],
  Beam: ['Name', 'Brightness', 'Color', 'Enabled', 'FaceCamera', 'LightEmission', 'LightInfluence', 'Segments', 'Texture', 'Transparency', 'Width0', 'Width1'],
  Trail: ['Name', 'Brightness', 'Color', 'Enabled', 'FaceCamera', 'Lifetime', 'LightEmission', 'LightInfluence', 'Texture', 'Transparency', 'WidthScale'],
  PointLight: ['Name', 'Brightness', 'Color', 'Enabled', 'Range', 'Shadows']
});

// Printable ASCII passes through; quotes, backslashes and every other UTF-8 byte become three-digit escapes.
export function luaString(value) {
  let out = '"';
  for (const b of new TextEncoder().encode(String(value))) out += b < 32 || b > 126 || b === 34 || b === 92 ? '\\' + String(b).padStart(3, '0') : String.fromCharCode(b);
  return out + '"';
}
const n = v => {
  if (!Number.isFinite(v)) throw new RangeError('A value cannot be written to Luau.');
  return String(+v.toFixed(5) || 0);
};
const tnum = v => {
  if (!Number.isFinite(v)) throw new RangeError('A value cannot be written to Luau.');
  return String(v || 0);
};
const call = (name, ...v) => `${name}.new(${v.map(n).join(', ')})`;
const numbers = (keys, spread = 0) => `NumberSequence.new({${keys.map(([t, v]) => `NumberSequenceKeypoint.new(${tnum(t)}, ${n(v)}, ${n(v * spread)})`).join(', ')}})`;
const srgb = v => (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
const color3 = c => call('Color3', ...c.map(v => srgb(Math.min(1, v))));
const colors = keys => `ColorSequence.new({${keys.map(([t, ...c]) => `ColorSequenceKeypoint.new(${tnum(t)}, ${color3(c)})`).join(', ')}})`;
const assetId = v => {
  if (typeof v !== 'string' || !/^rbxassetid:\/\/\d{1,20}$/.test(v)) throw new TypeError('Use a Roblox image id such as rbxassetid://123.');
  return luaString(v);
};
const mean = r => (r[0] + r[1]) / 2;

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const mul = (a, b) => [0, 1, 2].flatMap(r => [0, 1, 2].map(c => a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]));
// Row-major matrix for Euler XYZ, the order vfx-sim.mjs and three.js use.
const euler = ([x, y, z]) => {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
};
const aimUp = dir => {
  const side = unit(cross(dir, Math.abs(dir[0]) < .9 ? [1, 0, 0] : [0, 0, 1])), back = cross(side, dir);
  return [side[0], dir[0], back[0], side[1], dir[1], back[1], side[2], dir[2], back[2]];
};
const FACES = [['Right', 0, 1], ['Left', 0, -1], ['Top', 1, 1], ['Bottom', 1, -1], ['Back', 2, 1], ['Front', 2, -1]];

// Everything a flipbook could stand in for when the particle version loses too much.
const BAKEABLE = /^(forces\.(turbulence|vortex|attract|noise|field)|collision|interaction|links|graph|render\.(mesh|trail|ribbon))$/;

// Creator docs: a flipbook only plays from a 1024 x 1024 picture (ParticleFlipbookTextureCompatible) that is an exact
// multiple of the grid (ParticleEmitter.FlipbookIncompatible).
const SHEET = 1024;
// Cells per side of the smallest preset grid that holds this many frames.
export const robloxGrid = frames => [2, 4, 8].find(k => k * k >= frames) ?? 8;

// Keep a delayed one-shot visible when its authored emission extends past the nominal timeline.
const bakeTime = (asset, emitter = null) => {
  const horizon = emitter && !emitter.loop ? Math.max(asset.duration, emitter.delay + emitter.duration,
    ...(asset.loop ? asset.emitters.filter(e => !e.loop).map(e => e.delay + e.duration) : [])) : asset.duration;
  const duration = Math.min(horizon, LIMIT.life);
  if (!asset.loop) return { duration, start: 0 };
  const settle = Math.min(LIMIT.life, Math.max(0, ...asset.emitters.filter(e => e.enabled).map(e => e.init.lifetime[1])));
  // Whole cycles, so the first picture lines up with the start of the loop.
  return { duration, start: asset.duration > LIMIT.life ? Math.max(settle, 5) : Math.max(1, Math.ceil(settle / duration)) * duration };
};
// A dry run of the simulation, watching where the particles of every emitter really go. The outer half percent is left out.
function measure(asset, timing = bakeTime(asset)) {
  let player;
  try { player = createTimelinePlayer(asset, { createSimulation, simOptions: simOptions(asset) }); } catch (error) {
    // A broken node graph must not block the export; the graph is reported as lost anyway.
    if (!asset.emitters.some(e => e.graph)) throw error;
    return measure({ ...asset, emitters: asset.emitters.map(e => ({ ...e, graph: null })) }, timing);
  }
  const { duration, start } = timing, seen = asset.emitters.map(() => [[], [], [], []]), every = Math.max(1, Math.round(duration * 2));
  const steps = Math.ceil((start + duration) * 30);
  for (let i = 1; i <= steps; i++) {
    player.step(1 / 30);
    if (i / 30 < start || i % every) continue;
    player.sim.emitters.forEach(({ def, pool }, k) => {
      const skip = Math.ceil(pool.count / 300);
      for (let p = 0; p < pool.count; p += skip) {
        const size = pool.size[p] * sampleCurve(def.over.size, Math.min(1, pool.age[p] / pool.life[p]));
        const speed = Math.hypot(pool.velocity[p * 3], pool.velocity[p * 3 + 1], pool.velocity[p * 3 + 2]);
        for (let a = 0; a < 3; a++) seen[k][a].push(pool.position[p * 3 + a]);
        seen[k][3].push(size * (.5 + .5 * def.render.stretch * speed));
      }
    });
  }
  player.dispose();
  return new Map(asset.emitters.map((e, k) => {
    const [x, y, z, half] = seen[k], at = (list, q) => list[Math.round(q * (list.length - 1))];
    if (!x.length) return [e.id, { center: [...e.transform.position], width: 0, height: 0 }];
    const lo = [], hi = [];
    [x, y, z].forEach((list, a) => {
      const from = list.map((v, i) => v - half[i]).sort((p, q) => p - q), to = list.map((v, i) => v + half[i]).sort((p, q) => p - q);
      lo[a] = at(from, .005); hi[a] = at(to, .995);
      if (e.render.mode === 'beam') { lo[a] = Math.min(lo[a], e.transform.position[a]); hi[a] = Math.max(hi[a], e.transform.position[a]); }
    });
    return [e.id, { center: lo.map((v, a) => (v + hi[a]) / 2), width: hi[0] - lo[0], height: hi[1] - lo[1] }];
  }));
}

// What to draw and how to play it back. renderFlipbook() in vfx-bake.mjs draws it. bounds: a shared measure(), to save time.
export function bakeDescriptor(asset, source, { sheet = SHEET, bounds } = {}) {
  if (sheet !== SHEET) throw new RangeError('Roblox plays flipbooks from 1024 px sheets only.');
  const [kind, id] = String(source).split(/:(.*)/s);
  const item = (kind === 'emitter' ? asset.emitters : kind === 'volume' ? asset.volumes : []).find(x => x.id === id);
  if (!item) throw new RangeError('Nothing to bake with that id.');
  const timing = bakeTime(asset, kind === 'emitter' ? item : null);
  let { duration, start } = timing, loop = asset.loop, view;
  if (kind === 'emitter' && !item.loop && item.delay >= LIMIT.life) throw new RangeError('Delayed emitter starts beyond the 20 second flipbook limit. Export as particles.');
  if (kind === 'volume') {
    const v = normalizeVolume(item);
    view = { center: v.position, width: Math.max(v.size[0], v.size[2]), height: v.size[1] };
    // A blast happens once; there is nothing to settle and no loop to join.
    if (v.kind === 'explosion') { loop = false; start = 0; }
  } else view = (bounds ?? measure(asset, timing)).get(id);
  // 10% over the frame limit is played 10% slower rather than dropped to a quarter of the frames.
  const side = [8, 4, 2].find(k => k * k / duration <= (loop ? LIMIT.fps * 1.1 : 60)) ?? 2;
  const count = side * side, cell = sheet / side, padding = Math.max(2, cell / 32), framerate = Math.min(LIMIT.fps, count / duration);
  const extent = Math.max(view.width, view.height, .05) * cell / (cell - 2 * padding);
  return { source, sheet, cols: side, rows: side, cell, padding, layout: robloxFlipbookLayoutName(side, side), mode: loop ? 'Loop' : 'OneShot',
    framerate, duration, playTime: loop ? count / framerate : duration,
    // The last quarter of a loop is blended into what came before its first picture, so it has no seam.
    fade: loop ? count / 4 : 0,
    // Square orthographic view looking along -Z; it includes the `padding` px that stay clear at every cell edge.
    camera: { type: 'orthographic', center: [...view.center], width: extent, height: extent, direction: [0, 0, -1] },
    frames: Array.from({ length: count }, (_, i) => ({ index: i, x: i % side * cell, y: Math.floor(i / side) * cell, time: start + i * duration / count })) };
}

// flipbooks: ['emitter:id' | 'volume:id'] play a baked picture instead of particles. bakes: {source: 'rbxassetid://…'} does the same with
// a known image id, textures: {materialId: 'rbxassetid://…'}. Images without an id are listed in `images` and at the top of the script.
export function mapToRoblox(input, { target = 'desktop', textures = {}, bakes: baked = {}, flipbooks = [] } = {}) {
  if (!Object.hasOwn(LIMIT.rate, target)) throw new RangeError('Choose desktop or mobile.');
  const asset = checked(input), instances = [], emitters = [], losses = [], bakes = [], images = [], sounds = [], sfx = [], maxRate = LIMIT.rate[target];
  // The CPU has two clocks: nominal timeline duration and the longer one-shot emitter period.
  // Quantize emitter timing like the fixed 60Hz CPU simulation, including bursts at the final tick.
  const tick = seconds => Math.round(seconds * 60), nominal = Math.max(1, tick(asset.duration));
  const delayTicks = e => tick(e.delay), lengthTicks = e => Math.max(1, tick(e.duration));
  const period = Math.max(nominal, ...asset.emitters.filter(e => !e.loop).map(e => delayTicks(e) + lengthTicks(e)));
  const endTime = period / 60;
  const add = (cls, parent, props, extra = {}) => instances.push({ class: cls, parent, props, ...extra });
  const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null);
  const image = (key, id) => {
    if (id) return assetId(id);
    if (!images.some(i => i.key === key)) images.push({ key, file: `Image${String.fromCharCode(65 + images.length % 26).repeat(1 + Math.floor(images.length / 26))}.png` });
    return `image(${luaString(key)})`;
  };
  const invalid = asset.emitters.filter(e => e.graph && validateGraph(e.graph).length);
  const bounds = new Map();
  const describe = source => {
    const emitter = source.startsWith('emitter:') ? asset.emitters.find(e => e.id === source.slice(8)) : null;
    let measured;
    if (emitter) {
      const timing = bakeTime(asset, emitter), key = JSON.stringify(timing);
      if (!bounds.has(key)) bounds.set(key, measure(asset, timing));
      measured = bounds.get(key);
    }
    return bakeDescriptor(asset, source, { bounds: measured });
  };
  if (flipbooks.some(s => s.startsWith('emitter:')) && invalid.length) throw new Error('Cannot bake an emitter with an invalid effect graph. Repair the graph first.');
  flipbooks.forEach(describe); // an unknown id must not pass silently
  const flat = source => own(baked, source) || flipbooks.includes(source);
  const part = (name, size, position, m) => add('Part', 0, { Name: luaString(name), Size: call('Vector3', ...size.map(v => Math.max(.05, studs(v)))), Anchored: 'true',
    CanCollide: 'false', CanQuery: 'false', CanTouch: 'false', CastShadow: 'false', Transparency: '1' }, { offset: call('CFrame', ...position.map(studs), ...m) });
  const flipbook = (source, additive) => {
    const b = describe(source), box = part(source, [0, 0, 0], b.camera.center, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const inst = add('ParticleEmitter', box, { Name: luaString(source), Texture: image(source, own(baked, source)), FlipbookBlendFrames: 'true', FlipbookLayout: `Enum.ParticleFlipbookLayout.${b.layout}`,
      FlipbookMode: `Enum.ParticleFlipbookMode.${b.mode}`, FlipbookFramerate: call('NumberRange', b.framerate, b.framerate), Lifetime: call('NumberRange', b.playTime, b.playTime),
      Rate: '0', Speed: call('NumberRange', 0, 0), Size: numbers([[0, studs(b.camera.width)], [1, studs(b.camera.width)]]), Transparency: numbers([[0, 0], [1, 0]]),
      LightEmission: additive ? '1' : '0', LightInfluence: '0', LockedToPart: 'true', Enabled: 'false' });
    emitters.push({ id: source, inst, delay: 0, active: b.playTime, cycle: b.playTime, loop: asset.loop, rate: 0, bursts: [[0, 1]] });
    losses.push({ emitter: source, feature: 'flipbook', level: 'approximate', detail: 'Plays as one flat picture that faces the camera, seen from the front; nothing passes in front of or behind other particles.' });
    if (asset.duration > LIMIT.life || (source.startsWith('emitter:') && asset.emitters.some(e => e.id === source.slice(8) && !e.loop && e.delay + e.duration > LIMIT.life))) losses.push({ emitter: source, feature: 'duration', level: 'lost', detail: 'Only the first 20 seconds fit in a flipbook.' });
  };

  for (const e of asset.emitters) {
    if (!e.enabled) continue;
    const source = `emitter:${e.id}`;
    if (flat(source)) { flipbook(source, e.render.blend === 'additive'); continue; }
    const start = losses.length, lose = (feature, level, detail) => losses.push({ emitter: e.id, feature, level, detail });
    const { shape, init, over, render } = e, dir = unit(shape.direction), life = init.lifetime.map(v => Math.min(LIMIT.life, v));

    // Shape: the parent part's size and rotation.
    let size = [0, 0, 0], shift = [0, 0, 0], form = 'Box';
    const face = FACES.find(([, axis, sign]) => dir[axis] * sign > 1 - 1e-6), turn = euler(e.transform.rotation);
    if (shape.type === 'sphere') { size = [2, 2, 2].map(v => v * shape.radius); form = 'Sphere'; }
    else if (shape.type === 'cone') { size = [0, 1, 2].map(k => (k === (face ? face[1] : 1) ? 0 : 2 * shape.radius)); form = 'Disc'; }
    else if (shape.type === 'box') size = shape.extent.map(v => v * 2);
    else if (shape.type !== 'point') {
      if (shape.points.length) {
        const lo = [Infinity, Infinity, Infinity], hi = lo.map(v => -v);
        shape.points.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); });
        size = hi.map((v, k) => v - lo[k]); shift = hi.map((v, k) => (v + lo[k]) / 2);
      } else size = [2 * shape.extent[0], 0, 2 * shape.extent[2]];
      lose(`shape.${shape.type}`, 'approximate', 'Particles start inside the bounding box, not on the surface.');
    }
    if (!face && ['box', 'surface', 'mesh'].includes(shape.type)) lose('shape.direction', 'approximate', 'The box is tilted so it can emit along this direction.');
    const m = face ? turn : mul(turn, aimUp(dir));
    const position = e.transform.position.map((v, k) => v + turn[k * 3] * shift[0] + turn[k * 3 + 1] * shift[1] + turn[k * 3 + 2] * shift[2]);
    const box = part(e.name, size, position, m);

    // Forces. Wind pulls velocity towards a vector, which is the same as drag plus a constant push.
    const push = [0, 0, 0];
    let drag = 0;
    for (const f of e.forces) {
      if (f.type === 'gravity') (f.vector.some(v => v) ? f.vector : [0, -9.81, 0]).forEach((v, k) => { push[k] += v * f.strength; });
      else if (f.type === 'drag') drag += Math.max(0, f.strength);
      else if (f.type === 'wind') {
        const k = Math.max(0, f.strength);
        drag += k; f.vector.forEach((v, i) => { push[i] += v * k; });
        lose('forces.wind', 'approximate', 'Written as drag plus acceleration, not as Workspace.GlobalWind.');
      } else lose(`forces.${f.type}`, 'lost', 'ParticleEmitter has no such force.');
    }

    // Colour. Values above 1 move into Brightness, which only acts on unlit particles.
    const material = asset.materials.find(x => x.id === render.material), tint = material?.tint ?? [1, 1, 1];
    const stops = over.color.map(([t]) => [t, ...sampleGradient(over.color, t).map((v, k) => v * init.color[k] * tint[k])]);
    const peak = Math.max(1, ...stops.flatMap(s => s.slice(1))), ramp = colors(stops.map(([t, ...c]) => [t, ...c.map(v => v / peak)]));
    const fade = numbers(over.alpha.map(([t, v]) => [t, 1 - v * init.alpha * (material?.alpha ?? 1)]));
    if (render.lit && peak > 1) lose('init.color', 'approximate', 'Colours brighter than white are clipped on lit particles.');
    const look = { Color: ramp, Transparency: fade, Brightness: n(peak * (1 + render.emissive)), LightInfluence: render.lit ? '1' : '0',
      LightEmission: render.blend === 'additive' ? '1' : render.blend === 'premultiplied' ? '0.5' : '0', Enabled: 'false' };
    if (render.blend === 'premultiplied') lose('render.blend', 'approximate', 'Uses half additive blending.');
    if (material) {
      const id = own(textures, material.id);
      look.Texture = image(`material:${material.id}`, id);
      if (!id) lose('material', 'lost', 'Upload its picture to Roblox and put the image id at the top of the script; the default sparkle shows until then.');
      const { uv = {}, over: o = {} } = material, not = (list, v) => (list ?? []).flat().some(x => x !== v), curve = (keys, v) => (keys ?? []).some(k => k.slice(1).some(x => x !== v));
      const extra = Object.entries({ 'texture tiling and scrolling': not(uv.scale, 1) || not(uv.offset, 0) || not(uv.scroll, 0), 'colour ramp': material.ramp != null, dissolve: curve(o.dissolve, 0),
        distortion: material.distortion?.strength > 0, 'colour, alpha or glow over life in the material': curve(o.alpha, 1) || curve(o.color, 1) || curve(o.emissive, 0) }).flatMap(([k, on]) => (on ? [k] : []));
      if (extra.length) lose('material.shader', 'lost', `Not available on Roblox particles: ${extra.join(', ')}.`);
    }

    // Rate and life.
    const { rate: asked, perMetre, bursts } = e.spawn, sustained = e.max / mean(life);
    const rate = Math.min(asked, maxRate, sustained);
    if (asked > maxRate) lose('spawn.rate', 'approximate', `Lowered to ${maxRate} per second, the ${target} limit for one emitter.`);
    else if (asked > sustained) lose('spawn.rate', 'approximate', 'Lowered to respect the particle limit; Roblox has no such setting.');
    if (init.lifetime[1] > LIMIT.life) lose('init.lifetime', 'approximate', 'Particles live at most 20 seconds.');
    if (perMetre) lose('spawn.perMetre', 'lost', 'Movement does not spawn particles.');
    const sizes = over.size.map(([t, v]) => [t, studs(v * mean(init.size))]), wide = mean(init.size) || 1;
    if (init.size[0] !== init.size[1]) lose('init.size', 'approximate', 'Size varies at every curve point instead of once per particle.');
    const reach = Math.max(.1, mean(init.speed) * mean(life));

    if (render.mode === 'beam') {
      const ends = [[0, 0, 0], (face ? dir : [0, 1, 0]).map(v => v * reach)].map((p, i) => add('Attachment', box, { Name: luaString(`End${i}`), Position: call('Vector3', ...p.map(studs)) }));
      const peakSize = studs(mean(init.size) * Math.max(...over.size.map(k => k[1])));
      add('Beam', box, { Name: luaString(e.name), ...look, FaceCamera: 'true', Segments: '20', Width0: n(peakSize), Width1: n(peakSize) }, { refs: { Attachment0: ends[0], Attachment1: ends[1] } });
      lose('render.beam', 'approximate', 'One steady beam along the emit direction replaces a beam to every particle.');
    } else {
      const strip = render.mode === 'trail' || render.mode === 'ribbon', stretched = strip || render.stretch > 0;
      const props = { Name: luaString(e.name), ...look, Rate: n(rate), Lifetime: call('NumberRange', ...life), Speed: call('NumberRange', ...init.speed.map(studs)),
        Size: numbers(sizes, (init.size[1] - init.size[0]) / 2 / wide),
        // Sculta turns counter-clockwise, Roblox clockwise.
        Rotation: call('NumberRange', -degrees(init.rotation[1]), -degrees(init.rotation[0])), RotSpeed: call('NumberRange', -degrees(init.spin[1]), -degrees(init.spin[0])),
        Acceleration: call('Vector3', ...push.map(studs)), Drag: n(drag / Math.LN2), EmissionDirection: `Enum.NormalId.${face ? face[0] : 'Top'}`,
        SpreadAngle: shape.type === 'sphere' ? call('Vector2', 0, 0) : call('Vector2', degrees(shape.angle), degrees(shape.angle)),
        Shape: `Enum.ParticleEmitterShape.${form}`, ShapeStyle: 'Enum.ParticleEmitterShapeStyle.Volume', ShapeInOut: 'Enum.ParticleEmitterShapeInOut.Outward',
        LockedToPart: String(e.space === 'local'), Orientation: `Enum.ParticleOrientation.${stretched ? 'VelocityParallel' : 'FacingCamera'}` };
      if (render.stretch) {
        props.Squash = numbers([[0, Math.min(3, render.stretch)], [1, Math.min(3, render.stretch)]]);
        lose('render.stretch', 'approximate', 'A fixed squash replaces stretching by speed.');
      }
      const f = material?.flipbook, sheet = material?.texture?.type === 'sheet';
      if (f && sheet && (SHEET % (f.cols ?? 4) || SHEET % (f.rows ?? 4))) lose('material.flipbook', 'lost', 'Roblox needs a 1024 px sheet with 2, 4 or 8 pictures per side; it will not animate.');
      else if (f) {
        const book = normalizeMaterial(material).flipbook, side = robloxGrid(book.frames), stretch = sheet ? 1 : side * side / book.frames;
        // Generated sheets are redrawn on a preset grid (materialImage in vfx-bake.mjs); imported ones keep theirs.
        const cols = sheet ? book.cols : side, rows = sheet ? book.rows : side, layout = robloxFlipbookLayoutName(cols, rows), fps = f.mode === 'random' ? 0 : Math.min(LIMIT.fps, book.fps * stretch);
        Object.assign(props, { FlipbookLayout: `Enum.ParticleFlipbookLayout.${layout}`, FlipbookFramerate: call('NumberRange', fps, fps),
          FlipbookMode: `Enum.ParticleFlipbookMode.${(f.mode ?? 'life') === 'life' ? 'OneShot' : 'Loop'}`, FlipbookStartRandom: String(f.mode === 'random' || f.randomStart === true), FlipbookBlendFrames: String(book.blend) });
        if (layout === 'Custom') Object.assign(props, { FlipbookSizeX: n(cols), FlipbookSizeY: n(rows) });
        if (book.fps * stretch > LIMIT.fps && f.mode === 'loop') lose('material.flipbook', 'approximate', 'Flipbooks play at 30 frames per second at most.');
        if ((sheet && book.frames < cols * rows) || f.cycles > 1) lose('material.flipbook', 'approximate', 'Roblox plays every cell once; empty cells and repeats differ.');
      }
      const inst = add('ParticleEmitter', box, props);
      emitters.push({ id: e.id, inst, delay: delayTicks(e) / 60, active: lengthTicks(e) / 60, loop: asset.loop || e.loop,
        cycle: (e.loop ? lengthTicks(e) : period) / 60, stop: e.loop && !asset.loop ? nominal / 60 : null,
        rate, bursts: bursts.map(b => [Math.min(lengthTicks(e) - 1, tick(b.time)) / 60, Math.min(b.count, e.max)]) });
      if (strip) {
        const half = studs(mean(init.size)) / 2, top = Math.max(1e-6, ...over.size.map(k => k[1]));
        const ends = [-half, half].map((x, i) => add('Attachment', box, { Name: luaString(`Trail${i}`), Position: call('Vector3', x, 0, 0) }));
        add('Trail', box, { Name: luaString(`${e.name} trail`), ...look, FaceCamera: 'true', Lifetime: n(Math.max(.01, mean(life))), WidthScale: numbers(over.size.map(([t, v]) => [t, v / top])) },
          { refs: { Attachment0: ends[0], Attachment1: ends[1] } });
        lose(`render.${render.mode}`, 'lost', 'A Roblox trail follows the moving emitter, not each particle. It is invisible while the effect stands still.');
      }
      if (render.mode === 'mesh') lose('render.mesh', 'lost', 'Particles are flat pictures.');
    }
    if (render.emissive > 0) {
      add('PointLight', box, { Name: luaString(`${e.name} light`), Color: color3(stops[0].slice(1).map(v => v / peak)), Brightness: n(render.emissive),
        Range: n(Math.min(60, Math.max(4, studs(reach + Math.max(...size) / 2)))), Shadows: 'false', Enabled: 'false' });
      lose('render.emissive', 'approximate', 'One steady light stands in for glowing particles.');
    }
    if (render.soft) lose('render.soft', 'lost', 'Particles cut sharply into nearby surfaces.');
    if (render.sort) lose('render.sort', 'info', 'Roblox decides the drawing order.');
    if (e.collision.enabled) lose('collision', 'lost', 'Particles pass through objects.');
    if (e.interaction.enabled) lose('interaction', 'lost', 'Particles do not affect each other.');
    if (e.links.length) lose('links', 'lost', 'Particles cannot start other emitters.');
    if (!rate && !bursts.length && asset.emitters.some(x => x.links.some(l => l.emitter === e.id)) && !asset.timeline.triggers.some(t => t.emitter === e.id)) lose('links', 'lost', 'Only other emitters start this one, so it shows nothing.');
    if (e.graph) lose('graph', 'lost', invalid.includes(e) ? 'Invalid node graph; repair it before baking. Native graph behaviour is not exported.' : 'Node graph behaviour is not exported.');
    if (!invalid.length && (e.loop || e.delay < LIMIT.life) && losses.slice(start).some(l => l.level === 'lost' && BAKEABLE.test(l.feature))) bakes.push(describe(source));
  }
  const lose = (feature, level, detail) => losses.push({ emitter: null, feature, level, detail });
  for (const v of asset.volumes) {
    if (v.enabled === false) continue;
    const source = `volume:${v.id}`;
    if (flat(source)) { flipbook(source, v.kind === 'fire'); continue; }
    lose('volumes', 'lost', `Volume ${v.id} needs a flipbook; nothing is shown until one is uploaded.`);
    bakes.push(describe(source));
  }
  if (asset.colliders.length) lose('colliders', 'lost', 'Roblox particles do not collide.');
  if (asset.parameters.length) lose('parameters', 'lost', 'Exposed parameters are fixed at their current values.');
  lose('seed', 'info', 'Roblox picks its own random numbers, so no two plays match the preview.');

  const index = new Map(emitters.map((e, i) => [e.id, i + 1])), rateKeys = {}, triggers = [], events = {};
  for (const t of asset.timeline.tracks) {
    const e = emitters[index.get(t.emitter) - 1];
    // Sampled 20 times a second, 200 values at most.
    if (t.path === 'spawn.rate' && e) {
      const count = Math.min(200, Math.ceil(asset.duration * 20) + 1);
      rateKeys[index.get(t.emitter)] = Array.from({ length: count }, (_, i) => Math.min(maxRate, sampleTrack(t, i / (count - 1) * asset.duration)));
      if (t.keys.some(k => k.value > maxRate)) losses.push({ emitter: t.emitter, feature: 'spawn.rate', level: 'approximate', detail: `Animated rate is capped at ${maxRate}.` });
    } else losses.push({ emitter: t.emitter, feature: `timeline.${t.path}`, level: 'lost', detail: 'Only the spawn rate is animated on Roblox.' });
  }
  for (const t of asset.timeline.triggers) {
    const to = index.get(t.emitter);
    if (!to) { losses.push({ emitter: t.emitter, feature: 'timeline.trigger', level: 'lost', detail: 'This emitter has no particles to trigger on Roblox.' }); continue; }
    if (t.event === undefined) triggers.push([t.time, to, t.count]);
    else (Object.hasOwn(events, t.event) ? events[t.event] : Object.defineProperty(events, t.event, { value: [], enumerable: true })[t.event]).push([to, t.count]);
    if (t.position) losses.push({ emitter: t.emitter, feature: 'timeline.position', level: 'lost', detail: 'Triggered particles start at the emitter.' });
  }
  triggers.sort((a, b) => a[0] - b[0]);
  // Audio is an explicit optional authored timeline. Keep the audio IDs as
  // placeholders until the owner uploads the included original WAVs.
  if(asset.sfx?.some(c=>c.variation||c.priority!=null))lose('sfxVariation','lost','Preview round-robin, seeded variation and voice priority are not transferred; base cue sound is exported.');
  for (const cue of (asset.sfx ?? []).filter(c => c.enabled !== false).sort((a,b) => a.time - b.time)) {
    if (!sounds.some(x => x.key === cue.sound)) sounds.push({key: cue.sound, file: `Audio${String.fromCharCode(65 + sounds.length)}.wav`});
    sfx.push({...cue, time: Math.min(nominal - 1, tick(cue.time)) / 60});
  }
  const customAudio = asset.audio ? { file: 'CustomSound.wav', timed: false, uploadRequired: true } : null;
  if (customAudio) lose('audio.document', 'approximate', 'The authored sound document is included as CustomSound.wav in the ZIP. It is a standalone preview asset, not automatically timed or played by the Luau module. Upload and trigger it yourself.');
  if (asset.audioEvents?.bindings.some(b => b.enabled)) lose('audio.events', 'lost', 'Audio event bindings (including start, collision, death, burst, impact and keyframe) are retained in the editable project but not executed by the generated Roblox module.');
  if (asset.audioEvents?.reactive.length) lose('audio.reactive', 'lost', 'Audio-reactive parameter mappings are not executed on Roblox.');
  if (asset.audioEvents?.spatial.enabled || asset.audioEvents?.spatial.doppler) lose('audio.spatial', 'lost', 'Authored spatial attenuation settings and Doppler are not transferred; timed cues use Roblox defaults at the effect origin.');
  if (sfx.length) {
    lose('sfx', 'approximate', 'Original WAVs require your own Roblox audio upload, moderation and experience permissions. Playback follows task scheduling and loading, not Web Audio sample timing. Audio is positional at the effect origin; repeating the same cue restarts it and a one-shot stops remaining sounds at effect end.');
  }
  return { name: asset.name, duration: asset.duration, endTime, loop: asset.loop, target, instances, emitters, rateKeys, triggers, events, losses, bakes, images, sounds, sfx, customAudio };
}

const RUNTIME = `
local function image(name)
	local id = tostring(IMAGES[name])
	if string.match(id, "^%d+$") then
		return "rbxassetid://" .. id
	elseif id == "" then
		warn("Sculta effect: the image id for " .. name .. " is missing.")
	end
	return id
end

local function audio(name)
	local id = tostring(AUDIO[name] or "")
	if string.match(id, "^%d+$") then return "rbxassetid://" .. id end
	if string.match(id, "^rbxassetid://%d+$") then return id end
	return ""
end

local function make(class, parent, props)
	local item = Instance.new(class)
	for key, value in pairs(props) do
		if value ~= "" then
			item[key] = value
		end
	end
	item.Parent = parent
	return item
end

local Effect = {}

-- Effect.new(parent, origin) builds the effect and returns a handle:
-- handle:play(), handle:stop(), handle:fire(eventName), handle:destroy(). Move it with handle.root:PivotTo().
function Effect.new(parent, origin)
	origin = origin or CFrame.new()
	local root = Instance.new("Model")
	root.Name = NAME
	root.WorldPivot = origin
	local inst = build(root, origin)
	root.Parent = parent or workspace

	local cues = {}
	if #SFX > 0 then
		local source = make("Part", root, { Name = "Sculta audio", Size = Vector3.new(0.05, 0.05, 0.05), Anchored = true, CanCollide = false, CanQuery = false, CanTouch = false, CastShadow = false, Transparency = 1 })
		source.CFrame = origin
		for _, cue in ipairs(SFX) do
			local id = audio(cue.sound)
			if id ~= "" then
				cues[cue] = make("Sound", source, { Name = cue.id, SoundId = id, Volume = cue.gain, PlaybackSpeed = cue.pitch, Looped = false })
			else
				warn("Sculta: audio id missing for " .. cue.sound)
			end
		end
	end
	local handle = { root = root }
	local run = 0
	local function emit(index, count)
		inst[EMITTERS[index].inst]:Emit(count)
	end
	local function show(on)
		for _, index in ipairs(STEADY) do
			inst[index].Enabled = on
		end
	end

	function handle:stop()
		run = run + 1
		show(false)
		for _, sound in pairs(cues) do sound:Stop() end
		for _, e in ipairs(EMITTERS) do
			inst[e.inst].Enabled = false
		end
	end

	function handle:play()
		self:stop()
		local mine = run
		local epoch = os.clock()
		local function alive()
			return run == mine and root.Parent ~= nil
		end
		show(true)
		for _, e in ipairs(EMITTERS) do
			task.spawn(function()
				local emitter = inst[e.inst]
				local function emitting()
					return alive() and (not e.stop or os.clock() - epoch < e.stop - 1e-6)
				end
				local start = epoch + e.delay
				while emitting() do
					local wait = start - os.clock()
					if wait > 1e-6 then
						task.wait(wait)
					end
					local nextBurst = 1
					while emitting() and os.clock() - start < e.cycle - 1e-6 do
						local t = os.clock() - start
						emitter.Enabled = t < e.active - 1e-6
						while e.bursts[nextBurst] and e.bursts[nextBurst][1] <= t + 1e-6 do
							emitter:Emit(e.bursts[nextBurst][2])
							nextBurst = nextBurst + 1
						end
						task.wait()
					end
					if emitting() then
						while e.bursts[nextBurst] do
							emitter:Emit(e.bursts[nextBurst][2])
							nextBurst = nextBurst + 1
						end
					end
					if not e.loop then
						break
					end
					start = start + e.cycle
				end
				if alive() then
					emitter.Enabled = false
				end
			end)
		end
		task.spawn(function()
			local start = epoch
			while alive() do
				local nextTrigger = 1
				local nextCue = 1
				while alive() do
					local t = math.max(0, math.min(os.clock() - start, DURATION))
					while TRIGGERS[nextTrigger] and TRIGGERS[nextTrigger][1] <= t do
						emit(TRIGGERS[nextTrigger][2], TRIGGERS[nextTrigger][3])
						nextTrigger = nextTrigger + 1
					end
					while SFX[nextCue] and SFX[nextCue].time <= t + 1e-6 do
						local sound = cues[SFX[nextCue]]
						if sound then sound:Stop(); sound.TimePosition = 0; sound:Play() end
						nextCue = nextCue + 1
					end
					for index, values in pairs(RATES) do
						inst[EMITTERS[index].inst].Rate = values[math.floor(t / DURATION * (#values - 1)) + 1]
					end
					if t >= DURATION then
						break
					end
					task.wait()
				end
				if not LOOP then
					break
				end
				start = start + DURATION
			end
			if alive() and not LOOP then
				local wait = END_TIME - (os.clock() - epoch)
				if wait > 0 then
					task.wait(wait)
				end
			end
			if alive() then
				handle:stop()
			end
		end)
	end

	function handle:fire(name)
		for _, item in ipairs(EVENTS[name] or {}) do
			emit(item[1], item[2])
		end
	end

	function handle:destroy()
		self:stop()
		root:Destroy()
	end

	return handle
end

return Effect
`;

// A ModuleScript plus the report the export screen must show.
export function exportRoblox(input, options) {
  const m = mapToRoblox(input, options), rows = list => `{${list.map(r => `{${r.map(tnum).join(', ')}}`).join(', ')}}`;
  const lines = ['-- Generated by Sculta. Put this source in a ModuleScript, then: require(module).new(workspace, CFrame.new(0, 5, 0)):play()',
    '-- Not checked in Roblox Studio. Read the export report for what differs from the preview.',
    `local NAME = ${luaString(m.name)}`, `local DURATION = ${n(m.duration)}`, `local END_TIME = ${tnum(m.endTime)}`, `local LOOP = ${m.loop}`,
    '-- Upload each picture, then put its image id between the quotes.',
    'local IMAGES = {', ...m.images.map(i => `\t[${luaString(i.key)}] = "", -- ${i.file}`), '}',
    '-- Upload these WAVs as audio and enter the audio asset IDs; blank IDs stay silent.',
    'local AUDIO = {', ...m.sounds.map(a => `\t[${luaString(a.key)}] = "", -- ${a.file}`), '}',
    'local SFX = {', ...m.sfx.map(c => `\t{ id = ${luaString(c.id)}, sound = ${luaString(c.sound)}, time = ${tnum(c.time)}, gain = ${n(c.gain)}, pitch = ${n(c.pitch)} },`), '}',
    'local EMITTERS = {', ...m.emitters.map(e => `\t{ inst = ${e.inst}, delay = ${tnum(e.delay)}, active = ${tnum(e.active)}, cycle = ${tnum(e.cycle)}, loop = ${e.loop}, stop = ${e.stop == null ? 'nil' : tnum(e.stop)}, bursts = ${rows(e.bursts)} },`), '}',
    `local STEADY = {${m.instances.flatMap((x, i) => (['Beam', 'Trail', 'PointLight'].includes(x.class) ? [i + 1] : [])).join(', ')}}`,
    `local TRIGGERS = ${rows(m.triggers)}`,
    'local EVENTS = {', ...Object.entries(m.events).map(([name, list]) => `\t[${luaString(name)}] = ${rows(list)},`), '}',
    'local RATES = {', ...Object.entries(m.rateKeys).map(([i, v]) => `\t[${i}] = {${v.map(n).join(', ')}},`), '}'];
  const build = m.instances.flatMap((x, i) => [
    `\tinst[${i + 1}] = make("${x.class}", ${x.parent ? `inst[${x.parent}]` : 'root'}, {`, ...Object.entries(x.props).map(([k, v]) => `\t\t${k} = ${v},`),
    ...Object.entries(x.refs ?? {}).map(([k, v]) => `\t\t${k} = inst[${v}],`), '\t})', ...(x.offset ? [`\tinst[${i + 1}].CFrame = origin * ${x.offset}`] : [])]);
  const [head, rest] = RUNTIME.split('\nlocal Effect = {}\n');
  const script = [...lines, head, 'local function build(root, origin)', '\tlocal inst = {}', ...build, '\treturn inst', 'end', '', 'local Effect = {}', rest.trim(), ''].join('\n');
  const count = level => m.losses.filter(l => l.level === level).length;
  return { script, bakes: m.bakes, images: m.images, sounds: m.sounds, report: { target: m.target, studioChecked: false, ...(m.customAudio ? {customAudio:m.customAudio} : {}), ...(m.sfx.length ? { audio: { sounds: m.sounds, cues: m.sfx, uploadRequired: true } } : {}), counts: { lost: count('lost'), approximate: count('approximate'), info: count('info') }, losses: m.losses } };
}
