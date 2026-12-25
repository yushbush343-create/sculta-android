function asFiniteArray(value, fallback, label) {
  const result = value === undefined ? fallback : Array.from(value);
  if (result.length !== 3 || result.some((component) => !Number.isFinite(Number(component)))) {
    throw new TypeError(`${label} must contain exactly three finite numbers.`);
  }
  return result.map(Number);
}

function readIndex(value, maximum, label) {
  const index = Number(value);
  if (!Number.isInteger(index) || index < 0 || index >= maximum) {
    throw new RangeError(`${label} ${String(value)} is out of range.`);
  }
  return index;
}

/**
 * Builds a deterministic, undirected edge table for indexed triangle geometry.
 * Face IDs correspond to the order of triangles in the index buffer.
 */
export function buildMeshTopology(positionInput, indexInput) {
  if (!positionInput || typeof positionInput.length !== 'number' ||
      positionInput.length < 9 || positionInput.length % 3 !== 0) {
    throw new TypeError('Mesh positions must contain at least three xyz vertices.');
  }
  if (!indexInput || typeof indexInput.length !== 'number' ||
      indexInput.length < 3 || indexInput.length % 3 !== 0) {
    throw new TypeError('Mesh indices must describe complete triangles.');
  }

  const vertexCount = positionInput.length / 3;
  for (let offset = 0; offset < positionInput.length; offset += 1) {
    if (!Number.isFinite(Number(positionInput[offset]))) {
      throw new TypeError(`Mesh position component ${offset} must be finite.`);
    }
  }

  const edges = [];
  const edgeByKey = new Map();
  const numericEdgeKey=Number.isSafeInteger(vertexCount*vertexCount);
  const faces = [];
  const faceEdges = Array.from({ length: indexInput.length / 3 }, () => []);

  for (let faceIndex = 0; faceIndex < indexInput.length / 3; faceIndex += 1) {
    const offset = faceIndex * 3;
    const face = [
      readIndex(indexInput[offset], vertexCount, 'Vertex index'),
      readIndex(indexInput[offset + 1], vertexCount, 'Vertex index'),
      readIndex(indexInput[offset + 2], vertexCount, 'Vertex index')
    ];
    if (face[0]===face[1]||face[1]===face[2]||face[2]===face[0]) {
      throw new TypeError(`Triangle ${faceIndex} must reference three distinct vertices.`);
    }
    faces.push(face);

    for (let side = 0; side < 3; side += 1) {
      const a = face[side];
      const b = face[(side + 1) % 3];
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      const key = numericEdgeKey?low*vertexCount+high:`${low}:${high}`;
      let edgeIndex = edgeByKey.get(key);
      if (edgeIndex === undefined) {
        edgeIndex = edges.length;
        edgeByKey.set(key, edgeIndex);
        edges.push({ a: low, b: high, faces: [] });
      }
      edges[edgeIndex].faces.push(faceIndex);
      faceEdges[faceIndex].push(edgeIndex);
    }
  }

  return {
    vertexCount,
    faceCount: faces.length,
    faces,
    edges,
    faceEdges
  };
}

/** Expand selected vertices, edges, or triangular faces into unique vertex IDs. */
export function selectedVerticesForComponents(topology, mode, selection) {
  if (!topology || !Array.isArray(topology.faces) || !Array.isArray(topology.edges)) {
    throw new TypeError('A valid mesh topology is required.');
  }
  const ids = selection instanceof Set ? [...selection] : Array.from(selection ?? []);
  const vertices = new Set();

  if (mode === 'vertex') {
    for (const id of ids) vertices.add(readIndex(id, topology.vertexCount, 'Vertex index'));
  } else if (mode === 'edge') {
    for (const id of ids) {
      const edge = topology.edges[readIndex(id, topology.edges.length, 'Edge index')];
      vertices.add(edge.a);
      vertices.add(edge.b);
    }
  } else if (mode === 'face') {
    for (const id of ids) {
      for (const vertex of topology.faces[readIndex(id, topology.faceCount, 'Face index')]) {
        vertices.add(vertex);
      }
    }
  } else {
    throw new TypeError(`Unsupported component selection mode: ${String(mode)}.`);
  }

  return [...vertices].sort((a, b) => a - b);
}

