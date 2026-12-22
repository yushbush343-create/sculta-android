// G5.01: Rigid blocky/segmented character rigging.
// Binds individually editable mesh segments with exact rigid 1.0 weights while
// preserving pivots, connectors, mesh proportions, and collision intent.
// All editor operations are pure (doc, args) => Result<newDoc> for snapshot-safe undo/redo.

import { createRig } from './rigging-core.mjs';
import {
  RIG_CONVENTIONS,
  createRigExtension,
  failResult,
  inverseBindMatrices,
  makeIssue,
  multiply,
  okResult,
  quatFromAxisAngle,
  transformPoint,
  validateRigExtension,
  validateSkinBinding,
  worldPoseMatrices,
  worldRestMatrices
} from './rig-contract.mjs';

const VALID_COLLISION_TYPES = new Set(['box', 'sphere', 'capsule', 'hull', 'none']);
const VALID_CONNECTOR_MODES = new Set(['rigid-socket', 'hinge', 'ball', 'weld']);

function isFiniteVec3(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function validateMeshData(mesh) {
  const issues = [];
  if (!mesh || !mesh.positions || typeof mesh.positions.length !== 'number') {
    issues.push(makeIssue('RIGID_INVALID_MESH', 'error', 'Mesh positions array is required.'));
    return { ok: false, issues, vertexCount: 0 };
  }
  const pos = mesh.positions;
  if (pos.length < 9 || pos.length % 3 !== 0) {
    issues.push(makeIssue('RIGID_INVALID_MESH', 'error', 'Mesh positions must be a flat XYZ array with at least 3 vertices.'));
    return { ok: false, issues, vertexCount: 0 };
  }
  for (let i = 0; i < pos.length; i++) {
    if (!Number.isFinite(pos[i])) {
      issues.push(makeIssue('RIGID_INVALID_MESH', 'error', `Mesh position component ${i} is non-finite.`));
      return { ok: false, issues, vertexCount: 0 };
    }
  }
  const vertexCount = pos.length / 3;
  if (mesh.indices != null) {
    const idx = mesh.indices;
    if (idx.length % 3 !== 0) {
      issues.push(makeIssue('RIGID_INVALID_MESH', 'error', 'Mesh index length must be a multiple of 3.'));
      return { ok: false, issues, vertexCount };
    }
    for (let i = 0; i < idx.length; i++) {
      const v = idx[i];
      if (!Number.isInteger(v) || v < 0 || v >= vertexCount) {
        issues.push(makeIssue('RIGID_INVALID_MESH', 'error', `Mesh index ${i} (${v}) is out of range [0, ${vertexCount - 1}].`));
        return { ok: false, issues, vertexCount };
      }
    }
  }
  return { ok: true, issues, vertexCount };
}

function validateCollisionIntent(collision, segId) {
  if (collision == null) return null;
  if (typeof collision !== 'object' || Array.isArray(collision)) {
    return makeIssue('RIGID_INVALID_COLLISION', 'error', `Segment "${segId}" collision must be an object.`);
  }
  if (!VALID_COLLISION_TYPES.has(collision.type)) {
    return makeIssue(
      'RIGID_INVALID_COLLISION',
      'error',
      `Segment "${segId}" collision type "${String(collision.type)}" must be one of ${[...VALID_COLLISION_TYPES].join(', ')}.`
    );
  }
  if (collision.radius !== undefined && (!Number.isFinite(collision.radius) || collision.radius < 0)) {
    return makeIssue('RIGID_INVALID_COLLISION', 'error', `Segment "${segId}" collision radius must be non-negative and finite.`);
  }
  if (collision.halfExtents !== undefined && (!isFiniteVec3(collision.halfExtents) || collision.halfExtents.some((n) => n < 0))) {
    return makeIssue('RIGID_INVALID_COLLISION', 'error', `Segment "${segId}" collision halfExtents must be 3 non-negative finite numbers.`);
  }
  return null;
}

function triArea(positions, a, b, c) {
  const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
  const bx = positions[b * 3] - ax, by = positions[b * 3 + 1] - ay, bz = positions[b * 3 + 2] - az;
  const cx = positions[c * 3] - ax, cy = positions[c * 3 + 1] - ay, cz = positions[c * 3 + 2] - az;
  const nx = by * cz - bz * cy;
  const ny = bz * cx - bx * cz;
  const nz = bx * cy - by * cx;
  return 0.5 * Math.hypot(nx, ny, nz);
}

function segmentVertices(seg, vertexCount) {
  if (Array.isArray(seg.vertexIndices) || seg.vertexIndices instanceof Uint32Array || seg.vertexIndices instanceof Int32Array) {
    return Array.from(seg.vertexIndices);
  }
  if (Number.isInteger(seg.startVertex) && Number.isInteger(seg.endVertex)) {
    const out = [];
    for (let v = seg.startVertex; v < seg.endVertex; v++) {
      if (v >= 0 && v < vertexCount) out.push(v);
      else return null;
    }
    return out;
  }
  return null;
}

function computeBox(positions, verts) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let cx = 0, cy = 0, cz = 0;
  for (const v of verts) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
    cx += x; cy += y; cz += z;
  }
  const inv = verts.length ? 1 / verts.length : 0;
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    centroid: [cx * inv, cy * inv, cz * inv]
  };
}

