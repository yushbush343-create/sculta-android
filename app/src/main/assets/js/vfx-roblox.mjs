// Gap 8 G8.29: .sculta effect files, Roblox mapping, Luau export, flipbook bake descriptors and the loss report.
// Property names and limits follow Roblox/creator-docs (read 2026-12-23). Nothing here has been run in Studio.
import { normalizeAsset, sampleCurve, sampleGradient } from './vfx-contract.mjs';
import { normalizeTimeline, sampleTrack } from './vfx-timeline.mjs';
import { robloxFlipbookLayoutName } from './volume-solver.mjs';

const FORMAT = 'sculta-vfx', FORMAT_VERSION = 1, FILE_LIMIT = 25 * 1024 * 1024;
const checksum = text => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };
const checked = input => { const a = normalizeAsset(input); return { ...a, timeline: normalizeTimeline(a.timeline, a) }; };

export function packVfx(input) {
  const asset = checked(input);
  const bytes = new TextEncoder().encode(JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, checksum: checksum(JSON.stringify(asset)), asset }));
  if (bytes.length > FILE_LIMIT) throw new RangeError('This effect is too large to save (25 MiB limit).');
  return bytes;
}
export function unpackVfx(bytes) {
  if (bytes.length > FILE_LIMIT) throw new RangeError('This effect file is too large (25 MiB limit).');
  let file;
  try { file = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new TypeError('This effect file is damaged or not a Sculta effect.'); }
  if (file?.format !== FORMAT) throw new TypeError('This is not a Sculta effect file.');
  if (file.version !== FORMAT_VERSION) throw new RangeError('This effect was made by a newer Sculta.');
  if (checksum(JSON.stringify(file.asset) ?? '') !== file.checksum) throw new TypeError('This effect file is damaged.');
  return checked(file.asset);
}

