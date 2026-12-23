// Gap 8 (G8.05): what the inspector shows, as data. vfx-editor-fields.mjs draws it.
// Field: {kind, path, label, ...}, or read(asset) and apply(asset, value) instead of a path. Only fields that affect the chosen shape, force or render mode are listed.
import { SHAPES, FORCES, RENDER_MODES, BLEND_MODES, LIMITS, normalizeEmitter } from './vfx-contract.mjs';
import { VOLUME_KINDS, VOLUME_EVENTS, VOLUME_QUALITY, normalizeVolume } from './vfx-volume.mjs';
import { TEXTURE_TYPES, FLIPBOOK_MODES, normalizeMaterial } from './vfx-materials.mjs';
import { normalizeCollider } from './vfx-collide.mjs';
import { isAnimatable, removeKey } from './vfx-timeline.mjs';
import { describeNode, describeType, getIn, setIn, paramDefault, removeForce, setColliderType, setVolumeKind, aimTrack, addKey, parameterList, setParameter } from './vfx-editor-state.mjs';
import { SFX_IDS } from './vfx-sfx.mjs';
import { FIELD_PATTERNS, createField } from './vfx-sim-fields.mjs';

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
    return [{ ...row(['forces'], k, 'Force ' + (k + 1)), apply: a => removeForce(a, id, k) }, f('select', [...p, 'type'], 'Kind', { options: names(FORCES) }),
      ...FORCE_FIELDS[x.type].map(n => all[n]),
      ...(x.type === 'field' && !x.data.length ? [{ kind: 'note', label: 'This field is empty, so it does nothing. Choose a pattern.' }] : []),
      ...(x.type === 'field' ? FIELD_PATTERNS.map(n => f('set', p, 'Fill with ' + n, { make: createField(n, x) })) : [])];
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
      ...(type === 'surface' || type === 'mesh' ? [f('text', ['shape', 'follow'], 'Follow model part (its name)', { max: 80 }), { kind: 'note', label: e.shape.follow ? 'Emits from that part while it moves.' : e.shape.points.length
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
        number(['interaction', 'neighbours'], 'Most neighbours checked', 1, 32, { whole: true }),
        f('tags', ['interaction', 'with'], 'Also react to emitters (ids, up to 4)', { max: 80 })] : [])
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
// view: the main graph or a subgraph (see viewOf); at: where its nodes are inside the emitter's graph.
export function nodeLayout(asset, emitterId, nodeId, types, { view, at = [], nodePorts } = {}) {
  const i = asset.emitters.findIndex(e => e.id === emitterId), graph = view ?? asset.emitters[i]?.graph;
  const k = graph?.nodes.findIndex(n => n.id === nodeId) ?? -1;
  if (k < 0) return [];
  const own = graph.nodes[k].params ?? {}, t = describeNode(types, graph, graph.nodes[k], nodePorts);
  const control = (name, spec) => {
    // An 'any' value takes the type chosen in the node's own 'type' setting.
    const p = spec.type === 'any' ? { ...spec, type: own.type ?? t.params.type?.default } : spec;
    const fallback = paramDefault(p), stored = own[name];
    // After a type change the stored value can have the wrong shape; show the default until it is set again.
    const shape = v => Array.isArray(v) ? v.length : typeof v;
    const stale = spec.type === 'any' && stored !== undefined && fallback !== undefined && shape(stored) !== shape(fallback);
    const value = stale ? fallback : stored ?? fallback;
    const field = { path: ['emitters', i, 'graph', ...at, 'nodes', k, 'params', name], label: String(p.label ?? title(name)),
      min: p.min ?? -1e4, max: p.max ?? 1e4, whole: p.type === 'int' || p.type === 'integer', fallback, ...(stale && { stale }) };
    if (name === 'graph' && graph.nodes[k].type === 'subgraph') return { ...field, label: 'Subgraph', kind: 'select', options: Object.keys(graph.subgraphs ?? {}).map(id => [id, id]) };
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

// ---- the lists kept by other modules. Each layout takes (asset, id) and shows what the module would use for a missing setting. ----
const quiet = fn => { try { return fn(); } catch { return null; } };
const broken = [{ key: 'broken', title: 'Problem', fields: [{ kind: 'note', label: 'This entry has settings that cannot be read, so it is not used. Delete it, or undo the change that broke it.' }] }];
// Field maker for one entry: at is its place in the effect, full its settings with every default filled in.
const maker = (at, full) => {
  const f = (kind, path, label, more) => ({ kind, path: [...at, ...path], label, fallback: getIn(full, path), ...more });
  return { f, number: (path, label, min, max, more) => f('number', path, label, { min, max, ...more }),
    vector: (path, label, min = -1e4, max = 1e4, more) => f('vector', path, label, { min, max, ...more }), slider: (path, label, min, max, more) => f('slider', path, label, { min, max, ...more }) };
};
// 'material2' without a name reads as 'Material 2'.
export const itemName = (item, word) => item.name ?? `${word} ${item.id.replace(/^[a-z]+(?=\d+$)/, '')}`;
const nameField = (at, item, word) => ({ kind: 'text', path: [...at, 'name'], label: 'Name', max: 80, fallback: itemName(item, word) });

export function colliderLayout(asset, id) {
  const i = asset.colliders.findIndex(c => c.id === id), raw = asset.colliders[i], full = raw && quiet(() => normalizeCollider(raw));
  if (!full) return raw ? broken : [];
  const at = ['colliders', i], { f, number, vector } = maker(at, full), { type } = full;
  return [{ key: 'collider', title: 'Collider', fields: [
    nameField(at, raw, 'Collider'),
    ...(type === 'mesh' ? [{ kind: 'note', label: `A mesh of ${full.points.length / 9} triangles. Its shape comes from the model it was made from.` }]
      : [f('select', ['type'], 'Shape', { options: [['plane', 'Ground or wall'], ['sphere', 'Sphere'], ['box', 'Box']], apply: (a, v) => setIn(a, at, setColliderType(a.colliders[i], v)) }),
        vector(['position'], 'Position (m)')]),
    ...(type === 'plane' ? [vector(['normal'], 'Facing')] : []),
    ...(type === 'sphere' ? [number(['radius'], 'Radius (m)', 1e-4, 1e4)] : []),
    ...(type === 'box' ? [vector(['extent'], 'Half size (m)', 1e-4, 1e4), vector(['rotation'], 'Rotation (°)', -1e4, 1e4, { scale: DEG })] : []),
    ...(asset.emitters.some(e => e.collision.enabled) ? [] : [{ kind: 'note', label: 'No emitter collides yet. Turn on "Collide with the scene" for an emitter.' }])
  ] }];
}

export function volumeLayout(asset, id) {
  const i = asset.volumes.findIndex(v => v.id === id), raw = asset.volumes[i], full = raw && quiet(() => normalizeVolume(raw));
  if (!full) return raw ? broken : [];
  const at = ['volumes', i], { f, number, vector, slider } = maker(at, full), { kind } = full, still = kind === 'cloud' || kind === 'fog', blast = kind === 'explosion', burns = blast || kind === 'fire';
  const row = (list, k, label) => ({ kind: 'item', label, remove: [...at, list], index: k, fallback: full[list] });
  return [
    { key: 'volume', title: 'Volume', fields: [
      nameField(at, raw, 'Volume'),
      f('select', ['kind'], 'Kind', { options: names(VOLUME_KINDS), apply: (a, v) => setIn(a, at, setVolumeKind(a.volumes[i], v)) }),
      f('select', ['quality'], 'Quality', { options: names(Object.keys(VOLUME_QUALITY)) }),
      vector(['position'], 'Centre (m)'), vector(['size'], 'Size (m)', .05, 1000),
      vector(['rotation'], 'Rotation (°)', { min: -360, max: 360, scale: DEG }),
      number(['delay'], 'Start delay (s)', 0, 600), number(['duration'], 'Length (s)', .05, 600),
      vector(['wind'], 'Wind (m/s)', -100, 100),
      number(['seed'], 'Random seed', 0, 2 ** 31, { whole: true })
    ] },
    { key: 'look', title: 'Look', fields: [
      f('color', ['color'], 'Colour', { top: 1 }),
      number(['extinction'], 'Thickness per metre', 0, 1000),
      ...(burns ? [number(['emission'], 'Flame brightness', 0, 1000)] : []),
      slider(['anisotropy'], 'Light passes through', -.9, .9), slider(['fade'], 'Fade at the box edge', 0, .5)
    ] },
    still ? { key: 'cover', title: 'Cover', fields: [
      slider(['coverage'], 'Coverage', 0, 1), slider(['softness'], 'Softness', .01, 1), slider(['patchiness'], 'Patchiness', 0, 1),
      number(['scale'], 'Patch size (m)', .01, 1000), number(['churn'], 'Change over time', -100, 100), number(['falloff'], 'Thinner with height', 0, 100), number(['density'], 'Density', 0, 50)
    ] } : { key: 'source', title: 'Source', fields: [
      vector(['source', 'position'], 'Offset from centre (m)'), number(['source', 'radius'], 'Radius (m)', .001, 500), number(['source', 'speed'], 'Speed (m/s)', -100, 100),
      number(['density'], 'Smoke added', 0, 50), ...(burns ? [number(['fuel'], 'Fuel added', 0, 50)] : []), slider(['heat'], 'Heat', 0, 2)
    ] },
    ...(still ? [] : [{ key: 'motion', title: 'Motion', fields: [
      f('select', ['boundary'], 'Box sides', { options: [['closed', 'Closed'], ['open-top', 'Open at the top'], ['open', 'Open']] }),
      number(['buoyancy'], 'Smoke lift', 0, 40), number(['heatLift'], 'Heat lift', 0, 40), slider(['vorticity'], 'Swirl', 0, 50), slider(['turbulence'], 'Turbulence', 0, 20),
      slider(['dissipation'], 'Smoke fades', 0, 10), slider(['cooling'], 'Heat fades', 0, 20)
    ] }]),
    ...(blast ? [{ key: 'blast', title: 'Blasts', fields: [
      ...full.bursts.flatMap((t, k) => [row('bursts', k, 'Blast ' + (k + 1)), number(['bursts', k], `Blast ${k + 1} time (s)`, 0, 600)]),
      ...(full.bursts.length < LIMITS.bursts ? [f('add', ['bursts'], 'Add blast', { make: 1 })] : []),
      number(['shock', 'radius'], 'Shock reach (m)', 0, 1000), number(['shock', 'duration'], 'Shock length (s)', .02, 10), number(['shock', 'push'], 'Shock push', 0, 1000)
    ] }] : []),
    ...(still ? [] : [{ key: 'volume-links', title: 'Trigger emitters', fields: [
      ...full.links.flatMap((_, k) => [row('links', k, 'Trigger ' + (k + 1)),
        f('select', ['links', k, 'on'], 'When the volume', { options: VOLUME_EVENTS.map(v => [v, { ignite: 'Starts', shock: 'Sends its shock', burnout: 'Burns out' }[v]]) }),
        f('select', ['links', k, 'emitter'], 'Emit from', { options: asset.emitters.map(e => [e.id, e.name]) }),
        number(['links', k, 'count'], 'Particles', 1, 1000, { whole: true })]),
      ...(!asset.emitters.length ? [{ kind: 'note', label: 'Add an emitter to trigger it from this volume.' }]
        : full.links.length < LIMITS.links ? [f('add', ['links'], 'Add trigger', { make: { on: 'ignite', emitter: asset.emitters[0].id, count: 20 } })] : [])
    ] }])
  ];
}

// sheets: { id: sheet } of imported sprite sheets.
export function materialLayout(asset, id, { sheets = {}, emitter } = {}) {
  const i = asset.materials.findIndex(m => m.id === id), raw = asset.materials[i], full = raw && quiet(() => normalizeMaterial(raw));
  if (!full) return raw ? broken : [];
  const at = ['materials', i], { f, number, vector, slider } = maker(at, full), t = full.texture, book = full.flipbook, sheet = t.type === 'sheet';
  const toggle = (key, label, on) => ({ kind: 'check', label, read: a => getIn(a, [...at, key]) != null, apply: (a, v) => setIn(a, [...at, key], v ? on : null), id });
  const pictures = [...TEXTURE_TYPES.filter(x => x !== 'sheet').map(x => [x, title(x)]), ...Object.values(sheets).map(s => ['sheet:' + s.id, 'Sheet: ' + s.name]),
    ...(sheet && !Object.hasOwn(sheets, t.sheet) ? [['sheet:' + t.sheet, 'Missing sheet: ' + t.sheet]] : [])];
  const setPicture = (a, v) => {
    const s = v.startsWith('sheet:') ? sheets[v.slice(6)] : null, { flipbook, texture, ...rest } = a.materials[i];
    if (v.startsWith('sheet:') && !s) return a;
    return setIn(a, at, { ...rest, texture: s ? { type: 'sheet', sheet: s.id, premultiplied: s.premultiplied } : { ...(texture?.type !== 'sheet' && texture), type: v },
      flipbook: s ? { cols: s.cols, rows: s.rows, frames: s.frames, fps: s.fps } : null });
  };
  return [
    { key: 'material', title: 'Material', fields: [
      nameField(at, raw, 'Material'),
      { kind: 'select', label: 'Picture', options: pictures, read: a => { const x = a.materials[i].texture; return x?.type === 'sheet' ? 'sheet:' + x.sheet : x?.type ?? 'glow'; }, apply: setPicture, id },
      ...(sheet && !Object.hasOwn(sheets, t.sheet) ? [{ kind: 'note', label: 'This sprite sheet is not in the project, so particles draw as soft dots. Import it again.' }] : []),
      f('color', ['tint'], 'Tint'), slider(['alpha'], 'Opacity', 0, 1), f('select', ['blend'], 'Blend', { options: names(BLEND_MODES) }),
      ...(emitter ? [emitter.render.material === id ? { kind: 'note', label: `Used by ${emitter.name}.` }
        : { kind: 'button', label: `Use for ${emitter.name}`, apply: a => ({ ...a, emitters: a.emitters.map(e => e.id === emitter.id ? setIn(e, ['render', 'material'], id) : e) }) }] : [])
    ] },
    ...(sheet || t.type === 'white' ? [] : [{ key: 'picture', title: 'Picture', fields: [
      f('select', ['texture', 'size'], 'Pixels', { options: [32, 64, 128, 256, 512].map(n => [n, String(n)]) }),
      number(['texture', 'scale'], 'Detail size', 1, 32, { whole: true }), number(['texture', 'octaves'], 'Detail layers', 1, 6, { whole: true }),
      slider(['texture', 'gain'], 'Fine detail', 0, 1), number(['texture', 'seed'], 'Random seed', 0, 2 ** 31, { whole: true })] }]),
    ...(['smoke', 'ring', 'sheet'].includes(t.type) ? [{ key: 'flipbook', title: 'Flipbook', fields: [
      ...(sheet ? [{ kind: 'note', label: book ? `${book.cols} by ${book.rows} cells, from the sheet.` : 'The whole sheet is one picture.' }] : [toggle('flipbook', 'Animate the picture', { cols: 4, rows: 4 })]),
      ...(book ? [
        ...(sheet ? [] : [number(['flipbook', 'cols'], 'Columns', 1, 64, { whole: true }), number(['flipbook', 'rows'], 'Rows', 1, 64, { whole: true })]),
        number(['flipbook', 'frames'], 'Frames', 1, Math.min(256, book.cols * book.rows), { whole: true }),
        f('select', ['flipbook', 'mode'], 'Play', { options: FLIPBOOK_MODES.map(v => [v, { life: 'Once over life', loop: 'Loop', random: 'One random frame' }[v]]) }),
        ...(book.mode === 'life' ? [number(['flipbook', 'cycles'], 'Times over life', 1, 32, { whole: true })] : []),
        ...(book.mode === 'loop' ? [number(['flipbook', 'fps'], 'Frames per second', 0, 240), f('check', ['flipbook', 'randomStart'], 'Start at a random frame')] : []),
        f('check', ['flipbook', 'blend'], 'Blend between frames')] : [])] }] : []),
    { key: 'uv', title: 'Picture position', fields: [vector(['uv', 'scale'], 'Repeat', -64, 64), vector(['uv', 'offset'], 'Offset', -64, 64), vector(['uv', 'scroll'], 'Scroll per second', -64, 64)] },
    { key: 'material-over', title: 'Change over life', fields: [
      f('gradient', ['over', 'color'], 'Material colour'), f('curve', ['over', 'alpha'], 'Material opacity', { min: 0, max: 1 }), f('curve', ['over', 'emissive'], 'Material glow', { min: 0, max: 20 }),
      toggle('ramp', 'Recolour by brightness', [[0, 0, 0, 0], [1, 1, 1, 1]]), ...(full.ramp ? [f('gradient', ['ramp'], 'Brightness colours')] : [])] },
    { key: 'dissolve', title: 'Dissolve', fields: [f('curve', ['over', 'dissolve'], 'Dissolved over life', { min: 0, max: 1 }),
      slider(['dissolve', 'edge'], 'Edge width', .001, 1), number(['dissolve', 'scale'], 'Hole detail', .1, 64), f('color', ['dissolve', 'color'], 'Edge colour')] },
    { key: 'distortion', title: 'Distortion', fields: [f('select', ['distortion', 'mode'], 'Bends', { options: [['uv', 'The picture'], ['screen', 'What is behind it']] }),
      slider(['distortion', 'strength'], 'Bend strength', 0, 1), number(['distortion', 'scale'], 'Wave detail', .1, 64), number(['distortion', 'speed'], 'Wave speed', -20, 20),
      f('curve', ['over', 'distortion'], 'Bend over life', { min: 0, max: 1 })] }
  ];
}

// The emitter settings a track can change, as the emitter page shows them.
export function animatableSettings(asset, id) {
  return emitterLayout(asset, id).flatMap(s => s.fields.filter(f => f.path && isAnimatable(f.path.slice(2).join('.'))).map(field => {
    const path = field.path.slice(2);
    return { path: path.join('.'), field, label: path[0] === 'forces' ? `Force ${path[1] + 1}: ${field.label}` : field.label };
  }));
}
const eases = [['', 'Steady'], ['0.42,0,1,1', 'Slow start'], ['0,0,0.58,1', 'Slow end'], ['0.42,0,0.58,1', 'Slow start and end']];
export function trackLayout(asset, id, { chosen = 0 } = {}) {
  const i = asset.timeline.tracks?.findIndex(t => t.id === id) ?? -1, track = asset.timeline.tracks?.[i];
  if (!track) return [];
  const at = ['timeline', 'tracks', i], settings = animatableSettings(asset, track.emitter), here = settings.find(s => s.path === track.path);
  const k = Math.min(chosen, track.keys.length - 1), key = [...at, 'keys', k], value = track.keys[k].value, ease = track.keys[k].ease?.join() ?? '';
  const first = v => settings.find(s => s.path === track.path && v === track.emitter)?.path ?? animatableSettings(asset, v)[0].path;
  return [{ key: 'track', title: 'Track', fields: [
    { kind: 'select', label: 'Emitter', options: asset.emitters.map(e => [e.id, e.name]), read: a => a.timeline.tracks[i].emitter, apply: (a, v) => aimTrack(a, i, v, first(v)), id },
    { kind: 'select', label: 'Setting', options: [...settings.map(s => [s.path, s.label]), ...(here ? [] : [[track.path, track.path]])], read: a => a.timeline.tracks[i].path, apply: (a, v) => aimTrack(a, i, a.timeline.tracks[i].emitter, v), id },
    { kind: 'check', path: [...at, 'step'], label: 'Jump between keys', fallback: false },
    { kind: 'keys', path: [...at, 'keys'], label: 'Move key', duration: asset.duration, chosen: k },
    { kind: 'select', label: 'Key', options: track.keys.map((_, n) => [n, `Key ${n + 1}`]), choose: true, read: () => k, k },
    { kind: 'number', path: [...key, 'time'], label: 'Key time (s)', min: 0, max: asset.duration },
    { ...(here?.field ?? { kind: Array.isArray(value) ? 'vector' : 'number', min: -1e4, max: 1e4 }), path: [...key, 'value'], label: here?.label ?? 'Value' },
    ...(track.step || k === track.keys.length - 1 ? [] : [{ kind: 'select', label: 'Move to the next key', options: [...eases, ...(eases.some(e => e[0] === ease) ? [] : [[ease, 'Custom']])],
      read: a => a.timeline.tracks[i].keys[k]?.ease?.join() ?? '', apply: (a, v) => {
        const { ease: old, ...rest } = getIn(a, key);
        return setIn(a, key, v ? { ...rest, ease: v.split(',').map(Number) } : rest);
      }, k, id }]),
    { kind: 'button', label: 'Add key', apply: a => setIn(a, at, addKey(a.timeline.tracks[i], a.duration).track) },
    ...(track.keys.length > 1 ? [{ kind: 'button', label: `Delete key ${k + 1}`, apply: a => setIn(a, at, removeKey(a.timeline.tracks[i], a.timeline.tracks[i].keys[k].time)) }] : [])
  ] }];
}
export function triggerLayout(asset, id) {
  const i = asset.timeline.triggers?.findIndex(t => t.id === id) ?? -1, t = asset.timeline.triggers?.[i];
  if (!t) return [];
  const at = ['timeline', 'triggers', i], timed = t.time != null;
  return [{ key: 'trigger', title: 'Trigger', fields: [
    { kind: 'select', path: [...at, 'emitter'], label: 'Emit from', options: asset.emitters.map(e => [e.id, e.name]) },
    { kind: 'number', path: [...at, 'count'], label: 'Particles', min: 1, max: asset.emitters.find(e => e.id === t.emitter)?.max ?? 1, whole: true, fallback: 1 },
    { kind: 'select', label: 'When', options: [['time', 'At a time'], ['event', 'On a named event']], read: a => a.timeline.triggers[i].time != null ? 'time' : 'event', id,
      apply: (a, v) => { const { time, event, ...rest } = a.timeline.triggers[i]; return setIn(a, at, { ...rest, ...(v === 'time' ? { time: 0 } : { event: 'event' }) }); } },
    timed ? { kind: 'number', path: [...at, 'time'], label: 'Time (s)', min: 0, max: asset.duration }
      : { kind: 'text', path: [...at, 'event'], label: 'Event name', max: 64 },
    { kind: 'check', label: 'At its own place', read: a => a.timeline.triggers[i].position != null, apply: (a, v) => setIn(a, [...at, 'position'], v ? [0, 0, 0] : null), id },
    ...(t.position ? [{ kind: 'vector', path: [...at, 'position'], label: 'Place (m)', min: -1e4, max: 1e4 }] : [])
  ] }];
}

export function parameterLayout(asset, id, { emitter } = {}) {
  const p = parameterList(asset).find(x => x.id === id);
  if (!p) return [];
  const field = (kind, key, label, more) => ({ kind, label, read: a => parameterList(a).find(x => x.id === id)?.[key], apply: (a, v) => setParameter(a, id, { [key]: v }), id, ...more });
  const value = p.type === 'bool' ? ['check', {}] : p.type === 'color' ? ['color', {}] : p.type === 'vec3' ? ['vector', { min: -1e6, max: 1e6 }]
    : [p.max - p.min <= 1000 && p.max > p.min ? 'slider' : 'number', { min: p.min, max: p.max }];
  return [{ key: 'parameter', title: 'Parameter', fields: [
    field('text', 'id', 'Parameter name', { max: 48 }),
    field('select', 'type', 'Kind', { options: [['float', 'Number'], ['vec3', 'Vector'], ['color', 'Colour'], ['bool', 'On or off']] }),
    field(value[0], 'value', 'Value in this effect', value[1]),
    ...(p.type === 'float' ? [field('number', 'min', 'Least', { min: -1e6, max: p.max }), field('number', 'max', 'Most', { min: p.min, max: 1e6 })] : []),
    { kind: 'note', label: p.emitters ? `Read by the nodes of ${[...p.emitters].join(', ')}.` : 'No node reads this yet.' },
    ...(emitter && !p.emitters?.has(emitter.name) ? [{ kind: 'button', label: `Add its node to ${emitter.name}`, act: 'place' }] : [])
  ] }];
}


// A sound cue plays once at its effect-clock time, on each loop when enabled.
export function soundLayout(asset, id) {
  const i = (asset.sfx ?? []).findIndex(c => c.id === id);
  if (i < 0) return [];
  const path = key => ['sfx', i, key];
  return [{ key: 'sound', title: 'Sound cue', fields: [
    { kind: 'select', path: path('sound'), label: 'Sound', options: names(SFX_IDS) },
    { kind: 'number', path: path('time'), label: 'Cue time (s)', min: 0, max: Math.max(0, asset.duration - .001) },
    { kind: 'number', path: path('gain'), label: 'Gain', min: 0, max: 1 },
    { kind: 'number', path: path('pitch'), label: 'Pitch', min: .5, max: 2 },
    { kind: 'check', path: path('enabled'), label: 'Enabled' },
    { kind: 'number', path: path('priority'), fallback:0, label:'Voice priority',min:-100,max:100 },
    { kind: 'select', path:[...path('variation'),'mode'],fallback:'roundRobin', label:'Variant selection',options:[['roundRobin','Round robin'],['random','Seeded random']] },
    { kind: 'text', path:[...path('variation'),'sounds'],label:'Alternatives (comma-separated sound IDs)',read:a=>(a.sfx[i].variation?.sounds??[]).join(', '),apply:(a,v)=>setIn(a,[...path('variation'),'sounds'],[...new Set(v.split(',').map(s=>s.trim()).filter(Boolean))]) },
    { kind: 'number', path:[...path('variation'),'pitchSpread'],fallback:0,label:'Pitch variation',min:0,max:1 },
    { kind: 'number', path:[...path('variation'),'gainSpread'],fallback:0,label:'Gain variation',min:0,max:1 },
    { kind: 'number', path:[...path('variation'),'seed'],fallback:0,label:'Variation seed',min:0,max:4294967295,whole:true },
    { kind: 'note', label: 'Time is relative to the effect, in seconds. A gain of 0 is silent; pitch 1 is the original sound.' }
  ] }];
}
