import test from 'node:test';
import assert from 'node:assert/strict';
import { createVolume } from '../app/src/main/assets/js/vfx-volume.mjs';
import { VOLUME_VERTEX, VOLUME_FRAGMENT, DENSITY_RANGE, packVolume, rayBudget, createVolumeRenderer } from '../app/src/main/assets/js/vfx-volume-render.mjs';

// Small stand-in for three.js; the real module is used as well when it is installed.
function fakeThree() {
  class V { constructor(...n) { this.set(...n); } set(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; return this; } fromArray(a) { return this.set(...a); } normalize() { const l = Math.hypot(this.x, this.y, this.z); return this.set(this.x / l, this.y / l, this.z / l); } }
  class D { constructor() { this.disposed = 0; } dispose() { this.disposed++; } }
  class Data3DTexture extends D { constructor(data, width, height, depth) { super(); this.image = { data, width, height, depth }; this.version = 0; } set needsUpdate(x) { if (x) this.version++; } }
  class DataTexture extends Data3DTexture {}
  class Obj { constructor(geometry, material) { Object.assign(this, { geometry, material, position: new V(), rotation: new V(), scale: new V(1, 1, 1), visible: true, children: [] }); } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter(c => c !== o); } }
  class Mat extends D { constructor(o) { super(); Object.assign(this, o); } }
  return { Vector2: V, Vector3: V, Matrix4: class { copy(m) { this.from = m; return this; } }, Data3DTexture, DataTexture, BoxGeometry: D, EdgesGeometry: D, ShaderMaterial: Mat, LineBasicMaterial: Mat, Mesh: Obj, LineSegments: Obj, Scene: Obj,
    RGFormat: 1030, RGBAFormat: 1023, UnsignedByteType: 1009, LinearFilter: 1006, ClampToEdgeWrapping: 1001, RepeatWrapping: 1000, BackSide: 1, FrontSide: 0 };
}
const camera = (x = 0, y = 1, z = 9) => ({ matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1] }, projectionMatrixInverse: { elements: Array(16).fill(0) } });
const smoke = (more = {}) => { const v = createVolume({ id: 's', quality: 'low', ...more }); for (let i = 0; i < 15; i++) v.step(1 / 30); return v; };

test('G8.25: shader declares exactly the uniforms the material supplies', () => {
  const THREE = fakeThree(), scene = new THREE.Scene(), r = createVolumeRenderer({ THREE, scene });
  r.sync([smoke()], camera());
  const names = [...`${VOLUME_VERTEX}\n${VOLUME_FRAGMENT}`.matchAll(/uniform\s+\w+\s+(\w+);/g)].map(m => m[1]).sort();
  assert.deepEqual(Object.keys(scene.children[0].material.uniforms).sort(), names);
  r.dispose();
});

test('G8.25: packing keeps values within 8-bit square-root precision', () => {
  const v = smoke(), { data, peak } = packVolume(v), g = v.grid, [nx, ny, nz] = g.dims, [sx, sy] = g.stride;
  assert.equal(data.length, nx * ny * nz * 2);
  let worst = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const real = Math.min(DENSITY_RANGE, g.density[i + 1 + (j + 1) * sx + (k + 1) * sx * sy]);
    worst = Math.max(worst, Math.abs((data[(i + j * nx + k * nx * ny) * 2] / 255) ** 2 * DENSITY_RANGE - real));
  }
  assert.ok(worst < DENSITY_RANGE / 200, String(worst)); assert.ok(peak > 0);
  assert.equal(packVolume(v, data).data, data, 'buffer is reused');
});

test('G8.25: ray budget falls with distance and scale but never below the floor', () => {
  const p = { raySteps: 64, shadowSteps: 6 };
  assert.deepEqual(rayBudget(p, { distance: 1, size: 2 }), { raySteps: 64, shadowSteps: 6 });
  assert.ok(rayBudget(p, { distance: 30, size: 2 }).raySteps < 64);
  assert.ok(rayBudget(p, { distance: 1, size: 2, scale: .5 }).raySteps === 32);
  assert.deepEqual(rayBudget(p, { distance: 1e6, size: 1, scale: .1 }), { raySteps: 8, shadowSteps: 0 });
});

