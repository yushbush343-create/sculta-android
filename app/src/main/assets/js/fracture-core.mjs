// Sculta Gap 7 — G7.24 (Voronoi / half-space fracture authoring) &
// G7.25 (breakable bond graph, progressive failure, debris stepping, budgets).
// Pure, snapshot-safe, deterministic operations built on physics-contract.mjs.

import {
  createSeededRng,
  makePhysicsIssue,
  okResult,
  failResult,
  createBakeSampleContract
} from './physics-contract.mjs';

export const FRACTURE_SCHEMA = 'sculta.fracture-sim';
export const FRACTURE_SCHEMA_VERSION = 1;

export const DEFAULT_FRACTURE_BUDGETS = Object.freeze({
  maxFragments: 64,
  maxDepth: 3,
  minFragmentVolume: 1e-5
});

const EPS = 1e-9;
const AREA_EPS = 1e-15;
const WELD_EPS = 1e-6;

// ---------- Vector & Math Helpers ----------

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isVec3(v) {
  return Array.isArray(v) && v.length === 3 && isFiniteNum(v[0]) && isFiniteNum(v[1]) && isFiniteNum(v[2]);
}

function vAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vSub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vScale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function vDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vCross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function vLenSq(a) {
  return a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
}

function vLen(a) {
  return Math.sqrt(vLenSq(a));
}

function vNorm(a) {
  const len = vLen(a);
  if (len <= EPS) return [0, 1, 0];
  return [a[0] / len, a[1] / len, a[2] / len];
}

function quatNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!isFiniteNum(l) || l <= EPS) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function quatIntegrate(q, omega, dt) {
  // q' = q + 0.5 * dt * (omega, 0) * q  (xyzw order)
  const [wx, wy, wz] = omega;
  const [qx, qy, qz, qw] = q;
  const dx = 0.5 * dt * (wx * qw + wy * qz - wz * qy);
  const dy = 0.5 * dt * (wy * qw + wz * qx - wx * qz);
  const dz = 0.5 * dt * (wz * qw + wx * qy - wy * qx);
  const dw = 0.5 * dt * (-wx * qx - wy * qy - wz * qz);
  return quatNormalize([qx + dx, qy + dy, qz + dz, qw + dw]);
}

function quatRotateVec(q, v) {
  const [qx, qy, qz, qw] = q;
  const uv = vCross([qx, qy, qz], v);
  const uuv = vCross([qx, qy, qz], uv);
  return [
    v[0] + 2 * (qw * uv[0] + uuv[0]),
    v[1] + 2 * (qw * uv[1] + uuv[1]),
    v[2] + 2 * (qw * uv[2] + uuv[2])
  ];
}

function planeBasis(normal) {
  const n = vNorm(normal);
  const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = vNorm(vCross(ref, n));
  const v = vCross(n, u);
  return { n, u, v };
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function childSeed(parentSeed, id, salt) {
  const h = parseInt(hashString(`${parentSeed}:${id}:${salt}`), 16);
  return (h >>> 0) || 1;
}

// ---------- Mesh & Topology Helpers ----------

export function createBoxMesh(sizeX = 1, sizeY = 1, sizeZ = 1, materialId = 'exterior', center = [0, 0, 0]) {
  if (!isFiniteNum(sizeX) || !isFiniteNum(sizeY) || !isFiniteNum(sizeZ) || sizeX <= 0 || sizeY <= 0 || sizeZ <= 0) {
    throw new RangeError('Box dimensions must be finite positive numbers.');
  }
  if (!isVec3(center)) throw new TypeError('Box center must be a finite 3-element array.');
  const hx = sizeX * 0.5;
  const hy = sizeY * 0.5;
  const hz = sizeZ * 0.5;
  const [cx, cy, cz] = center;

  const faces = [
    { n: [1, 0, 0], pts: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], pts: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], pts: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], pts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    { n: [0, 0, 1], pts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], pts: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] }
  ];
  const quadUvs = [[0, 0], [1, 0], [1, 1], [0, 1]];

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const faceMaterialIds = [];

  for (const f of faces) {
    const base = positions.length / 3;
    for (let i = 0; i < 4; i++) {
      positions.push(f.pts[i][0] + cx, f.pts[i][1] + cy, f.pts[i][2] + cz);
      normals.push(f.n[0], f.n[1], f.n[2]);
      uvs.push(quadUvs[i][0], quadUvs[i][1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    faceMaterialIds.push(materialId, materialId);
  }

  return { positions, normals, uvs, indices, faceMaterialIds, materialId };
}

function validateInputMesh(mesh) {
  const issues = [];
  if (!mesh || typeof mesh !== 'object') {
    return failResult([makePhysicsIssue('FRACTURE_MESH_INVALID', 'error', 'Mesh must be a plain object.')]);
  }
  const { positions, indices } = mesh;
  if (!Array.isArray(positions) && !(positions instanceof Float32Array) && !(positions instanceof Float64Array)) {
    return failResult([makePhysicsIssue('FRACTURE_POSITIONS_INVALID', 'error', 'Mesh positions must be a numeric array.')]);
  }
  if (positions.length < 9 || positions.length % 3 !== 0) {
    return failResult([makePhysicsIssue('FRACTURE_POSITIONS_EMPTY', 'error', 'Mesh positions must contain at least 3 vertices (multiple of 3).')]);
  }
  for (let i = 0; i < positions.length; i++) {
    if (!isFiniteNum(positions[i])) {
      return failResult([makePhysicsIssue('FRACTURE_NON_FINITE', 'error', `Mesh position at index ${i} is not finite.`)]);
    }
  }
  const vertCount = positions.length / 3;

  if (!Array.isArray(indices) && !(indices instanceof Uint16Array) && !(indices instanceof Uint32Array) && !(indices instanceof Int32Array)) {
    return failResult([makePhysicsIssue('FRACTURE_INDICES_INVALID', 'error', 'Mesh indices must be an integer array.')]);
  }
  if (indices.length < 12 || indices.length % 3 !== 0) {
    return failResult([makePhysicsIssue('FRACTURE_INDICES_EMPTY', 'error', 'Closed mesh must contain at least 4 triangles.')]);
  }
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= vertCount) {
      return failResult([makePhysicsIssue('FRACTURE_INDEX_OOB', 'error', `Triangle index ${i} (${String(idx)}) is out of bounds [0, ${vertCount}).`)]);
    }
  }

  if (mesh.uvs !== undefined) {
    if (mesh.uvs.length !== vertCount * 2) {
      issues.push(makePhysicsIssue('FRACTURE_UV_LENGTH', 'error', 'Mesh uvs length must be 2 * vertexCount.'));
    } else {
      for (let i = 0; i < mesh.uvs.length; i++) {
        if (!isFiniteNum(mesh.uvs[i])) {
          issues.push(makePhysicsIssue('FRACTURE_NON_FINITE', 'error', `Mesh UV at index ${i} is not finite.`));
          break;
        }
      }
    }
  }

  if (issues.some((it) => it.severity === 'error')) return failResult(issues);
  return okResult({ vertCount, triCount: indices.length / 3 }, issues);
}

