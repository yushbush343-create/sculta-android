import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntime } from '../app/src/main/assets/js/vfx-runtime.mjs';
import { VFX_PRESETS } from '../app/src/main/assets/js/vfx-presets.mjs';

// The two renderers' fakes merged: glue check only, nothing is drawn.
function drawThree() {
  const live = new Set();
  class Res { constructor() { live.add(this); } dispose() { live.delete(this); } }
  class Attr {
    constructor(array, itemSize) { Object.assign(this, { array, itemSize, count: array.length / itemSize, version: 0, updateRanges: [] }); }
    set needsUpdate(v) { if (v) this.version++; }
    setUsage(u) { this.usage = u; return this; }
    clearUpdateRanges() { this.updateRanges.length = 0; }
    addUpdateRange(start, count) { this.updateRanges.push({ start, count }); }
  }
  class Geometry extends Res {
    constructor() { super(); this.attributes = {}; this.drawRange = { start: 0, count: Infinity }; }
    setAttribute(k, a) { this.attributes[k] = a; return this; }
    getAttribute(k) { return this.attributes[k]; }
    setIndex(i) { this.index = i; return this; }
    setDrawRange(start, count) { this.drawRange = { start, count }; }
  }
  const primitive = () => class extends Geometry {
    constructor() {
      super();
      this.setAttribute('position', new Attr(new Float32Array(9), 3)).setAttribute('normal', new Attr(new Float32Array(9), 3)).setAttribute('uv', new Attr(new Float32Array(6), 2));
      this.setIndex(new Attr(new Uint16Array([0, 1, 2]), 1));
    }
  };
  class Obj {
    constructor() { this.children = []; this.parent = null; this.visible = true; this.layers = { mask: 1 }; this.position = { set: (...a) => { this.at = a; } }; }
    add(o) { o.parent = this; this.children.push(o); }
    remove(o) { o.parent = null; this.children = this.children.filter(c => c !== o); }
    traverse(f) { f(this); this.children.forEach(c => c.traverse(f)); }
  }
  const THREE = {
    live, Group: Obj, Scene: Obj, BufferGeometry: Geometry, InstancedBufferGeometry: class extends Geometry {}, BufferAttribute: Attr,
    InterleavedBuffer: Attr, InstancedInterleavedBuffer: Attr,
    InterleavedBufferAttribute: class { constructor(data, itemSize, offset) { Object.assign(this, { data, itemSize, offset }); } },
    PlaneGeometry: primitive(), BoxGeometry: primitive(), TetrahedronGeometry: primitive(), SphereGeometry: primitive(),
    ShaderMaterial: class extends Res { constructor(p) { super(); Object.assign(this, p); } },
    MeshDepthMaterial: class extends Res { constructor(p) { super(); Object.assign(this, p); } },
    Mesh: class extends Obj { constructor(g, m) { super(); this.geometry = g; this.material = m; this.isMesh = true; } },
    WebGLRenderTarget: class extends Res { constructor(w, h, o) { super(); Object.assign(this, { width: w, height: h }, o); } setSize(w, h) { this.width = w; this.height = h; } },
    DepthTexture: class extends Res {},
    DynamicDrawUsage: 1, DoubleSide: 2, FrontSide: 0, CustomBlending: 5, AddEquation: 100, OneFactor: 201, OneMinusSrcAlphaFactor: 205
  };
  return THREE;
}
function volumeThree() {
  class V { constructor(...n) { this.set(...n); } set(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; return this; } fromArray(a) { return this.set(...a); } normalize() { const l = Math.hypot(this.x, this.y, this.z); return this.set(this.x / l, this.y / l, this.z / l); } }
  class D { constructor() { this.disposed = 0; } dispose() { this.disposed++; } }
  class Data3DTexture extends D { constructor(data, width, height, depth) { super(); this.image = { data, width, height, depth }; this.version = 0; } set needsUpdate(x) { if (x) this.version++; } }
  class DataTexture extends Data3DTexture {}
  class Obj { constructor(geometry, material) { Object.assign(this, { geometry, material, position: new V(), scale: new V(1, 1, 1), visible: true, children: [] }); } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter(c => c !== o); } }
  class Mat extends D { constructor(o) { super(); Object.assign(this, o); } }
  return { Vector2: V, Vector3: V, Matrix4: class { copy(m) { this.from = m; return this; } }, Data3DTexture, DataTexture, BoxGeometry: D, EdgesGeometry: D, ShaderMaterial: Mat, LineBasicMaterial: Mat, Mesh: Obj, LineSegments: Obj, Scene: Obj,
    RGFormat: 1030, RGBAFormat: 1023, UnsignedByteType: 1009, LinearFilter: 1006, ClampToEdgeWrapping: 1001, BackSide: 1, FrontSide: 0 };
}

test('every preset plays through the runtime the viewport uses, then disposes', () => {
  const draw = drawThree(), THREE = { ...volumeThree(), ...draw };
  const Volume = volumeThree();
  // Where both fakes name a class, take the volume one (it has vector methods), except what particle drawing built its own.
  for (const k of ['Vector2', 'Vector3', 'Matrix4', 'Data3DTexture', 'DataTexture', 'Mesh', 'LineSegments']) if (Volume[k]) THREE[k] = Volume[k];
  THREE.Mesh = class { constructor(geometry, material) {
    const v = () => ({ x: 0, y: 0, z: 0, set() { return this; }, fromArray() { return this; }, copy() { return this; }, setScalar() { return this; } });
    Object.assign(this, { geometry, material, position: v(), scale: v(), quaternion: v(), visible: true, children: [], layers: { mask: 1 } });
  } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter(c => c !== o); } };
  const scene = new THREE.Scene();
  scene.traverse = fn => [scene, ...scene.children].forEach(fn);
  const camera = { updateMatrixWorld() {}, position: { x: 0, y: 2, z: 6 },
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 6, 1] },
    projectionMatrix: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -.2, 0] },
    matrixWorldInverse: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -2, -6, 1] }, projectionMatrixInverse: {} };
  const renderer = { getDrawingBufferSize(v) { v.x = 390; v.y = 600; return v; }, render() {}, setRenderTarget() {}, getRenderTarget: () => null, clear() {}, autoClear: true, shadowMap: {}, info: {} };
  for (const asset of VFX_PRESETS) {
    const runtime = createRuntime({ THREE, scene, camera, renderer, asset, quality: 'low' });
    for (let i = 0; i < 20; i++) runtime.frame(1 / 30);
    runtime.frame(0);
    assert.ok(runtime.stats(), asset.id);
    runtime.dispose();
  }
});
