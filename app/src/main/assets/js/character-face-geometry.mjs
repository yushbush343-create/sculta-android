// Front surface depth of a face at (x, y).
export function faceDepth(positions, indices, x, y) {
  let front = -Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const bx = positions[b] - positions[a], by = positions[b + 1] - positions[a + 1];
    const cx = positions[c] - positions[a], cy = positions[c + 1] - positions[a + 1];
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-10) continue;
    const dx = x - positions[a], dy = y - positions[a + 1];
    const u = (dx * cy - dy * cx) / det, v = (bx * dy - by * dx) / det;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) {
      front = Math.max(front, (1 - u - v) * positions[a + 2] + u * positions[b + 2] + v * positions[c + 2]);
    }
  }
  return front;
}
