// Gap 8 benchmark effects (G8.27): plain assets, edited like any user effect once copied with getPreset().
// Emitters are tuned so spawn demand always fits `max`; tests/gap8-library-presets.test.mjs checks it.
import { normalizeAsset } from './vfx-contract.mjs';
import { presetSfx } from './vfx-sfx-presets.mjs';

const lift = y => ({ type: 'gravity', vector: [0, y, 0] });
const fall = lift(-9.81);
const drag = strength => ({ type: 'drag', strength });
const wind = (x, y, z) => ({ type: 'wind', vector: [x, y, z] });
const turb = (strength, scale) => ({ type: 'turbulence', strength, scale });
const noise = (strength, scale) => ({ type: 'noise', strength, scale });
const swirl = (strength, radius, position = [0, 0, 0], axis = [0, 1, 0]) => ({ type: 'vortex', vector: axis, position, strength, radius });
const pull = (strength, radius, position = [0, 0, 0]) => ({ type: 'attract', position, strength, radius });
const at = (x, y, z) => ({ position: [x, y, z] });
const fade = [[0, 0], [.2, 1], [.7, .8], [1, 0]];
const pop = [[0, 1], [.3, .9], [1, 0]];
const ground = [{ id: 'ground', type: 'plane', position: [0, 0, 0], normal: [0, 1, 0] }];

// Adding 0 turns -0 into 0, which JSON cannot keep.
const flat = v => +v.toFixed(4) + 0;
// `type` is the shared material family; `texture` is what vfx-materials.mjs draws for it.
const soft = (id, more) => ({ id, type: 'soft', texture: { type: 'glow' }, ...more });
const spark = (id, more) => ({ id, type: 'spark', texture: { type: 'spark' }, ...more });
// Thin stretched sprites: the star-shaped spark picture averages out to nothing at a few pixels wide.
const streak = (id, more) => soft(id, { type: 'spark', ...more });
// Ribbons, beams and trails: only the middle column of the glow is read, so a strip is bright along its whole length with soft edges.
const band = (id, more) => soft(id, { uv: { scale: [0, 1], offset: [.5, 0] }, ...more });
const bubble = id => ({ id, type: 'soft', texture: { type: 'ring' } });
const paper = id => ({ id, type: 'soft', texture: { type: 'white' } });
const puff = (id, scale, seed, more) => ({ id, type: 'noise', ...more, texture: { type: 'smoke', scale, seed, ...more?.texture } });
const book = (id, cols, rows, texture, more) => ({ id, type: 'flipbook', texture, flipbook: { cols, rows, ...more } });
const volume = (id, type, position, size, quality, more) => ({ id, type, kind: type, position, size, quality, ...more });
// Stepped spawn-rate track: `rate` inside each [from, to] window, nothing outside.
const gate = (emitter, rate, windows) => ({ id: `${emitter}-gate`, emitter, path: 'spawn.rate', step: true,
  keys: [...(windows[0][0] ? [{ time: 0, value: 0 }] : []), ...windows.flatMap(([from, to]) => [{ time: from, value: rate }, { time: to, value: 0 }])] });
// Low-poly silhouettes used as emission surfaces: an octahedron per [centre, radii].
const blobs = parts => parts.flatMap(([c, r]) => [1, -1].flatMap(x => [1, -1].flatMap(y => [1, -1].flatMap(z => {
  const tri = [[x * r[0], 0, 0], [0, y * r[1], 0], [0, 0, z * r[2]]];
  if (x * y * z < 0) tri.reverse();
  return tri.flatMap(p => p.map((v, i) => flat(v + c[i])));
}))));
// Upright ring in the XY plane.
const ring = (radius, width, y, n = 24) => Array.from({ length: n }, (_, i) => {
  const p = (k, r) => { const a = k / n * Math.PI * 2; return [flat(Math.cos(a) * r), flat(Math.sin(a) * r + y), 0]; };
  const a = p(i, radius), b = p(i + 1, radius), c = p(i + 1, radius + width), d = p(i, radius + width);
  return [...a, ...b, ...c, ...a, ...c, ...d];
}).flat();
const CREATURE = blobs([[[0, .85, 0], [.4, .38, .85]], [[0, 1.15, .75], [.27, .28, .42]], [[0, .95, -.95], [.08, .08, .5]],
  ...[[-.22, .5], [.22, .5], [-.22, -.5], [.22, -.5]].map(([x, z]) => [[x, .38, z], [.15, .46, .18]])]);
const GHOST = blobs([[[0, 1.65, 0], [.22, .28, .22]], [[0, 1, 0], [.4, .7, .25]], [[-.45, 1.15, .1], [.3, .1, .1]], [[.45, 1.15, .1], [.3, .1, .1]]]);

// Open funnel, narrow at the floor: each entry is [height, radius].
const FUNNEL = [[0, .1], [.6, .17], [1.2, .3], [1.8, .5], [2.4, .8]].flatMap(([y, r], i, rows) => i ? Array.from({ length: 12 }, (_, k) => {
  const p = (row, n) => { const a = n / 12 * Math.PI * 2; return [flat(Math.cos(a) * row[1]), row[0], flat(Math.sin(a) * row[1])]; };
  const a = p(rows[i - 1], k), b = p([y, r], k), c = p([y, r], k + 1), d = p(rows[i - 1], k + 1);
  return [...a, ...b, ...c, ...a, ...c, ...d];
}).flat() : []);