function inferSide(boneId) {
  if (/\.L$/i.test(boneId) || /^Left/i.test(boneId)) return 'L';
  if (/\.R$/i.test(boneId) || /^Right/i.test(boneId)) return 'R';
  return 'C';
}

export function detectConnectedSegments(positions, indices = null) {
  if (!positions || positions.length < 3 || positions.length % 3 !== 0) {
    throw new TypeError('Positions must be a flat XYZ array.');
  }
  const vertexCount = positions.length / 3;
  const parent = new Int32Array(vertexCount);
  const rank = new Uint8Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;

  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) parent[ra] = rb;
    else if (rank[ra] > rank[rb]) parent[rb] = ra;
    else { parent[rb] = ra; rank[ra]++; }
  };

  if (indices && indices.length >= 3) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      union(a, b);
      union(b, c);
    }
  }

  const groups = new Map();
  for (let v = 0; v < vertexCount; v++) {
    const r = find(v);
    let g = groups.get(r);
    if (!g) {
      g = { vertexIndices: [], triangleCount: 0, zeroAreaTriangles: 0, surfaceArea: 0 };
      groups.set(r, g);
    }
    g.vertexIndices.push(v);
  }

  if (indices && indices.length >= 3) {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      const g = groups.get(find(a));
      g.triangleCount++;
      const area = triArea(positions, a, b, c);
      g.surfaceArea += area;
      if (area < 1e-10) g.zeroAreaTriangles++;
    }
  }

  let idx = 0;
  return [...groups.values()].map((g) => {
    const box = computeBox(positions, g.vertexIndices);
    return {
      index: idx++,
      vertexIndices: g.vertexIndices,
      triangleCount: g.triangleCount,
      zeroAreaTriangles: g.zeroAreaTriangles,
      surfaceArea: g.surfaceArea,
      ...box
    };
  });
}

function cloneExtension(rig, existingExt) {
  if (existingExt && typeof existingExt === 'object') {
    const check = validateRigExtension(rig, existingExt);
    if (check.ok) return structuredClone(check.value);
  }
  return createRigExtension();
}

