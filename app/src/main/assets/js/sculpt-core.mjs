function vector3(value, label) {
  if (!Array.isArray(value) || value.length !== 3 || value.some((item) => !Number.isFinite(Number(item)))) {
    throw new TypeError(`${label} must contain three finite numbers.`);
  }
  return value.map(Number);
}

export function resolveSculptBrushRadius(relativeRadius, geometryRadius) {
  const size = Number(relativeRadius);
  const bounds = Number(geometryRadius);
  if (!Number.isFinite(size) || size <= 0) throw new RangeError('Brush radius must be positive.');
  if (!Number.isFinite(bounds) || bounds <= 0) throw new RangeError('Mesh bounds radius must be positive.');
  return size * bounds;
}

export function resolveSculptBrushStrength(relativeStrength, geometryRadius) {
  const strength = Number(relativeStrength);
  const bounds = Number(geometryRadius);
  if (!Number.isFinite(strength) || strength < 0 || strength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
  if (!Number.isFinite(bounds) || bounds <= 0) throw new RangeError('Mesh bounds radius must be positive.');
  return strength * bounds * 0.1;
}

export function shouldApplySculptDab(previousCenter, nextCenter, minimumSpacing) {
  const next = vector3(nextCenter, 'Brush center');
  const spacing = Number(minimumSpacing);
  if (!Number.isFinite(spacing) || spacing < 0) throw new RangeError('Brush spacing must be non-negative.');
  if (previousCenter == null) return true;
  const previous = vector3(previousCenter, 'Previous brush center');
  return Math.hypot(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]) >= spacing;
}

export function clampSculptCameraDistance(distance, zoomFactor, minimum, maximum) {
  const values = [distance, zoomFactor, minimum, maximum].map(Number);
  if (values.some((value) => !Number.isFinite(value)) || values[0] <= 0 || values[1] <= 0 || values[2] <= 0 || values[3] < values[2]) {
    throw new RangeError('Camera distance and zoom limits must be valid positive values.');
  }
  return Math.min(values[3], Math.max(values[2], values[0] * values[1]));
}

function validatePositions(positions) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array) ||
      !Number.isInteger(positions.length) || positions.length < 9 || positions.length % 3 !== 0) {
    throw new TypeError('Sculpt positions must be a Float32Array or Float64Array with at least three XYZ vertices.');
  }
}

export function beginSculptStroke(meshId) {
  if (typeof meshId !== 'string' || !meshId.trim()) throw new TypeError('A mesh identifier is required.');
  return { meshId, before: new Map(), sampleCount: 0, closed: false };
}

export function applySculptSample({
  positions, stroke, center, normal, radius, strength = 0.35, pressure = 1, falloff = 'smooth'
} = {}) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active sculpt stroke is required.');
  const origin = vector3(center, 'Brush center');
  const direction = vector3(normal, 'Brush normal');
  const normalLength = Math.hypot(...direction);
  if (normalLength < 1e-8) throw new RangeError('Brush normal must not be zero.');
  const unitNormal = direction.map((value) => value / normalLength);
  const brushRadius = Number(radius);
  const brushStrength = Number(strength);
  const brushPressure = Number(pressure);
  if (!Number.isFinite(brushRadius) || brushRadius <= 0) throw new RangeError('Brush radius must be positive.');
  if (!Number.isFinite(brushStrength) || brushStrength < 0 || brushStrength > 1) throw new RangeError('Brush strength must be between 0 and 1.');
  if (!Number.isFinite(brushPressure) || brushPressure < 0 || brushPressure > 1) throw new RangeError('Brush pressure must be between 0 and 1.');
  if (!['smooth', 'linear'].includes(falloff)) throw new TypeError('Falloff must be smooth or linear.');

  let changedCount = 0;
  const radiusSquared = brushRadius * brushRadius;
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const px = positions[offset], py = positions[offset + 1], pz = positions[offset + 2];
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
      throw new TypeError(`Vertex ${vertex} contains a non-finite coordinate.`);
    }
    const dx = px - origin[0];
    const dy = py - origin[1];
    const dz = pz - origin[2];
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    if (distanceSquared >= radiusSquared) continue;
    const distance = Math.sqrt(distanceSquared);
    const edge = 1 - distance / brushRadius;
    const weight = falloff === 'smooth' ? edge * edge * (3 - 2 * edge) : edge;
    const amount = brushStrength * brushPressure * weight;
    if (amount <= 1e-8) continue;
    if (!stroke.before.has(vertex)) {
      stroke.before.set(vertex, [positions[offset], positions[offset + 1], positions[offset + 2]]);
    }
    positions[offset] += unitNormal[0] * amount;
    positions[offset + 1] += unitNormal[1] * amount;
    positions[offset + 2] += unitNormal[2] * amount;
    changedCount += 1;
  }
  stroke.sampleCount += 1;
  return { changedCount, touchedVertexCount: stroke.before.size };
}

export function commitSculptStroke(stroke, positions) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) throw new Error('An active sculpt stroke is required.');
  stroke.closed = true;
  if (!stroke.before.size) return null;
  const vertexIndices = Uint32Array.from(stroke.before.keys());
  const before = new Float32Array(vertexIndices.length * 3);
  const after = new Float32Array(vertexIndices.length * 3);
  vertexIndices.forEach((vertex, index) => {
    const offset = vertex * 3;
    before.set(stroke.before.get(vertex), index * 3);
    after.set(positions.subarray(offset, offset + 3), index * 3);
  });
  return { meshId: stroke.meshId, vertexIndices, before, after, sampleCount: stroke.sampleCount };
}

export function cancelSculptStroke(positions, stroke) {
  validatePositions(positions);
  if (!stroke || stroke.closed || !(stroke.before instanceof Map)) return false;
  for (const [vertex, values] of stroke.before) positions.set(values, vertex * 3);
  stroke.closed = true;
  return true;
}

export function applySculptHistoryEntry(positions, entry, direction = 'undo') {
  validatePositions(positions);
  if (!entry || !(entry.vertexIndices instanceof Uint32Array) ||
      !(entry.before instanceof Float32Array) || !(entry.after instanceof Float32Array) ||
      entry.before.length !== entry.vertexIndices.length * 3 || entry.after.length !== entry.before.length) {
    throw new TypeError('A valid sculpt history entry is required.');
  }
  if (!['undo', 'redo'].includes(direction)) throw new TypeError('History direction must be undo or redo.');
  const source = direction === 'undo' ? entry.before : entry.after;
  for (let index = 0; index < entry.vertexIndices.length; index += 1) {
    const vertex = entry.vertexIndices[index];
    if (vertex >= positions.length / 3) throw new RangeError(`History vertex index ${vertex} is out of range.`);
    positions.set(source.subarray(index * 3, index * 3 + 3), vertex * 3);
  }
  return true;
}