const EFFECTS = [
  { id: 'candle', name: 'Candle flame', tags: ['fire', 'smoke', 'ambient', 'small'], duration: 3,
    materials: [soft('flame'), puff('wisp', 3, 11, { uv: { scroll: [0, -.05] } })],
    emitters: [
      { id: 'core', name: 'Blue core', max: 20, duration: 3, transform: at(0, .02, 0), shape: { type: 'point', angle: .05 },
        spawn: { rate: 30 }, init: { lifetime: [.2, .3], speed: [.08, .12], size: [.016, .022], color: [.05, .16, 1], alpha: .4 },
        render: { material: 'flame', blend: 'additive', emissive: 1 } },
      { id: 'flame', name: 'Flame', max: 50, duration: 3, transform: at(0, .03, 0), shape: { type: 'cone', radius: .005, angle: .12 },
        spawn: { rate: 55 }, init: { lifetime: [.45, .75], speed: [.06, .12], size: [.024, .032], alpha: .3 },
        forces: [lift(.12), turb(.05, 9)], over: { size: [[0, .6], [.25, 1], [1, .1]], alpha: fade,
          color: [[0, 1, .5, .12], [.5, 1, .3, .03], [1, .8, .1, .01]] },
        render: { material: 'flame', blend: 'additive', emissive: 3, stretch: 3 } },
      { id: 'smoke', name: 'Smoke thread', max: 110, duration: 3, delay: .3, transform: at(0, .1, 0), shape: { type: 'point', angle: .03 },
        spawn: { rate: 32 }, init: { lifetime: [2, 3.2], speed: [.1, .12], size: [.01, .013], rotation: [-3, 3], color: [.3, .3, .32], alpha: .16 },
        forces: [lift(.02), turb(.05, 5), drag(.3)], over: { size: [[0, 1], [1, 5]], alpha: fade }, render: { material: 'wisp', soft: .05, sort: true } }
    ] },

  { id: 'campfire', name: 'Campfire', tags: ['fire', 'smoke', 'embers', 'ambient'], duration: 5,
    materials: [book('tongues', 4, 4, { type: 'smoke', scale: 3, seed: 21, gain: .65 }, { cycles: 2 }), streak('ember'), puff('smoke', 4, 22)],
    emitters: [
      { id: 'flames', name: 'Flame tongues', max: 130, duration: 5, shape: { type: 'cone', radius: .3, angle: .2 }, spawn: { rate: 100 },
        init: { lifetime: [.6, 1.2], speed: [.9, 1.8], size: [.3, .5], rotation: [-.3, .3], alpha: .32 },
        forces: [lift(2.4), turb(1.4, 1.6), pull(2.4, 1.6, [0, 1.2, 0]), drag(1)],
        over: { size: [[0, .7], [.3, 1], [1, .25]], alpha: fade, color: [[0, 1, .4, .06], [.45, 1, .2, .02], [1, .5, .04, .005]] },
        render: { material: 'tongues', blend: 'additive', emissive: 2, soft: .15, stretch: .5 } },
      { id: 'embers', name: 'Embers', max: 70, duration: 5, transform: at(0, .3, 0), shape: { type: 'cone', radius: .2, angle: .5 },
        spawn: { rate: 14, bursts: [{ time: 1.4, count: 10 }, { time: 3.7, count: 6 }] },
        init: { lifetime: [1.5, 3], speed: [.8, 1.8], size: [.03, .05], color: [1, .3, .04] },
        forces: [lift(1.6), turb(3, .9), drag(1.2)], over: { alpha: [[0, 1], [.8, .7], [1, 0]] },
        render: { material: 'ember', blend: 'additive', emissive: 5, stretch: .8 } },
      { id: 'smoke', name: 'Smoke', max: 60, duration: 5, transform: at(0, 1, 0), shape: { type: 'cone', radius: .2, angle: .2 }, spawn: { rate: 9 },
        init: { lifetime: [3, 5], speed: [.7, 1], size: [.35, .5], rotation: [-3, 3], spin: [-.4, .4], color: [.12, .11, .1], alpha: .35 },
        forces: [wind(.3, .8, 0), turb(.5, .5)], over: { size: [[0, 1], [1, 4]], alpha: fade },
        render: { material: 'smoke', soft: .4, sort: true, lit: true } }
    ] },

  { id: 'dense-smoke', name: 'Dense rolling smoke', tags: ['smoke', 'volume', 'heavy'], duration: 8, colliders: ground,
    materials: [puff('billow', 2, 31, { texture: { octaves: 6, gain: .6, size: 256 }, distortion: { strength: .05, scale: 2, speed: .2 } })],
    volumes: [volume('column', 'smoke', [0, 2, 0], [3, 4, 3], 'medium', { color: [.07, .07, .075], extinction: 4 })],
    emitters: [
      { id: 'roll', name: 'Rolling billows', max: 220, duration: 8, shape: { type: 'cone', radius: .6, angle: .5 }, spawn: { rate: 28 },
        init: { lifetime: [5, 7.5], speed: [.5, 1], size: [.9, 1.4], rotation: [-3.14, 3.14], spin: [-.8, .8], color: [.07, .07, .075], alpha: .7 },
        forces: [lift(.75), swirl(1.6, 3, [0, 1.8, 0], [1, 0, 0]), turb(1.1, .35), drag(1)], collision: { enabled: true, restitution: 0, friction: .1, radius: .3 },
        over: { size: [[0, .4], [.4, 1.2], [1, 1.9]], alpha: [[0, 0], [.1, 1], [.75, .85], [1, 0]], color: [[0, .35, .35, .35], [1, 1.3, 1.3, 1.35]] },
        render: { material: 'billow', soft: .8, sort: true, lit: true } },
      { id: 'skirt', name: 'Ground roll', max: 90, duration: 8, transform: at(0, .3, 0), shape: { type: 'cone', radius: .6, angle: 1.45 }, spawn: { rate: 16 },
        init: { lifetime: [3, 5], speed: [1.2, 2], size: [.6, .9], rotation: [-3.14, 3.14], color: [.07, .065, .06], alpha: .55 },
        forces: [drag(1.1), lift(.12), turb(.3, .6)], collision: { enabled: true, restitution: 0, friction: 0, radius: .2 }, over: { size: [[0, .6], [1, 2.6]], alpha: fade }, render: { material: 'billow', soft: .6, sort: true, lit: true } }
    ] },

  { id: 'magic-aura', name: 'Magical aura', tags: ['magic', 'character', 'loop'], duration: 4,
    materials: [soft('mote'), band('ribbon'), puff('veil', 6, 41, { distortion: { strength: .15, speed: .8 } })],
    emitters: [
      { id: 'orbit', name: 'Orbiting ribbons', max: 24, duration: 4, space: 'local', transform: at(0, .1, 0), shape: { type: 'sphere', radius: .7 }, spawn: { rate: 6 },
        init: { lifetime: [2.5, 3.5], speed: [0, .1], size: [.07, .11], color: [.45, .12, 1] }, forces: [swirl(9, 2), lift(.5), pull(9, 3, [0, .9, 0]), drag(2.5)],
        over: { size: [[0, 0], [.3, 1], [1, 0]], alpha: fade, color: [[0, .7, .5, 1], [1, .2, .9, 1]] },
        render: { mode: 'trail', material: 'ribbon', blend: 'additive', emissive: 4, trailLength: 40 } },
      { id: 'motes', name: 'Rising motes', max: 110, duration: 4, space: 'local', shape: { type: 'box', extent: [.6, .05, .6] }, spawn: { rate: 40 },
        init: { lifetime: [1.6, 2.6], speed: [.3, .8], size: [.04, .08], color: [.5, .15, 1] }, forces: [swirl(2.4, 1.6), lift(.6), noise(.6, 1.5), drag(1.2)],
        over: { size: [[0, 0], [.15, 1], [.6, .5], [.75, 1], [1, 0]], alpha: fade }, render: { material: 'mote', blend: 'additive', emissive: 5 } },
      { id: 'veil', name: 'Glow veil', max: 14, duration: 4, space: 'local', transform: at(0, .9, 0), spawn: { rate: 4 },
        init: { lifetime: [2, 3], speed: [0, .05], size: [1.4, 1.9], spin: [-.3, .3], color: [.18, .04, .5], alpha: .1 }, over: { alpha: [[0, 0], [.5, 1], [1, 0]] },
        render: { material: 'veil', blend: 'additive', emissive: 1, soft: .3 } }
    ] },

  { id: 'electric-arcs', name: 'Electrical arcs', tags: ['electric', 'energy', 'beam'], duration: 1.2,
    materials: [band('bolt'), soft('glow'), streak('spark')],
    // A bolt is a stream of fast points joined in birth order; the timeline switches each stream on and off for the flicker.
    timeline: { tracks: [
      gate('arc', 260, [[0, .2], [.27, .36], [.5, .74], [.93, 1.08]]), gate('halo', 260, [[0, .2], [.27, .36], [.5, .74], [.93, 1.08]]),
      gate('fork', 220, [[.06, .2], [.56, .7]]), gate('branch', 220, [[.1, .16], [.6, .74], [.97, 1.08]])] },
    emitters: [
      { id: 'arc', name: 'Main arc', seed: 501, max: 30, duration: 1.2, transform: at(-1, 1, 0), shape: { type: 'point', angle: .16, direction: [1, 0, 0] },
        spawn: { rate: 260 }, init: { lifetime: [.1, .1], speed: [20, 20], size: [.05, .05], color: [.45, .73, 1] },
        over: { alpha: [[0, 1], [1, 1]] }, render: { mode: 'beam', material: 'bolt', blend: 'additive', emissive: 20 } },
      { id: 'halo', name: 'Second strand', seed: 502, max: 30, duration: 1.2, transform: at(-1, 1, 0), shape: { type: 'point', angle: .16, direction: [1, 0, 0] },
        spawn: { rate: 260 }, init: { lifetime: [.1, .1], speed: [20, 20], size: [.14, .14], color: [.025, .12, 1], alpha: .7 },
        over: { alpha: [[0, 1], [1, 1]] }, render: { mode: 'beam', material: 'bolt', blend: 'additive', emissive: 3 } },
      { id: 'fork', name: 'Upper fork', max: 20, duration: 1.2, transform: at(-.35, 1, 0), shape: { type: 'point', angle: .3, direction: [.8, .7, .3] },
        spawn: { rate: 220 }, init: { lifetime: [.07, .07], speed: [13, 13], size: [.085, .085], color: [.12, .32, 1] },
        over: { alpha: [[0, 1], [1, .2]] }, render: { mode: 'beam', material: 'bolt', blend: 'additive', emissive: 14 } },
      { id: 'branch', name: 'Lower branch', max: 20, duration: 1.2, transform: at(.1, 1, 0), shape: { type: 'point', angle: .35, direction: [.6, -.9, .2] },
        spawn: { rate: 220 }, links: [{ on: 'death', emitter: 'spatter', count: 1 }], init: { lifetime: [.06, .06], speed: [14, 14], size: [.075, .075], color: [.15, .35, 1] },
        over: { alpha: [[0, 1], [1, .3]] }, render: { mode: 'ribbon', material: 'bolt', blend: 'additive', emissive: 14 } },
      { id: 'flash', name: 'Terminal glow', max: 8, duration: 1.2, transform: at(1, 1, 0), spawn: { rate: 0, bursts: [0, .5, .93].map(time => ({ time, count: 2 })) },
        shape: { type: 'point' }, init: { lifetime: [.12, .2], speed: [0, 0], size: [.6, .9], color: [.05, .2, 1], alpha: .6 }, over: { size: [[0, 1], [1, .3]] },
        render: { material: 'glow', blend: 'additive', emissive: 5, soft: .2 } },
      { id: 'spatter', name: 'Blue spatter', max: 150, duration: 1.2, shape: { type: 'sphere', radius: .02 }, spawn: { rate: 0 },
        init: { lifetime: [.25, .6], speed: [1, 3], size: [.045, .065], color: [.2, .55, 1] }, forces: [fall],
        render: { material: 'spark', blend: 'additive', emissive: 8, stretch: 1 } }
    ] },

  { id: 'sparks-embers', name: 'Sparks and embers', tags: ['sparks', 'embers', 'metal', 'collision'], duration: 2, colliders: ground,
    materials: [streak('spark'), soft('ember')],
    emitters: [
      { id: 'grind', name: 'Grinder sparks', max: 420, duration: 2, transform: at(0, 1, 0), shape: { type: 'cone', radius: .02, angle: .35, direction: [1, .5, 0] },
        spawn: { rate: 220, bursts: [{ time: .6, count: 60 }, { time: 1.3, count: 40 }] }, init: { lifetime: [.5, 1.4], speed: [4, 9], size: [.045, .07] },
        forces: [fall, drag(.4)], collision: { enabled: true, restitution: .45, friction: .2, radius: .01 },
        over: { color: [[0, 1.6, .9, .3], [.25, 1.4, .4, .05], [1, .7, .06, .005]], alpha: [[0, 1], [.7, 1], [1, 0]] },
        links: [{ on: 'death', emitter: 'embers', count: 1 }], render: { material: 'spark', blend: 'additive', emissive: 9, stretch: 1.5 } },
      { id: 'embers', name: 'Dying embers', max: 1000, duration: 2, shape: { type: 'point' }, spawn: { rate: 0 },
        init: { lifetime: [1, 2.4], speed: [.05, .3], size: [.035, .06], color: [1, .24, .025] }, forces: [lift(.6), turb(.7, 1.8), drag(1.4)],
        over: { alpha: [[0, 1], [.3, .4], [.5, .9], [1, 0]] }, render: { material: 'ember', blend: 'additive', emissive: 4 } }
    ] },

  { id: 'rain', name: 'Rain with splashes', tags: ['weather', 'water', 'collision', 'environment'], duration: 4, colliders: ground,
    materials: [streak('streak'), book('ripple', 4, 2, { type: 'ring' }), soft('drop')],
    emitters: [
      { id: 'drops', name: 'Falling drops', max: 900, duration: 4, transform: at(0, 7, 0), shape: { type: 'box', extent: [6, .2, 6], direction: [.08, -1, 0], angle: .02 },
        spawn: { rate: 750 }, init: { lifetime: [1.1, 1.2], speed: [8, 10], size: [.045, .065], color: [.65, .83, 1], alpha: .95 }, forces: [fall],
        over: { alpha: [[0, 1], [1, 1]] }, collision: { enabled: true, response: 'kill', radius: .01 },
        links: [{ on: 'collide', emitter: 'ripples', count: 1 }, { on: 'collide', emitter: 'crown', count: 2 }], render: { material: 'streak', stretch: 2, emissive: 2.5 } },
      { id: 'ripples', name: 'Ripples', max: 340, duration: 4, shape: { type: 'point' }, spawn: { rate: 0 },
        init: { lifetime: [.3, .45], speed: [0, 0], size: [.19, .28], color: [.7, .85, 1], alpha: .9 }, over: { size: [[0, .2], [1, 2.4]], alpha: pop },
        render: { material: 'ripple', soft: .02 } },
      { id: 'crown', name: 'Splash crown', max: 560, duration: 4, shape: { type: 'cone', radius: .01, angle: .8 }, spawn: { rate: 0 },
        init: { lifetime: [.12, .26], speed: [1, 1.8], size: [.04, .06], color: [.75, .9, 1], alpha: .95 }, forces: [fall], render: { material: 'drop', stretch: .8, emissive: 2 } }
    ] },

  { id: 'snow', name: 'Snow', tags: ['weather', 'winter', 'environment'], duration: 10, colliders: ground,
    materials: [soft('flake', { alpha: 1 }), book('crystal', 2, 2, { type: 'smoke', scale: 8, seed: 81 }, { mode: 'random' })],
    emitters: [
      { id: 'near', name: 'Near flakes', max: 650, duration: 10, transform: at(0, 2.8, 0), shape: { type: 'box', extent: [4, 2.6, 4], direction: [0, -1, 0], angle: .3 },
        spawn: { rate: 90 }, init: { lifetime: [4, 7], speed: [.5, .9], size: [.12, .18], rotation: [-3.14, 3.14], spin: [-1.2, 1.2], color: [.95, .97, 1], alpha: .9 },
        forces: [noise(.9, .7), wind(.2, -.6, .1)], over: { alpha: [[0, 0], [.1, 1], [.85, 1], [1, 0]] },
        collision: { enabled: true, response: 'stick', radius: .02 }, render: { material: 'crystal', emissive: 1.3, sort: true } },
      { id: 'far', name: 'Far drift', max: 1100, duration: 10, transform: at(0, 3.4, 0), shape: { type: 'box', extent: [8, 3.2, 8], direction: [.1, -1, 0], angle: .15 },
        spawn: { rate: 150 }, init: { lifetime: [4.5, 7], speed: [.4, .7], size: [.065, .10], color: [.82, .92, 1], alpha: .92 },
        forces: [wind(.35, -.5, .15), turb(.3, .3)], collision: { enabled: true, response: 'kill', radius: .01 }, over: { alpha: fade }, render: { material: 'flake', emissive: 1.2 } }
    ] },

  { id: 'dust-impact', name: 'Dust impact', tags: ['dust', 'impact', 'ground', 'one-shot'], duration: 2.5, loop: false, colliders: ground,
    materials: [puff('dust', 3, 91, { texture: { gain: .55 } }), puff('grit', 12, 92)],
    emitters: [
      { id: 'shock', name: 'Ground ring', max: 70, duration: .2, loop: false, transform: at(0, .08, 0), shape: { type: 'cone', radius: .15, angle: 1.5 },
        spawn: { rate: 0, bursts: [{ time: 0, count: 70 }] }, init: { lifetime: [1, 1.6], speed: [5, 6.5], size: [.22, .34], rotation: [-3, 3], color: [.33, .22, .12], alpha: .6 },
        forces: [drag(3.5)], over: { size: [[0, .4], [.3, 1.6], [1, 2.6]], alpha: pop }, render: { material: 'dust', soft: .3, sort: true, lit: true } },
      { id: 'plume', name: 'Hanging plume', max: 36, duration: .3, loop: false, delay: .05, shape: { type: 'cone', radius: .2, angle: .5 }, spawn: { rate: 40, bursts: [{ time: 0, count: 20 }] },
        init: { lifetime: [1.4, 2.3], speed: [1, 2.6], size: [.3, .6], rotation: [-3, 3], spin: [-.6, .6], color: [.4, .28, .16], alpha: .35 },
        forces: [drag(2), lift(-.1), turb(.5, .8)], over: { size: [[0, .5], [1, 3]], alpha: fade }, render: { material: 'dust', soft: .4, sort: true, lit: true } },
      { id: 'grit', name: 'Grit', max: 60, duration: .1, loop: false, shape: { type: 'cone', radius: .1, angle: .9 }, spawn: { rate: 0, bursts: [{ time: 0, count: 60 }] },
        init: { lifetime: [.6, 1.3], speed: [2, 5], size: [.03, .06], color: [.2, .13, .07] }, forces: [fall], collision: { enabled: true, restitution: .25, friction: .5 },
        over: { alpha: [[0, 1], [.8, 1], [1, 0]] }, render: { material: 'grit', lit: true } }
    ] },

  { id: 'debris-explosion', name: 'Debris explosion', tags: ['explosion', 'debris', 'collision', 'one-shot'], duration: 5, loop: false, colliders: ground,
    materials: [puff('rock', 9, 101), puff('smoke', 3, 102, { texture: { octaves: 5 } }), soft('flash')],
    emitters: [
      { id: 'chunks', name: 'Heavy chunks', max: 28, duration: .1, loop: false, shape: { type: 'sphere', radius: .3 }, transform: at(0, .4, 0), spawn: { rate: 0, bursts: [{ time: .03, count: 28 }] },
        init: { lifetime: [3, 4.5], speed: [4, 10], size: [.2, .5], rotation: [-3, 3], spin: [-9, 9], color: [.28, .25, .22] }, forces: [fall],
        collision: { enabled: true, restitution: .3, friction: .45, radius: .1 }, over: { alpha: [[0, 1], [.85, 1], [1, 0]], size: [[0, 1], [.85, 1], [1, 0]] },
        links: [{ on: 'collide', emitter: 'puffs', count: 2 }], render: { mode: 'mesh', mesh: 'tetra', material: 'rock', lit: true } },
      { id: 'shards', name: 'Shards', max: 140, duration: .1, loop: false, shape: { type: 'cone', radius: .2, angle: 1.1 }, spawn: { rate: 0, bursts: [{ time: .03, count: 140 }] },
        init: { lifetime: [1.2, 2.6], speed: [6, 15], size: [.05, .12], spin: [-20, 20], color: [.36, .32, .27] }, forces: [fall, drag(.2)],
        collision: { enabled: true, restitution: .35, friction: .3, radius: .02 }, over: { alpha: [[0, 1], [.9, 1], [1, 0]] }, render: { mode: 'mesh', mesh: 'cube', material: 'rock', lit: true } },
      { id: 'flash', name: 'Blast flash', max: 3, duration: .1, loop: false, transform: at(0, .5, 0), shape: { type: 'point' }, spawn: { rate: 0, bursts: [{ time: 0, count: 3 }] },
        init: { lifetime: [.08, .16], speed: [0, 0], size: [2.6, 3.6], color: [1, .35, .06] }, render: { material: 'flash', blend: 'additive', emissive: 8 } },
      { id: 'pall', name: 'Grey pall', max: 60, duration: .5, loop: false, delay: .04, transform: at(0, .3, 0), shape: { type: 'cone', radius: .6, angle: 1.35 }, spawn: { rate: 30, bursts: [{ time: 0, count: 40 }] },
        init: { lifetime: [2.5, 4.5], speed: [1.5, 4], size: [.7, 1.2], rotation: [-3, 3], spin: [-.5, .5], color: [.085, .08, .075], alpha: .6 },
        forces: [drag(1.8), lift(.4), turb(.4, .5)], over: { size: [[0, .4], [.2, 1.6], [1, 2.8]], alpha: pop }, render: { material: 'smoke', soft: .5, sort: true, lit: true } },
      { id: 'puffs', name: 'Landing puffs', max: 400, duration: 5, loop: false, shape: { type: 'cone', radius: .05, angle: 1.2 }, spawn: { rate: 0 },
        init: { lifetime: [.5, 1], speed: [.3, .9], size: [.08, .16], color: [.42, .36, .28], alpha: .4 }, forces: [drag(2.5)], over: { size: [[0, .5], [1, 2.4]], alpha: pop },
        render: { material: 'smoke', soft: .15, lit: true } }
    ] },

  { id: 'fireball', name: 'Volumetric fireball', tags: ['explosion', 'fire', 'volume', 'one-shot'], duration: 4, loop: false, colliders: ground,
    materials: [book('fire', 8, 8, { type: 'smoke', scale: 4, seed: 111, octaves: 5 }), puff('soot', 3, 112, { distortion: { strength: .08, scale: 3 } }), band('streak')],
    volumes: [volume('blast', 'explosion', [0, 1.6, 0], [4, 4, 4], 'high')],
    emitters: [
      { id: 'burst', name: 'Burning shell', max: 90, duration: .35, loop: false, transform: at(0, 1.2, 0), shape: { type: 'sphere', radius: .35 }, spawn: { rate: 60, bursts: [{ time: 0, count: 60 }] },
        init: { lifetime: [.5, 1.1], speed: [2.5, 6], size: [.6, 1.1], rotation: [-3, 3], spin: [-1, 1] }, forces: [drag(3), lift(2.2), turb(1.5, .8)],
        over: { size: [[0, .3], [.2, 1.3], [1, 1.9]], alpha: [[0, 1], [.5, .9], [1, 0]], color: [[0, 2.2, 1, .2], [.25, 1.3, .32, .03], [.65, .5, .06, .005], [1, .04, .025, .02]] },
        render: { material: 'fire', blend: 'premultiplied', emissive: 3, soft: .5, sort: true } },
      { id: 'cap', name: 'Rising soot cap', max: 60, duration: 1, loop: false, delay: .35, transform: at(0, 1.8, 0), shape: { type: 'sphere', radius: .9 }, spawn: { rate: 55 },
        init: { lifetime: [1.6, 2.6], speed: [.4, 1], size: [.8, 1.3], rotation: [-3, 3], color: [.07, .06, .055], alpha: .8 },
        forces: [lift(1.3), swirl(2.4, 2.5, [0, 2.8, 0], [0, 0, 1]), drag(1)], over: { size: [[0, .7], [1, 2.4]], alpha: fade },
        render: { material: 'soot', soft: .7, sort: true, lit: true } },
      { id: 'streaks', name: 'Fire streaks', max: 36, duration: .1, loop: false, transform: at(0, 1.2, 0), shape: { type: 'sphere', radius: .1 }, spawn: { rate: 0, bursts: [{ time: .02, count: 36 }] },
        init: { lifetime: [.6, 1.4], speed: [7, 14], size: [.07, .12], color: [1, .3, .04] }, forces: [lift(-5), drag(1.8)], collision: { enabled: true, restitution: .3, radius: .03 }, over: { size: [[0, 1], [1, 0]] },
        render: { mode: 'trail', material: 'streak', blend: 'additive', emissive: 11, trailLength: 14 } }
    ] },

  { id: 'clouds', name: 'Drifting clouds', tags: ['sky', 'volume', 'environment', 'weather'], duration: 60,
    materials: [puff('vapour', 2, 121, { texture: { octaves: 6, size: 256 }, uv: { scroll: [.002, 0] } })],
    volumes: [volume('bank', 'cloud', [0, 40, 0], [60, 14, 40], 'medium', { color: [.62, .66, .74], coverage: .72, softness: .6, scale: 11, extinction: .2, fade: .3 })],
    emitters: [
      { id: 'puffs', name: 'Cloud puffs', max: 90, duration: 60, transform: at(-12, 39, 0), shape: { type: 'box', extent: [30, 2, 18], direction: [1, 0, 0], angle: .05 },
        spawn: { rate: 1, bursts: [{ time: 0, count: 28 }] }, init: { lifetime: [45, 60], speed: [.6, 1], size: [16, 26], rotation: [-3, 3], spin: [-.01, .01], color: [.6, .64, .72], alpha: .2 },
        over: { size: [[0, .7], [.5, 1.1], [1, .9]], alpha: [[0, 0], [.15, 1], [.85, 1], [1, 0]] }, render: { material: 'vapour', soft: 5, sort: true, lit: true } },
      { id: 'wisps', name: 'High wisps', max: 40, duration: 60, transform: at(-35, 52, 0), shape: { type: 'box', extent: [35, 1, 30], direction: [1, 0, .2], angle: .02 },
        spawn: { rate: .8 }, init: { lifetime: [35, 48], speed: [1.6, 2.4], size: [5, 9], color: [.85, .9, 1], alpha: .22 }, forces: [wind(2, 0, .4), turb(.12, .05)],
        over: { alpha: [[0, 0], [.4, 1], [1, 0]] }, render: { material: 'vapour', soft: 3, stretch: 1.5 } }
    ] },

  { id: 'ground-fog', name: 'Ground fog', tags: ['fog', 'volume', 'environment', 'ambient'], duration: 20,
    materials: [puff('mist', 1, 131, { distortion: { strength: .1, scale: 1.5, speed: .1 } })],
    volumes: [volume('layer', 'fog', [0, .5, 0], [14, 1.4, 14], 'low', { color: [.38, .44, .5], extinction: 1.1, patchiness: 1, scale: 3, falloff: 2.4, fade: .35 })],
    emitters: [
      { id: 'sheet', name: 'Creeping sheet', max: 130, duration: 20, transform: at(0, .35, 0), shape: { type: 'box', extent: [6, .15, 6], direction: [1, 0, .4], angle: .3 },
        spawn: { rate: 7 }, init: { lifetime: [12, 18], speed: [.08, .22], size: [2.6, 4.2], rotation: [-3.14, 3.14], spin: [-.05, .05], color: [.42, .48, .54], alpha: .1 },
        forces: [wind(.14, 0, .05), noise(.1, .2)], over: { size: [[0, .9], [1, 1.3]], alpha: [[0, 0], [.3, 1], [.7, 1], [1, 0]] }, render: { material: 'mist', soft: 1.2, sort: true, lit: true } },
      { id: 'curls', name: 'Rising curls', max: 24, duration: 20, transform: at(0, .5, 0), shape: { type: 'box', extent: [5, .1, 5], angle: .6 }, spawn: { rate: 3 },
        init: { lifetime: [5, 8], speed: [.05, .15], size: [.5, .9], spin: [-.3, .3], color: [.42, .48, .54], alpha: .1 }, forces: [lift(.06), turb(.2, .7), drag(.9)], over: { size: [[0, .5], [1, 2]], alpha: fade },
        render: { material: 'mist', soft: .6, lit: true } }
    ] },

  { id: 'energy-beam', name: 'Energy beam', tags: ['energy', 'beam', 'sci-fi', 'weapon'], duration: 2,
    materials: [band('core'), puff('plasma', 10, 141, { distortion: { strength: .3, scale: 6, speed: 4 } }), streak('spark')],
    emitters: [
      { id: 'core', name: 'Beam core', max: 10, duration: 2, transform: at(0, 1, 0), space: 'local', shape: { type: 'mesh', points: [-.03, -.02, 7.8, .03, -.02, 7.8, 0, .04, 7.8] }, spawn: { rate: 90 },
        init: { lifetime: [.05, .08], speed: [0, 0], size: [.13, .16], color: [.03, 1, .6] }, over: { alpha: [[0, 1], [1, 1]] },
        render: { mode: 'beam', material: 'core', blend: 'additive', emissive: 14 } },
      { id: 'sheath', name: 'Plasma sheath', max: 70, duration: 2, transform: at(0, 1, 0), space: 'local', shape: { type: 'cone', radius: .1, angle: .01, direction: [0, 0, 1] }, spawn: { rate: 120 },
        init: { lifetime: [.35, .5], speed: [14, 18], size: [.28, .42], spin: [-6, 6], color: [.005, .3, .4], alpha: .16 }, forces: [swirl(3, .5, [0, 0, 0], [0, 0, 1])],
        over: { size: [[0, .5], [1, 1.2]], alpha: fade }, render: { material: 'plasma', blend: 'additive', emissive: 5, stretch: 1.2 } },
      { id: 'charge', name: 'Muzzle intake', max: 40, duration: 2, transform: at(0, 1, 0), space: 'local', shape: { type: 'sphere', radius: .6 }, spawn: { rate: 70 },
        init: { lifetime: [.35, .5], speed: [0, .1], size: [.05, .08], color: [.15, 1, .7] }, forces: [pull(16, 1.5)], over: { alpha: [[0, 0], [1, 1]] },
        render: { material: 'spark', blend: 'additive', emissive: 6, stretch: 1.5 } },
      { id: 'contact', name: 'Contact sparks', max: 60, duration: 2, transform: at(0, 1, 7.8), space: 'local', shape: { type: 'cone', radius: .05, angle: 1.2, direction: [0, 0, -1] }, spawn: { rate: 100 },
        init: { lifetime: [.2, .55], speed: [2, 6], size: [.05, .08], color: [.15, 1, .7] }, forces: [fall], over: { alpha: pop },
        render: { material: 'spark', blend: 'additive', emissive: 8, stretch: 1.8 } }
    ] },

  // The head stays at the origin: move the host object to make the world-space wake string out (rate over distance).
  { id: 'projectile-trail', name: 'Projectile trail', tags: ['projectile', 'trail', 'weapon', 'magic'], duration: 1.5,
    materials: [soft('head'), band('streamer'), puff('wake', 7, 151)],
    emitters: [
      { id: 'head', name: 'Projectile head', max: 10, duration: 1.5, space: 'local', shape: { type: 'point' }, spawn: { rate: 40 },
        init: { lifetime: [.12, .2], speed: [0, 0], size: [.4, .52], color: [1, .06, .3], alpha: .6 }, over: { size: [[0, 1], [1, .6]] }, render: { material: 'head', blend: 'additive', emissive: 5 } },
      { id: 'streamers', name: 'Spiral streamers', max: 24, duration: 1.5, space: 'local', shape: { type: 'cone', radius: .12, angle: .15, direction: [0, 0, -1] }, spawn: { rate: 30 },
        init: { lifetime: [.4, .7], speed: [5, 7], size: [.07, .11], color: [1, .12, .45] }, forces: [swirl(30, .8, [0, 0, 0], [0, 0, 1]), pull(26, 9, [0, 0, -3]), wind(0, 0, -5)], over: { size: [[0, 1], [1, 0]] },
        render: { mode: 'trail', material: 'streamer', blend: 'additive', emissive: 5, trailLength: 20 } },
      { id: 'wake', name: 'Wake', max: 300, duration: 1.5, shape: { type: 'cone', radius: .05, angle: .12, direction: [0, 0, -1] }, spawn: { rate: 60, perMetre: 10 },
        init: { lifetime: [.7, 1.2], speed: [.8, 2], size: [.12, .2], rotation: [-3, 3], spin: [-1.5, 1.5], alpha: .6 }, forces: [drag(1.5), turb(.4, 1.4)],
        over: { size: [[0, .6], [1, 2.2]], alpha: pop, color: [[0, 1, .4, .7], [.4, .5, .12, .5], [1, .1, .05, .18]] }, render: { material: 'wake', blend: 'premultiplied', emissive: 1.5, soft: .2 } }
    ] },

  { id: 'portal', name: 'Portal', tags: ['magic', 'portal', 'loop', 'energy'], duration: 6,
    materials: [streak('rim'), band('tail'), puff('swirl', 5, 161, { distortion: { strength: .2, scale: 2, speed: 1.2 } })],
    emitters: [
      { id: 'rim', name: 'Burning rim', max: 420, duration: 6, shape: { type: 'surface', points: ring(1.2, .1, 1.4), direction: [0, 0, 1] }, spawn: { rate: 260 },
        init: { lifetime: [.7, 1.5], speed: [.05, .3], size: [.06, .11] }, forces: [swirl(7, 2.6, [0, 1.4, 0], [0, 0, 1]), pull(3, 3, [0, 1.4, 0]), noise(1, 2), drag(2.5)],
        over: { color: [[0, 1.4, .5, .06], [.5, 1, .2, .01], [1, .5, .04, .06]], alpha: pop }, render: { material: 'rim', blend: 'additive', emissive: 8, stretch: 1.6 } },
      { id: 'depths', name: 'Inner spiral', max: 300, duration: 6, transform: at(0, 1.4, -.02), shape: { type: 'mesh', points: ring(.25, .85, 0, 16), direction: [0, 0, -1] }, spawn: { rate: 110 },
        init: { lifetime: [1.8, 2.6], speed: [.1, .25], size: [.5, .8], rotation: [-3, 3], spin: [1, 2], color: [.1, .08, .36], alpha: .16 },
        forces: [swirl(6, 2, [0, 1.4, 0], [0, 0, 1]), pull(4, 2.5, [0, 1.4, -.4]), drag(2.5)], over: { size: [[0, 1], [1, .15]], alpha: fade, color: [[0, .4, 1, 1], [1, 3, .6, 1.6]] },
        render: { material: 'swirl', blend: 'additive', emissive: 3, sort: true } },
      { id: 'escape', name: 'Escaping motes', max: 40, duration: 6, transform: at(0, 1.4, .05), shape: { type: 'cone', radius: .8, angle: .35, direction: [0, 0, 1] },
        spawn: { rate: 8, bursts: [{ time: 2, count: 8 }] }, init: { lifetime: [1.4, 2.8], speed: [.4, 1.1], size: [.025, .045], color: [1, .35, .08] }, forces: [wind(0, .1, .5), turb(.5, 1)],
        over: { alpha: fade }, render: { mode: 'trail', material: 'tail', blend: 'additive', emissive: 5, trailLength: 10 } }
    ] },

  { id: 'ghost', name: 'Ghostly apparition', tags: ['ghost', 'spirit', 'character', 'loop'], duration: 7,
    materials: [puff('ecto', 6, 171, { dissolve: { edge: .25, scale: 3, color: [.2, .5, .45] }, over: { dissolve: [[0, .45], [.4, .1], [1, .7]] } }), band('tatter'), soft('eye')],
    emitters: [
      { id: 'body', name: 'Ectoplasm figure', max: 420, duration: 7, space: 'local', shape: { type: 'mesh', points: GHOST }, spawn: { rate: 130 },
        init: { lifetime: [2, 3.2], speed: [.01, .06], size: [.16, .26], rotation: [-3, 3], spin: [-.3, .3], color: [.18, .62, .5], alpha: .16 }, forces: [noise(.15, 1.1), lift(-.04), drag(.8)],
        over: { size: [[0, .7], [1, 1.4]], alpha: [[0, 0], [.4, 1], [.55, .5], [.7, .9], [1, 0]] }, render: { material: 'ecto', blend: 'premultiplied', emissive: 1.2, soft: .3, sort: true } },
      { id: 'tatters', name: 'Trailing tatters', max: 50, duration: 7, transform: at(0, .5, 0), shape: { type: 'cone', radius: .32, angle: .3, direction: [0, -1, 0] }, spawn: { rate: 14 },
        init: { lifetime: [2, 3.5], speed: [.1, .3], size: [.05, .1], color: [.3, .6, .6], alpha: .3 }, forces: [wind(0, -.12, -.3), turb(.3, .8)], over: { size: [[0, 1], [1, .1]], alpha: fade },
        render: { mode: 'trail', material: 'tatter', blend: 'additive', emissive: .8, trailLength: 32 } },
      { id: 'eyes', name: 'Eyes', max: 24, duration: 7, space: 'local', transform: at(0, 1.7, .2), shape: { type: 'surface', points: [-.1, 0, 0, -.06, 0, 0, -.08, .03, 0, .06, 0, 0, .1, 0, 0, .08, .03, 0], direction: [0, 0, 1] },
        spawn: { rate: 24 }, init: { lifetime: [.4, .9], speed: [0, .01], size: [.05, .07], color: [.6, 1, .85], alpha: .9 }, over: { alpha: [[0, 0], [.5, 1], [1, 0]] },
        render: { material: 'eye', blend: 'additive', emissive: 6 } }
    ] },

  { id: 'cold-mist', name: 'Cold mist', tags: ['cold', 'ice', 'fog', 'ambient'], duration: 6, colliders: ground,
    materials: [puff('vapour', 4, 181, { texture: { gain: .4 } }), spark('frost')],
    emitters: [
      { id: 'spill', name: 'Falling vapour', max: 170, duration: 6, transform: at(0, 1, 0), shape: { type: 'box', extent: [.5, .03, .2], direction: [0, -1, .5], angle: .4 }, spawn: { rate: 42 },
        init: { lifetime: [2.4, 3.8], speed: [.15, .4], size: [.14, .24], rotation: [-3, 3], spin: [-.5, .5], color: [.3, .58, .95], alpha: .24 }, forces: [lift(-.55), drag(.7), turb(.2, 1.2)],
        collision: { enabled: true, restitution: 0, friction: .05, radius: .08 }, over: { size: [[0, .5], [.5, 2], [1, 3.4]], alpha: fade }, render: { material: 'vapour', soft: .35, sort: true, lit: true } },
      { id: 'frost', name: 'Frost glints', max: 60, duration: 6, transform: at(0, .8, .1), shape: { type: 'box', extent: [.6, .3, .3], direction: [0, -1, 0], angle: .5 }, spawn: { rate: 22 },
        init: { lifetime: [1.2, 2.5], speed: [.05, .15], size: [.04, .07], spin: [-1, 1], color: [.4, .75, 1] }, forces: [lift(-.12), noise(.15, 2)],
        over: { alpha: [[0, 0], [.2, 1], [.35, .1], [.5, 1], [.7, .2], [.85, .9], [1, 0]] }, render: { material: 'frost', blend: 'additive', emissive: 8 } }
    ] },

  { id: 'dissolving-creature', name: 'Dissolving creature', tags: ['dissolve', 'character', 'ash', 'one-shot'], duration: 6, loop: false,
    materials: [puff('skin', 14, 191, { dissolve: { edge: .12, scale: 9, color: [8, 2.4, .4] }, over: { dissolve: [[0, 0], [.6, 0], [1, 1]] } }), book('ash', 4, 1, { type: 'smoke', scale: 10, seed: 192 }, { mode: 'random' }), streak('edge')],
    emitters: [
      { id: 'body', name: 'Creature body', max: 1300, duration: .05, loop: false, shape: { type: 'mesh', points: CREATURE }, spawn: { rate: 0, bursts: [{ time: 0, count: 1300 }] },
        init: { lifetime: [.8, 4], speed: [0, 0], size: [.12, .18], rotation: [-3, 3], color: [.1, .06, .075] },
        over: { size: [[0, 1], [.85, 1], [1, .3]], alpha: [[0, 1], [.9, 1], [1, 0]], color: [[0, 1, 1, 1], [.8, 1, 1, 1], [.92, 9, 3, .6], [1, 2, .5, .1]] },
        links: [{ on: 'death', emitter: 'ash', count: 1 }], render: { material: 'skin', lit: true, sort: true, emissive: .4 } },
      { id: 'ash', name: 'Ash flakes', max: 1300, duration: 6, loop: false, shape: { type: 'point' }, spawn: { rate: 0 },
        init: { lifetime: [1.2, 2], speed: [.05, .25], size: [.04, .08], rotation: [-3, 3], spin: [-5, 5], color: [.2, .17, .16], alpha: .9 },
        forces: [wind(.7, .6, 0), turb(1.3, .9)], over: { size: [[0, 1], [1, .2]], alpha: [[0, 1], [.6, .8], [1, 0]] }, render: { material: 'ash', sort: true } },
      { id: 'edge', name: 'Burning edge', max: 260, duration: 3.6, loop: false, delay: .5, shape: { type: 'mesh', points: CREATURE }, spawn: { rate: 170 },
        init: { lifetime: [.5, 1.4], speed: [.1, .5], size: [.03, .05], color: [1, .25, .03] }, forces: [lift(.5), wind(.4, 0, 0), turb(.8, 1.7)], over: { alpha: pop },
        render: { material: 'edge', blend: 'additive', emissive: 9 } }
    ] },

  // Telegraph, slash, impact, aftermath: four beats sequenced with delays.
  { id: 'combat-combo', name: 'Combined combat effect', tags: ['combat', 'impact', 'magic', 'one-shot'], duration: 3.2, loop: false, colliders: ground,
    materials: [streak('blade'), band('arc'), book('burst', 4, 4, { type: 'ring', seed: 201 }), puff('dust', 6, 202)],
    volumes: [volume('aftermath', 'fire', [0, .7, 1.2], [1.4, 1.4, 1.4], 'low', { delay: .85, duration: 1.6, emission: 4, fuel: 3 })],
    emitters: [
      { id: 'windup', name: 'Wind-up gather', max: 80, duration: .45, loop: false, transform: at(0, 1.1, 0), shape: { type: 'sphere', radius: 1.1 }, spawn: { rate: 160 },
        init: { lifetime: [.3, .45], speed: [0, .2], size: [.06, .1], color: [.08, .3, 1] }, forces: [pull(20, 2, [0, 1.1, 0]), swirl(5, 1.5, [0, 1.1, 0])], over: { alpha: [[0, 0], [1, 1]] },
        render: { mode: 'trail', material: 'arc', blend: 'additive', emissive: 6, trailLength: 10 } },
      { id: 'slash', name: 'Slash arc', max: 60, duration: .22, loop: false, delay: .5, transform: at(-1.4, 1.6, 0), shape: { type: 'point', angle: 0, direction: [.1, -.15, 1] }, spawn: { rate: 240 },
        init: { lifetime: [.28, .28], speed: [14, 14], size: [.6, .6], color: [.12, .4, 1] }, forces: [pull(210, 4.2, [0, 1.2, 0])], over: { size: [[0, .1], [.6, 1], [1, .3]], alpha: [[0, .5], [.6, 1], [1, 0]] },
        render: { mode: 'ribbon', material: 'arc', blend: 'additive', emissive: 9, trailLength: 24 } },
      { id: 'hit', name: 'Impact flash', max: 6, duration: .08, loop: false, delay: .74, transform: at(0, 1.1, 1.2), shape: { type: 'point' }, spawn: { rate: 0, bursts: [{ time: 0, count: 6 }] },
        init: { lifetime: [.12, .22], speed: [0, .3], size: [.9, 1.5], rotation: [-3, 3], color: [1, .3, .04], alpha: .35 }, over: { size: [[0, .4], [.3, 1], [1, 1.2]], alpha: pop },
        links: [{ on: 'birth', emitter: 'sparks', count: 20 }, { on: 'death', emitter: 'dust', count: 4 }], render: { material: 'burst', blend: 'additive', emissive: 6 } },
      { id: 'sparks', name: 'Hit sparks', max: 120, duration: 3, loop: false, shape: { type: 'cone', radius: .05, angle: 1, direction: [0, .4, 1] }, spawn: { rate: 0 },
        init: { lifetime: [.35, .9], speed: [4, 11], size: [.04, .07] }, forces: [fall, drag(.8)], collision: { enabled: true, restitution: .5, radius: .01 },
        over: { color: [[0, 1.4, .9, .4], [.3, 1.4, .4, .05], [1, .6, .05, .005]] }, render: { material: 'blade', blend: 'additive', emissive: 10, stretch: 2 } },
      { id: 'dust', name: 'Kick-up dust', max: 24, duration: 3, loop: false, shape: { type: 'cone', radius: .3, angle: 1.3 }, spawn: { rate: 0 },
        init: { lifetime: [.9, 1.8], speed: [.5, 1.6], size: [.25, .4], rotation: [-3, 3], color: [.26, .2, .15], alpha: .35 }, forces: [drag(2.2), lift(-2.4)],
        over: { size: [[0, .5], [1, 2.8]], alpha: fade }, render: { material: 'dust', soft: .3, sort: true, lit: true } }
    ] },

  // Bubble motion after EffectCraft (MIT, licenses/effectcraft-MIT.txt): rise at .6 to 1.4 of the base speed, radii at .5 to 1.5, sideways wobble.
  { id: 'bubbles', name: 'Rising bubbles', tags: ['water', 'bubbles', 'ambient', 'loop'], duration: 6,
    materials: [bubble('film'), soft('glint')],
    emitters: [
      { id: 'bubbles', name: 'Bubbles', max: 110, duration: 6, shape: { type: 'box', extent: [1, .05, 1], angle: .05 }, spawn: { rate: 22 },
        init: { lifetime: [3, 4.8], speed: [.36, .84], size: [.07, .21], color: [.62, .88, 1], alpha: .85 }, forces: [turb(.5, 1.3), lift(.06)],
        over: { size: [[0, .3], [.15, 1], [.95, 1.1], [1, 1.35]], alpha: [[0, 0], [.1, 1], [.95, 1], [1, 0]] }, links: [{ on: 'death', emitter: 'pop', count: 3 }],
        render: { material: 'film', sort: true, emissive: .6 } },
      { id: 'pop', name: 'Pop', max: 40, duration: 6, shape: { type: 'sphere', radius: .03 }, spawn: { rate: 0 },
        init: { lifetime: [.15, .3], speed: [.3, .7], size: [.02, .035], color: [.75, .93, 1] }, forces: [lift(-2)], render: { material: 'glint', blend: 'additive', emissive: 1 } }
    ] },

  // Star motion after EffectCraft's star burst: depth cycles towards the viewer, fading in fast and out late.
  { id: 'star-warp', name: 'Star warp', tags: ['space', 'stars', 'speed', 'loop'], duration: 4,
    materials: [streak('star'), puff('haze', 3, 171)],
    emitters: [
      { id: 'stars', name: 'Passing stars', max: 420, duration: 4, transform: at(0, 1.2, -9), shape: { type: 'box', extent: [4, 3, .5], direction: [0, 0, 1], angle: .01 },
        spawn: { rate: 170 }, init: { lifetime: [1.4, 2.2], speed: [5, 8], size: [.03, .07], color: [.75, .86, 1] },
        over: { size: [[0, .3], [1, 1.3]], alpha: [[0, 0], [.12, 1], [.84, 1], [1, 0]] }, render: { material: 'star', blend: 'additive', emissive: 5, stretch: 1.6 } },
      { id: 'dust', name: 'Nebula dust', max: 30, duration: 4, transform: at(0, 1.2, -8), shape: { type: 'box', extent: [3, 2, .5], direction: [0, 0, 1], angle: .1 },
        spawn: { rate: 5 }, init: { lifetime: [3, 5], speed: [.4, .8], size: [1.2, 2.2], color: [.16, .1, .5], alpha: .16 }, over: { alpha: fade }, render: { material: 'haze', blend: 'additive', emissive: .8 } }
    ] },

  { id: 'fireworks', name: 'Fireworks', tags: ['celebration', 'explosion', 'sparks', 'loop'], duration: 4,
    materials: [streak('shell'), soft('burst')],
    emitters: [
      { id: 'rocket', name: 'Rockets', max: 6, duration: 4, shape: { type: 'cone', radius: .5, angle: .14 }, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }, { time: 1.3, count: 1 }, { time: 2.6, count: 1 }] },
        init: { lifetime: [.95, 1.1], speed: [6.5, 7.5], size: [.07, .09], color: [1, .75, .35] }, forces: [lift(-4)], over: { alpha: [[0, 1], [1, .7]] },
        links: [{ on: 'death', emitter: 'gold', count: 90 }, { on: 'death', emitter: 'blue', count: 60 }, { on: 'death', emitter: 'flash', count: 1 }], render: { material: 'shell', blend: 'additive', emissive: 8, stretch: 2 } },
      { id: 'gold', name: 'Gold stars', max: 560, duration: 4, shape: { type: 'sphere', radius: .05 }, spawn: { rate: 0 }, init: { lifetime: [1.1, 1.7], speed: [2.6, 3.4], size: [.045, .07] },
        forces: [lift(-1.6), drag(1.3)], over: { size: [[0, 1], [1, .3]], alpha: [[0, 1], [.6, .9], [1, 0]], color: [[0, 1, .8, .4], [.5, 1, .45, .08], [1, .8, .12, .03]] }, render: { material: 'shell', blend: 'additive', emissive: 7, stretch: 1.4 } },
      { id: 'blue', name: 'Blue inner stars', max: 380, duration: 4, shape: { type: 'sphere', radius: .04 }, spawn: { rate: 0 }, init: { lifetime: [.8, 1.2], speed: [1.2, 1.8], size: [.05, .08], color: [.15, .45, 1] },
        forces: [lift(-1.2), drag(1)], over: { size: [[0, 1], [1, .4]], alpha: pop }, render: { material: 'shell', blend: 'additive', emissive: 6, stretch: .8 } },
      { id: 'flash', name: 'Flash', max: 6, duration: 4, shape: { type: 'point' }, spawn: { rate: 0 }, init: { lifetime: [.12, .18], speed: [0, 0], size: [1.6, 2], color: [1, .85, .6] }, over: { size: [[0, 1], [1, .3]] }, render: { material: 'burst', blend: 'additive', emissive: 3 } }
    ] },

  { id: 'confetti', name: 'Confetti burst', tags: ['celebration', 'party', 'paper', 'one-shot'], duration: 5, loop: false, colliders: ground,
    materials: [paper('paper')],
    emitters: [[-.5, [1, .16, .3], 'red', .28], [-.17, [1, .75, .08], 'yellow', .32], [.17, [.1, .7, 1], 'blue', .3], [.5, [.3, .9, .35], 'green', .34]].map(([x, color, id, angle]) => (
      { id, name: `${id[0].toUpperCase()}${id.slice(1)} paper`, max: 60, duration: .3, loop: false, transform: at(x * .4, .1, 0), shape: { type: 'cone', radius: .08, angle, direction: [x * .5, 1, 0] },
        spawn: { rate: 0, bursts: [{ time: 0, count: 60 }] }, init: { lifetime: [3.6, 4.7], speed: [4.5, 8], size: [.05, .085], rotation: [-3, 3], spin: [-9, 9], color },
        forces: [lift(-3), drag(1.5), turb(1.6, 1.2)], over: { alpha: [[0, 1], [.85, 1], [1, 0]] }, collision: { enabled: true, response: 'stick', radius: .01 }, render: { mode: 'mesh', mesh: 'quad', material: 'paper' } })) },

  { id: 'fireflies', name: 'Fireflies', tags: ['nature', 'night', 'glow', 'ambient'], duration: 8,
    materials: [soft('fly')],
    emitters: [
      { id: 'flies', name: 'Fireflies', max: 40, duration: 8, transform: at(0, .8, 0), shape: { type: 'box', extent: [2, .7, 2], angle: 3.1 }, spawn: { rate: 7 },
        init: { lifetime: [3.5, 5.5], speed: [.05, .2], size: [.06, .1], color: [.7, 1, .16] }, forces: [noise(.6, .7), drag(.6)],
        over: { size: [[0, .7], [1, .7]], alpha: [[0, 0], [.12, 1], [.28, .1], [.45, 1], [.6, .1], [.8, 1], [1, 0]] }, render: { material: 'fly', blend: 'additive', emissive: 5 } }
    ] },

  { id: 'falling-leaves', name: 'Falling autumn leaves', tags: ['nature', 'leaves', 'autumn', 'environment'], duration: 10, colliders: ground,
    materials: [paper('leaf')],
    emitters: [
      { id: 'amber', name: 'Amber leaves', max: 60, duration: 10, transform: at(0, 3.4, 0), shape: { type: 'box', extent: [2.4, .2, 2.4], direction: [.2, -1, 0], angle: .4 }, spawn: { rate: 8 },
        init: { lifetime: [5.5, 7], speed: [.2, .5], size: [.09, .14], rotation: [-3, 3], spin: [-2.5, 2.5], color: [.85, .33, .05] }, forces: [lift(-.9), drag(1.1), turb(1.1, .6), wind(.25, 0, .05)],
        over: { alpha: [[0, 0], [.05, 1], [.9, 1], [1, 0]] }, collision: { enabled: true, response: 'stick', radius: .015 }, render: { mode: 'mesh', mesh: 'quad', material: 'leaf', lit: true } },
      { id: 'russet', name: 'Russet leaves', max: 45, duration: 10, transform: at(0, 3.6, 0), shape: { type: 'box', extent: [2.6, .3, 2.6], direction: [.1, -1, .1], angle: .5 }, spawn: { rate: 5.5 },
        init: { lifetime: [6, 7.5], speed: [.15, .4], size: [.07, .11], rotation: [-3, 3], spin: [-3.5, 3.5], color: [.5, .09, .03] }, forces: [lift(-.8), drag(1.2), turb(1.3, .8), wind(.3, 0, 0)],
        over: { alpha: [[0, 0], [.06, 1], [.92, 1], [1, 0]] }, collision: { enabled: true, response: 'stick', radius: .015 }, render: { mode: 'mesh', mesh: 'quad', material: 'leaf', lit: true } }
    ] },

  { id: 'tornado', name: 'Tornado', tags: ['weather', 'wind', 'dust', 'environment'], duration: 6,
    materials: [puff('funnel', 4, 181, { texture: { gain: .6 } }), puff('skirt', 3, 182), puff('debris', 11, 183)],
    emitters: [
      { id: 'funnel', name: 'Funnel', max: 420, duration: 6, shape: { type: 'surface', points: FUNNEL, angle: .1 }, spawn: { rate: 380 },
        init: { lifetime: [.7, 1.1], speed: [.2, .5], size: [.26, .42], rotation: [-3, 3], spin: [-1, 1], color: [.36, .32, .28], alpha: .42 }, forces: [swirl(2.6, 3), lift(.3)],
        over: { size: [[0, .7], [1, 1.3]], alpha: fade }, render: { material: 'funnel', soft: .2, sort: true, lit: true } },
      { id: 'skirt', name: 'Dust skirt', max: 110, duration: 6, transform: at(0, .1, 0), shape: { type: 'sphere', radius: .45 }, spawn: { rate: 60 },
        init: { lifetime: [1, 1.7], speed: [.3, .8], size: [.3, .5], rotation: [-3, 3], color: [.42, .33, .22], alpha: .4 }, forces: [swirl(4, 2), pull(3, 3), lift(.2), drag(1.4)], over: { size: [[0, .6], [1, 2]], alpha: fade }, render: { material: 'skirt', soft: .3, sort: true, lit: true } },
      { id: 'debris', name: 'Flying debris', max: 60, duration: 6, transform: at(0, .3, 0), shape: { type: 'sphere', radius: .5 }, spawn: { rate: 20 },
        init: { lifetime: [2, 2.8], speed: [.4, 1], size: [.04, .08], spin: [-8, 8], color: [.16, .12, .08] }, forces: [swirl(9, 3), pull(9, 5, [0, 1.2, 0]), lift(.8), drag(1.2)], over: { alpha: [[0, 0], [.1, 1], [.85, 1], [1, 0]] }, render: { material: 'debris', lit: true } }
    ] },

  { id: 'geyser', name: 'Geyser', tags: ['water', 'steam', 'environment', 'loop'], duration: 5, colliders: ground,
    materials: [streak('jet'), puff('steam', 3, 191), book('ring', 4, 2, { type: 'ring' })],
    emitters: [
      { id: 'jet', name: 'Water jet', max: 640, duration: 5, shape: { type: 'cone', radius: .07, angle: .1 }, spawn: { rate: 330 }, init: { lifetime: [1.5, 1.9], speed: [6, 7.6], size: [.07, .12], color: [.62, .84, 1], alpha: .75 }, forces: [fall],
        over: { size: [[0, .6], [1, 1.5]], alpha: [[0, 1], [.7, .8], [1, 0]] }, collision: { enabled: true, response: 'kill', radius: .02 }, links: [{ on: 'collide', emitter: 'rings', count: 1 }], render: { material: 'jet', stretch: 1.2, emissive: 1.2 } },
      { id: 'steam', name: 'Steam', max: 120, duration: 5, transform: at(0, .5, 0), shape: { type: 'cone', radius: .2, angle: .3 }, spawn: { rate: 38 },
        init: { lifetime: [1.8, 3], speed: [1.2, 2.2], size: [.35, .55], rotation: [-3, 3], spin: [-.4, .4], color: [.86, .92, .97], alpha: .26 }, forces: [lift(.5), drag(.6), turb(.7, .7)], over: { size: [[0, .5], [1, 3]], alpha: fade }, render: { material: 'steam', soft: .4, sort: true } },
      { id: 'rings', name: 'Landing rings', max: 260, duration: 5, shape: { type: 'point' }, spawn: { rate: 0 }, init: { lifetime: [.4, .6], speed: [0, 0], size: [.16, .26], color: [.75, .9, 1], alpha: .7 }, over: { size: [[0, .3], [1, 2]], alpha: pop }, render: { material: 'ring', soft: .02 } }
    ] },

  { id: 'torch', name: 'Torch flame', tags: ['fire', 'embers', 'dungeon', 'small'], duration: 4,
    materials: [book('tongue', 4, 4, { type: 'smoke', scale: 3, seed: 201, gain: .7 }, { cycles: 2 }), soft('heart'), streak('ember')],
    emitters: [
      { id: 'flame', name: 'Flame', max: 75, duration: 4, shape: { type: 'cone', radius: .06, angle: .12 }, spawn: { rate: 90 }, init: { lifetime: [.4, .8], speed: [.5, .95], size: [.14, .22], rotation: [-.4, .4], alpha: .42 },
        forces: [lift(1.4), turb(.9, 3), pull(2, .8, [0, .55, 0])], over: { size: [[0, .8], [.25, 1], [1, .15]], alpha: fade, color: [[0, 1, .55, .12], [.4, 1, .26, .03], [1, .5, .05, .01]] }, render: { material: 'tongue', blend: 'additive', emissive: 3, soft: .05, stretch: .6 } },
      { id: 'heart', name: 'Bright heart', max: 16, duration: 4, transform: at(0, .06, 0), shape: { type: 'sphere', radius: .03 }, spawn: { rate: 34 }, init: { lifetime: [.2, .4], speed: [.2, .4], size: [.12, .17], color: [1, .6, .18], alpha: .5 }, over: { size: [[0, 1], [1, .4]], alpha: fade }, render: { material: 'heart', blend: 'additive', emissive: 2.5 } },
      { id: 'sparks', name: 'Loose embers', max: 22, duration: 4, transform: at(0, .15, 0), shape: { type: 'cone', radius: .05, angle: .4 }, spawn: { rate: 10 }, init: { lifetime: [.9, 1.8], speed: [.5, 1.1], size: [.012, .022], color: [1, .35, .06] }, forces: [lift(.5), turb(1.8, 2)], over: { alpha: pop }, render: { material: 'ember', blend: 'additive', emissive: 9, stretch: .5 } }
    ] },

  { id: 'healing', name: 'Healing light', tags: ['magic', 'heal', 'buff', 'one-shot'], duration: 3, loop: false,
    materials: [band('ribbon'), soft('mote'), book('pulse', 4, 2, { type: 'ring' })],
    emitters: [
      { id: 'ribbons', name: 'Rising ribbons', max: 14, duration: 1.4, loop: false, shape: { type: 'sphere', radius: .5 }, spawn: { rate: 10 }, init: { lifetime: [1.1, 1.5], speed: [.1, .2], size: [.045, .07], color: [.2, 1, .45] },
        forces: [swirl(9, 2), pull(12, 4, [0, 1, 0]), lift(1.2), drag(2)], over: { size: [[0, .3], [.4, 1], [1, 0]], alpha: fade }, render: { mode: 'trail', material: 'ribbon', blend: 'additive', emissive: 4, trailLength: 26 } },
      { id: 'motes', name: 'Motes', max: 90, duration: 1.8, loop: false, transform: at(0, .2, 0), shape: { type: 'box', extent: [.5, .2, .5], angle: .1 }, spawn: { rate: 50 }, init: { lifetime: [.8, 1.2], speed: [.6, 1.4], size: [.03, .06], color: [.5, 1, .6] },
        forces: [lift(.6), noise(.6, 2)], over: { size: [[0, 0], [.2, 1], [1, .2]], alpha: fade }, render: { material: 'mote', blend: 'additive', emissive: 5 } },
      { id: 'pulse', name: 'Pulse', max: 3, duration: 1.2, loop: false, transform: at(0, 1, 0), shape: { type: 'point' }, spawn: { rate: 0, bursts: [{ time: 0, count: 1 }, { time: .6, count: 1 }, { time: 1.1, count: 1 }] }, init: { lifetime: [.7, .7], speed: [0, 0], size: [1.2, 1.2], color: [.3, 1, .5], alpha: .55 }, over: { size: [[0, .4], [1, 1.9]], alpha: pop }, render: { material: 'pulse', blend: 'additive', emissive: 2 } }
    ] },

  { id: 'poison-cloud', name: 'Poison cloud', tags: ['magic', 'poison', 'smoke', 'loop'], duration: 6,
    materials: [puff('gas', 3, 211, { texture: { octaves: 5 } }), bubble('blister')],
    emitters: [
      { id: 'gas', name: 'Gas', max: 130, duration: 6, transform: at(0, .3, 0), shape: { type: 'sphere', radius: .7 }, spawn: { rate: 30 }, init: { lifetime: [2.6, 4.2], speed: [.05, .25], size: [.5, .85], rotation: [-3, 3], spin: [-.3, .3], color: [.22, .55, .07], alpha: .3 },
        forces: [lift(.05), turb(.4, .5), drag(.4)], over: { size: [[0, .5], [1, 1.8]], alpha: fade, color: [[0, 1, 1, .6], [1, .6, .35, 1]] }, render: { material: 'gas', soft: .4, sort: true } },
      { id: 'blisters', name: 'Blisters', max: 34, duration: 6, transform: at(0, .1, 0), shape: { type: 'box', extent: [.7, .05, .7], angle: .2 }, spawn: { rate: 18 }, init: { lifetime: [.9, 1.8], speed: [.25, .6], size: [.05, .13], color: [.6, 1, .15], alpha: .9 },
        forces: [turb(.6, 2)], over: { size: [[0, .1], [.7, 1], [1, 1.4]], alpha: [[0, 0], [.2, 1], [.9, 1], [1, 0]] }, render: { material: 'blister', emissive: 1.5 } }
    ] },

  { id: 'lightning-strike', name: 'Lightning strike', tags: ['weather', 'electric', 'impact', 'one-shot'], duration: 1.6, loop: false,
    materials: [band('bolt'), soft('flash'), streak('spark'), puff('scorch', 4, 221)],
    emitters: [
      { id: 'bolt', name: 'Bolt', max: 48, duration: .16, loop: false, transform: at(0, 5, 0), shape: { type: 'point', angle: .05, direction: [0, -1, 0] }, spawn: { rate: 270 }, init: { lifetime: [.17, .17], speed: [30, 30], size: [.05, .05], color: [.7, .84, 1] }, over: { alpha: [[0, 1], [1, 1]] }, render: { mode: 'beam', material: 'bolt', blend: 'additive', emissive: 20 } },
      { id: 'glow', name: 'Bolt glow', max: 48, duration: .16, loop: false, seed: 101, transform: at(0, 5, 0), shape: { type: 'point', angle: .05, direction: [0, -1, 0] }, spawn: { rate: 270 }, init: { lifetime: [.17, .17], speed: [30, 30], size: [.2, .2], color: [.12, .25, 1], alpha: .7 }, over: { alpha: [[0, 1], [1, 1]] }, render: { mode: 'beam', material: 'bolt', blend: 'additive', emissive: 3 } },
      { id: 'flash', name: 'Ground flash', max: 2, duration: .3, loop: false, delay: .12, transform: at(0, .15, 0), shape: { type: 'point' }, spawn: { rate: 0, bursts: [{ time: 0, count: 2 }] }, init: { lifetime: [.16, .26], speed: [0, 0], size: [1.8, 2.4], color: [.55, .72, 1] }, over: { size: [[0, 1], [1, .3]] }, render: { material: 'flash', blend: 'additive', emissive: 5 } },
      { id: 'sparks', name: 'Ground sparks', max: 80, duration: .3, loop: false, delay: .13, shape: { type: 'cone', radius: .05, angle: 1.2 }, spawn: { rate: 0, bursts: [{ time: 0, count: 80 }] }, init: { lifetime: [.3, .8], speed: [2, 6], size: [.025, .045], color: [.7, .85, 1] }, forces: [fall], over: { alpha: pop }, render: { material: 'spark', blend: 'additive', emissive: 10, stretch: .8 } },
      { id: 'scorch', name: 'Scorch smoke', max: 24, duration: .4, loop: false, delay: .18, transform: at(0, .1, 0), shape: { type: 'sphere', radius: .2 }, spawn: { rate: 0, bursts: [{ time: 0, count: 24 }] }, init: { lifetime: [.8, 1.3], speed: [.3, .9], size: [.25, .4], rotation: [-3, 3], color: [.24, .25, .3], alpha: .4 }, forces: [lift(.6), drag(1)], over: { size: [[0, .5], [1, 2.4]], alpha: fade }, render: { material: 'scorch', soft: .2, sort: true, lit: true } }
    ] }
];