export function bindRigidSegments(rig, mesh, segments, options = {}) {
  const issues = [];
  if (!rig || !Array.isArray(rig.bones) || !rig.bones.length) {
    return failResult([makeIssue('RIGID_INVALID_RIG', 'error', 'A valid rig with bones is required.')]);
  }
  const meshCheck = validateMeshData(mesh);
  if (!meshCheck.ok) return failResult(meshCheck.issues);
  const { vertexCount } = meshCheck;

  if (!Array.isArray(segments) || !segments.length) {
    return failResult([makeIssue('RIGID_NO_SEGMENTS', 'error', 'At least one rigid segment is required.')]);
  }

  const strict = options.strict !== undefined ? Boolean(options.strict) : true;
  const fallbackBoneId = options.fallbackBoneId ?? rig.rootId ?? rig.bones[0].id;
  const boneIds = rig.bones.map((b) => b.id);
  const boneIndexById = new Map(boneIds.map((id, i) => [id, i]));
  const worldRest = worldRestMatrices(rig);

  if (!boneIndexById.has(fallbackBoneId)) {
    return failResult([makeIssue('RIGID_UNKNOWN_BONE', 'error', `Fallback bone "${fallbackBoneId}" does not exist in rig.`)]);
  }

  const ownerBoneIdx = new Int32Array(vertexCount).fill(-1);
  const seenSegIds = new Set();
  const extension = cloneExtension(rig, options.extension);
  const segmentDetails = [];

  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') {
      issues.push(makeIssue('RIGID_INVALID_SEGMENT', 'error', 'Each segment must be an object.'));
      continue;
    }
    const segId = typeof seg.id === 'string' ? seg.id.trim() : '';
    if (!segId) {
      issues.push(makeIssue('RIGID_INVALID_SEGMENT', 'error', 'Each segment requires a non-empty id.'));
      continue;
    }
    if (seenSegIds.has(segId)) {
      issues.push(makeIssue('RIGID_DUPLICATE_SEGMENT', 'error', `Duplicate segment id "${segId}".`));
      continue;
    }
    seenSegIds.add(segId);

    const bi = boneIndexById.get(seg.boneId);
    if (bi === undefined) {
      issues.push(makeIssue('RIGID_UNKNOWN_BONE', 'error', `Segment "${segId}" references unknown bone "${String(seg.boneId)}".`, { boneId: seg.boneId }));
      continue;
    }

    const colErr = validateCollisionIntent(seg.collision, segId);
    if (colErr) {
      issues.push(colErr);
      continue;
    }

    if (seg.pivot !== undefined && !isFiniteVec3(seg.pivot)) {
      issues.push(makeIssue('RIGID_INVALID_PIVOT', 'error', `Segment "${segId}" pivot must be 3 finite numbers.`, { boneId: seg.boneId }));
      continue;
    }

    if (seg.connector != null) {
      if (typeof seg.connector !== 'object' || (seg.connector.anchor !== undefined && !isFiniteVec3(seg.connector.anchor))) {
        issues.push(makeIssue('RIGID_INVALID_CONNECTOR', 'error', `Segment "${segId}" connector requires a valid anchor.`, { boneId: seg.boneId }));
        continue;
      }
      if (seg.connector.mode !== undefined && !VALID_CONNECTOR_MODES.has(seg.connector.mode)) {
        issues.push(makeIssue('RIGID_INVALID_CONNECTOR', 'error', `Segment "${segId}" connector mode "${seg.connector.mode}" is invalid.`, { boneId: seg.boneId }));
        continue;
      }
    }

    const verts = segmentVertices(seg, vertexCount);
    if (!verts || !verts.length) {
      issues.push(makeIssue('RIGID_INVALID_RANGE', 'error', `Segment "${segId}" has an invalid or empty vertex assignment.`, { boneId: seg.boneId }));
      continue;
    }

    let overlapCount = 0;
    for (const v of verts) {
      if (v < 0 || v >= vertexCount) {
        issues.push(makeIssue('RIGID_VERTEX_RANGE', 'error', `Segment "${segId}" vertex ${v} is out of range.`, { vertex: v }));
        continue;
      }
      if (ownerBoneIdx[v] !== -1) overlapCount++;
      ownerBoneIdx[v] = bi;
    }
    if (overlapCount > 0) {
      const msg = `Segment "${segId}" overlaps ${overlapCount} vertices already assigned to another segment.`;
      issues.push(makeIssue('RIGID_VERTEX_OVERLAP', strict ? 'error' : 'warning', msg, { boneId: seg.boneId }));
    }

    const box = computeBox(mesh.positions, verts);
    const wm = worldRest[bi];
    const pivot = seg.pivot ? [...seg.pivot] : [wm[12], wm[13], wm[14]];
    const prevMeta = extension.boneMeta[seg.boneId] ?? {};
    const prevTags = Array.isArray(prevMeta.tags) ? prevMeta.tags : [];
    const tags = prevTags.includes('rigid') ? [...prevTags] : [...prevTags, 'rigid'];

    extension.boneMeta[seg.boneId] = {
      ...prevMeta,
      side: prevMeta.side ?? inferSide(seg.boneId),
      tags,
      rigidSegmentId: segId,
      attachment: {
        ...(prevMeta.attachment ?? {}),
        pivot,
        proportions: box.size,
        centroid: box.centroid,
        ...(seg.collision ? { collision: structuredClone(seg.collision) } : {}),
        ...(seg.connector ? { connector: structuredClone(seg.connector) } : {})
      }
    };

    segmentDetails.push({
      id: segId,
      boneId: seg.boneId,
      vertexCount: verts.length,
      size: box.size,
      pivot
    });
  }

  if (issues.some((i) => i.severity === 'error')) {
    return failResult(issues);
  }

  let unassignedCount = 0;
  const fallbackIdx = boneIndexById.get(fallbackBoneId);
  for (let v = 0; v < vertexCount; v++) {
    if (ownerBoneIdx[v] === -1) {
      unassignedCount++;
      if (!strict) ownerBoneIdx[v] = fallbackIdx;
    }
  }
  if (unassignedCount > 0) {
    if (strict) {
      issues.push(makeIssue('RIGID_UNASSIGNED_VERTICES', 'error', `${unassignedCount} vertices are not assigned to any rigid segment.`));
      return failResult(issues);
    }
    issues.push(makeIssue(
      'RIGID_UNASSIGNED_FALLBACK',
      'warning',
      `${unassignedCount} unassigned vertices bound rigidly to fallback bone "${fallbackBoneId}".`,
      { boneId: fallbackBoneId }
    ));
  }

  const influencesPerVertex = RIG_CONVENTIONS.defaultInfluencesPerVertex;
  const IndexArray = boneIds.length > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(vertexCount * influencesPerVertex);
  const weights = new Float32Array(vertexCount * influencesPerVertex);
  for (let v = 0; v < vertexCount; v++) {
    const base = v * influencesPerVertex;
    indices[base] = ownerBoneIdx[v];
    weights[base] = 1;
  }

  const binding = { vertexCount, influencesPerVertex, boneIds, indices, weights };
  const skinCheck = validateSkinBinding(binding, rig);
  if (!skinCheck.ok) return failResult([...issues, ...skinCheck.issues]);

  const extCheck = validateRigExtension(rig, extension);
  if (!extCheck.ok) return failResult([...issues, ...extCheck.issues]);

  return okResult({
    binding,
    extension: extCheck.value,
    segmentReport: {
      segmentCount: segmentDetails.length,
      unassignedCount,
      vertexCount,
      segments: segmentDetails
    }
  }, issues);
}

