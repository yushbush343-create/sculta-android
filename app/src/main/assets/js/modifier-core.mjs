import {defaults,validateAdvanced,advanced,budget} from './advanced-modifiers.mjs';
import { buildMeshTopology, bevelSelectedEdges } from './mesh-edit-core.mjs';

const AXES = new Set(['x', 'y', 'z']);

function finite(value, label, minimum = 0) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < minimum) throw new RangeError(`Modifier ${label} must be a finite number >= ${minimum}.`);
  return number;
}

function cloneMesh(mesh) {
  if (!mesh?.positions || !mesh?.indices || mesh.positions.length < 9 || mesh.positions.length % 3 || mesh.indices.length < 3 || mesh.indices.length % 3) {
    throw new TypeError('A valid indexed triangle mesh is required.');
  }
  buildMeshTopology(mesh.positions, mesh.indices);
  return { ...(mesh.uv ? {uv:new Float32Array(mesh.uv)} : {}), positions: new Float32Array(mesh.positions), indices: new Uint32Array(mesh.indices) };
}

export function createModifier(type, id) {
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('Modifier ID is required.');
  if(Object.hasOwn(defaults,type)) return {id,type,enabled:true,...defaults[type]};
  if (type === 'bevel') return { id, type, enabled: true, width: 0.05, segments: 1, angle: 30 };
  if (type === 'mirror') return { id, type, enabled: true, axis: 'x', merge: true, mergeThreshold: 0.0001 };
  throw new TypeError(`Unsupported modifier type: ${String(type)}.`);
}

function validateModifier(modifier) {
  if (!modifier || typeof modifier.id !== 'string' || !modifier.id.trim()) throw new TypeError('Modifier ID is required.');
  if (typeof modifier.enabled !== 'boolean') throw new TypeError('Modifier enabled must be a boolean.');
  if(Object.hasOwn(defaults,modifier.type)) validateAdvanced(modifier);
  else if (modifier.type === 'bevel') {
    finite(modifier.width, 'width');
    finite(modifier.segments, 'segments', 1);
    if (!Number.isInteger(Number(modifier.segments)) || Number(modifier.segments) > 8) throw new RangeError('Modifier segments must be an integer from 1 to 8.');
    finite(modifier.angle, 'angle');
    if (Number(modifier.angle) > 180) throw new RangeError('Modifier angle must not exceed 180 degrees.');
  } else if (modifier.type === 'mirror') {
    if (!AXES.has(modifier.axis)) throw new TypeError('Modifier axis must be x, y, or z.');
    if (typeof modifier.merge !== 'boolean') throw new TypeError('Modifier merge must be a boolean.');
    finite(modifier.mergeThreshold, 'mergeThreshold');
  } else throw new TypeError(`Unsupported modifier type: ${String(modifier.type)}.`);
  return modifier;
}

export function updateModifier(stack, id, changes) {
  const index = stack.findIndex((modifier) => modifier.id === id);
  if (index < 0) throw new RangeError(`Modifier ${id} was not found.`);
  const next = stack.map((modifier, itemIndex) => itemIndex === index
    ? validateModifier({ ...modifier, ...changes, id: modifier.id, type: modifier.type })
    : { ...modifier });
  return next;
}

