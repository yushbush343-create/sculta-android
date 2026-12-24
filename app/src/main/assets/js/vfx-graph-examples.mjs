// Effects driven by node graphs (G8.06, G8.07), in the same form as the presets. They show each core node at work.
import { normalizeAsset } from './vfx-contract.mjs';

// Cards on the node board are 184 wide, so columns are 240 apart.
const n = (id, type, column, y, params = {}) => ({ id, type, params, x: column * 240, y });
const wires = text => text.trim().split(/\s+/).map(w => { const [from, to] = w.split('>'); return { from: from.split(':'), to: to.split(':') }; });
const number = (id, name, value, min, max) => ({ id, name, type: 'float', value, min, max });
const exposed = (p, column, y) => n(p.id, 'parameter', column, y, { name: p.id, value: p.value, min: p.min, max: p.max });

const rate = number('rate', 'Particles per second', 140, 0, 400), height = number('height', 'Jet speed', 4, 0, 8);
const fountain = { version: 1, subgraphs: {}, nodes: [
  exposed(rate, 0, 0), n('gust', 'noise', 0, 280, { speed: 6 }), n('flicker', 'remap', 1, 160, { inMin: -1, outMin: .3, outMax: 1.7 }),
  n('flow', 'math', 2, 0, { op: 'multiply' }), n('spawn', 'spawn', 3, 0),
  n('years', 'random', 0, 560, { min: 1, max: 1.6 }), n('life', 'setLifetime', 3, 240),
  n('ring', 'randomVector', 0, 800, { min: [-.06, 0, -.06], max: [.06, 0, .06], seed: 1 }), n('start', 'setPosition', 3, 480, { stage: 'init' }),
  exposed(height, 0, 1040), n('up', 'combine', 1, 1040), n('spread', 'randomVector', 1, 1280, { min: [-.7, -.4, -.7], max: [.7, .4, .7], seed: 2 }),
  n('jet', 'vectorMath', 2, 1040, { op: 'add' }), n('launch', 'setVelocity', 3, 720, { stage: 'init' }), n('fall', 'accelerate', 3, 960, { value: [0, -6, 0] }),
  n('turn', 'random', 1, 1520, { min: -3, max: 3, seed: 3 }), n('spin', 'setRotation', 3, 1200, { stage: 'init' }),
  n('drop', 'particle', 0, 1760), n('grow', 'curve', 1, 1760, { points: [[0, .03], [.3, .09], [1, .01]] }), n('size', 'setSize', 3, 1440),
  n('heat', 'gradient', 1, 2000, { stops: [[0, .3, 1.2, 1.4], [.5, .1, .4, 1.6], [1, .5, .08, 1]] }), n('paint', 'setColor', 3, 1680)
], edges: wires(`rate:out>flow:a gust:value>flicker:value flicker:out>flow:b flow:out>spawn:rate years:out>life:value ring:out>start:value
  height:out>up:y up:out>jet:a spread:out>jet:b jet:out>launch:value turn:out>spin:value
  drop:age01>grow:t grow:out>size:value drop:age01>heat:t heat:out>paint:value`) };

const swirl = number('swirl', 'Swirl', 3, 0, 12), late = number('turnAt', 'Colour change at age', .5, 0, 1);
// One module called twice: broad drift plus fine detail.
const drift = { nodes: [n('in-size', 'input', 0, 200, { name: 'detail', value: 1 }), n('in-force', 'input', 1, 400, { name: 'force', value: 1 }), n('at', 'particle', 0, 0),
  n('field', 'noise', 1, 0, { mode: 'curl', speed: 1 }), n('push', 'vectorMath', 2, 0, { op: 'multiply' }), n('result', 'output', 3, 0, { name: 'push', type: 'vec3' })],
edges: wires('at:position>field:position in-size:out>field:scale field:vector>push:a in-force:out>push:b push:out>result:value') };
const wisps = { version: 1, subgraphs: { drift }, nodes: [
  exposed(swirl, 0, 0), n('broad', 'subgraph', 1, 0, { graph: 'drift', detail: .9 }), n('fine', 'subgraph', 1, 240, { graph: 'drift', detail: 3, force: 2 }),
  n('both', 'vectorMath', 2, 0, { op: 'add' }), n('pull', 'accelerate', 3, 0), n('slow', 'setVelocity', 3, 240, { mode: 'multiply', value: [.96, .96, .96] }),
  n('wisp', 'particle', 0, 480), exposed(late, 0, 1060), n('old', 'compare', 1, 480, { op: 'greater' }),
  n('tint', 'select', 2, 480, { type: 'color', a: [1.4, .12, .7], b: [.08, .7, 1.4] }), n('paint', 'setColor', 3, 480),
  n('fade', 'curve', 1, 720, { points: [[0, 0], [.2, .8], [1, 0]] }), n('alpha', 'setAlpha', 3, 720)
], edges: wires(`swirl:out>broad:force broad:push>both:a fine:push>both:b both:out>pull:value wisp:age01>old:a turnAt:out>old:b
  old:out>tint:condition tint:out>paint:value wisp:age01>fade:t fade:out>alpha:value`) };

const glow = [{ id: 'glow', type: 'soft', texture: { type: 'glow' } }], render = { material: 'glow', blend: 'additive', emissive: 1.5 };
export const GRAPH_EXAMPLES = Object.freeze([
  { id: 'node-fountain', name: 'Node graph: fountain', tags: ['graph', 'example'], duration: 5, materials: glow, parameters: [rate, height],
    emitters: [{ id: 'jet', name: 'Jet', seed: 7, max: 1000, duration: 5, shape: { type: 'point' }, spawn: { rate: 0 }, graph: fountain, render }] },
  { id: 'node-wisps', name: 'Node graph: drifting wisps', tags: ['graph', 'example'], duration: 6, materials: glow, parameters: [swirl, late],
    emitters: [{ id: 'wisps', name: 'Wisps', seed: 11, max: 600, duration: 6, transform: { position: [0, 1, 0] }, shape: { type: 'sphere', radius: .5 }, spawn: { rate: 120 },
      init: { lifetime: [2, 4], speed: [0, .2], size: [.12, .26] }, graph: wisps, render }] }
].map(e => normalizeAsset({ version: 1, ...e })));