/**
 * Apply scale, XYZ Euler rotation (degrees), and translation to selected vertices.
 * The default pivot is the centroid of the selected vertices. A fresh position
 * buffer is returned so callers can keep an undo snapshot without aliasing.
 */
export function transformMeshVertices(positionInput, vertexSelection, options = {}) {
  if (!positionInput || typeof positionInput.length !== 'number' ||
      positionInput.length < 3 || positionInput.length % 3 !== 0) {
    throw new TypeError('Mesh positions must contain xyz vertex coordinates.');
  }

  const selected = [...new Set(Array.from(vertexSelection ?? []))]
    .map((index) => readIndex(index, positionInput.length / 3, 'Vertex index'));
  if (!selected.length) throw new RangeError('Select at least one mesh component before transforming.');

  const translate = asFiniteArray(options.translate, [0, 0, 0], 'Translation');
  const rotate = asFiniteArray(options.rotate, [0, 0, 0], 'Rotation');
  const scale = asFiniteArray(options.scale, [1, 1, 1], 'Scale');
  const pivot = options.pivot === undefined
    ? [0, 0, 0]
    : asFiniteArray(options.pivot, [0, 0, 0], 'Pivot');

  if (options.pivot === undefined) {
    for (const vertex of selected) {
      const offset = vertex * 3;
      pivot[0] += Number(positionInput[offset]);
      pivot[1] += Number(positionInput[offset + 1]);
      pivot[2] += Number(positionInput[offset + 2]);
    }
    pivot[0] /= selected.length;
    pivot[1] /= selected.length;
    pivot[2] /= selected.length;
  }

  const rx = rotate[0] * Math.PI / 180;
  const ry = rotate[1] * Math.PI / 180;
  const rz = rotate[2] * Math.PI / 180;
  const sinX = Math.sin(rx), cosX = Math.cos(rx);
  const sinY = Math.sin(ry), cosY = Math.cos(ry);
  const sinZ = Math.sin(rz), cosZ = Math.cos(rz);
  const output = new Float32Array(positionInput);

  for (const vertex of selected) {
    const offset = vertex * 3;
    let x = (Number(positionInput[offset]) - pivot[0]) * scale[0];
    let y = (Number(positionInput[offset + 1]) - pivot[1]) * scale[1];
    let z = (Number(positionInput[offset + 2]) - pivot[2]) * scale[2];

    const y1 = y * cosX - z * sinX;
    const z1 = y * sinX + z * cosX;
    const x2 = x * cosY + z1 * sinY;
    const z2 = -x * sinY + z1 * cosY;
    const x3 = x2 * cosZ - y1 * sinZ;
    const y3 = x2 * sinZ + y1 * cosZ;

    output[offset] = x3 + pivot[0] + translate[0];
    output[offset + 1] = y3 + pivot[1] + translate[1];
    output[offset + 2] = z2 + pivot[2] + translate[2];
  }

  return output;
}


function faceNormal(positions, face) {
  const [a, b, c] = face.map((id) => {
    const offset = id * 3;
    return [positions[offset], positions[offset + 1], positions[offset + 2]];
  });
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0]
  ];
  const length = Math.hypot(...normal);
  if (length < 1e-10) throw new RangeError('Selected face has zero area and cannot be edited.');
  return normal.map((component) => component / length);
}

function selectedFaceIds(topology, selection) {
  const ids = [...new Set(Array.from(selection ?? []))]
    .map((id) => readIndex(id, topology.faceCount, 'Face index'));
  if (!ids.length) throw new RangeError('Select at least one face before using this operation.');
  return ids;
}

/**
 * Extrudes a connected or disconnected face selection. The old selected faces
 * become the extrusion bottom, duplicated vertices form the new cap, and side
 * walls are created only along the boundary of the selected face region.
 */
