// Gap 8 (G8.05): what the inspector shows, as data. vfx-editor-fields.mjs draws it.
// Field: {kind, path, label, ...}. Only fields that affect the chosen shape, force or render mode are listed.
import { SHAPES, FORCES, RENDER_MODES, BLEND_MODES, LIMITS, normalizeEmitter } from './vfx-contract.mjs';
import { describeType, paramDefault } from './vfx-editor-state.mjs';

const DEG = 180 / Math.PI;
const title = s => { const t = String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const names = list => list.map(v => [v, title(v)]);
// Changes when controls appear or disappear, so plain value edits keep focus and scroll position.
export const layoutKey = sections => JSON.stringify(sections, (k, v) => k === 'make' ? undefined : v);

export function effectLayout() {
  return [{ key: 'effect', title: 'Effect', fields: [
    { kind: 'text', path: ['name'], label: 'Effect name', max: 80 },
    { kind: 'tags', path: ['tags'], label: 'Tags, separated by commas' },
    { kind: 'number', path: ['duration'], label: 'Length (s)', min: .05, max: 600 },
    { kind: 'check', path: ['loop'], label: 'Loop' },
    { kind: 'number', path: ['seed'], label: 'Random seed', min: 0, max: 2 ** 31, whole: true }
  ] }];
}

const FORCE_FIELDS = { gravity: ['vector'], drag: ['strength'], wind: ['vector', 'strength'], turbulence: ['strength', 'scale'],
  vortex: ['vector', 'position', 'strength', 'radius'], attract: ['position', 'strength', 'radius'], noise: ['strength', 'scale'],
  field: ['position', 'strength', 'radius'] };

export function emitterLayout(asset, id) {
  const i = asset.emitters.findIndex(e => e.id === id), e = asset.emitters[i];
  if (!e) return [];
  const at = (...p) => ['emitters', i, ...p];
  const f = (kind, path, label, more) => ({ kind, path: at(...path), label, ...more });
  const number = (path, label, min, max, more) => f('number', path, label, { min, max, ...more });
  const vector = (path, label, more) => f('vector', path, label, { min: -1e4, max: 1e4, ...more });
  const row = (path, k, label) => ({ kind: 'item', label, remove: at(...path), index: k });
  const type = e.shape.type, mode = e.render.mode;
  const others = asset.emitters.filter(o => o.id !== id);

  const force = (x, k) => {
    const p = ['forces', k], all = {
      vector: vector([...p, 'vector'], x.type === 'vortex' ? 'Axis' : 'Direction and amount'),
      position: vector([...p, 'position'], 'Centre (m)'),
      strength: number([...p, 'strength'], 'Strength', -1000, 1000),
      radius: number([...p, 'radius'], 'Reach (m)', 0, 1e4),
      scale: number([...p, 'scale'], 'Noise scale', 0, 100)
    };
    return [row(['forces'], k, 'Force ' + (k + 1)), f('select', [...p, 'type'], 'Kind', { options: names(FORCES) }),
      ...FORCE_FIELDS[x.type].map(n => all[n]),
      ...(x.type === 'field' && !x.data.length ? [{ kind: 'note', label: 'This field has no vector data yet, so it does nothing. Data comes from an imported effect.' }] : [])];
  };

  return [
    { key: 'emitter', title: 'Emitter', fields: [
      f('text', ['name'], 'Name', { max: 80 }),
      f('check', ['enabled'], 'Enabled'),
      f('check', ['loop'], 'Loop'),
      number(['delay'], 'Start delay (s)', 0, 600),
      number(['duration'], 'Length (s)', .05, 600),
      number(['max'], 'Most particles at once', 1, LIMITS.perEmitter, { whole: true }),
      f('select', ['space'], 'Particles move with', { options: [['world', 'The world'], ['local', 'The emitter']] }),
      vector(['transform', 'position'], 'Position (m)'),
      vector(['transform', 'rotation'], 'Rotation (°)', { scale: DEG }),
      number(['seed'], 'Random seed', 0, 2 ** 31, { whole: true })
    ] },
    { key: 'shape', title: 'Emit shape', fields: [
      f('select', ['shape', 'type'], 'Shape', { options: names(SHAPES) }),
      ...(type === 'sphere' || type === 'cone' ? [number(['shape', 'radius'], 'Radius (m)', 0, 1000)] : []),
      ...(type === 'box' ? [vector(['shape', 'extent'], 'Half size (m)', { min: 0, max: 1000 })] : []),
      ...(type === 'surface' || type === 'mesh' ? [{ kind: 'note', label: e.shape.points.length
        ? `Emits from ${e.shape.points.length / 9} triangles.` : 'No triangles are set. Choose another shape or import an effect that has a mesh.' }] : []),
      f('slider', ['shape', 'angle'], 'Spread (°)', { min: 0, max: Math.PI, scale: DEG }),
      vector(['shape', 'direction'], 'Direction')
    ] },
    { key: 'spawn', title: 'Spawn', fields: [
      number(['spawn', 'rate'], 'Particles per second', 0, 20000),
      number(['spawn', 'perMetre'], 'Particles per metre moved', 0, 1000),
      ...e.spawn.bursts.flatMap((_, k) => [row(['spawn', 'bursts'], k, 'Burst ' + (k + 1)),
        number(['spawn', 'bursts', k, 'time'], 'Time (s), within the length', 0, 600),
        number(['spawn', 'bursts', k, 'count'], 'Particles', 1, LIMITS.perEmitter, { whole: true })]),
      ...(e.spawn.bursts.length < LIMITS.bursts ? [f('add', ['spawn', 'bursts'], 'Add burst', { make: { time: 0, count: 20 } })] : [])
    ] },
    { key: 'init', title: 'Lifetime and start values', fields: [
      f('range', ['init', 'lifetime'], 'Lifetime (s)', { min: .02, max: 120 }),
      f('range', ['init', 'speed'], 'Speed (m/s)', { min: 0, max: 1000 }),
      f('range', ['init', 'size'], 'Size (m)', { min: 0, max: 100 }),
      f('range', ['init', 'rotation'], 'Start angle (°)', { min: -100, max: 100, scale: DEG }),
      f('range', ['init', 'spin'], 'Spin (°/s)', { min: -100, max: 100, scale: DEG }),
      f('color', ['init', 'color'], 'Colour'),
      f('slider', ['init', 'alpha'], 'Opacity', { min: 0, max: 1 })
    ] },
    { key: 'over', title: 'Change over life', fields: [
      f('gradient', ['over', 'color'], 'Colour over life'),
      f('curve', ['over', 'size'], 'Size over life', { min: 0, max: 100 }),
      f('curve', ['over', 'alpha'], 'Opacity over life', { min: 0, max: 1 })
    ] },
    { key: 'forces', title: 'Forces', fields: [
      ...e.forces.flatMap(force),
      ...(e.forces.length < LIMITS.forces ? [f('add', ['forces'], 'Add force', { make: normalizeEmitter({ id: 'x', forces: [{ type: 'gravity', vector: [0, -9.81, 0] }] }).forces[0] })] : [])
    ] },
    { key: 'collision', title: 'Collision', fields: [
      f('check', ['collision', 'enabled'], 'Collide with the scene'),
      ...(e.collision.enabled ? [
        ...(asset.colliders.length ? [] : [{ kind: 'note', label: 'This effect has no colliders yet, so there is nothing to hit.' }]),
        f('select', ['collision', 'response'], 'On contact', { options: [['bounce', 'Bounce'], ['stick', 'Stick'], ['kill', 'Disappear']] }),
        ...(e.collision.response === 'bounce' ? [f('slider', ['collision', 'restitution'], 'Bounciness', { min: 0, max: 1 }),
          f('slider', ['collision', 'friction'], 'Friction', { min: 0, max: 1 })] : []),
        number(['collision', 'radius'], 'Contact radius (m)', 0, 10)] : [])
    ] },
    { key: 'interaction', title: 'Particle interaction', fields: [
      f('check', ['interaction', 'enabled'], 'Particles affect each other'),
      ...(e.interaction.enabled ? [
        number(['interaction', 'radius'], 'Reach (m)', .001, 10),
        number(['interaction', 'separation'], 'Push apart', 0, 100),
        number(['interaction', 'attraction'], 'Pull together', 0, 100),
        number(['interaction', 'neighbours'], 'Most neighbours checked', 1, 32, { whole: true })] : [])
    ] },
    { key: 'links', title: 'Trigger other emitters', fields: [
      ...e.links.flatMap((_, k) => [row(['links'], k, 'Trigger ' + (k + 1)),
        f('select', ['links', k, 'on'], 'When a particle', { options: [['birth', 'Is born'], ['death', 'Dies'], ['collide', 'Hits something']] }),
        f('select', ['links', k, 'emitter'], 'Emit from', { options: others.map(o => [o.id, o.name]) }),
        number(['links', k, 'count'], 'Particles', 1, 100, { whole: true })]),
      ...(!others.length ? [{ kind: 'note', label: 'Add a second emitter to trigger it from this one.' }]
        : e.links.length < LIMITS.links ? [f('add', ['links'], 'Add trigger', { make: { on: 'death', emitter: others[0].id, count: 1 } })] : [])
    ] },
    { key: 'render', title: 'Render', fields: [
      f('select', ['render', 'mode'], 'Draw as', { options: names(RENDER_MODES) }),
      f('select', ['render', 'blend'], 'Blend', { options: names(BLEND_MODES) }),
      f('select', ['render', 'material'], 'Material', { options: [[null, 'Default'], ...asset.materials.map(m => [m.id, String(m.name ?? m.id)])] }),
      ...(mode === 'mesh' ? [f('select', ['render', 'mesh'], 'Particle mesh', { options: names(['quad', 'cube', 'tetra', 'sphere']) })] : []),
      ...(mode === 'billboard' ? [number(['render', 'stretch'], 'Stretch with speed', 0, 10)] : []),
      ...(mode === 'trail' || mode === 'ribbon' ? [number(['render', 'trailLength'], 'Trail points', 2, 64, { whole: true })] : []),
      number(['render', 'emissive'], 'Glow', 0, 20),
      number(['render', 'soft'], 'Soft edge distance (m)', 0, 10),
      f('check', ['render', 'lit'], 'Lit by scene lights'),
      f('check', ['render', 'sort'], 'Sort back to front')
    ] }
  ];
}

const NUMERIC = ['float', 'number', 'scalar', 'int', 'integer'];
export function nodeLayout(asset, emitterId, nodeId, types) {
  const i = asset.emitters.findIndex(e => e.id === emitterId), graph = asset.emitters[i]?.graph;
  const k = graph?.nodes.findIndex(n => n.id === nodeId) ?? -1;
  if (k < 0) return [];
  const own = graph.nodes[k].params ?? {}, t = describeType(types, graph.nodes[k].type);
  const control = (name, spec) => {
    // An 'any' value takes the type chosen in the node's own 'type' setting.
    const p = spec.type === 'any' ? { ...spec, type: own.type ?? t.params.type?.default } : spec;
    const fallback = paramDefault(p), stored = own[name];
    // After a type change the stored value can have the wrong shape; show the default until it is set again.
    const shape = v => Array.isArray(v) ? v.length : typeof v;
    const stale = spec.type === 'any' && stored !== undefined && fallback !== undefined && shape(stored) !== shape(fallback);
    const value = stale ? fallback : stored ?? fallback;
    const field = { path: ['emitters', i, 'graph', 'nodes', k, 'params', name], label: String(p.label ?? title(name)),
      min: p.min ?? -1e4, max: p.max ?? 1e4, whole: p.type === 'int' || p.type === 'integer', fallback, ...(stale && { stale }) };
    if (Array.isArray(p.options)) return { ...field, kind: 'select', options: p.options.map(o => Array.isArray(o) ? o : [o, title(o)]) };
    if (p.type === 'bool' || p.type === 'boolean' || typeof value === 'boolean') return { ...field, kind: 'check' };
    if (Array.isArray(value?.[0])) return { ...field, kind: value[0].length === 2 ? 'curve' : 'gradient' };
    if (p.type === 'color' || p.type === 'colour') return { ...field, kind: 'color' };
    if (Array.isArray(value)) return { ...field, kind: 'vector' };
    if (typeof value === 'number' || NUMERIC.includes(p.type)) return { ...field, kind: p.max - p.min <= 1000 && !field.whole ? 'slider' : 'number' };
    return { ...field, kind: 'text', max: 200 };
  };
  const wired = name => graph.edges.some(e => e.to[0] === nodeId && e.to[1] === name);
  // An input without a wire reads the setting of the same name.
  const free = t.inputs.filter(p => !wired(p.name) && (p.default !== undefined || p.type === 'any'));
  return [{ key: 'node', title: t.label, fields: Object.entries(t.params).map(([name, p]) => control(name, p)) },
    ...(free.length ? [{ key: 'inputs', title: 'Inputs without a wire', fields: free.map(p => control(p.name, p)) }] : [])];
}