// ---------- Pure (doc, args) => Result<newDoc> Editor Ops ----------

function cloneDoc(doc) {
  return {
    ...doc,
    extension: doc.extension ? structuredClone(doc.extension) : createRigExtension(),
    segments: Array.isArray(doc.segments) ? structuredClone(doc.segments) : []
  };
}

export function bindRigidSegmentsOp(doc, args = {}) {
  if (!doc?.rig || !doc?.mesh) {
    return failResult([makeIssue('RIGID_INVALID_DOC', 'error', 'Document must contain rig and mesh.')]);
  }
  const segments = args.segments ?? doc.segments;
  const res = bindRigidSegments(doc.rig, doc.mesh, segments, {
    strict: args.strict,
    fallbackBoneId: args.fallbackBoneId,
    extension: doc.extension
  });
  if (!res.ok) return res;
  return okResult({
    ...doc,
    segments: structuredClone(segments),
    binding: res.value.binding,
    extension: res.value.extension,
    segmentReport: res.value.segmentReport
  }, res.issues);
}

export function assignSegmentBoneOp(doc, args = {}) {
  const { segmentId, boneId } = args;
  if (!doc?.rig || !Array.isArray(doc.segments)) {
    return failResult([makeIssue('RIGID_INVALID_DOC', 'error', 'Document must contain rig and segments.')]);
  }
  if (!doc.rig.boneIndexById?.has(boneId) && !doc.rig.bones?.some((b) => b.id === boneId)) {
    return failResult([makeIssue('RIGID_UNKNOWN_BONE', 'error', `Unknown boneId "${String(boneId)}".`, { boneId })]);
  }
  const idx = doc.segments.findIndex((s) => s.id === segmentId);
  if (idx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', `Unknown segmentId "${String(segmentId)}".`)]);
  }
  const next = cloneDoc(doc);
  const oldBoneId = next.segments[idx].boneId;
  next.segments[idx] = { ...next.segments[idx], boneId };
  if (oldBoneId !== boneId && !next.segments.some((s) => s.boneId === oldBoneId) && next.extension?.boneMeta?.[oldBoneId]) {
    delete next.extension.boneMeta[oldBoneId].rigidSegmentId;
  }
  return bindRigidSegmentsOp(next, { segments: next.segments, strict: args.strict ?? true });
}

export function setSegmentPivotOp(doc, args = {}) {
  const { segmentId, pivot, connector } = args;
  if (!isFiniteVec3(pivot)) {
    return failResult([makeIssue('RIGID_INVALID_PIVOT', 'error', 'Pivot must be 3 finite numbers.')]);
  }
  const idx = doc?.segments?.findIndex((s) => s.id === segmentId) ?? -1;
  if (idx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', `Unknown segmentId "${String(segmentId)}".`)]);
  }
  const next = cloneDoc(doc);
  next.segments[idx] = {
    ...next.segments[idx],
    pivot: [...pivot],
    ...(connector !== undefined ? { connector: structuredClone(connector) } : {})
  };
  const boneId = next.segments[idx].boneId;
  const meta = next.extension.boneMeta[boneId] ?? { tags: ['rigid'], rigidSegmentId: segmentId };
  next.extension.boneMeta[boneId] = {
    ...meta,
    attachment: {
      ...(meta.attachment ?? {}),
      pivot: [...pivot],
      ...(connector !== undefined ? { connector: structuredClone(connector) } : {})
    }
  };
  const extCheck = validateRigExtension(next.rig, next.extension);
  if (!extCheck.ok) return failResult(extCheck.issues);
  next.extension = extCheck.value;
  return okResult(next);
}