export function extrudeSelectedFaces(positionInput, indexInput, faceSelection, distance, uv) {
  const coords=uv ? Array.from(uv) : null;
  const topology = buildMeshTopology(positionInput, indexInput);
  const faceIds = selectedFaceIds(topology, faceSelection);
  const amount = Number(distance);
  if (!Number.isFinite(amount) || Math.abs(amount) < 1e-10) {
    throw new RangeError('Extrusion distance must be a non-zero finite number.');
  }

  const normalsByVertex = new Map();
  const boundary = new Map();
  for (const faceId of faceIds) {
    const face = topology.faces[faceId];
    const normal = faceNormal(positionInput, face);
    for (const vertex of face) {
      const sum = normalsByVertex.get(vertex) || [0, 0, 0];
      sum[0] += normal[0]; sum[1] += normal[1]; sum[2] += normal[2];
      normalsByVertex.set(vertex, sum);
    }
    for (let side = 0; side < 3; side += 1) {
      const edgeId = topology.faceEdges[faceId][side];
      const entry = boundary.get(edgeId) || { count: 0, a: face[side], b: face[(side + 1) % 3] };
      entry.count += 1;
      boundary.set(edgeId, entry);
    }
  }

  const cloneIds = new Map();
  const positionValues = Array.from(positionInput, Number);
  for (const [vertex, sum] of normalsByVertex) {
    const length = Math.hypot(...sum) || 1;
    const offset = vertex * 3;
    const clone = positionValues.length / 3;
    cloneIds.set(vertex, clone);
    coords?.push(uv[vertex*2],uv[vertex*2+1]);
    positionValues.push(
      Number(positionInput[offset]) + (sum[0] / length) * amount,
      Number(positionInput[offset + 1]) + (sum[1] / length) * amount,
      Number(positionInput[offset + 2]) + (sum[2] / length) * amount
    );
  }

  const indexValues = Array.from(indexInput, Number);
  const topFaceIndices = [];
  for (const faceId of faceIds) {
    const face = topology.faces[faceId];
    topFaceIndices.push(indexValues.length / 3);
    indexValues.push(...face.map((vertex) => cloneIds.get(vertex)));
  }
  for (const entry of boundary.values()) {
    if (entry.count !== 1) continue;
    const a = entry.a, b = entry.b;
    const movedA = cloneIds.get(a), movedB = cloneIds.get(b);
    indexValues.push(a, b, movedB, a, movedB, movedA);
  }

  return {
    ...(coords ? {uv:new Float32Array(coords)} : {}),
    positions: new Float32Array(positionValues),
    indices: new Uint32Array(indexValues),
    topFaceIndices
  };
}

/**
 * Insets selected triangles by a physical distance measured toward each
 * triangle centroid. The operation replaces each selected triangle with a
 * ring (six triangles) and a smaller inner triangle.
 */