export function measureMeshTopology(mesh, weldEps = WELD_EPS) {
  const valid = validateInputMesh(mesh);
  if (!valid.ok) {
    return {
      valid: false,
      issues: valid.issues,
      isWatertight: false,
      signedVolume: 0,
      surfaceArea: 0,
      centroid: [0, 0, 0],
      vertexCount: 0,
      triangleCount: 0,
      openEdges: 0,
      nonManifoldEdges: 0,
      directedMismatch: 0,
      aabb: { min: [0, 0, 0], max: [0, 0, 0] }
    };
  }

  const { positions, indices } = mesh;
  const { vertCount, triCount } = valid.value;

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }

  const quant = (v) => {
    const inv = 1 / weldEps;
    const rx = Math.round(v[0] * inv);
    const ry = Math.round(v[1] * inv);
    const rz = Math.round(v[2] * inv);
    return `${rx},${ry},${rz}`;
  };

  let signedVolume = 0;
  let surfaceArea = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;

  const undirected = new Map();
  const directed = new Map();
  let degenerateTriangles = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const p0 = [positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]];
    const p1 = [positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]];
    const p2 = [positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]];

    const e1 = vSub(p1, p0);
    const e2 = vSub(p2, p0);
    const cr = vCross(e1, e2);
    const area = 0.5 * vLen(cr);
    if (area <= AREA_EPS) {
      degenerateTriangles++;
      continue;
    }
    surfaceArea += area;

    const tetVol = vDot(p0, vCross(p1, p2)) / 6;
    signedVolume += tetVol;
    cx += tetVol * (p0[0] + p1[0] + p2[0]) * 0.25;
    cy += tetVol * (p0[1] + p1[1] + p2[1]) * 0.25;
    cz += tetVol * (p0[2] + p1[2] + p2[2]) * 0.25;

    const k0 = quant(p0);
    const k1 = quant(p1);
    const k2 = quant(p2);
    const triEdges = [[k0, k1], [k1, k2], [k2, k0]];
    for (const [ka, kb] of triEdges) {
      if (ka === kb) continue;
      const uKey = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      undirected.set(uKey, (undirected.get(uKey) ?? 0) + 1);
      const dKey = `${ka}>${kb}`;
      directed.set(dKey, (directed.get(dKey) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of undirected.values()) {
    if (count === 1) openEdges++;
    else if (count > 2) nonManifoldEdges++;
  }

  let directedMismatch = 0;
  for (const [dKey, count] of directed.entries()) {
    const [ka, kb] = dKey.split('>');
    const rev = directed.get(`${kb}>${ka}`) ?? 0;
    if (rev !== count) directedMismatch++;
  }

  const centroid = Math.abs(signedVolume) > EPS
    ? [cx / signedVolume, cy / signedVolume, cz / signedVolume]
    : [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];

  return {
    valid: true,
    issues: [],
    isWatertight: openEdges === 0 && nonManifoldEdges === 0 && directedMismatch === 0 && Math.abs(signedVolume) > EPS,
    signedVolume,
    surfaceArea,
    centroid,
    vertexCount: vertCount,
    triangleCount: triCount,
    degenerateTriangles,
    openEdges,
    nonManifoldEdges,
    directedMismatch,
    aabb: { min, max }
  };
}

// ---------- Convex Half-Space Polygon Clipper ----------

function meshToPolygons(mesh, defaultMaterialId) {
  const { positions, indices, uvs, faceMaterialIds } = mesh;
  const triCount = indices.length / 3;
  const polys = [];

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const v0 = [positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]];
    const v1 = [positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]];
    const v2 = [positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]];
    const cr = vCross(vSub(v1, v0), vSub(v2, v0));
    if (vLen(cr) <= EPS) continue;
    const n = vNorm(cr);

    const uv0 = uvs ? [uvs[i0 * 2], uvs[i0 * 2 + 1]] : [0, 0];
    const uv1 = uvs ? [uvs[i1 * 2], uvs[i1 * 2 + 1]] : [1, 0];
    const uv2 = uvs ? [uvs[i2 * 2], uvs[i2 * 2 + 1]] : [0, 1];
    const mat = faceMaterialIds ? faceMaterialIds[t] : (mesh.materialId ?? defaultMaterialId);

    polys.push({
      vertices: [v0, v1, v2],
      uvs: [uv0, uv1, uv2],
      normal: n,
      materialId: mat,
      isInterior: false,
      neighborSeed: -1
    });
  }
  return polys;
}

function dedupePoints(points, eps) {
  const out = [];
  const epsSq = eps * eps;
  for (const p of points) {
    let dup = false;
    for (let i = 0; i < out.length; i++) {
      const q = out[i];
      const dx = p[0] - q[0];
      const dy = p[1] - q[1];
      const dz = p[2] - q[2];
      if (dx * dx + dy * dy + dz * dz <= epsSq) {
        dup = true;
        break;
      }
    }
    if (!dup) out.push(p);
  }
  return out;
}

/**
 * Clips a closed convex set of polygons against the half-space:
 *   dot(p, normal) <= offset
 * and caps the cut plane with an outward-wound polygon tagged with `interiorMaterialId`
 * and `neighborSeed`.
 */