export function setSegmentCollisionOp(doc, args = {}) {
  const { segmentId, collision } = args;
  const err = validateCollisionIntent(collision, segmentId);
  if (err) return failResult([err]);
  const idx = doc?.segments?.findIndex((s) => s.id === segmentId) ?? -1;
  if (idx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', `Unknown segmentId "${String(segmentId)}".`)]);
  }
  const next = cloneDoc(doc);
  next.segments[idx] = { ...next.segments[idx], collision: structuredClone(collision) };
  const boneId = next.segments[idx].boneId;
  const meta = next.extension.boneMeta[boneId] ?? { tags: ['rigid'], rigidSegmentId: segmentId };
  next.extension.boneMeta[boneId] = {
    ...meta,
    attachment: { ...(meta.attachment ?? {}), collision: structuredClone(collision) }
  };
  const extCheck = validateRigExtension(next.rig, next.extension);
  if (!extCheck.ok) return failResult(extCheck.issues);
  next.extension = extCheck.value;
  return okResult(next);
}

export function addRigidConnectorOp(doc, args = {}) {
  const { fromSegmentId, toSegmentId, anchor, mode = 'rigid-socket' } = args;
  if (!isFiniteVec3(anchor)) {
    return failResult([makeIssue('RIGID_INVALID_CONNECTOR', 'error', 'Connector anchor must be 3 finite numbers.')]);
  }
  if (!VALID_CONNECTOR_MODES.has(mode)) {
    return failResult([makeIssue('RIGID_INVALID_CONNECTOR', 'error', `Invalid connector mode "${mode}".`)]);
  }
  const fromSeg = doc?.segments?.find((s) => s.id === fromSegmentId);
  const toIdx = doc?.segments?.findIndex((s) => s.id === toSegmentId) ?? -1;
  if (!fromSeg || toIdx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', 'Both fromSegmentId and toSegmentId must exist.')]);
  }
  const connector = { parentBoneId: fromSeg.boneId, parentSegmentId: fromSeg.id, anchor: [...anchor], mode };
  const next = cloneDoc(doc);
  next.segments[toIdx] = { ...next.segments[toIdx], connector };
  const toBoneId = next.segments[toIdx].boneId;
  const meta = next.extension.boneMeta[toBoneId] ?? { tags: ['rigid'], rigidSegmentId: toSegmentId };
  next.extension.boneMeta[toBoneId] = {
    ...meta,
    attachment: { ...(meta.attachment ?? {}), connector }
  };
  const extCheck = validateRigExtension(next.rig, next.extension);
  if (!extCheck.ok) return failResult(extCheck.issues);
  next.extension = extCheck.value;
  return okResult(next);
}

export function splitRigidSegmentOp(doc, args = {}) {
  const { segmentId, newSegmentId, newBoneId, vertexIndices, pivot } = args;
  if (!doc?.rig || !doc?.mesh || !Array.isArray(doc.segments)) {
    return failResult([makeIssue('RIGID_INVALID_DOC', 'error', 'Document must contain rig, mesh, and segments.')]);
  }
  const srcIdx = doc.segments.findIndex((s) => s.id === segmentId);
  if (srcIdx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', `Unknown segmentId "${String(segmentId)}".`)]);
  }
  if (!newSegmentId || doc.segments.some((s) => s.id === newSegmentId)) {
    return failResult([makeIssue('RIGID_DUPLICATE_SEGMENT', 'error', `Invalid or duplicate newSegmentId "${String(newSegmentId)}".`)]);
  }
  const vertexCount = doc.mesh.positions.length / 3;
  const srcVerts = segmentVertices(doc.segments[srcIdx], vertexCount);
  const srcSet = new Set(srcVerts);
  const splitSet = new Set(vertexIndices ?? []);
  if (!splitSet.size || [...splitSet].some((v) => !srcSet.has(v))) {
    return failResult([makeIssue('RIGID_INVALID_RANGE', 'error', 'Split vertexIndices must be a non-empty subset of the source segment.')]);
  }
  const remaining = srcVerts.filter((v) => !splitSet.has(v));
  if (!remaining.length) {
    return failResult([makeIssue('RIGID_INVALID_RANGE', 'error', 'Split cannot leave the source segment empty.')]);
  }
  const next = cloneDoc(doc);
  const orig = next.segments[srcIdx];
  next.segments[srcIdx] = {
    id: orig.id,
    boneId: orig.boneId,
    vertexIndices: remaining,
    ...(orig.collision ? { collision: orig.collision } : {}),
    ...(orig.pivot ? { pivot: orig.pivot } : {}),
    ...(orig.connector ? { connector: orig.connector } : {})
  };
  next.segments.push({
    id: newSegmentId,
    boneId: newBoneId ?? orig.boneId,
    vertexIndices: [...splitSet],
    ...(pivot ? { pivot: [...pivot] } : {}),
    ...(orig.collision ? { collision: structuredClone(orig.collision) } : {})
  });
  return bindRigidSegmentsOp(next, { segments: next.segments, strict: args.strict ?? true });
}