export function insetSelectedFaces(positionInput, indexInput, faceSelection, distance, uv) {
  const coords=uv ? Array.from(uv) : null;
  const topology = buildMeshTopology(positionInput, indexInput);
  const faceIds = selectedFaceIds(topology, faceSelection);
  const amount = Number(distance);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError('Inset distance must be a positive finite number.');
  }

  const selected = new Set(faceIds);
  const positionValues = Array.from(positionInput, Number);
  const indexValues = [];
  for (let faceId = 0; faceId < topology.faceCount; faceId += 1) {
    if (!selected.has(faceId)) indexValues.push(...topology.faces[faceId]);
  }

  const innerFaceIndices = [];
  for (const faceId of faceIds) {
    const face = topology.faces[faceId];
    const points = face.map((vertex) => {
      const offset = vertex * 3;
      return [Number(positionInput[offset]), Number(positionInput[offset + 1]), Number(positionInput[offset + 2])];
    });
    const lengths = [
      Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1], points[1][2] - points[0][2]),
      Math.hypot(points[2][0] - points[1][0], points[2][1] - points[1][1], points[2][2] - points[1][2]),
      Math.hypot(points[0][0] - points[2][0], points[0][1] - points[2][1], points[0][2] - points[2][2])
    ];
    const averageEdge = (lengths[0] + lengths[1] + lengths[2]) / 3;
    if (averageEdge < 1e-10) throw new RangeError('Selected face has zero area and cannot be inset.');
    const ratio = amount / averageEdge;
    if (ratio >= 0.45) throw new RangeError('Inset distance is too large for the selected triangle.');
    const centroid = [0, 1, 2].map((axis) => (points[0][axis] + points[1][axis] + points[2][axis]) / 3);
    const inner = points.map((point,k) => {
      if(coords) for(const axis of [0,1]) {
        const center=face.reduce((sum,i)=>sum+uv[2*i+axis],0)/3;
        const value=uv[face[k]*2+axis];
        coords.push(value+(center-value)*ratio);
      }
      const next = point.map((value, axis) => value + (centroid[axis] - value) * ratio);
      const id = positionValues.length / 3;
      positionValues.push(...next);
      return id;
    });

    for (let side = 0; side < 3; side += 1) {
      const next = (side + 1) % 3;
      const outerA = face[side], outerB = face[next];
      const innerA = inner[side], innerB = inner[next];
      indexValues.push(outerA, outerB, innerB, outerA, innerB, innerA);
    }
    innerFaceIndices.push(indexValues.length / 3);
    indexValues.push(...inner);
  }

  return {
    ...(coords ? {uv:new Float32Array(coords)} : {}),
    positions: new Float32Array(positionValues),
    indices: new Uint32Array(indexValues),
    innerFaceIndices
  };
}


/**
 * Chamfers selected manifold edges on indexed triangle meshes. The selected
 * edge's two adjacent triangles are trimmed along face-local offset lines;
 * a new two-triangle bevel strip bridges those lines and its ends are closed. To keep topology valid,
 * selected edges must be non-coplanar and must not share a source triangle.
 */