function clipPolygonsByPlane(polygons, normal, offset, interiorMaterialId, neighborSeed, uvScale, planeEps = 1e-7) {
  const kept = [];
  const capPoints = [];

  let hasPositive = false;
  let hasNegative = false;

  for (const poly of polygons) {
    const verts = poly.vertices;
    const uvs = poly.uvs;
    const n = verts.length;
    const dists = new Array(n);
    for (let i = 0; i < n; i++) {
      const d = vDot(verts[i], normal) - offset;
      dists[i] = Math.abs(d) <= planeEps ? 0 : d;
      if (dists[i] > 0) hasPositive = true;
      if (dists[i] < 0) hasNegative = true;
    }

    // Entirely on or behind the plane -> keep as is; collect on-plane vertices for cap check.
    if (dists.every((d) => d <= 0)) {
      for (let i = 0; i < n; i++) {
        if (dists[i] === 0) capPoints.push(verts[i]);
      }
      // If polygon is coplanar with the cut plane and faces the same way, keep it as exterior or avoid double-cap.
      kept.push(poly);
      continue;
    }

    // Entirely in front of the plane -> discard.
    if (dists.every((d) => d >= 0)) {
      for (let i = 0; i < n; i++) {
        if (dists[i] === 0) capPoints.push(verts[i]);
      }
      continue;
    }

    // Straddling polygon -> Sutherland-Hodgman clip.
    const outV = [];
    const outUv = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const vi = verts[i];
      const vj = verts[j];
      const uvi = uvs[i];
      const uvj = uvs[j];
      const di = dists[i];
      const dj = dists[j];

      if (di <= 0) {
        outV.push(vi);
        outUv.push(uvi);
        if (di === 0) capPoints.push(vi);
      }

      if ((di < 0 && dj > 0) || (di > 0 && dj < 0)) {
        const t = di / (di - dj);
        const p = [
          vi[0] + (vj[0] - vi[0]) * t,
          vi[1] + (vj[1] - vi[1]) * t,
          vi[2] + (vj[2] - vi[2]) * t
        ];
        const uv = [
          uvi[0] + (uvj[0] - uvi[0]) * t,
          uvi[1] + (uvj[1] - uvi[1]) * t
        ];
        outV.push(p);
        outUv.push(uv);
        capPoints.push(p);
      }
    }

    if (outV.length >= 3) {
      kept.push({
        vertices: outV,
        uvs: outUv,
        normal: poly.normal,
        materialId: poly.materialId,
        isInterior: poly.isInterior,
        neighborSeed: poly.neighborSeed
      });
    }
  }

  // Entire polyhedron is on the kept side — nothing cut.
  if (!hasPositive) return polygons;
  // Entire polyhedron is discarded.
  if (!hasNegative) return [];

  // Reconstruct the cap face from unique intersection points on the cut plane.
  const unique = dedupePoints(capPoints, planeEps * 10);
  if (unique.length >= 3) {
    const { n: capNormal, u: axisU, v: axisV } = planeBasis(normal);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of unique) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const center = [cx / unique.length, cy / unique.length, cz / unique.length];

    const ring = unique.map((p) => {
      const rel = vSub(p, center);
      const u = vDot(rel, axisU);
      const v = vDot(rel, axisV);
      return { p, u, v, angle: Math.atan2(v, u) };
    });
    ring.sort((a, b) => a.angle - b.angle);

    // Compute cap area to skip degenerate slivers.
    let area = 0;
    for (let i = 1; i < ring.length - 1; i++) {
      const e1 = vSub(ring[i].p, ring[0].p);
      const e2 = vSub(ring[i + 1].p, ring[0].p);
      area += 0.5 * vLen(vCross(e1, e2));
    }

    if (area > 1e-10) {
      kept.push({
        vertices: ring.map((r) => r.p),
        uvs: ring.map((r) => [r.u * uvScale, r.v * uvScale]),
        normal: capNormal,
        materialId: interiorMaterialId,
        isInterior: true,
        neighborSeed,
        area
      });
    }
  }

  return kept;
}

function polygonsToFragmentGeometry(polygons) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const faceMaterialIds = [];
  const isInteriorFace = [];

  const groupMap = new Map();
  const neighborFaces = new Map(); // neighborSeed -> { area, normalSum, centerSum, weightSum }

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const base = positions.length / 3;
    const n = poly.normal;

    let polyArea = 0;

    if (verts.length === 3) {
      for (let i = 0; i < 3; i++) {
        positions.push(verts[i][0], verts[i][1], verts[i][2]);
        normals.push(n[0], n[1], n[2]);
        uvs.push(poly.uvs[i][0], poly.uvs[i][1]);
      }
      const e1 = vSub(verts[1], verts[0]);
      const e2 = vSub(verts[2], verts[0]);
      const triArea = 0.5 * vLen(vCross(e1, e2));
      if (triArea <= AREA_EPS) continue;
      polyArea = triArea;
      indices.push(base, base + 1, base + 2);
      faceMaterialIds.push(poly.materialId);
      isInteriorFace.push(Boolean(poly.isInterior));
      const triIndex = faceMaterialIds.length - 1;
      if (!groupMap.has(poly.materialId)) groupMap.set(poly.materialId, []);
      groupMap.get(poly.materialId).push(triIndex);
    } else {
      // Fan from polygon centroid so collinear boundary vertices (e.g. from
      // triangulated coplanar quad diagonals) never create zero-area skipped
      // triangles or T-junction open edges.
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let cu = 0;
      let cv = 0;
      for (let i = 0; i < verts.length; i++) {
        cx += verts[i][0];
        cy += verts[i][1];
        cz += verts[i][2];
        cu += poly.uvs[i][0];
        cv += poly.uvs[i][1];
      }
      const inv = 1 / verts.length;
      positions.push(cx * inv, cy * inv, cz * inv);
      normals.push(n[0], n[1], n[2]);
      uvs.push(cu * inv, cv * inv);
      const centerIdx = base;

      for (let i = 0; i < verts.length; i++) {
        positions.push(verts[i][0], verts[i][1], verts[i][2]);
        normals.push(n[0], n[1], n[2]);
        uvs.push(poly.uvs[i][0], poly.uvs[i][1]);
      }
      for (let i = 0; i < verts.length; i++) {
        const next = (i + 1) % verts.length;
        const a = verts[i];
        const b = verts[next];
        const c = [cx * inv, cy * inv, cz * inv];
        const triArea = 0.5 * vLen(vCross(vSub(a, c), vSub(b, c)));
        if (triArea <= AREA_EPS) continue;
        polyArea += triArea;
        indices.push(centerIdx, base + 1 + i, base + 1 + next);
        faceMaterialIds.push(poly.materialId);
        isInteriorFace.push(Boolean(poly.isInterior));
        const triIndex = faceMaterialIds.length - 1;
        if (!groupMap.has(poly.materialId)) groupMap.set(poly.materialId, []);
        groupMap.get(poly.materialId).push(triIndex);
      }
    }

    if (poly.isInterior && poly.neighborSeed >= 0 && polyArea > EPS) {
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const v of verts) {
        cx += v[0];
        cy += v[1];
        cz += v[2];
      }
      const pc = [cx / verts.length, cy / verts.length, cz / verts.length];
      const existing = neighborFaces.get(poly.neighborSeed) ?? {
        area: 0,
        normalSum: [0, 0, 0],
        centerSum: [0, 0, 0]
      };
      existing.area += polyArea;
      existing.normalSum = vAdd(existing.normalSum, vScale(n, polyArea));
      existing.centerSum = vAdd(existing.centerSum, vScale(pc, polyArea));
      neighborFaces.set(poly.neighborSeed, existing);
    }
  }

  return { positions, normals, uvs, indices, faceMaterialIds, isInteriorFace, neighborFaces };
}