export function mergeRigidSegmentsOp(doc, args = {}) {
  const { sourceSegmentId, targetSegmentId } = args;
  if (sourceSegmentId === targetSegmentId) {
    return failResult([makeIssue('RIGID_INVALID_SEGMENT', 'error', 'Cannot merge a segment into itself.')]);
  }
  if (!doc?.rig || !doc?.mesh || !Array.isArray(doc.segments)) {
    return failResult([makeIssue('RIGID_INVALID_DOC', 'error', 'Document must contain rig, mesh, and segments.')]);
  }
  const srcIdx = doc.segments.findIndex((s) => s.id === sourceSegmentId);
  const dstIdx = doc.segments.findIndex((s) => s.id === targetSegmentId);
  if (srcIdx < 0 || dstIdx < 0) {
    return failResult([makeIssue('RIGID_UNKNOWN_SEGMENT', 'error', 'Both source and target segments must exist.')]);
  }
  const vertexCount = doc.mesh.positions.length / 3;
  const srcVerts = segmentVertices(doc.segments[srcIdx], vertexCount);
  const dstVerts = segmentVertices(doc.segments[dstIdx], vertexCount);
  const merged = [...new Set([...dstVerts, ...srcVerts])].sort((a, b) => a - b);
  const next = cloneDoc(doc);
  const dst = next.segments[dstIdx];
  next.segments[dstIdx] = {
    id: dst.id,
    boneId: dst.boneId,
    vertexIndices: merged,
    ...(dst.collision ? { collision: dst.collision } : {}),
    ...(dst.pivot ? { pivot: dst.pivot } : {}),
    ...(dst.connector ? { connector: dst.connector } : {})
  };
  next.segments = next.segments.filter((s) => s.id !== sourceSegmentId);
  return bindRigidSegmentsOp(next, { segments: next.segments, strict: args.strict ?? true });
}

// ---------- Pose Evaluation & Integrity Verification ----------

export function evaluateRigidPose(rig, mesh, binding, poseTransformsById = null) {
  const worldMats = worldPoseMatrices(rig, poseTransformsById);
  const invBind = inverseBindMatrices(rig);
  const skinMats = worldMats.map((wm, i) => multiply(wm, invBind[i]));
  const src = mesh.positions;
  const out = new Float32Array(src.length);
  const { vertexCount, influencesPerVertex, indices, weights } = binding;

  for (let v = 0; v < vertexCount; v++) {
    const px = src[v * 3], py = src[v * 3 + 1], pz = src[v * 3 + 2];
    const base = v * influencesPerVertex;
    let ox = 0, oy = 0, oz = 0;
    for (let k = 0; k < influencesPerVertex; k++) {
      const w = weights[base + k];
      if (!w) continue;
      const tp = transformPoint(skinMats[indices[base + k]], [px, py, pz]);
      ox += w * tp[0];
      oy += w * tp[1];
      oz += w * tp[2];
    }
    out[v * 3] = ox;
    out[v * 3 + 1] = oy;
    out[v * 3 + 2] = oz;
  }
  return out;
}