for (const [name, THREE] of [['fake', fakeThree()], ['three', await import('three').catch(() => null)]]) {
  test(`G8.25: renderer lifecycle (${name})`, { skip: !THREE && 'three is not installed' }, () => {
    const scene = new THREE.Scene(), depth = { isDepthTexture: true }, r = createVolumeRenderer({ THREE, scene }), v = smoke();
    r.sync([v], camera());
    const mesh = scene.children[0], u = mesh.material.uniforms, tex = u.tVolume.value;
    assert.equal(mesh.material.side, THREE.FrontSide); assert.equal(mesh.material.depthTest, true);
    assert.equal(tex.unpackAlignment, 1); assert.deepEqual([tex.image.width, tex.image.height, tex.image.depth], v.grid.dims);
    const uploads = tex.version; r.sync([v], camera()); assert.equal(tex.version, uploads, 'no upload without a new tick');
    v.step(1 / 30); r.sync([v], camera()); assert.equal(tex.version, uploads + 1);
    r.sync([v], camera(v.def.position[0], v.def.position[1], v.def.position[2]));
    assert.equal(mesh.material.side, THREE.BackSide, 'camera inside the box');
    r.setDepthTexture(depth); r.sync([v], camera());
    assert.equal(mesh.material.depthTest, false); assert.equal(u.uHasDepth.value, true); assert.equal(u.tDepth.value, depth);
    // The runtime captures depth *after* sync on the initial frame. The new depth texture
    // must change the render pass state immediately, not one frame later.
    r.setDepthTexture(null);
    assert.equal(mesh.material.depthTest, true);
    assert.equal(mesh.material.side, THREE.FrontSide);
    r.setDepthTexture(depth);
    assert.equal(mesh.material.depthTest, false);
    assert.equal(mesh.material.side, THREE.BackSide);
    v.setQuality('flat'); r.sync([v], camera());
    assert.notEqual(u.tVolume.value, tex); assert.equal(u.tVolume.value.image.depth, 1); assert.equal(u.uFlat.value, true);
    r.setSize(320, 200); assert.equal(u.uResolution.value.x, 320);
    r.setDebug('steps', true); r.sync([v], camera()); assert.equal(u.uDebug.value, 3); assert.equal(mesh.children[0].visible, true);
    assert.throws(() => r.setDebug('x'), RangeError); assert.throws(() => r.setScale(0), RangeError);
    const s = r.stats(); assert.equal(s.volumes, 1); assert.ok(s.textureBytes > 0 && s.maxFetches > 0 && s.uploads >= 3);
    r.sync([], camera()); assert.equal(scene.children.length, 0);
    r.sync([createVolume({ id: 'e', bursts: [], kind: 'explosion', quality: 'low' })], camera());
    assert.equal(scene.children[0].visible, false, 'an empty volume is not drawn');
    r.dispose(); assert.equal(scene.children.length, 0); assert.throws(() => r.sync([], camera()), /disposed/);
  });
}

test('G8.25: unchanged quantized gas does not re-upload even when simulation time/version advances', () => {
  const THREE = fakeThree(), scene = new THREE.Scene(), r = createVolumeRenderer({ THREE, scene });
  const plain = createVolume({ id: 'empty', kind: 'explosion', bursts: [1], quality: 'low' });
  r.sync([plain], camera());
  const texture = scene.children[0].material.uniforms.tVolume.value, uploads = r.stats().uploads;
  for (let i = 0; i < 10; i++) { plain.step(1 / 30); r.sync([plain], camera()); }
  assert.equal(r.stats().uploads, uploads);
  assert.equal(texture.version, 1);
  plain.trigger(plain.source); plain.step(1/30); r.sync([plain], camera());
  assert.ok(r.stats().uploads > uploads);
  assert.equal(scene.children[0].visible, true);
  const changed = r.stats().uploads;
  plain.setQuality('flat'); r.sync([plain], camera());
  assert.equal(r.stats().uploads, changed + 1, 'shape changes still replace the texture');
  r.dispose();
});