function computeLocalAabbAndInertia(positions, mass) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i] < min[0]) min[0] = positions[i];
    if (positions[i + 1] < min[1]) min[1] = positions[i + 1];
    if (positions[i + 2] < min[2]) min[2] = positions[i + 2];
    if (positions[i] > max[0]) max[0] = positions[i];
    if (positions[i + 1] > max[1]) max[1] = positions[i + 1];
    if (positions[i + 2] > max[2]) max[2] = positions[i + 2];
  }
  const dx = Math.max(1e-4, max[0] - min[0]);
  const dy = Math.max(1e-4, max[1] - min[1]);
  const dz = Math.max(1e-4, max[2] - min[2]);
  const factor = mass / 12;
  const inertia = [
    Math.max(1e-6, factor * (dy * dy + dz * dz)),
    Math.max(1e-6, factor * (dx * dx + dz * dz)),
    Math.max(1e-6, factor * (dx * dx + dy * dy))
  ];
  return {
    aabb: { min, max },
    halfExtents: [dx * 0.5, dy * 0.5, dz * 0.5],
    inertia,
    invInertia: [1 / inertia[0], 1 / inertia[1], 1 / inertia[2]]
  };
}

function buildMaterialGroups(faceMaterialIds) {
  const groups = [];
  for (let t = 0; t < faceMaterialIds.length; t++) {
    const mat = faceMaterialIds[t];
    const last = groups[groups.length - 1];
    if (last && last.materialId === mat) {
      last.count += 3;
    } else {
      groups.push({ materialId: mat, start: t * 3, count: 3 });
    }
  }
  return groups;
}

// ---------- G7.24: Deterministic Seeded Voronoi Fracture ----------

function generateVoronoiSites(aabb, cellCount, rng, marginRatio = 0.05) {
  const dx = aabb.max[0] - aabb.min[0];
  const dy = aabb.max[1] - aabb.min[1];
  const dz = aabb.max[2] - aabb.min[2];
  const sites = [];
  const minDistSq = Math.pow(Math.max(dx, dy, dz) * 0.02, 2);

  let attempts = 0;
  const maxAttempts = cellCount * 40;
  while (sites.length < cellCount && attempts < maxAttempts) {
    attempts++;
    const x = aabb.min[0] + dx * (marginRatio + rng() * (1 - 2 * marginRatio));
    const y = aabb.min[1] + dy * (marginRatio + rng() * (1 - 2 * marginRatio));
    const z = aabb.min[2] + dz * (marginRatio + rng() * (1 - 2 * marginRatio));
    const cand = [x, y, z];
    if (sites.every((s) => vLenSq(vSub(cand, s)) > minDistSq)) {
      sites.push(cand);
    }
  }
  // Fallback if tight spacing exhausted attempts.
  while (sites.length < cellCount) {
    sites.push([
      aabb.min[0] + dx * (0.1 + rng() * 0.8),
      aabb.min[1] + dy * (0.1 + rng() * 0.8),
      aabb.min[2] + dz * (0.1 + rng() * 0.8)
    ]);
  }
  return sites;
}

/**
 * Fractures a closed outward-wound convex mesh into watertight Voronoi fragments.
 *
 * Returns `okResult({ fragments, bonds, sourceVolume, sourceMass, totalFragmentVolume,
 *   totalFragmentMass, volumeError, massError, seed, method, sites, stats })`
 * or `failResult(issues)`.
 */