export function verifyRigidPoseIntegrity(rig, mesh, binding, extension = null, options = {}) {
  const issues = [];
  const skinCheck = validateSkinBinding(binding, rig);
  if (!skinCheck.ok) return failResult(skinCheck.issues);

  const bonesToTest = options.bones ?? rig.bones.slice(1).map((b) => b.id);
  const anglesDeg = options.anglesDeg ?? [0, 30, 60, 90, 120, 150];
  const axes = options.axes ?? [[1, 0, 0], [0, 0, 1]];
  const edgeTol = options.edgeTolerance ?? 1e-4;
  const areaTol = options.areaTolerance ?? 1e-4;
  const gapTol = options.gapTolerance ?? 1e-4;

  // Check strict rigidity across all vertices
  let nonRigidVertices = 0;
  for (let v = 0; v < binding.vertexCount; v++) {
    const base = v * binding.influencesPerVertex;
    let maxW = 0, nonZero = 0;
    for (let k = 0; k < binding.influencesPerVertex; k++) {
      const w = binding.weights[base + k];
      if (w > 1e-7) nonZero++;
      if (w > maxW) maxW = w;
    }
    if (nonZero !== 1 || Math.abs(maxW - 1) > 1e-6) nonRigidVertices++;
  }
  if (nonRigidVertices > 0) {
    issues.push(makeIssue('RIGID_NON_RIGID_WEIGHTS', 'error', `${nonRigidVertices} vertices do not have exact rigid 1.0 weights.`));
  }

  // Build intra-segment triangles & edges (only triangles whose 3 vertices share one bone)
  const vertexBone = new Int32Array(binding.vertexCount);
  for (let v = 0; v < binding.vertexCount; v++) {
    const base = v * binding.influencesPerVertex;
    let best = binding.indices[base], bestW = binding.weights[base];
    for (let k = 1; k < binding.influencesPerVertex; k++) {
      if (binding.weights[base + k] > bestW) { bestW = binding.weights[base + k]; best = binding.indices[base + k]; }
    }
    vertexBone[v] = best;
  }

  const intraTris = [];
  const edgeMap = new Map();
  const idx = mesh.indices;
  if (idx && idx.length >= 3) {
    for (let t = 0; t + 2 < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (vertexBone[a] === vertexBone[b] && vertexBone[b] === vertexBone[c]) {
        const restA = triArea(mesh.positions, a, b, c);
        if (restA > 1e-9) intraTris.push([a, b, c, restA]);
        for (const [u, w] of [[a, b], [b, c], [c, a]]) {
          const key = u < w ? `${u}:${w}` : `${w}:${u}`;
          if (!edgeMap.has(key)) {
            const d = Math.hypot(
              mesh.positions[u * 3] - mesh.positions[w * 3],
              mesh.positions[u * 3 + 1] - mesh.positions[w * 3 + 1],
              mesh.positions[u * 3 + 2] - mesh.positions[w * 3 + 2]
            );
            if (d > 1e-9) edgeMap.set(key, [u, w, d]);
          }
        }
      }
    }
  }
  const edges = [...edgeMap.values()];

  const boneById = new Map(rig.bones.map((b, i) => [b.id, { bone: b, index: i }]));
  const worldRest = worldRestMatrices(rig);
  const invBind = inverseBindMatrices(rig);

  // Gather connector anchors between parent and child bones
  const connectors = [];
  if (extension?.boneMeta) {
    for (const [childId, meta] of Object.entries(extension.boneMeta)) {
      const conn = meta?.attachment?.connector;
      if (conn?.parentBoneId && boneById.has(conn.parentBoneId) && boneById.has(childId) && isFiniteVec3(conn.anchor)) {
        connectors.push({
          parentId: conn.parentBoneId,
          childId,
          anchor: conn.anchor
        });
      }
    }
  }
  // Always check every bone pivot against its parent transform
  for (const b of rig.bones) {
    if (b.parentId && boneById.has(b.parentId)) {
      const wr = worldRest[boneById.get(b.id).index];
      connectors.push({
        parentId: b.parentId,
        childId: b.id,
        anchor: [wr[12], wr[13], wr[14]]
      });
    }
  }

  let maxEdgeError = 0;
  let maxAreaError = 0;
  let maxConnectorGap = 0;
  let testedPoses = 0;
  const perBone = {};

  for (const boneId of bonesToTest) {
    const entry = boneById.get(boneId);
    if (!entry) continue;
    let bMaxEdge = 0, bMaxArea = 0, bMaxGap = 0;
    for (const axis of axes) {
      for (const deg of anglesDeg) {
        testedPoses++;
        const pose = {
          [boneId]: {
            position: [...entry.bone.restTransform.position],
            quaternion: quatFromAxisAngle(axis, (deg * Math.PI) / 180),
            scale: [1, 1, 1]
          }
        };
        const posed = evaluateRigidPose(rig, mesh, binding, pose);
        for (const [u, w, restD] of edges) {
          const d = Math.hypot(
            posed[u * 3] - posed[w * 3],
            posed[u * 3 + 1] - posed[w * 3 + 1],
            posed[u * 3 + 2] - posed[w * 3 + 2]
          );
          const err = Math.abs(d / restD - 1);
          if (err > bMaxEdge) bMaxEdge = err;
          if (err > maxEdgeError) maxEdgeError = err;
        }
        for (const [a, b, c, restA] of intraTris) {
          const err = Math.abs(triArea(posed, a, b, c) / restA - 1);
          if (err > bMaxArea) bMaxArea = err;
          if (err > maxAreaError) maxAreaError = err;
        }
        const worldPose = worldPoseMatrices(rig, pose);
        for (const conn of connectors) {
          const pi = boneById.get(conn.parentId).index;
          const ci = boneById.get(conn.childId).index;
          const pWorld = transformPoint(multiply(worldPose[pi], invBind[pi]), conn.anchor);
          const cWorld = transformPoint(multiply(worldPose[ci], invBind[ci]), conn.anchor);
          // When the child itself rotates around its own pivot, anchor == pivot so gap is 0.
          // For off-pivot sockets (e.g. backpack mounted on torso), the socket rotates with the parent
          // when the parent moves, or around the child's pivot when the child is rigidly fixed.
          if (conn.childId === boneId) {
            const wr = worldRest[ci];
            const distFromChildPivot = Math.hypot(conn.anchor[0] - wr[12], conn.anchor[1] - wr[13], conn.anchor[2] - wr[14]);
            if (distFromChildPivot > 1e-5) continue;
          }
          const gap = Math.hypot(pWorld[0] - cWorld[0], pWorld[1] - cWorld[1], pWorld[2] - cWorld[2]);
          if (gap > bMaxGap) bMaxGap = gap;
          if (gap > maxConnectorGap) maxConnectorGap = gap;
        }
      }
    }
    perBone[boneId] = { maxEdgeError: bMaxEdge, maxAreaError: bMaxArea, maxConnectorGap: bMaxGap };
  }

  if (maxEdgeError > edgeTol) {
    issues.push(makeIssue('RIGID_EDGE_DISTORTION', 'error', `Rigid pose edge ratio error ${maxEdgeError.toExponential(2)} exceeds ${edgeTol}.`));
  }
  if (maxAreaError > areaTol) {
    issues.push(makeIssue('RIGID_SHEAR_DETECTED', 'error', `Rigid pose triangle area error ${maxAreaError.toExponential(2)} exceeds ${areaTol}.`));
  }
  if (maxConnectorGap > gapTol) {
    issues.push(makeIssue('RIGID_CONNECTOR_GAP', 'error', `Connector gap ${maxConnectorGap.toExponential(2)} exceeds ${gapTol}.`));
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  const value = {
    nonRigidVertices,
    maxEdgeError,
    maxAreaError,
    maxConnectorGap,
    testedPoses,
    perBone
  };
  return hasErrors ? failResult(issues, value) : okResult(value, issues);
}

// ---------- R15 Scene Adapter (zero Three.js import) ----------

export function r15ToRigidDoc(root) {
  if (!root || typeof root.traverse !== 'function') {
    return failResult([makeIssue('RIGID_INVALID_R15', 'error', 'A valid Three.js R15 root object is required.')]);
  }
  root.updateWorldMatrix?.(true, true);
  const skinnedMeshes = [];
  root.traverse((obj) => {
    if (obj?.isSkinnedMesh && !obj.userData?.componentOverlay) skinnedMeshes.push(obj);
  });
  if (!skinnedMeshes.length) {
    return failResult([makeIssue('RIGID_INVALID_R15', 'error', 'No skinned meshes found in R15 root.')]);
  }

  const skeleton = skinnedMeshes[0].skeleton;
  if (!skeleton?.bones?.length) {
    return failResult([makeIssue('RIGID_INVALID_R15', 'error', 'R15 SkinnedMesh is missing skeleton bones.')]);
  }
  const boneSet = new Set(skeleton.bones);
  const boneDefs = skeleton.bones.map((b) => {
    const parentId = b.parent && boneSet.has(b.parent) ? (b.parent.userData?.scultaBoneId || b.parent.name) : null;
    const id = b.userData?.scultaBoneId || b.name;
    return {
      id,
      name: b.name || id,
      parentId,
      restTransform: {
        position: [b.position.x, b.position.y, b.position.z],
        quaternion: [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w],
        scale: [b.scale.x, b.scale.y, b.scale.z]
      }
    };
  });
  const rig = createRig(boneDefs);

  const pos = [];
  const idx = [];
  const segments = [];
  let vertexOffset = 0;

  for (const m of skinnedMeshes) {
    const g = m.geometry;
    const pAttr = g?.attributes?.position;
    const jAttr = g?.attributes?.skinIndex;
    const wAttr = g?.attributes?.skinWeight;
    if (!pAttr || !jAttr || !wAttr) {
      return failResult([makeIssue('RIGID_INVALID_R15', 'error', `R15 part "${m.name}" is missing required geometry attributes.`)]);
    }
    const startVertex = vertexOffset;
    const boneCounts = new Map();
    for (let i = 0; i < pAttr.count; i++) {
      pos.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      const bi = jAttr.getComponent(i, 0);
      boneCounts.set(bi, (boneCounts.get(bi) ?? 0) + 1);
    }
    const gIdx = g.index;
    if (gIdx) {
      for (let i = 0; i < gIdx.count; i++) idx.push(gIdx.getX(i) + vertexOffset);
    } else {
      for (let i = 0; i < pAttr.count; i++) idx.push(i + vertexOffset);
    }
    vertexOffset += pAttr.count;

    // Dominant bone for this part
    let domBi = 0, domCount = -1;
    for (const [bi, c] of boneCounts) if (c > domCount) { domBi = bi; domCount = c; }
    const boneObj = skeleton.bones[domBi];
    const boneId = boneObj?.userData?.scultaBoneId || boneObj?.name || rig.rootId;
    segments.push({
      id: m.name || boneId,
      boneId,
      startVertex,
      endVertex: vertexOffset,
      collision: { type: 'box', enabled: true }
    });
  }

  const mesh = { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
  const bound = bindRigidSegments(rig, mesh, segments, { strict: true });
  if (!bound.ok) return bound;

  return okResult({
    rig,
    mesh,
    segments,
    binding: bound.value.binding,
    extension: bound.value.extension,
    segmentReport: bound.value.segmentReport
  }, bound.issues);
}