export function bevelSelectedEdges(positionInput, indexInput, edgeSelection, width, uv) {
  const coords=uv ? Array.from(uv) : null;
  const topology = buildMeshTopology(positionInput, indexInput);
  const edgeIds = [...new Set(Array.from(edgeSelection ?? []))]
    .map((id) => readIndex(id, topology.edges.length, 'Edge index'));
  if (!edgeIds.length) throw new RangeError('Select at least one edge before beveling.');

  const amount = Number(width);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError('Bevel width must be a positive finite number.');
  }

  const edgePlans = [];
  const occupiedFaces = new Set();
  for (const edgeId of edgeIds) {
    const edge = topology.edges[edgeId];
    if (edge.faces.length !== 2) {
      throw new RangeError('Only manifold edges with exactly two adjacent faces can be beveled.');
    }
    for (const faceId of edge.faces) {
      if (occupiedFaces.has(faceId)) {
        throw new RangeError('Selected bevel edges must not share a triangle in this version.');
      }
      occupiedFaces.add(faceId);
    }

    const [faceA, faceB] = edge.faces;
    const edgeVector = [
      Number(positionInput[edge.b * 3]) - Number(positionInput[edge.a * 3]),
      Number(positionInput[edge.b * 3 + 1]) - Number(positionInput[edge.a * 3 + 1]),
      Number(positionInput[edge.b * 3 + 2]) - Number(positionInput[edge.a * 3 + 2])
    ];
    const edgeLength = Math.hypot(...edgeVector);
    if (edgeLength < 1e-10) throw new RangeError('A zero-length edge cannot be beveled.');
    const edgeDirection = edgeVector.map((value) => value / edgeLength);
    const normalA = faceNormal(positionInput, topology.faces[faceA]);
    const normalB = faceNormal(positionInput, topology.faces[faceB]);
    const crease = Math.hypot(
      normalA[0] - normalB[0],
      normalA[1] - normalB[1],
      normalA[2] - normalB[2]
    );
    if (crease < 1e-4) {
      throw new RangeError('Coplanar triangulation edges are not bevelable; select a real corner edge.');
    }

    const sidePlans = [];
    for (const faceId of [faceA, faceB]) {
      const face = topology.faces[faceId];
      const opposite = face.find((vertex) => vertex !== edge.a && vertex !== edge.b);
      const offset = opposite * 3;
      const start = edge.a * 3;
      const relative = [
        Number(positionInput[offset]) - Number(positionInput[start]),
        Number(positionInput[offset + 1]) - Number(positionInput[start + 1]),
        Number(positionInput[offset + 2]) - Number(positionInput[start + 2])
      ];
      const projection = relative.reduce((sum, value, axis) => sum + value * edgeDirection[axis], 0);
      const inward = relative.map((value, axis) => value - projection * edgeDirection[axis]);
      const altitude = Math.hypot(...inward);
      if (altitude < 1e-10) throw new RangeError('Selected edge has an invalid adjacent triangle.');
      if (amount >= altitude * 0.45) {
        throw new RangeError('Bevel width is too large for the adjacent face triangles.');
      }
      sidePlans.push({
        faceId,
        inward: inward.map((value) => value / altitude),
        opposite
      });
    }
    edgePlans.push({ edge, sidePlans });
  }

  const positionValues = Array.from(positionInput, Number);
  const point = (id) => positionValues.slice(id * 3, id * 3 + 3);
  const edgeKey = (u, v) => (u < v ? `${u}:${v}` : `${v}:${u}`);
  // New corners that land on an existing edge. Every polygon along that edge has to pass through them, or a crack opens.
  const nodesByEdge = new Map();
  const nodeEdge = new Map();
  const corner = (vertex, side) => {
    const base = point(vertex);
    const target = base.map((value, axis) => value + side.inward[axis] * amount);
    const along = point(side.opposite).map((value, axis) => value - base[axis]);
    const length = Math.hypot(...along);
    const reach = side.inward.reduce((sum, value, axis) => sum + value * along[axis], 0) / length;
    const key = edgeKey(vertex, side.opposite);
    const onEdge = 1 - reach < 1e-9;
    const nodes = nodesByEdge.get(key) ?? [];
    if (onEdge) {
      const same = nodes.find((id) => Math.hypot(...point(id).map((value, axis) => value - target[axis])) < amount * 1e-6);
      if (same !== undefined) return { id: same, onEdge };
    }
    const id = positionValues.length / 3;
    coords?.push(uv[vertex * 2], uv[vertex * 2 + 1]);
    positionValues.push(...target);
    if (onEdge) {
      nodesByEdge.set(key, [...nodes, id]);
      nodeEdge.set(id, key);
    }
    return { id, onEdge };
  };

  const replacements = new Map();
  const strips = [];
  const fillers = [];
  for (const { edge, sidePlans } of edgePlans) {
    const faceA = topology.faces[sidePlans[0].faceId];
    const forward = faceA[(faceA.indexOf(edge.a) + 1) % 3] === edge.b;
    const [p, q] = forward ? [edge.a, edge.b] : [edge.b, edge.a];
    const [first, second] = sidePlans.map((side) => {
      const ends = { [p]: corner(p, side), [q]: corner(q, side) };
      replacements.set(side.faceId, new Map([[p, ends[p].id], [q, ends[q].id]]));
      return { p: ends[p], q: ends[q], opposite: side.opposite };
    });
    strips.push([first.q.id, first.p.id, second.p.id], [first.q.id, second.p.id, second.q.id]);
    // Close both ends of the strip, and the slivers beside faces that were not trimmed along their own edge.
    fillers.push([q, first.q.id, second.q.id], [first.p.id, p, second.p.id]);
    if (!first.q.onEdge) fillers.push([q, first.opposite, first.q.id]);
    if (!first.p.onEdge) fillers.push([first.opposite, p, first.p.id]);
    if (!second.p.onEdge) fillers.push([p, second.opposite, second.p.id]);
    if (!second.q.onEdge) fillers.push([second.opposite, q, second.q.id]);
  }

  const between = (x, y) => {
    const key = nodeEdge.get(x) ?? nodeEdge.get(y) ?? edgeKey(x, y);
    const nodes = nodesByEdge.get(key);
    const ends = key.split(':').map(Number);
    if (!nodes || ![x, y].every((id) => nodes.includes(id) || ends.includes(id))) return [];
    const from = point(x);
    const span = point(y).map((value, axis) => value - from[axis]);
    const size = span.reduce((sum, value) => sum + value * value, 0);
    return nodes
      .filter((id) => id !== x && id !== y)
      .map((id) => ({ id, t: point(id).reduce((sum, value, axis) => sum + (value - from[axis]) * span[axis], 0) / size }))
      .filter(({ t }) => t > 0 && t < 1)
      .sort((left, right) => left.t - right.t)
      .map(({ id }) => id);
  };
  const flat = (triangle) => {
    const [a, b, c] = triangle.map(point);
    const ab = b.map((value, axis) => value - a[axis]);
    const ac = c.map((value, axis) => value - a[axis]);
    const area = Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]);
    return area < 1e-9 * (Math.hypot(...ab) * Math.hypot(...ac));
  };
  // The polygons are convex and tiny, so the first split without a zero-area triangle will do.
  const triangulate = (polygon) => {
    if (polygon.length === 3) return flat(polygon) ? null : [polygon];
    for (let i = 0; i < polygon.length; i += 1) {
      const ear = [polygon.at(i - 1), polygon[i], polygon[(i + 1) % polygon.length]];
      if (flat(ear)) continue;
      const rest = triangulate(polygon.filter((_, at) => at !== i));
      if (rest) return [ear, ...rest];
    }
    return null;
  };
  const cover = (triangle) => {
    const polygon = triangle.flatMap((id, i) => [id, ...between(id, triangle[(i + 1) % 3])]);
    return polygon.length === 3 ? [triangle] : triangulate(polygon) ?? [triangle];
  };

  // Source faces keep their slots and strips follow, so face IDs stay valid; every extra triangle goes last.
  const indexValues = [];
  const extra = [];
  for (let faceId = 0; faceId < topology.faceCount; faceId += 1) {
    const mapping = replacements.get(faceId);
    const face = topology.faces[faceId];
    const [kept, ...more] = cover(mapping ? face.map((vertex) => mapping.get(vertex) ?? vertex) : [...face]);
    indexValues.push(...kept);
    extra.push(...more);
  }
  for (const triangle of [...strips, ...extra, ...fillers.flatMap(cover)]) indexValues.push(...triangle);

  return {
    ...(coords ? {uv:new Float32Array(coords)} : {}),
    positions: new Float32Array(positionValues),
    indices: new Uint32Array(indexValues),
    bevelFaceIndices: edgePlans.map((_, index) => topology.faceCount + index * 2)
  };
}


/** Returns whether the object-level bounding outline belongs in the current selection mode. */
export function shouldShowObjectBounds(mode, hasSelection) {
  return mode === 'object' && Boolean(hasSelection);
}


/**
 * Convert a desired on-screen marker radius into world units for a perspective camera.
 * Recalculated as the camera moves so markers remain a consistent pixel size.
 */
export function screenSpaceMarkerRadius(cameraDistance, fovDegrees, viewportHeight, pixelRadius = 7) {
  const distance = Number(cameraDistance);
  const fov = Number(fovDegrees);
  const height = Number(viewportHeight);
  const pixels = Number(pixelRadius);
  if (!Number.isFinite(distance) || distance <= 0) throw new RangeError('Camera distance must be positive.');
  if (!Number.isFinite(fov) || fov <= 0 || fov >= 180) throw new RangeError('Camera field of view must be between 0 and 180 degrees.');
  if (!Number.isFinite(height) || height <= 0) throw new RangeError('Viewport height must be positive.');
  if (!Number.isFinite(pixels) || pixels <= 0) throw new RangeError('Pixel radius must be positive.');
  return (2 * distance * Math.tan((fov * Math.PI / 180) / 2) * pixels) / height;
}