export function moveModifier(stack, id, offset) {
  const index = stack.findIndex((modifier) => modifier.id === id);
  if (index < 0) throw new RangeError(`Modifier ${id} was not found.`);
  if (!Number.isInteger(offset)) throw new TypeError('Modifier stack offset must be an integer.');
  const target = Math.max(0, Math.min(stack.length - 1, index + offset));
  const next = stack.map((modifier) => ({ ...modifier }));
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function removeModifier(stack, id) {
  return stack.filter((modifier) => modifier.id !== id).map((modifier) => ({ ...modifier }));
}

function mirrorMesh(mesh, modifier) {
  const axisIndex = { x: 0, y: 1, z: 2 }[modifier.axis];
  const axisOffset = axisIndex;
  const threshold = modifier.merge ? Number(modifier.mergeThreshold) : 0;
  const positions = Array.from(mesh.positions, Number);
  const indices = Array.from(mesh.indices, Number);
  const coords=mesh.uv ? Array.from(mesh.uv) : null;
  const mirroredIds = new Map();
  const originalVertexCount = positions.length / 3;
  const keyFor = (x, y, z) => `${x.toFixed(7)}:${y.toFixed(7)}:${z.toFixed(7)}`;
  const seam = new Map();
  if (modifier.merge) {
    for (let vertex = 0; vertex < originalVertexCount; vertex += 1) {
      const offset = vertex * 3;
      if (Math.abs(positions[offset + axisOffset]) <= threshold) {
        seam.set(keyFor(positions[offset], positions[offset + 1], positions[offset + 2]), vertex);
      }
    }
  }
  for (let vertex = 0; vertex < originalVertexCount; vertex += 1) {
    const offset = vertex * 3;
    const point = [positions[offset], positions[offset + 1], positions[offset + 2]];
    point[axisIndex] = -point[axisIndex];
    if (modifier.merge && Math.abs(positions[offset + axisOffset]) <= threshold) {
      mirroredIds.set(vertex, seam.get(keyFor(...point)) ?? vertex);
      continue;
    }
    const id = positions.length / 3;
    positions.push(...point);
    coords?.push(mesh.uv[2*vertex],mesh.uv[2*vertex+1]);
    mirroredIds.set(vertex, id);
  }
  const originalIndexCount = indices.length;
  for (let offset = 0; offset < originalIndexCount; offset += 3) {
    indices.push(mirroredIds.get(indices[offset]), mirroredIds.get(indices[offset + 2]), mirroredIds.get(indices[offset + 1]));
  }
  return { ...(coords ? {uv:new Float32Array(coords)} : {}), positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

function bevelMesh(mesh, modifier) {
  const topology = buildMeshTopology(mesh.positions, mesh.indices);
  const selected = [];
  const occupiedFaces = new Set();
  const threshold = Number(modifier.angle) * Math.PI / 180;
  for (let edgeId = 0; edgeId < topology.edges.length; edgeId += 1) {
    const edge = topology.edges[edgeId];
    if (edge.faces.length !== 2 || edge.faces.some((face) => occupiedFaces.has(face))) continue;
    const normal = (faceId) => {
      const face = topology.faces[faceId];
      const point = (vertex) => Array.from(mesh.positions.slice(vertex * 3, vertex * 3 + 3), Number);
      const [a, b, c] = face.map(point);
      const ab = b.map((value, i) => value - a[i]);
      const ac = c.map((value, i) => value - a[i]);
      const n = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]];
      const length = Math.hypot(...n) || 1;
      return n.map((value) => value / length);
    };
    const [a, b] = edge.faces.map(normal);
    const angle = Math.acos(Math.max(-1, Math.min(1, a[0]*b[0]+a[1]*b[1]+a[2]*b[2])));
    if (angle + 1e-8 < threshold) continue;
    selected.push(edgeId);
    edge.faces.forEach((face) => occupiedFaces.add(face));
  }
  if (!selected.length || Number(modifier.width) === 0) return mesh;
  return bevelSelectedEdges(mesh.positions, mesh.indices, selected, Number(modifier.width),mesh.uv);
}

/** Evaluate enabled modifiers in stack order from an immutable base mesh. */
export function evaluateModifierStack(baseMesh, stack = []) {
  let result = cloneMesh(baseMesh);
  const ids = new Set();
  for (const raw of stack) {
    const modifier = validateModifier(raw);
    if (ids.has(modifier.id)) throw new TypeError(`Duplicate modifier ID: ${modifier.id}.`);
    ids.add(modifier.id);
    if (!modifier.enabled) continue;
    budget(result.positions.length/3,result.indices.length/3);
    if (modifier.type === 'mirror') result = mirrorMesh(result, modifier);
    else if (modifier.type === 'bevel') result = bevelMesh(result, modifier);
    else result=advanced(result,modifier);
    budget(result.positions.length/3,result.indices.length/3);
    if(!result.positions.every(Number.isFinite) || (result.uv && !result.uv.every(Number.isFinite)))
      throw Error('Modifier produced invalid coordinates.');
  }
  return result;
}

export function restoreModifiers(saved) {
  const { stack, positions, indices, uv } = saved;
  if (!Array.isArray(stack) || !stack.length || stack.length > 64 ||
      !Array.isArray(positions) || !positions.every(Number.isFinite) ||
      !Array.isArray(indices) || !indices.every(i => Number.isInteger(i) && i >= 0 && i < positions.length / 3) ||
      (uv != null && (!Array.isArray(uv) || uv.length !== positions.length / 3 * 2 || !uv.every(Number.isFinite)))) {
    throw Error('Invalid modifier base.');
  }
  const ids = new Set();
  for (const item of stack) {
    validateModifier(item);
    if (ids.has(item.id)) throw Error('Duplicate modifier ID.');
    ids.add(item.id);
  }
  const base = cloneMesh({positions, indices, uv: uv && new Float32Array(uv)});
  if (!base.positions.every(Number.isFinite) || (base.uv && !base.uv.every(Number.isFinite))) throw Error('Invalid modifier coordinates.');
  return { base, stack };
}
