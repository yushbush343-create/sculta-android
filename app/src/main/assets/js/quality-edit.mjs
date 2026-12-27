import { lockedSkinSlots } from './gap5-rig-host.mjs';
import { fit, weights, side } from './quality.mjs';
import { lockedVertices } from './regions.mjs';
import { levelsFor } from './multires.mjs';
import { layersFor } from './sculpt-layers.mjs';
import { organization, visibleInScene } from './outliner.mjs';
import { sceneMetadataFor } from './gap16-scene.mjs';
import { buildMeshTopology } from './mesh-edit-core.mjs';
import { repairGeometry, repairedCopy, remaining } from './quality-repair.mjs';

export function ids(raw, length) {
  if (!raw.trim()) return [];
  const result = new Set();
  for (const item of raw.split(',')) {
    if (!/^\d+(-\d+)?$/.test(item.trim())) throw Error('Use indices such as 1,3-8');
    const [a, b = a] = item.split('-').map(Number);
    if (a > b || b >= length || b - a > 20000 || result.size > 20000)
      throw Error('Index range outside the selection budget');
    for (let i = a; i <= b; i++) result.add(i);
  }
  return [...result];
}
function editable(v, m) {
  if (
    !m?.isMesh ||
    !visibleInScene(m) ||
    v.modelRoot?.getObjectById(m.id) !== m ||
    v.selectedObject !== m ||
    v.fileScenePage ||
    v.sculptStroke ||
    v.sculptMode ||
    v.weights ||
    v.paint ||
    v.retopo ||
    v.animationPlaying ||
    v.cinematicPlaying ||
    v.renderingFilm
  )
    throw Error('Select an editable mesh and finish active tools');
  for (let o = m; o; o = o.parent)
    if (organization.get(o)?.locked || sceneMetadataFor(o)?.locked) throw Error('Object locked');
  let shared = false;
  v.modelRoot.traverse((o) => {
    if (o !== m && o.geometry === m.geometry) shared = true;
  });
  if (
    shared ||
    levelsFor.has(m) ||
    layersFor.has(m) ||
    m.isInstancedMesh ||
    m.userData.scultaModifiers?.length
  )
    throw Error('Use an independent mesh with baked edits');
}
// Compare the unrestricted nearest vertex with a same-side donor. Never change
// binding indices or move a locked channel to another slot.
function donors(a, chosen, region, bones) {
  const exclude = new Set(chosen),
    p = a.position,
    rows = [];
  if (region === 'any') return () => ({});
  if (p.count * chosen.length > 2000000) throw Error('Select fewer vertices for regional transfer');
  for (let i = 0; i < p.count; i++) {
    if (exclude.has(i)) continue;
    const w = new Map();
    let sum = 0,
      valid = true,
      match = false;
    for (let k = 0; k < 4; k++) {
      const j = a.skinIndex.getComponent(i, k),
        x = a.skinWeight.getComponent(i, k);
      if (!x) continue;
      if (!bones[j] || x < 0) valid = false;
      const s = side(bones[j]);
      if (s && s !== region) valid = false;
      if (s === region) match = true;
      sum += x;
      w.set(j, (w.get(j) || 0) + x);
    }
    rows.push({ i, w, eligible: match && valid && Math.abs(sum - 1) < 1e-5 });
  }
  return (v, indices) => {
    let nearest,
      regional,
      d = Infinity,
      best = Infinity;
    for (const row of rows) {
      const length = [0, 1, 2].reduce(
        (n, k) => n + (p.getComponent(row.i, k) - p.getComponent(v, k)) ** 2,
        0,
      );
      if (length < d) {
        d = length;
        nearest = row.i;
      }
      if (row.eligible && length < best && [...row.w.keys()].every((j) => indices.includes(j))) {
        regional = row;
        best = length;
      }
    }
    return {
      nearest,
      regional: regional?.i,
      values: regional && indices.map((j, k) => (indices.indexOf(j) === k ? regional.w.get(j) || 0 : 0)),
    };
  };
}
export function prepare(v, { type, selection, region, locks, body, gap, depth }) {
  const mesh = v.selectedObject;
  editable(v, mesh);
  const g = mesh.geometry,
    a = g.attributes,
    chosen = ids(selection, a.position.count),
    locked = lockedVertices(g);
  if (!chosen.length || chosen.some((i) => locked?.[i])) throw Error('Choose unlocked vertex IDs');
  const field = type === 'fit' ? 'position' : 'skinWeight',
    attr = a[field];
  if (
    !attr ||
    !(attr.array instanceof Float32Array) ||
    attr.isInterleavedBufferAttribute ||
    attr.itemSize !== (type === 'fit' ? 3 : 4)
  )
    throw Error('Requires packed float positions or four skin weights');
  const state = (m) => {
    m.updateWorldMatrix(true, false);
    return [
      m.uuid,
      m.geometry.uuid,
      ...m.matrixWorld.elements,
      ...[m.geometry.index, ...Object.values(m.geometry.attributes)].map((x) => x?.version),
    ];
  };
  const stamp = () =>
    JSON.stringify([
      state(mesh),
      body && state(body),
      lockedSkinSlots(mesh),
      mesh.skeleton?.bones.map((b) => b.name),
    ]);
  // BufferAttribute setters do not increment version until needsUpdate is set.
  const sources = type === 'fit' ? [body?.geometry?.attributes.position, body?.geometry?.index] :
    [a.position, a.skinIndex];
  let guardBytes = 0;
  const snapshots = sources.filter(Boolean).map((source) => {
    guardBytes += source.array.byteLength;
    if (guardBytes > 16 * 1024 * 1024) throw Error('Preview inputs exceed 16 MiB');
    return source.array.slice();
  });
  const staleInputs = () => {
    const current = type === 'fit' ? [body?.geometry?.attributes.position, body?.geometry?.index] :
      [mesh.geometry.attributes.position, mesh.geometry.attributes.skinIndex];
    return current.some((x, i) => x !== sources[i] || (x && (x.array.length !== snapshots[i].length ||
      snapshots[i].some((value, j) => value !== x.array[j]))));
  };
  const original = stamp(),
    before = attr.array.slice();
  let after, changes, residual, skippedDepth, seams;
  if (type === 'fit') {
    if (
      !body?.isMesh ||
      mesh.isSkinnedMesh ||
      body.isSkinnedMesh ||
      mesh.morphTargetInfluences ||
      body.morphTargetInfluences ||
      !mesh.matrixWorld.determinant()
    )
      throw Error('Fit static meshes with invertible transforms');
    ({ after, changes, residual, skippedDepth, seams } = fit(mesh, body, chosen, gap, depth));
    const moved = new Set(changes.map((c) => c.vertex));
    const coords = new Map();
    for (let i = 0; i < a.position.count; i++) {
      const key = before.subarray(i * 3, i * 3 + 3).join(',');
      if (coords.has(key) && coords.get(key) !== moved.has(i)) throw Error('Select both sides of the seam');
      coords.set(key, moved.has(i));
    }
  } else {
    const bones = mesh.skeleton.bones.map((b) => b.name),
      fixed = [...ids(locks, bones.length), ...lockedSkinSlots(mesh)],
      donor = donors(a, chosen, region, bones);
    after = before.slice();
    changes = [];
    for (const i of chosen) {
      const w = Array.from(before.subarray(i * 4, i * 4 + 4)),
        indices = Array.from({ length: 4 }, (_, j) => a.skinIndex.getComponent(i, j));
      const r = weights({ weights: w, indices, bones, region, locks: fixed });
      if (r.wrong.length || r.sum === 0) {
        const { nearest, regional, values } = donor(i, indices);
        Object.assign(r, { nearest, regional });
        if (values) {
          const candidate = values.map((x, k) => (fixed.includes(indices[k]) ? w[k] : x));
          r.after = weights({ weights: candidate, indices, bones, region, locks: fixed }).after;
        }
      }
      after.set(r.after, i * 4);
      if (w.some((x, j) => x !== after[i * 4 + j])) changes.push({ vertex: i, indices, before: w, ...r });
    }
  }
  if (!changes.length || after.every((x, i) => x === before[i]))
    throw Error('No change for the chosen region');
  if (!after.every(Number.isFinite)) throw Error('Invalid result');
  return {
    report: {
      object: mesh.name,
      field,
      changed: changes.length,
      examples: changes.slice(0, 16),
      residual,
      skippedDepth,
      seams,
      bytes: after.byteLength,
      guardBytes,
      affectedFrames: type === 'fit' ? 'Static geometry' : 'All poses using these weights',
    },
    apply() {
      editable(v, mesh);
      const protectedNow = lockedVertices(g);
      if (
        original !== stamp() || staleInputs() ||
        g.attributes[field] !== attr ||
        before.some((x, i) => attr.array[i] !== x) ||
        chosen.some((i) => protectedNow?.[i]) ||
        (body && v.modelRoot.getObjectById(body.id) !== body)
      )
        throw Error('Stale preview');
      const entry = swapQuality(v, { mesh, field, attr, data: after, kind: 'quality' });
      v.editHistory.push(entry);
      v.hasEdits = true;
      v.trimEditHistory();
      v.onEditChange(v.describeEditState());
    },
  };
}
export function watchGeometry(g) {
  const list = () => [
    ['index', g.index],
    ...Object.entries(g.attributes),
    ...Object.entries(g.morphAttributes).flatMap(([name, attrs]) =>
      attrs.map((attr, i) => ['morph.' + name + '.' + i, attr])),
  ].filter(([, attr]) => attr);
  const layout = () => JSON.stringify([g.drawRange, g.groups, g.morphTargetsRelative]);
  const initial = layout();
  let bytes = 0;
  const entries = list().map(([name, attr]) => {
    bytes += attr.array.byteLength;
    if (bytes > 16 * 1024 * 1024) throw Error('Geometry review exceeds 16 MiB');
    return { name, attr, version: attr.version, data: attr.array.slice() };
  });
  return {
    bytes,
    changed() {
      const current = list();
      return layout() !== initial || entries.length !== current.length ||
        entries.some(({ name, attr, version, data }, i) =>
          name !== current[i][0] || attr !== current[i][1] || version !== attr.version ||
          data.length !== attr.array.length || data.some((x, j) => x !== attr.array[j]));
    },
  };
}