export function fractureMesh(sourceMesh, opts = {}) {
  const topo = measureMeshTopology(sourceMesh);
  if (!topo.valid) return failResult(topo.issues);
  if (topo.signedVolume <= 1e-10) {
    return failResult([makePhysicsIssue(
      'FRACTURE_DEGENERATE_MESH',
      'error',
      `Source mesh must have positive outward signed volume (got ${topo.signedVolume}).`
    )]);
  }

  const seed = opts.seed === undefined ? 1337 : Number(opts.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    return failResult([makePhysicsIssue('FRACTURE_SEED_INVALID', 'error', 'seed must be an unsigned 32-bit integer.')]);
  }

  const maxFragments = opts.maxFragments === undefined ? DEFAULT_FRACTURE_BUDGETS.maxFragments : Number(opts.maxFragments);
  if (!Number.isInteger(maxFragments) || maxFragments < 1 || maxFragments > 4096) {
    return failResult([makePhysicsIssue('FRACTURE_BUDGET_INVALID', 'error', 'maxFragments must be an integer in [1, 4096].')]);
  }

  const cellCount = opts.sites ? opts.sites.length : (opts.cellCount === undefined ? 8 : Number(opts.cellCount));
  if (!Number.isInteger(cellCount) || cellCount < 2 || cellCount > maxFragments) {
    return failResult([makePhysicsIssue('FRACTURE_CELL_COUNT_INVALID', 'error', `cellCount must be an integer in [2, ${maxFragments}].`)]);
  }

  const density = opts.density === undefined ? 1000 : Number(opts.density);
  if (!isFiniteNum(density) || density <= 0) {
    return failResult([makePhysicsIssue('FRACTURE_DENSITY_INVALID', 'error', 'density must be a finite positive number.')]);
  }

  const sourceMass = opts.mass === undefined ? topo.signedVolume * density : Number(opts.mass);
  if (!isFiniteNum(sourceMass) || sourceMass <= 0) {
    return failResult([makePhysicsIssue('FRACTURE_MASS_INVALID', 'error', 'mass must be a finite positive number.')]);
  }

  const cohesion = opts.cohesion === undefined ? 25 : Number(opts.cohesion);
  if (!isFiniteNum(cohesion) || cohesion < 0) {
    return failResult([makePhysicsIssue('FRACTURE_COHESION_INVALID', 'error', 'cohesion must be a finite non-negative number.')]);
  }

  const uvScale = opts.uvScale === undefined ? 1 : Number(opts.uvScale);
  if (!isFiniteNum(uvScale) || uvScale <= 0) {
    return failResult([makePhysicsIssue('FRACTURE_UV_SCALE_INVALID', 'error', 'uvScale must be a finite positive number.')]);
  }

  const interiorMaterialId = typeof opts.interiorMaterialId === 'string' && opts.interiorMaterialId.trim()
    ? opts.interiorMaterialId.trim()
    : 'interior';
  const exteriorMaterialId = typeof opts.exteriorMaterialId === 'string' && opts.exteriorMaterialId.trim()
    ? opts.exteriorMaterialId.trim()
    : (sourceMesh.materialId ?? 'exterior');
  const idPrefix = typeof opts.idPrefix === 'string' && opts.idPrefix.trim() ? opts.idPrefix.trim() : 'frag';
  const depth = Number.isInteger(opts.depth) && opts.depth >= 0 ? opts.depth : 0;
  const parentId = opts.parentId == null ? null : String(opts.parentId);

  let sites;
  if (opts.sites) {
    if (!Array.isArray(opts.sites) || opts.sites.some((s) => !isVec3(s))) {
      return failResult([makePhysicsIssue('FRACTURE_SITES_INVALID', 'error', 'sites must be an array of finite 3D vectors.')]);
    }
    sites = opts.sites.map((s) => [...s]);
  } else {
    const rng = createSeededRng(seed);
    sites = generateVoronoiSites(topo.aabb, cellCount, rng);
  }

  const basePolys = meshToPolygons(sourceMesh, exteriorMaterialId);
  const scale = Math.max(
    topo.aabb.max[0] - topo.aabb.min[0],
    topo.aabb.max[1] - topo.aabb.min[1],
    topo.aabb.max[2] - topo.aabb.min[2],
    1e-4
  );
  const planeEps = scale * 1e-7;

  const rawFragments = [];
  const seedToFrag = new Map();
  let totalFragmentVolume = 0;

  for (let i = 0; i < sites.length; i++) {
    let cellPolys = basePolys.map((p) => ({
      vertices: p.vertices.map((v) => [...v]),
      uvs: p.uvs.map((uv) => [...uv]),
      normal: [...p.normal],
      materialId: p.materialId,
      isInterior: false,
      neighborSeed: -1
    }));

    const si = sites[i];
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      const sj = sites[j];
      const diff = vSub(sj, si);
      const dist = vLen(diff);
      if (dist <= EPS) continue;
      const n = vScale(diff, 1 / dist);
      const mid = vScale(vAdd(si, sj), 0.5);
      const offset = vDot(mid, n);

      cellPolys = clipPolygonsByPlane(cellPolys, n, offset, interiorMaterialId, j, uvScale, planeEps);
      if (cellPolys.length === 0) break;
    }

    if (cellPolys.length < 4) continue;

    const geom = polygonsToFragmentGeometry(cellPolys);
    if (geom.indices.length < 12) continue;

    const fragTopo = measureMeshTopology(geom, planeEps * 10);
    if (!fragTopo.valid || fragTopo.signedVolume <= 1e-10) continue;

    totalFragmentVolume += fragTopo.signedVolume;
    const fragId = `${idPrefix}_${i}`;
    rawFragments.push({ seedIndex: i, id: fragId, geom, fragTopo });
    seedToFrag.set(i, fragId);
  }

  if (rawFragments.length === 0) {
    return failResult([makePhysicsIssue('FRACTURE_NO_FRAGMENTS', 'error', 'Fracture produced no valid fragments.')]);
  }

  // Build recentered fragments with conserved mass proportional to exact signed volume.
  const fragments = [];
  let totalFragmentMass = 0;
  const bondMap = new Map();

  for (const rf of rawFragments) {
    const { seedIndex, id, geom, fragTopo } = rf;
    const c = fragTopo.centroid;
    const localPositions = new Array(geom.positions.length);
    for (let k = 0; k < geom.positions.length; k += 3) {
      localPositions[k] = geom.positions[k] - c[0];
      localPositions[k + 1] = geom.positions[k + 1] - c[1];
      localPositions[k + 2] = geom.positions[k + 2] - c[2];
    }

    const volumeRatio = fragTopo.signedVolume / topo.signedVolume;
    const mass = sourceMass * volumeRatio;
    totalFragmentMass += mass;
    const phys = computeLocalAabbAndInertia(localPositions, mass);
    const groups = buildMaterialGroups(geom.faceMaterialIds);

    fragments.push({
      id,
      parentId,
      seedIndex,
      depth,
      materialId: exteriorMaterialId,
      interiorMaterialId,
      positions: localPositions,
      normals: geom.normals,
      uvs: geom.uvs,
      indices: geom.indices,
      faceMaterialIds: geom.faceMaterialIds,
      isInteriorFace: geom.isInteriorFace,
      materialGroups: groups,
      position: [...c],
      centroid: [...c],
      rotation: [0, 0, 0, 1],
      linearVelocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      volume: fragTopo.signedVolume,
      mass,
      invMass: 1 / mass,
      aabb: phys.aabb,
      halfExtents: phys.halfExtents,
      inertia: phys.inertia,
      invInertia: phys.invInertia,
      isWatertight: fragTopo.isWatertight,
      openEdges: fragTopo.openEdges,
      nonManifoldEdges: fragTopo.nonManifoldEdges,
      motion: opts.anchorAll ? 'static' : 'dynamic',
      anchored: Boolean(opts.anchorPredicate ? opts.anchorPredicate(c, phys.aabb, seedIndex) : false),
      sleeping: false,
      sleepTimer: 0
    });

    // Extract canonical adjacency bonds from shared interior faces.
    for (const [neighborSeed, info] of geom.neighborFaces.entries()) {
      const neighborId = seedToFrag.get(neighborSeed);
      if (!neighborId || neighborId === id) continue;
      const [a, b] = id < neighborId ? [id, neighborId] : [neighborId, id];
      const key = `${a}|${b}`;
      if (bondMap.has(key)) continue;
      const normal = vNorm(info.normalSum);
      const center = vScale(info.centerSum, 1 / info.area);
      const strength = Math.max(1e-4, cohesion * info.area);
      bondMap.set(key, {
        id: `bond_${a}_${b}`,
        a,
        b,
        area: info.area,
        normal: id === a ? normal : vScale(normal, -1),
        center,
        strength,
        damage: 0,
        broken: false,
        breakTime: null
      });
    }
  }

  const bonds = Array.from(bondMap.values());
  const volumeError = Math.abs(totalFragmentVolume - topo.signedVolume);
  const massError = Math.abs(totalFragmentMass - sourceMass);

  return okResult({
    method: 'voronoi-half-space',
    seed,
    fragments,
    bonds,
    sites,
    sourceVolume: topo.signedVolume,
    sourceMass,
    totalFragmentVolume,
    totalFragmentMass,
    volumeError,
    massError,
    stats: {
      fragmentCount: fragments.length,
      bondCount: bonds.length,
      watertightCount: fragments.filter((f) => f.isWatertight).length,
      interiorTriangleCount: fragments.reduce((acc, f) => acc + f.isInteriorFace.filter(Boolean).length, 0)
    }
  });
}