const STUD = .28; // metres, the scale r15-editor.mjs uses
const studs = m => m / STUD, degrees = r => r * 180 / Math.PI;
const LIMIT = { life: 20, fps: 30, rate: { desktop: 400, mobile: 100 } };
export const ROBLOX_PROPERTIES = Object.freeze({
  Part: ['Name', 'Size', 'Anchored', 'CanCollide', 'CanQuery', 'CanTouch', 'CastShadow', 'Transparency'],
  Attachment: ['Name', 'Position'],
  ParticleEmitter: ['Name', 'Acceleration', 'Brightness', 'Color', 'Drag', 'EmissionDirection', 'Enabled', 'FlipbookFramerate', 'FlipbookLayout',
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
const call = (name, ...v) => `${name}.new(${v.map(n).join(', ')})`;
const numbers = (keys, spread = 0) => `NumberSequence.new({${keys.map(([t, v]) => call('NumberSequenceKeypoint', t, v, v * spread)).join(', ')}})`;
const srgb = v => (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
const color3 = c => call('Color3', ...c.map(v => srgb(Math.min(1, v))));
const colors = keys => `ColorSequence.new({${keys.map(([t, ...c]) => `ColorSequenceKeypoint.new(${n(t)}, ${color3(c)})`).join(', ')}})`;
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

// What to render and how to play it back. Feed the frames to packFlipbookSheet() in volume-render.mjs.
export function bakeDescriptor(asset, source, { sheet = 1024 } = {}) {
  if (![512, 1024, 2048].includes(sheet)) throw new RangeError('Choose a 512, 1024 or 2048 px sheet.');
  const [kind, id] = String(source).split(/:(.*)/s);
  const item = (kind === 'emitter' ? asset.emitters : kind === 'volume' ? asset.volumes : []).find(x => x.id === id);
  if (!item) throw new RangeError('Nothing to bake with that id.');
  let center, width, height, warmup;
  if (kind === 'volume') {
    const size = item.size ?? [1, 1, 1];
    center = item.position ?? [0, size[1] / 2, 0]; width = Math.max(size[0], size[2]); height = size[1]; warmup = Math.min(2, asset.duration);
  } else {
    // Straight-line reach. Forces can exceed it, so the person baking should check the framing.
    const s = item.shape, p = s.points, life = item.init.lifetime[1];
    const body = p.length ? Math.max(...p.reduce((m, v, i) => { m[i % 3] = Math.max(m[i % 3], Math.abs(v)); return m; }, [0, 0, 0]))
      : s.type === 'box' || s.type === 'surface' ? Math.max(...s.extent) : s.type === 'point' ? 0 : s.radius;
    center = [...item.transform.position]; warmup = life;
    width = height = 2 * (body + item.init.speed[1] * life + item.init.size[1] * Math.max(...item.over.size.map(k => k[1])));
  }
  const loop = asset.loop, duration = Math.min(asset.duration, LIMIT.life);
  const side = [8, 4, 2].find(k => k * k / duration <= (loop ? LIMIT.fps : 60)) ?? 2;
  const count = side * side, cell = sheet / side, padding = Math.max(2, cell / 32), extent = Math.max(width, height, .05);
  return { source, sheet, cols: side, rows: side, cell, padding, layout: robloxFlipbookLayoutName(side, side), mode: loop ? 'Loop' : 'OneShot',
    framerate: Math.min(LIMIT.fps, count / duration), duration,
    // Square orthographic view looking along -Z; keep `padding` px of every cell edge transparent.
    camera: { type: 'orthographic', center, width: extent, height: extent, direction: [0, 0, -1], estimated: true },
    frames: Array.from({ length: count }, (_, i) => ({ index: i, x: i % side * cell, y: Math.floor(i / side) * cell, time: (loop ? warmup : 0) + i * duration / count })) };
}

// textures: {materialId: 'rbxassetid://…'}; bakes: {'emitter:id' | 'volume:id': 'rbxassetid://…'} use uploaded flipbooks instead.
export function mapToRoblox(input, { target = 'desktop', textures = {}, bakes: baked = {} } = {}) {
  if (!Object.hasOwn(LIMIT.rate, target)) throw new RangeError('Choose desktop or mobile.');
  const asset = checked(input), instances = [], emitters = [], losses = [], bakes = [], maxRate = LIMIT.rate[target];
  const add = (cls, parent, props, extra = {}) => instances.push({ class: cls, parent, props, ...extra });
  const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null);
  const part = (name, size, position, m) => add('Part', 0, { Name: luaString(name), Size: call('Vector3', ...size.map(v => Math.max(.05, studs(v)))), Anchored: 'true',
    CanCollide: 'false', CanQuery: 'false', CanTouch: 'false', CastShadow: 'false', Transparency: '1' }, { offset: call('CFrame', ...position.map(studs), ...m) });
  const flipbook = (source, texture, additive) => {
    const b = bakeDescriptor(asset, source), box = part(source, [0, 0, 0], b.camera.center, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const inst = add('ParticleEmitter', box, { Name: luaString(source), Texture: assetId(texture), FlipbookLayout: `Enum.ParticleFlipbookLayout.${b.layout}`,
      FlipbookMode: `Enum.ParticleFlipbookMode.${b.mode}`, FlipbookFramerate: call('NumberRange', b.framerate, b.framerate), Lifetime: call('NumberRange', b.duration, b.duration),
      Rate: '0', Speed: call('NumberRange', 0, 0), Size: numbers([[0, studs(b.camera.width)], [1, studs(b.camera.width)]]), Transparency: numbers([[0, 0], [1, 0]]),
      LightEmission: additive ? '1' : '0', LightInfluence: '0', LockedToPart: 'true', Enabled: 'false' });
    emitters.push({ id: source, inst, delay: 0, active: b.duration, cycle: b.duration, loop: asset.loop, rate: 0, bursts: [[0, 1]] });
    losses.push({ emitter: source, feature: 'flipbook', level: 'approximate', detail: 'Plays as a flat picture that faces the camera; loops can show a seam.' });
    if (asset.duration > LIMIT.life) losses.push({ emitter: source, feature: 'duration', level: 'lost', detail: 'Only the first 20 seconds fit in a flipbook.' });
  };

  for (const e of asset.emitters) {
    if (!e.enabled) continue;
    const source = `emitter:${e.id}`, bake = own(baked, source);
    if (bake) { flipbook(source, bake, e.render.blend === 'additive'); continue; }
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
      if (id) look.Texture = assetId(id);
      else lose('material', 'lost', 'Upload the texture to Roblox and pass its image id; the default sparkle shows until then.');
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
      const f = material?.flipbook;
      if (f && look.Texture) {
        const cols = f.cols ?? 4, rows = f.rows ?? 4, layout = robloxFlipbookLayoutName(cols, rows), fps = f.mode === 'random' ? 0 : Math.min(LIMIT.fps, f.fps ?? 24);
        Object.assign(props, { FlipbookLayout: `Enum.ParticleFlipbookLayout.${layout}`, FlipbookFramerate: call('NumberRange', fps, fps),
          FlipbookMode: `Enum.ParticleFlipbookMode.${(f.mode ?? 'life') === 'life' ? 'OneShot' : 'Loop'}`, FlipbookStartRandom: String(f.mode === 'random' || f.randomStart === true) });
        if (layout === 'Custom') Object.assign(props, { FlipbookSizeX: n(cols), FlipbookSizeY: n(rows) });
        if (f.fps > LIMIT.fps && f.mode === 'loop') lose('material.flipbook', 'approximate', 'Flipbooks play at 30 frames per second at most.');
        if ((f.frames ?? cols * rows) < cols * rows || f.cycles > 1) lose('material.flipbook', 'approximate', 'Roblox plays every cell once; empty cells and repeats differ.');
      }
      const inst = add('ParticleEmitter', box, props);
      emitters.push({ id: e.id, inst, delay: e.delay, active: e.duration, loop: asset.loop || e.loop,
        cycle: e.loop ? e.duration : Math.max(asset.duration, ...asset.emitters.map(x => (x.loop ? 0 : x.delay + x.duration))),
        rate, bursts: bursts.map(b => [b.time, Math.min(b.count, e.max)]) });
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
    if (e.graph) lose('graph', 'lost', 'Node graph behaviour is not exported.');
    if (losses.slice(start).some(l => l.level === 'lost' && BAKEABLE.test(l.feature))) bakes.push(bakeDescriptor(asset, source));
  }
  const lose = (feature, level, detail) => losses.push({ emitter: null, feature, level, detail });
  for (const v of asset.volumes) {
    if (v.enabled === false) continue;
    const source = `volume:${v.id}`, bake = own(baked, source);
    if (bake) { flipbook(source, bake, v.kind === 'fire' || v.kind === 'explosion'); continue; }
    lose('volumes', 'lost', `Volume ${v.id} needs a flipbook; nothing is shown until one is uploaded.`);
    bakes.push(bakeDescriptor(asset, source));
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
  return { name: asset.name, duration: asset.duration, loop: asset.loop, target, instances, emitters, rateKeys, triggers, events, losses, bakes };
}

const RUNTIME = `
local function make(class, parent, props)
	local item = Instance.new(class)
	for key, value in pairs(props) do
		item[key] = value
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
		run += 1
		show(false)
		for _, e in ipairs(EMITTERS) do
			inst[e.inst].Enabled = false
		end
	end

	function handle:play()
		self:stop()
		local mine = run
		local function alive()
			return run == mine and root.Parent ~= nil
		end
		show(true)
		for _, e in ipairs(EMITTERS) do
			task.spawn(function()
				local emitter = inst[e.inst]
				task.wait(e.delay)
				while alive() do
					local start, nextBurst = os.clock(), 1
					emitter.Enabled = true
					while alive() and os.clock() - start < e.cycle do
						local t = os.clock() - start
						while e.bursts[nextBurst] and e.bursts[nextBurst][1] <= t do
							emitter:Emit(e.bursts[nextBurst][2])
							nextBurst += 1
						end
						if t >= e.active then
							emitter.Enabled = false
						end
						task.wait()
					end
					if alive() then
						while e.bursts[nextBurst] do
							emitter:Emit(e.bursts[nextBurst][2])
							nextBurst += 1
						end
					end
					if not e.loop then
						break
					end
				end
				if alive() then
					emitter.Enabled = false
				end
			end)
		end
		task.spawn(function()
			while alive() do
				local start, nextTrigger = os.clock(), 1
				while alive() do
					local t = math.min(os.clock() - start, DURATION)
					while TRIGGERS[nextTrigger] and TRIGGERS[nextTrigger][1] <= t do
						emit(TRIGGERS[nextTrigger][2], TRIGGERS[nextTrigger][3])
						nextTrigger += 1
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
  const m = mapToRoblox(input, options), rows = list => `{${list.map(r => `{${r.map(n).join(', ')}}`).join(', ')}}`;
  const lines = ['-- Generated by Sculta. Put this source in a ModuleScript, then: require(module).new(workspace, CFrame.new(0, 5, 0)):play()',
    '-- Not checked in Roblox Studio. Read the export report for what differs from the preview.',
    `local NAME = ${luaString(m.name)}`, `local DURATION = ${n(m.duration)}`, `local LOOP = ${m.loop}`,
    'local EMITTERS = {', ...m.emitters.map(e => `\t{ inst = ${e.inst}, delay = ${n(e.delay)}, active = ${n(e.active)}, cycle = ${n(e.cycle)}, loop = ${e.loop}, bursts = ${rows(e.bursts)} },`), '}',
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
  return { script, bakes: m.bakes, report: { target: m.target, studioChecked: false, counts: { lost: count('lost'), approximate: count('approximate'), info: count('info') }, losses: m.losses } };
}
