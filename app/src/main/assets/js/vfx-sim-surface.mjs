// Reads the triangles of a moving three.js mesh for a surface or mesh emitter (G8.11). Skinning and morphs come from
// three's own getVertexPosition. Use: emitter.setSurface(read(), { world: true }) before each step.
export function createSurfaceReader(mesh, { triangles = 2000 } = {}) {
  const source = mesh?.geometry?.attributes?.position;
  if (!mesh?.isMesh || !source) throw new TypeError('Choose a mesh to emit from.');
  if (!Number.isInteger(triangles) || triangles < 1 || triangles > 3333) throw new RangeError('Use 1 to 3333 triangles.');
  const { index } = mesh.geometry, total = Math.floor((index ?? source).count / 3), n = Math.min(total, triangles);
  const out = new Float32Array(n * 9), v = mesh.position.clone();
  // Returns the same array each time. World matrices must be current; the frame just drawn leaves them so.
  return () => {
    for (let k = 0; k < n; k++) {
      const first = Math.floor(k * total / n) * 3; // evenly spaced triangles stand in for a mesh with too many
      for (let c = 0; c < 3; c++) {
        mesh.getVertexPosition(index ? index.getX(first + c) : first + c, v).applyMatrix4(mesh.matrixWorld).toArray(out, k * 9 + c * 3);
      }
    }
    return out;
  };
}