// ---------- G7.25: Fracture Graph, Impact Breaking, Stepping & Budgets ----------

export function buildFractureGraph(fragments, bonds) {
  const fragIds = new Set(fragments.map((f) => f.id));
  const adjacency = new Map();
  for (const id of fragIds) adjacency.set(id, []);
  for (const bond of bonds) {
    if (bond.broken) continue;
    if (!fragIds.has(bond.a) || !fragIds.has(bond.b)) continue;
    adjacency.get(bond.a).push({ neighbor: bond.b, bondId: bond.id });
    adjacency.get(bond.b).push({ neighbor: bond.a, bondId: bond.id });
  }
  return adjacency;
}

function updateAnchoredMotion(state) {
  const adj = buildFractureGraph(state.fragments, state.bonds);
  const fragById = new Map(state.fragments.map((f) => [f.id, f]));
  const visited = new Set();

  for (const frag of state.fragments) {
    if (visited.has(frag.id)) continue;
    const comp = [];
    const queue = [frag.id];
    visited.add(frag.id);
    let hasAnchor = false;
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      const cf = fragById.get(cur);
      if (cf && cf.anchored) hasAnchor = true;
      for (const edge of (adj.get(cur) ?? [])) {
        if (!visited.has(edge.neighbor)) {
          visited.add(edge.neighbor);
          queue.push(edge.neighbor);
        }
      }
    }
    for (const id of comp) {
      const cf = fragById.get(id);
      if (!cf) continue;
      if (hasAnchor) {
        cf.motion = 'static';
        cf.linearVelocity = [0, 0, 0];
        cf.angularVelocity = [0, 0, 0];
      } else {
        cf.motion = 'dynamic';
      }
    }
  }
}

function computeStats(state) {
  let sleepingFragments = 0;
  let totalMass = 0;
  for (const f of state.fragments) {
    if (f.sleeping) sleepingFragments++;
    totalMass += f.mass;
  }
  let brokenBonds = 0;
  let intactBonds = 0;
  for (const b of state.bonds) {
    if (b.broken) brokenBonds++;
    else intactBonds++;
  }
  return {
    activeFragments: state.fragments.length - sleepingFragments,
    sleepingFragments,
    fragmentCount: state.fragments.length,
    brokenBonds,
    intactBonds,
    secondarySplits: state.events.filter((e) => e.type === 'secondary-fracture').length,
    budgetRejections: state.events.filter((e) => e.type === 'budget-capped').length,
    totalMass
  };
}

export function createFractureSimulation(config = {}) {
  const { fractureResult } = config;
  if (!fractureResult || !Array.isArray(fractureResult.fragments) || !Array.isArray(fractureResult.bonds)) {
    return failResult([makePhysicsIssue('FRACTURE_SIM_INPUT', 'error', 'fractureResult with fragments and bonds is required.')]);
  }

  const budgets = {
    maxFragments: config.budgets?.maxFragments ?? DEFAULT_FRACTURE_BUDGETS.maxFragments,
    maxDepth: config.budgets?.maxDepth ?? DEFAULT_FRACTURE_BUDGETS.maxDepth,
    minFragmentVolume: config.budgets?.minFragmentVolume ?? DEFAULT_FRACTURE_BUDGETS.minFragmentVolume
  };
  if (!Number.isInteger(budgets.maxFragments) || budgets.maxFragments < 1 || budgets.maxFragments > 4096) {
    return failResult([makePhysicsIssue('FRACTURE_BUDGET_INVALID', 'error', 'budgets.maxFragments must be an integer in [1, 4096].')]);
  }
  if (!Number.isInteger(budgets.maxDepth) || budgets.maxDepth < 0 || budgets.maxDepth > 8) {
    return failResult([makePhysicsIssue('FRACTURE_BUDGET_INVALID', 'error', 'budgets.maxDepth must be an integer in [0, 8].')]);
  }
  if (!isFiniteNum(budgets.minFragmentVolume) || budgets.minFragmentVolume <= 0) {
    return failResult([makePhysicsIssue('FRACTURE_BUDGET_INVALID', 'error', 'budgets.minFragmentVolume must be finite and > 0.')]);
  }

  const gravity = config.gravity === undefined ? [0, -9.81, 0] : config.gravity;
  if (!isVec3(gravity)) {
    return failResult([makePhysicsIssue('FRACTURE_GRAVITY_INVALID', 'error', 'gravity must be a finite 3D vector.')]);
  }
  const groundY = config.groundY === undefined ? 0 : Number(config.groundY);
  if (!isFiniteNum(groundY)) {
    return failResult([makePhysicsIssue('FRACTURE_GROUND_INVALID', 'error', 'groundY must be finite.')]);
  }
  const restitution = config.restitution === undefined ? 0.25 : Number(config.restitution);
  if (!isFiniteNum(restitution) || restitution < 0 || restitution > 1) {
    return failResult([makePhysicsIssue('FRACTURE_PARAM_INVALID', 'error', 'restitution must be in [0, 1].')]);
  }
  const friction = config.friction === undefined ? 0.6 : Number(config.friction);
  if (!isFiniteNum(friction) || friction < 0 || friction > 2) {
    return failResult([makePhysicsIssue('FRACTURE_PARAM_INVALID', 'error', 'friction must be in [0, 2].')]);
  }

  const state = {
    schema: FRACTURE_SCHEMA,
    version: FRACTURE_SCHEMA_VERSION,
    seed: (Number(config.seed ?? fractureResult.seed ?? 1337) >>> 0),
    time: 0,
    groundY,
    gravity: [...gravity],
    restitution,
    friction,
    linearDamping: 0.02,
    angularDamping: 0.05,
    sleepLinearThreshold: Number(config.sleepLinearThreshold ?? 0.05),
    sleepAngularThreshold: Number(config.sleepAngularThreshold ?? 0.05),
    sleepTimeThreshold: Number(config.sleepTimeThreshold ?? 0.5),
    budgets,
    fragments: structuredClone(fractureResult.fragments).slice(0, budgets.maxFragments),
    bonds: structuredClone(fractureResult.bonds),
    events: []
  };

  // Prune any bonds whose fragment was truncated by maxFragments.
  const keptIds = new Set(state.fragments.map((f) => f.id));
  state.bonds = state.bonds.filter((b) => keptIds.has(b.a) && keptIds.has(b.b));

  updateAnchoredMotion(state);
  state.stats = computeStats(state);
  return okResult(state);
}

