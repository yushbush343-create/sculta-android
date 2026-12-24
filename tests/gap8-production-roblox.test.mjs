import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAsset } from '../app/src/main/assets/js/vfx-contract.mjs';
import { packVfx, unpackVfx, luaString, mapToRoblox, exportRoblox, bakeDescriptor, ROBLOX_PROPERTIES } from '../app/src/main/assets/js/vfx-roblox.mjs';

const fx = (emitter = {}, extra = {}) => normalizeAsset({ id: 'fx', name: 'Fx', emitters: [{ id: 'a', ...emitter }], ...extra });
const only = (asset, cls, o) => mapToRoblox(asset, o).instances.filter(i => i.class === cls);
const has = (r, feature, level) => r.losses.some(l => l.feature === feature && (!level || l.level === level));
// Reads back what luaString writes, the way a Luau lexer would.
const unlua = s => { const bytes = []; const b = s.slice(1, -1); for (let i = 0; i < b.length; i++) { if (b[i] === '\\') { bytes.push(+b.slice(i + 1, i + 4)); i += 3; } else bytes.push(b.charCodeAt(i)); } return new TextDecoder().decode(new Uint8Array(bytes)); };

test('a .sculta effect package round trips and detects damage', () => {
  const a = fx({}, { timeline: { triggers: [{ id: 't', emitter: 'a', time: 1, count: 2 }] } });
  const bytes = packVfx(a);
  assert.deepEqual(unpackVfx(bytes).id, 'fx');
  assert.deepEqual(packVfx(unpackVfx(bytes)), bytes);
  assert.throws(() => unpackVfx(new TextEncoder().encode(new TextDecoder().decode(bytes).replace('"Fx"', '"Fy"'))), /damaged/);
  assert.throws(() => unpackVfx(bytes.subarray(0, 40)), /damaged|not a/i);
  assert.throws(() => unpackVfx(new TextEncoder().encode('{"format":"sculta-project"}')), /not a/i);
  assert.throws(() => unpackVfx(new TextEncoder().encode('{"format":"sculta-vfx","version":99}')), /newer/);
  assert.throws(() => unpackVfx(new Uint8Array(26 * 1024 * 1024)), /large/);
});
test('Luau strings cannot break out', () => {
  for (const s of ['plain', 'a"b', "a'b", 'a\\', ']] --', '\n\r\0\u2028', 'é🔥', '\\"; os.exit() --', '`{x}`', '1\u00012']) {
    const q = luaString(s);
    assert.match(q, /^"[\x20-\x7e]*"$/);
    assert.equal(/(^|[^\\])"/.test(q.slice(1, -1)), false);
    assert.equal(unlua(q), s);
  }
});
test('hostile names never reach the script raw', () => {
  const evil = '"]] game:Shutdown() --\n';
  const { script } = exportRoblox(fx({ name: evil }, { name: evil }));
  assert.equal(script.includes('"]] game'), false);
  for (const line of script.split('\n')) if (line.startsWith('--')) assert.equal(line.includes('Shutdown'), false);
});
test('basic emitter mapping uses studs, degrees, sRGB and transparency', () => {
  const [p] = only(fx({ spawn: { rate: 50 }, init: { speed: [2.8, 5.6], size: [.28, .28], lifetime: [1, 2], color: [.5, 0, 0], alpha: .5 },
    forces: [{ type: 'gravity', vector: [0, -2.8, 0] }, { type: 'drag', strength: Math.LN2 }], shape: { type: 'cone', angle: Math.PI / 4 }, render: { blend: 'additive' } }), 'ParticleEmitter');
  assert.equal(p.props.Rate, '50');
  assert.equal(p.props.Speed, 'NumberRange.new(10, 20)');
  assert.equal(p.props.Lifetime, 'NumberRange.new(1, 2)');
  assert.match(p.props.Size, /NumberSequenceKeypoint\.new\(0, 1, 0\)/);
  assert.equal(p.props.Acceleration, 'Vector3.new(0, -10, 0)');
  assert.equal(p.props.Drag, '1');
  assert.equal(p.props.SpreadAngle, 'Vector2.new(45, 45)');
  assert.equal(p.props.LightEmission, '1');
  assert.match(p.props.Color, /ColorSequenceKeypoint\.new\(0, Color3\.new\(0\.73536, 0, 0\)\)/);
  assert.match(p.props.Transparency, /new\(0, 0\.5, 0\).*new\(1, 1, 0\)/);
});
test('wind becomes drag plus a push with the right terminal speed', () => {
  const [p] = only(fx({ forces: [{ type: 'wind', vector: [2.8, 0, 0], strength: Math.LN2 }, { type: 'gravity' }] }), 'ParticleEmitter');
  assert.equal(p.props.Drag, '1');
  assert.equal(p.props.Acceleration, 'Vector3.new(6.93147, -35.03571, 0)');
});
test('only documented Roblox properties are written', () => {
  const a = normalizeAsset({ id: 'all', emitters: ['billboard', 'mesh', 'trail', 'ribbon', 'beam'].map((mode, i) => ({ id: 'e' + i, render: { mode, emissive: 2, stretch: 1 }, shape: { type: ['point', 'sphere', 'box', 'surface', 'mesh'][i] } })) });
  const { instances } = mapToRoblox(a);
  for (const i of instances) for (const k of Object.keys(i.props)) assert.ok(ROBLOX_PROPERTIES[i.class].includes(k), i.class + '.' + k);
  for (const c of ['ParticleEmitter', 'Trail', 'Beam', 'PointLight', 'Attachment', 'Part']) assert.ok(instances.some(i => i.class === c), c);
  for (const i of instances) if (['Beam', 'Trail'].includes(i.class)) assert.deepEqual(Object.keys(i.refs), ['Attachment0', 'Attachment1']);
});
test('limits are clamped and reported', () => {
  const a = fx({ max: 25000, spawn: { rate: 5000 }, init: { lifetime: [1, 60] } }), r = mapToRoblox(a);
  const p = r.instances.find(i => i.class === 'ParticleEmitter');
  assert.equal(p.props.Rate, '400'); assert.equal(p.props.Lifetime, 'NumberRange.new(1, 20)');
  assert.ok(has(r, 'spawn.rate')); assert.ok(has(r, 'init.lifetime'));
  assert.equal(only(a, 'ParticleEmitter', { target: 'mobile' })[0].props.Rate, '100');
  assert.throws(() => mapToRoblox(a, { target: 'toaster' }));
});
test('every unsupported feature is in the loss report', () => {
  const r = mapToRoblox(normalizeAsset({ id: 'x', emitters: [{ id: 'a', spawn: { perMetre: 3 }, collision: { enabled: true }, interaction: { enabled: true },
    links: [{ on: 'death', emitter: 'b' }], forces: ['wind', 'turbulence', 'vortex', 'attract', 'noise', 'field'].map(type => ({ type, vector: [1, 0, 0] })),
    render: { mode: 'mesh', soft: 1, sort: true }, shape: { type: 'mesh' }, graph: { version: 1, nodes: [], edges: [] } }, { id: 'b' }],
    volumes: [{ id: 'v', type: 'smoke' }], colliders: [{ id: 'c', type: 'plane' }], parameters: [{ id: 'p' }] }));
  for (const f of ['spawn.perMetre', 'collision', 'interaction', 'links', 'forces.turbulence', 'forces.vortex', 'forces.attract', 'forces.noise', 'forces.field',
    'forces.wind', 'render.mesh', 'render.soft', 'render.sort', 'shape.mesh', 'graph', 'volumes', 'colliders', 'parameters', 'seed']) assert.ok(has(r, f), f);
  assert.ok(r.losses.every(l => ['info', 'approximate', 'lost'].includes(l.level) && l.detail));
  assert.deepEqual(r.bakes.map(b => b.source), ['emitter:a', 'volume:v']);
});
test('disabled volumes are left out', () => {
  assert.deepEqual(mapToRoblox(normalizeAsset({ id: 'x', volumes: [{ id: 'v', enabled: false }] })).bakes, []);
});
test('a plain effect reports no lost features and needs no bake', () => {
  const r = mapToRoblox(fx());
  assert.equal(r.losses.filter(l => l.level === 'lost').length, 0);
  assert.deepEqual(r.bakes, []);
});
test('flipbook descriptors have in-bounds padded cells and a supported layout', () => {
  const b = bakeDescriptor(fx({ forces: [{ type: 'vortex' }], loop: false }, { duration: 2, loop: false }), 'emitter:a');
  assert.equal(b.layout, 'Grid8x8'); assert.equal(b.frames.length, 64); assert.equal(b.mode, 'OneShot');
  assert.equal(b.frames[0].time, 0); assert.ok(b.frames.at(-1).time <= 2);
  for (const f of b.frames) assert.ok(f.x >= 0 && f.x + b.cell <= b.sheet && f.y + b.cell <= b.sheet && f.time >= 0);
  assert.ok(b.padding > 0 && b.camera.width > 0);
  const loop = bakeDescriptor(fx({}, { duration: 4 }), 'emitter:a');
  assert.equal(loop.mode, 'Loop'); assert.ok(loop.frames[0].time > 0, 'loops start after warm-up'); assert.ok(loop.framerate <= 30);
  assert.equal(bakeDescriptor(fx({}, { duration: .3 }), 'emitter:a').layout, 'Grid2x2');
  assert.throws(() => bakeDescriptor(fx(), 'emitter:zz'));
});
test('an uploaded bake replaces the approximation; texture ids are checked', () => {
  const a = fx({ forces: [{ type: 'vortex' }] }, {});
  const p = only(a, 'ParticleEmitter', { bakes: { 'emitter:a': 'rbxassetid://123' } })[0].props;
  assert.equal(p.FlipbookLayout, 'Enum.ParticleFlipbookLayout.Grid8x8'); assert.equal(p.Texture, '"rbxassetid://123"');
  const m = normalizeAsset({ id: 'm', emitters: [{ id: 'a', render: { material: 'smoke' } }], materials: [{ id: 'smoke' }] });
  assert.ok(has(mapToRoblox(m), 'material'));
  assert.equal(only(m, 'ParticleEmitter', { textures: { smoke: 'rbxassetid://9' } })[0].props.Texture, '"rbxassetid://9"');
  assert.throws(() => mapToRoblox(m, { textures: { smoke: 'http://x/"' } }));
  m.materials[0].texture = { type: 'smoke' }; m.materials[0].flipbook = { cols: 4, rows: 4, mode: 'loop', fps: 60 };
  const f = only(m, 'ParticleEmitter', { textures: { smoke: 'rbxassetid://9' } })[0].props;
  assert.ok(!has(mapToRoblox(m), 'material.shader'));
  m.materials[0].dissolve = { edge: .1 }; m.materials[0].over = { dissolve: [[0, 0], [1, 1]] };
  assert.ok(has(mapToRoblox(m), 'material.shader', 'lost'));
  assert.equal(f.FlipbookLayout, 'Enum.ParticleFlipbookLayout.Grid4x4'); assert.equal(f.FlipbookFramerate, 'NumberRange.new(30, 30)');
});
test('the script carries bursts, triggers, events and rate keys', () => {
  const { script, report } = exportRoblox(fx({ delay: .5, spawn: { rate: 10, bursts: [{ time: .2, count: 7 }] } }, { timeline: {
    tracks: [{ id: 'r', emitter: 'a', path: 'spawn.rate', keys: [{ time: 0, value: 0 }, { time: 1, value: 40 }] }, { id: 's', emitter: 'a', path: 'init.alpha', keys: [{ time: 0, value: 1 }] }],
    triggers: [{ id: 't', emitter: 'a', time: 1.5, count: 9 }, { id: 'u', emitter: 'a', event: 'hit', count: 4 }] } }));
  assert.match(script, /\{0\.2, 7\}/); assert.match(script, /\{1\.5, 1, 9\}/); assert.match(script, /\["hit"\] = \{\{1, 4\}\}/);
  assert.match(script, /return Effect\s*$/);
  assert.ok(report.losses.some(l => l.feature === 'timeline.init.alpha'));
  assert.equal(report.studioChecked, false);
  assert.equal(/NaN|Infinity|undefined|\[object/.test(script), false);
  // Balanced brackets outside strings.
  const bare = script.replace(/--.*$/gm, '').replace(/"(?:\\\d{3}|[^"\\])*"/g, '');
  for (const [o, c] of ['()', '{}', '[]']) assert.equal(bare.split(o).length, bare.split(c).length, o);
  assert.equal((bare.match(/\b(function|do|then)\b/g) ?? []).length, (bare.match(/\b(end|elseif)\b/g) ?? []).length);
});
test('disabled emitters are skipped and directions rotate the part', () => {
  assert.equal(only(fx({ enabled: false }), 'ParticleEmitter').length, 0);
  assert.equal(only(fx({ shape: { direction: [1, 0, 0] } }), 'ParticleEmitter')[0].props.EmissionDirection, 'Enum.NormalId.Right');
  assert.equal(only(fx({ shape: { direction: [0, 0, 1] } }), 'ParticleEmitter')[0].props.EmissionDirection, 'Enum.NormalId.Back');
  const part = only(fx({ shape: { direction: [1, 1, 0] } }), 'Part')[0];
  const m = part.offset.match(/-?\d[\d.]*/g).map(Number).slice(3);
  // Second column is the part's up axis.
  assert.ok(Math.abs(m[1] - Math.SQRT1_2) < 1e-4 && Math.abs(m[4] - Math.SQRT1_2) < 1e-4 && Math.abs(m[7]) < 1e-4);
});

test('nearby lifetime keys keep their exact ordering in Luau', () => {
  const [p] = only(fx({ over: { size: [[0,1],[.000001,2],[1,1]], color: [[0,1,1,1],[.000001,0,0,0],[1,1,1,1]] } }), 'ParticleEmitter');
  assert.match(p.props.Size, /NumberSequenceKeypoint\.new\(0\.000001,/);
  assert.match(p.props.Color, /ColorSequenceKeypoint\.new\(0\.000001,/);
});