// The primary emitter has an authored graph, not a decorative node board. Its
// age-dependent opacity modulation is applied before the native alpha-over-life
// curve. Keep the latter so native Roblox approximations retain the basic fade even
// when the graph itself cannot be represented by ParticleEmitter properties.
function primaryGraph(emitter, parameterId) {
  const value = emitter.init.alpha ?? 1;
  const authored = emitter.over?.alpha;
  const points = authored?.some(p => p[1] !== authored[0][1])
    ? authored.map(([age, opacity]) => [age, .8 + .2 * opacity])
    : [[0, .85], [.15, 1], [.8, 1], [1, .9]];
  const node = (id, type, x, y, params = {}) => ({ id, type, x, y, params });
  const edge = (a, p, b, q) => ({ from: [a, p], to: [b, q] });
  return {
    version: 1, subgraphs: {}, nodes: [
      node('particle', 'particle', 0, 0),
      node('lifecycle', 'curve', 240, 0, { points }),
      node('primaryOpacity', 'parameter', 0, 340, { name: parameterId, type: 'float', value, min: 0, max: 1 }),
      node('opacity', 'math', 480, 160, { op: 'multiply' }),
      node('applyAlpha', 'setAlpha', 720, 160, { stage: 'update', mode: 'set' })
    ], edges: [
      edge('particle', 'age01', 'lifecycle', 't'),
      edge('lifecycle', 'out', 'opacity', 'a'),
      edge('primaryOpacity', 'out', 'opacity', 'b'),
      edge('opacity', 'out', 'applyAlpha', 'value')
    ]
  };
}

const opacityId = effect => effect.id + '-opacity';

export const VFX_PRESETS = Object.freeze(EFFECTS.map(e => normalizeAsset({ version: 1, ...e, sfx: presetSfx(e.id),
  parameters: [{ id: opacityId(e), name: 'Primary emitter opacity', type: 'float', value: e.emitters[0].init.alpha ?? 1, min: 0, max: 1 }],
  emitters: e.emitters.map((m, i) => ({ seed: 101 + i * 37, ...m, ...(i === 0 ? { graph: primaryGraph(m, opacityId(e)) } : {}) })) })));
export function getPreset(id) {
  const found = VFX_PRESETS.find(p => p.id === id);
  if (!found) throw new RangeError(`No built-in effect called ${id}.`);
  return structuredClone(found);
}