export function snapshotFractureState(state) {
  return structuredClone(state);
}

export function restoreFractureState(snapshot) {
  return structuredClone(snapshot);
}

function fragmentToWorldMesh(frag) {
  const worldPos = new Array(frag.positions.length);
  for (let i = 0; i < frag.positions.length; i += 3) {
    worldPos[i] = frag.positions[i] + frag.position[0];
    worldPos[i + 1] = frag.positions[i + 1] + frag.position[1];
    worldPos[i + 2] = frag.positions[i + 2] + frag.position[2];
  }
  return {
    positions: worldPos,
    normals: frag.normals,
    uvs: frag.uvs,
    indices: frag.indices,
    faceMaterialIds: frag.faceMaterialIds,
    materialId: frag.materialId
  };
}

/**
 * Purely applies an impact impulse to a fracture simulation state, breaking bonds
 * above threshold, waking detached islands, and optionally triggering budgeted
 * progressive secondary fracture.
 */
export function applyImpactImpulse(prevState, impact) {
  if (!prevState || prevState.schema !== FRACTURE_SCHEMA) {
    return failResult([makePhysicsIssue('FRACTURE_STATE_INVALID', 'error', 'Invalid fracture simulation state.')]);
  }
  if (!impact || !isVec3(impact.point) || !isVec3(impact.impulse)) {
    return failResult([makePhysicsIssue('FRACTURE_IMPACT_INVALID', 'error', 'impact.point and impact.impulse must be finite 3D vectors.')]);
  }
  const impulseMag = vLen(impact.impulse);
  if (impulseMag <= EPS) {
    return okResult(structuredClone(prevState));
  }
  const radius = impact.radius === undefined ? 2.0 : Number(impact.radius);
  if (!isFiniteNum(radius) || radius <= 0) {
    return failResult([makePhysicsIssue('FRACTURE_IMPACT_RADIUS', 'error', 'impact.radius must be finite and > 0.')]);
  }

  const state = structuredClone(prevState);
  const point = impact.point;
  const impulseVec = impact.impulse;
  const allowSecondary = Boolean(impact.allowSecondaryFracture);
  const secondaryThreshold = Number(impact.secondaryThreshold ?? Infinity);
  const secondaryCells = Number.isInteger(impact.secondaryCells) ? impact.secondaryCells : 2;

  const attenuationAt = (pos) => {
    const dist = vLen(vSub(pos, point));
    if (dist > radius) return 0;
    return Math.max(0, 1 - dist / radius);
  };

  // 1. Apply damage to intact bonds within radius.
  for (const bond of state.bonds) {
    if (bond.broken) continue;
    const att = attenuationAt(bond.center);
    if (att <= 0) continue;
    const effective = impulseMag * att;
    bond.damage = Math.min(1, bond.damage + effective / bond.strength);
    if (effective >= bond.strength || bond.damage >= 1) {
      bond.broken = true;
      bond.damage = 1;
      bond.breakTime = state.time;
      state.events.push({
        time: state.time,
        type: 'bond-break',
        bondId: bond.id,
        a: bond.a,
        b: bond.b,
        impulse: effective,
        strength: bond.strength
      });
    }
  }

  // 2. Recompute anchored connected components.
  updateAnchoredMotion(state);

  // 3. Apply impulse to dynamic fragments and identify secondary-fracture candidates.
  const secondaryCandidates = [];
  for (const frag of state.fragments) {
    const att = attenuationAt(frag.position);
    if (att <= 0) continue;
    const j = vScale(impulseVec, att);
    const effectiveMag = vLen(j);

    if (frag.motion === 'dynamic') {
      frag.sleeping = false;
      frag.sleepTimer = 0;
      frag.linearVelocity = vAdd(frag.linearVelocity, vScale(j, frag.invMass));
      const r = vSub(point, frag.position);
      const torqueImpulse = vCross(r, j);
      frag.angularVelocity = vAdd(frag.angularVelocity, [
        torqueImpulse[0] * frag.invInertia[0],
        torqueImpulse[1] * frag.invInertia[1],
        torqueImpulse[2] * frag.invInertia[2]
      ]);
    }

    if (allowSecondary && effectiveMag >= secondaryThreshold) {
      secondaryCandidates.push({ fragId: frag.id, effectiveMag });
    }
  }

  // 4. Progressive secondary fracture with strict maxFragments / maxDepth / minFragmentVolume budgets.
  for (const cand of secondaryCandidates) {
    const idx = state.fragments.findIndex((f) => f.id === cand.fragId);
    if (idx === -1) continue;
    const parent = state.fragments[idx];

    if (parent.depth >= state.budgets.maxDepth) {
      state.events.push({ time: state.time, type: 'budget-capped', reason: 'maxDepth', fragmentId: parent.id });
      continue;
    }
    if (parent.volume < state.budgets.minFragmentVolume * 2) {
      state.events.push({ time: state.time, type: 'budget-capped', reason: 'minFragmentVolume', fragmentId: parent.id });
      continue;
    }
    const availableSlots = state.budgets.maxFragments - state.fragments.length + 1;
    if (availableSlots < 2) {
      state.events.push({ time: state.time, type: 'budget-capped', reason: 'maxFragments', fragmentId: parent.id });
      continue;
    }

    const cellsToSpawn = Math.min(secondaryCells, availableSlots);
    const subSeed = childSeed(state.seed, parent.id, state.events.length);
    const subRes = fractureMesh(fragmentToWorldMesh(parent), {
      seed: subSeed,
      cellCount: cellsToSpawn,
      maxFragments: state.budgets.maxFragments,
      mass: parent.mass,
      depth: parent.depth + 1,
      parentId: parent.id,
      idPrefix: `${parent.id}_s${parent.depth + 1}`,
      exteriorMaterialId: parent.materialId,
      interiorMaterialId: parent.interiorMaterialId
    });

    if (!subRes.ok || subRes.value.fragments.length < 2) continue;

    // Replace parent with child fragments (inheriting linear & angular velocity) and drop old parent bonds.
    const children = subRes.value.fragments.map((cf) => ({
      ...cf,
      linearVelocity: [...parent.linearVelocity],
      angularVelocity: [...parent.angularVelocity],
      motion: parent.anchored ? 'static' : 'dynamic',
      anchored: parent.anchored,
      sleeping: false,
      sleepTimer: 0
    }));

    state.fragments.splice(idx, 1, ...children);
    state.bonds = state.bonds.filter((b) => b.a !== parent.id && b.b !== parent.id);
    // Keep new children unbonded on impact so they scatter cleanly.
    state.events.push({
      time: state.time,
      type: 'secondary-fracture',
      parentId: parent.id,
      childCount: children.length,
      depth: parent.depth + 1,
      seed: subSeed
    });
  }

  state.stats = computeStats(state);
  return okResult(state);
}