export function prepareRepair(v) {
  const mesh = v.selectedObject;
  editable(v, mesh);
  if (v.componentMode !== 'object') throw Error('Leave point, edge and face mode first');
  const g = mesh.geometry,
    stamp = () => JSON.stringify([mesh.uuid, g.uuid, ...[g.index, ...Object.values(g.attributes)].map((x) => x?.version), [...(lockedVertices(g) || [])].join('')]),
    guard = watchGeometry(g),
    original = stamp(),
    r = repairGeometry(g);
  const candidate = r.changed ? repairedCopy(g, r) : null,
    probe = candidate && mesh.clone(false);
  if (probe) probe.geometry = candidate;
  return {
    mesh,
    copy: candidate,
    report: { object: mesh.name, objectId: mesh.uuid, guardBytes: guard.bytes, affectedFrames: 'All poses using this mesh', changed: r.changed, ...r.report, needsYou: remaining(probe || mesh) },
    dispose: () => candidate?.dispose(),
    apply() {
      if (!r.changed) throw Error('Nothing to repair');
      editable(v, mesh);
      if (mesh.geometry !== g || guard.changed() || original !== stamp())
        throw Error('Stale preview');
      v.editHistory.push(swapQuality(v, { mesh, field: 'topology', kind: 'quality', index: r.index, normal: r.normal, tangent: r.tangent, groups: r.groups }));
      v.hasEdits = true;
      v.trimEditHistory();
      v.onEditChange(v.describeEditState());
    },
  };
}
function swapTopology(v, entry) {
  const { mesh } = entry,
    g = mesh.geometry,
    prior = { ...entry, hadEdits: v.hasEdits, index: g.index, normal: g.attributes.normal ?? null, tangent: g.attributes.tangent ?? null, groups: g.groups };
  g.setIndex(entry.index);
  for (const k of ['normal', 'tangent']) entry[k] ? g.setAttribute(k, entry[k]) : g.deleteAttribute(k);
  g.groups = entry.groups;
  // Point, edge and face tools need this map. A broken mesh has none, a repaired one gains it.
  v.topologyByObject?.delete(mesh.uuid);
  if (v.topologyByObject && !mesh.isSkinnedMesh)
    try {
      v.topologyByObject.set(mesh.uuid, buildMeshTopology(g.attributes.position.array, g.index.array));
    } catch {
      // Undo can bring back faces the map refuses; the tools stay off, as they were on import.
    }
  return prior;
}
export function swapQuality(v, entry) {
  if (entry.field === 'topology') return swapTopology(v, entry);
  const { mesh, field, attr, data } = entry,
    g = mesh.geometry;
  if (g.attributes[field] !== attr) throw Error('Repair target changed');
  const prior = { ...entry, data: attr.array.slice(), hadEdits: v.hasEdits };
  if (field === 'position') prior.normal = g.attributes.normal?.clone() ?? null;
  attr.array.set(data);
  attr.needsUpdate = true;
  if (field === 'position') {
    if (!('normal' in entry)) g.computeVertexNormals();
    else if (entry.normal) g.setAttribute('normal', entry.normal);
    else g.deleteAttribute('normal');
    g.computeBoundingBox();
    g.computeBoundingSphere();
  }
  if (mesh.isSkinnedMesh) {
    mesh.boundingBox = null;
    mesh.boundingSphere = null;
  }
  return prior;
}
