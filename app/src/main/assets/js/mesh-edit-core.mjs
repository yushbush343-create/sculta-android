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
  const faces = [];
  const faceEdges = Array.from({ length: indexInput.length / 3 }, () => []);

  for (let faceIndex = 0; faceIndex < indexInput.length / 3; faceIndex += 1) {
    const offset = faceIndex * 3;
    const face = [
      readIndex(indexInput[offset], vertexCount, 'Vertex index'),
      readIndex(indexInput[offset + 1], vertexCount, 'Vertex index'),
      readIndex(indexInput[offset + 2], vertexCount, 'Vertex index')
    ];
    if (new Set(face).size !== 3) {
      throw new TypeError(`Triangle ${faceIndex} must reference three distinct vertices.`);
    }
    faces.push(face);

    for (let side = 0; side < 3; side += 1) {
      const a = face[side];
      const b = face[(side + 1) % 3];
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      const key = `${low}:${high}`;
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