/**
 * Advances debris rigid-body state by a fixed timestep `dt` (seconds).
 * Pure function: returns a new state object inside `okResult`.
 */
export function stepFractureSimulation(prevState, dt) {
  if (!prevState || prevState.schema !== FRACTURE_SCHEMA) {
    return failResult([makePhysicsIssue('FRACTURE_STATE_INVALID', 'error', 'Invalid fracture simulation state.')]);
  }
  if (!isFiniteNum(dt) || dt <= 0 || dt > 0.25) {
    return failResult([makePhysicsIssue('FRACTURE_DT_INVALID', 'error', 'dt must be a finite number in (0, 0.25].')]);
  }

  const state = structuredClone(prevState);
  const g = state.gravity;
  const groundY = state.groundY;
  const linDamp = Math.max(0, 1 - state.linearDamping * dt);
  const angDamp = Math.max(0, 1 - state.angularDamping * dt);

  for (const frag of state.fragments) {
    if (frag.motion !== 'dynamic' || frag.sleeping) continue;

    // Semi-implicit Euler integration
    frag.linearVelocity = [
      (frag.linearVelocity[0] + g[0] * dt) * linDamp,
      (frag.linearVelocity[1] + g[1] * dt) * linDamp,
      (frag.linearVelocity[2] + g[2] * dt) * linDamp
    ];
    frag.angularVelocity = [
      frag.angularVelocity[0] * angDamp,
      frag.angularVelocity[1] * angDamp,
      frag.angularVelocity[2] * angDamp
    ];

    frag.position = [
      frag.position[0] + frag.linearVelocity[0] * dt,
      frag.position[1] + frag.linearVelocity[1] * dt,
      frag.position[2] + frag.linearVelocity[2] * dt
    ];
    frag.rotation = quatIntegrate(frag.rotation, frag.angularVelocity, dt);

    // Oriented AABB half-height projection onto world Y axis for ground collision.
    const hx = frag.halfExtents[0];
    const hy = frag.halfExtents[1];
    const hz = frag.halfExtents[2];
    const ex = quatRotateVec(frag.rotation, [hx, 0, 0]);
    const ey = quatRotateVec(frag.rotation, [0, hy, 0]);
    const ez = quatRotateVec(frag.rotation, [0, 0, hz]);
    const halfY = Math.abs(ex[1]) + Math.abs(ey[1]) + Math.abs(ez[1]);

    if (frag.position[1] - halfY < groundY) {
      frag.position[1] = groundY + halfY;
      if (frag.linearVelocity[1] < 0) {
        frag.linearVelocity[1] = -frag.linearVelocity[1] * state.restitution;
        if (Math.abs(frag.linearVelocity[1]) < 0.08) frag.linearVelocity[1] = 0;
      }
      const fricFactor = Math.max(0, 1 - state.friction * dt * 8);
      frag.linearVelocity[0] *= fricFactor;
      frag.linearVelocity[2] *= fricFactor;
      frag.angularVelocity[0] *= fricFactor;
      frag.angularVelocity[1] *= fricFactor;
      frag.angularVelocity[2] *= fricFactor;
    }

    const linSpeed = vLen(frag.linearVelocity);
    const angSpeed = vLen(frag.angularVelocity);
    if (linSpeed < state.sleepLinearThreshold && angSpeed < state.sleepAngularThreshold && Math.abs(frag.position[1] - halfY - groundY) < 0.02) {
      frag.sleepTimer += dt;
      if (frag.sleepTimer >= state.sleepTimeThreshold) {
        frag.sleeping = true;
        frag.linearVelocity = [0, 0, 0];
        frag.angularVelocity = [0, 0, 0];
        state.events.push({ time: state.time + dt, type: 'sleep', fragmentId: frag.id });
      }
    } else {
      frag.sleepTimer = 0;
    }
  }

  state.time += dt;
  state.stats = computeStats(state);
  return okResult(state);
}

/**
 * Emits a Gap 6-compatible physics bake descriptor for a fracture simulation.
 * Always marks `targetKind: 'mesh-sequence'` and `topologyChanging: true`.
 */
export function createFractureBakeContract(state, opts = {}) {
  const topologySig = state.fragments.map((f) => `${f.id}:${f.indices.length}:${f.depth}`).join('|');
  return createBakeSampleContract({
    targetKind: 'mesh-sequence',
    targetId: opts.targetId ?? 'fracture_0',
    space: opts.space ?? 'world',
    units: 'm',
    fps: opts.fps ?? 30,
    startTime: opts.startTime ?? 0,
    endTime: opts.endTime ?? state.time,
    topologyChanging: true,
    topologyHash: hashString(topologySig),
    interpolation: 'step',
    provenance: {
      solver: 'sculta-fracture-voronoi',
      seed: state.seed,
      fragmentCount: state.fragments.length,
      brokenBonds: state.bonds.filter((b) => b.broken).length,
      maxFragments: state.budgets.maxFragments,
      maxDepth: state.budgets.maxDepth
    },
    maxError: opts.maxError ?? 0,
    frames: opts.frames
  });
}
