// What an MCP edit really changed, and a token that goes stale as soon as the project does.
const ids = new WeakMap(); let last = 0;
const idOf = (o) => { if (o === null || typeof o !== 'object') return 0; if (!ids.has(o)) ids.set(o, ++last); return ids.get(o); };
const round = (list) => list.map((n) => Number(n.toFixed(6)));
const isMap = (v) => v?.isTexture;

function materialState(m) {
  const out = { material: m.uuid };
  for (const [k, v] of Object.entries(m)) {
    if (k.startsWith('_') || k === 'uuid' || k === 'userData') continue;
    if (v?.isColor) out[k] = v.getHexString();
    else if (isMap(v)) out[k] = `${v.uuid}:${v.version}:${idOf(v.image)}`;
    else if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) out[k] = v;
  }
  delete out.version; // three.js counts this up on recompiling, which is not an edit
  return out;
}

/** Cheap to read: vertex data is followed by buffer identity and version, never copied or hashed. parts are the project's other documents. */
export function sceneState(view, parts = {}) {
  const objects = new Map(), root = view?.modelRoot, documents = {};
  root?.traverse((o) => {
    if (o.userData?.componentOverlay || o.isLight && !o.name) return;
    const g = o.geometry, fields = { name: o.name, parent: o.parent?.uuid ?? null, visible: o.visible, position: round(o.position.toArray()), rotation: round(o.quaternion.toArray()), scale: round(o.scale.toArray()) };
    let bytes = 0;
    if (g?.attributes) {
      const buffers = {};
      for (const [k, a] of [...Object.entries(g.attributes), ['index', g.index]]) if (a) { const array = a.array ?? a.data?.array; buffers[k] = `${idOf(array)}:${a.version ?? a.data?.version}`; bytes += array?.byteLength ?? 0; }
      Object.assign(fields, { geometry: g.uuid, buffers, morphs: Object.values(g.morphAttributes ?? {}).reduce((n, l) => n + l.length, 0), materials: (Array.isArray(o.material) ? o.material : [o.material]).filter(Boolean).map(materialState) });
      if (o.morphTargetInfluences) fields.morphWeights = round(o.morphTargetInfluences);
    }
    objects.set(o.uuid, { name: o.name || o.type, vertices: g?.attributes?.position?.count ?? 0, triangles: Math.floor((g?.index ?? g?.attributes?.position)?.count / 3) || 0, bytes, fields });
  });
  const tracks = new Map();
  const add = (key, keyframes) => tracks.set(key, { id: idOf(keyframes), keyframes: keyframes?.slice() ?? [] });
  for (const [id, t] of view?.animationTracks ?? []) add(id, t.keyframes);
  for (const [mesh, rig] of view?.riggedMeshes ?? []) for (const [id, t] of rig.tracks ?? []) add(`${mesh.uuid}/${id}`, t.keyframes);
  for (const c of view?.importedClips ?? []) documents[`clip ${c.name}`] = `${c.uuid}:${c.duration}:${c.tracks.length}`;
  if (view) documents.time = view.animationCurrentTime ?? 0;
  for (const [k, v] of Object.entries(parts)) documents[k] = v === undefined ? null : JSON.stringify(v);
  return { objects, tracks, documents };
}

export function sceneToken({ objects, tracks, documents }) {
  const text = JSON.stringify([[...objects], [...tracks].map(([k, t]) => [k, t.id, t.keyframes.length]), documents]);
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) ^ c; }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

const LIST = 20, short = (o, id) => ({ id, name: o.name, vertices: o.vertices, triangles: o.triangles, bytes: o.bytes });
/** Exact difference between two states. Lists stop at 20 rows; counts are always complete. */
export function sceneChanges(before, after) {
  const added = [], removed = [], changed = [], total = (s, k) => [...s.objects.values()].reduce((n, o) => n + o[k], 0);
  for (const [id, o] of after.objects) {
    const old = before.objects.get(id);
    if (!old) { added.push(short(o, id)); continue; }
    const fields = [...new Set([...Object.keys(old.fields), ...Object.keys(o.fields)])].filter((k) => JSON.stringify(old.fields[k]) !== JSON.stringify(o.fields[k]));
    if (!fields.length) continue;
    const row = { id, name: o.name, fields: {} };
    for (const k of fields) {
      if (k === 'buffers') row.fields.buffers = [...new Set([...Object.keys(old.fields.buffers ?? {}), ...Object.keys(o.fields.buffers ?? {})])].filter((n) => old.fields.buffers?.[n] !== o.fields.buffers?.[n]);
      else if (k === 'materials') row.fields.materials = o.fields.materials?.flatMap((m, i) => Object.keys({ ...m, ...old.fields.materials?.[i] }).filter((n) => m[n] !== old.fields.materials?.[i]?.[n]));
      else row.fields[k] = { before: old.fields[k], after: o.fields[k] };
    }
    if (old.vertices !== o.vertices || old.triangles !== o.triangles) row.geometry = { before: [old.vertices, old.triangles], after: [o.vertices, o.triangles] };
    changed.push(row);
  }
  for (const [id, o] of before.objects) if (!after.objects.has(id)) removed.push(short(o, id));
  const times = [], keyed = [];
  for (const id of new Set([...before.tracks.keys(), ...after.tracks.keys()])) {
    const a = before.tracks.get(id)?.keyframes ?? [], b = after.tracks.get(id)?.keyframes ?? [], old = new Map(a.map((k) => [k.time, JSON.stringify(k)])), now = new Map(b.map((k) => [k.time, JSON.stringify(k)]));
    const moved = [...new Set([...old.keys(), ...now.keys()])].filter((t) => old.get(t) !== now.get(t));
    if (moved.length) { keyed.push(id); for (const t of moved) times.push(t); }
  }
  const documents = [...new Set([...Object.keys(before.documents), ...Object.keys(after.documents)])].filter((k) => before.documents[k] !== after.documents[k]);
  const cost = (k) => total(after, k) - total(before, k);
  return {
    counts: { added: added.length, removed: removed.length, changed: changed.length }, added: added.slice(0, LIST), removed: removed.slice(0, LIST), changed: changed.slice(0, LIST),
    cost: { vertices: cost('vertices'), triangles: cost('triangles'), geometryBytes: cost('bytes') },
    affectedFrames: times.length ? { from: times.reduce((m, t) => Math.min(m, t)), to: times.reduce((m, t) => Math.max(m, t)), keyframes: times.length, tracks: keyed.length } : 'None',
    projectData: documents
  };
}
