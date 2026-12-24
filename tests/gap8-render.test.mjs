import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmitter, createPool } from '../app/src/main/assets/js/vfx-contract.mjs';
import { createVfxRenderer, createSceneDepth, createSceneColor } from '../app/src/main/assets/js/vfx-render.mjs';
import { STRIDE, STRIP_STRIDE, MAX_STRIP_POINTS, sortBackToFront, sortAscending, multiply, frustumPlanes, sphereVisible,
  createTrailHistory, stripIndices, writeStrip } from '../app/src/main/assets/js/vfx-render-geometry.mjs';

// ---- fake THREE: only what the renderer touches, with live-resource counting ----
function fakeThree() {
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
// Camera at +Z 10 looking at the origin: view = translate(0,0,-10).
function camera() {
  const f = 1 / Math.tan(.4), near = .1, far = 100;
  return { near, far, isPerspectiveCamera: true, updateMatrixWorld() {},
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 10, 1] },
    matrixWorldInverse: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1] },
    projectionMatrix: { elements: [f, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0] } };
}
function sim(...defs) {
  const emitters = defs.map((d, i) => { const def = normalizeEmitter({ id: `e${i}`, max: 8, ...d }); return { def, pool: createPool(def.max) }; });
  return { emitters, time: 0 };
}
let nextId = 0;
function put(pool, position, extra = {}) {
  const i = pool.spawn();
  pool.position.set(position, i * 3); pool.velocity.set(extra.velocity ?? [0, 0, 0], i * 3);
  pool.age[i] = extra.age ?? 0; pool.life[i] = 1; pool.size[i] = extra.size ?? 1; pool.color.set([1, 1, 1, 1], i * 4); pool.id[i] = extra.id ?? nextId++;
  return i;
}
const setup = (options = {}) => { const THREE = fakeThree(), scene = new THREE.Scene(); return { THREE, scene, r: createVfxRenderer({ THREE, scene, ...options }) }; };
const meshOf = (scene, i = 0) => scene.children[0].children[i];
const instances = mesh => mesh.geometry.attributes.iPosSize.data;

test('G8.10: all particles of an emitter share one instanced draw and the buffers are reused', () => {
  const { THREE, scene, r } = setup(), s = sim({}), c = camera();
  for (let i = 0; i < 5; i++) put(s.emitters[0].pool, [i * .1, 0, 0]);
  r.sync(s, c, 0);
  const mesh = meshOf(scene), data = instances(mesh), live = THREE.live.size;
  assert.equal(mesh.geometry.instanceCount, 5);
  assert.equal(r.stats().drawCalls, 1);
  assert.deepEqual(data.updateRanges, [{ start: 0, count: 5 * STRIDE }]);
  s.emitters[0].pool.kill(0);
  for (let i = 1; i < 20; i++) r.sync(s, c, i / 60);
  assert.equal(instances(meshOf(scene)), data);
  assert.equal(THREE.live.size, live);
  assert.equal(data.updateRanges.length, 1);
  assert.equal(mesh.geometry.instanceCount, 4);
});
test('G8.10: over-life values, invalid and invisible particles', () => {
  const { scene, r } = setup(), s = sim({ over: { size: [[0, 1], [1, 3]], alpha: [[0, 1], [1, 0]], color: [[0, 1, 1, 1], [1, 0, 0, 0]] } }), p = s.emitters[0].pool;
  put(p, [0, 0, 0], { age: .5, size: 2 }); put(p, [NaN, 0, 0]); put(p, [0, 0, 0], { age: 1 }); put(p, [0, 0, 0], { size: 0 });
  r.sync(s, camera(), 0);
  const a = instances(meshOf(scene)).array;
  assert.equal(meshOf(scene).geometry.instanceCount, 1);
  assert.equal(a[3], 4); assert.deepEqual([...a.slice(4, 8)], [.5, .5, .5, .5]);
});
test('G8.10: off-screen, disabled and empty emitters are not drawn', () => {
  const { scene, r } = setup(), s = sim({}, { enabled: false }, {}), c = camera();
  put(s.emitters[0].pool, [500, 0, 0]); put(s.emitters[1].pool, [0, 0, 0]);
  r.sync(s, c, 0);
  assert.equal(r.stats().drawCalls, 0); assert.equal(r.stats().culled, 1);
  s.emitters[0].pool.position[0] = 0; r.sync(s, c, .1);
  assert.equal(r.stats().drawCalls, 1);
  // half-visible big particle at the edge survives
  s.emitters[0].pool.position[0] = 6; s.emitters[0].pool.size[0] = 8; r.sync(s, c, .2);
  assert.equal(r.stats().drawCalls, 1); assert.ok(meshOf(scene).visible);
});
test('G8.10: mesh particles use the chosen base mesh, and mode changes rebuild without leaks', () => {
  const { THREE, scene, r } = setup(), s = sim({ render: { mode: 'mesh', mesh: 'cube' } }), e = s.emitters[0];
  put(e.pool, [0, 0, 0]); r.sync(s, camera(), 0);
  assert.equal(meshOf(scene).material.defines.MESH, 1);
  const live = THREE.live.size;
  e.def = normalizeEmitter({ ...e.def, render: { mode: 'billboard' } }); r.sync(s, camera(), .1);
  assert.equal(scene.children[0].children.length, 1);
  assert.equal(meshOf(scene).material.defines.BILLBOARD, 1);
  assert.equal(THREE.live.size, live);
  s.emitters.length = 0; r.sync(s, camera(), .2);
  assert.equal(THREE.live.size, 0);
});
test('G8.16: soft uniforms follow the depth texture, size and camera', () => {
  const depth = {}, { scene, r } = setup({ depthTexture: depth }), s = sim({ render: { soft: .5 } });
  put(s.emitters[0].pool, [0, 0, 0]); r.setSize(300, 200); r.sync(s, camera(), 0);
  const m = meshOf(scene).material, u = m.uniforms;
  assert.equal(u.uDepth.value, depth); assert.equal(u.uSoft.value, .5); assert.deepEqual([...u.uResolution.value], [300, 200]);
  assert.deepEqual([...u.uNearFar.value], [.1, 100]); assert.equal(m.depthTest, true); assert.equal(m.depthWrite, false);
  assert.equal(r.stats().needsDepth, true);
  r.setDepthTexture(null); r.sync(s, camera(), 0); assert.equal(u.uSoft.value, 0);
  assert.throws(() => r.setSize(0, 5), RangeError);
});
test('G8.16: scene depth pass skips effects and see-through objects and restores the renderer', () => {
  const THREE = fakeThree(), scene = new THREE.Scene(), solid = new THREE.Mesh(null, {}), glass = new THREE.Mesh(null, { transparent: true });
  const line = new THREE.Group(), fx = new THREE.Group(); line.isLine = true; line.material = {}; [solid, glass, line, fx].forEach(o => scene.add(o)); scene.background = 'sky';
  let target = 'canvas', drawn, fail = false;
  const renderer = { shadowMap: { autoUpdate: true }, getRenderTarget: () => target, setRenderTarget: t => { target = t; }, clear() {},
    render() { drawn = [solid, glass, line].map(o => o.layers.mask).concat(fx.visible, scene.overrideMaterial != null); if (fail) throw Error('lost'); } };
  const d = createSceneDepth({ THREE, renderer, width: 64, height: 32 });
  d.render(scene, {}, [fx]);
  assert.deepEqual(drawn, [1, 0, 0, false, true]);
  fail = true; assert.throws(() => d.render(scene, {}, [fx]), /lost/);
  assert.deepEqual([target, glass.layers.mask, line.layers.mask, fx.visible, scene.overrideMaterial, scene.background, renderer.shadowMap.autoUpdate], ['canvas', 1, 1, true, null, 'sky', true]);
  d.dispose(); assert.equal(THREE.live.size, 0);
});
test('G8.17: back-to-front order, stable for ties, for alpha but not additive', () => {
  const order = new Uint32Array(5), scratch = new Uint32Array(5);
  sortBackToFront(new Float32Array([1, 9, 5, 9, 2]), 5, order, scratch);
  assert.deepEqual([...order], [1, 3, 2, 4, 0]);
  const ids = new Uint32Array([70000, 3, 4e9, 65536]); sortAscending(ids, 4, order, scratch);
  assert.deepEqual([...order.subarray(0, 4)], [1, 3, 0, 2]);
  for (const [blend, zs] of [['alpha', [-3, 0, 2]], ['additive', [0, 2, -3]]]) {
    const { scene, r } = setup(), s = sim({ render: { sort: true, blend } }); [0, 2, -3].forEach(z => put(s.emitters[0].pool, [0, 0, z]));
    r.sync(s, camera(), 0);
    const a = instances(meshOf(scene)).array; assert.deepEqual([0, 1, 2].map(i => a[i * STRIDE + 2]), zs);
  }
});
test('G8.17: large sort matches a reference order', () => {
  let x = 7; const n = 25000, depth = Float32Array.from({ length: n }, () => (x = x * 16807 % 2147483647) / 2147483647 * 50);
  const order = new Uint32Array(n); sortBackToFront(depth, n, order, new Uint32Array(n));
  assert.equal(new Set(order).size, n);
  for (let i = 1; i < n; i++) assert.ok(depth[order[i - 1]] >= depth[order[i]] - 50 / 65535 * 1.01);
});
test('G8.17: blend, emissive and lighting reach the material', () => {
  const { scene, r } = setup(), s = sim(...['alpha', 'additive', 'premultiplied'].map(blend => ({ render: { blend, emissive: 3, lit: true } })));
  s.emitters.forEach(e => put(e.pool, [0, 0, 0])); r.setLight({ direction: [0, 2, 0], color: [1, 0, 0], ambient: [.1, .1, .1] }); r.sync(s, camera(), 0);
  const mats = [0, 1, 2].map(i => meshOf(scene, i).material);
  assert.deepEqual(mats.map(m => m.defines.BLEND), [0, 1, 2]);
  for (const m of mats) { assert.equal(m.blendSrc, 201); assert.equal(m.blendDst, 205); assert.equal(m.defines.LIT, 1); assert.equal(m.uniforms.uEmissive.value, 3); assert.deepEqual([...m.uniforms.uLightDir.value], [0, 1, 0]); }
});
test('G8.17: an injected material adds its shader and uniforms, and the emitter blend mode wins', () => {
  const look = { uniforms: { vfxTime: { value: 0 }, vfxMap: { value: {} }, vfxFlags: { value: [0, 1, 0, 0] } } };
  const looks = { fire: look }, materials = { glsl: '/*chunk*/', get: id => looks[id] ?? null };
  const { THREE, scene, r } = setup({ materials }), s = sim({ render: { material: 'fire', blend: 'premultiplied' } }, { render: { material: 'gone' } });
  s.emitters.forEach(e => put(e.pool, [0, 0, 0], { age: .25 })); r.sync(s, camera(), 7);
  const [a, b] = [0, 1].map(i => meshOf(scene, i).material);
  assert.ok(a.fragmentShader.startsWith('/*chunk*/')); assert.equal(a.defines.MATERIAL, 1); assert.equal(a.uniforms.vfxMap, look.uniforms.vfxMap);
  assert.equal(a.uniforms.vfxTime.value, 7); assert.deepEqual(a.uniforms.vfxFlags.value, [0, 1, 0, 1]); assert.deepEqual(look.uniforms.vfxFlags.value, [0, 1, 0, 0]);
  assert.equal(b.defines.MATERIAL, undefined); assert.equal(instances(meshOf(scene)).array[12], .25);
  const live = THREE.live.size; looks.fire = { uniforms: structuredClone(look.uniforms) }; r.sync(s, camera(), 8);
  assert.equal(THREE.live.size, live); assert.ok(!scene.children[0].children.some(m => m.material === a));
});
test('G8.19: strip vertices face the camera, taper and carry UVs', () => {
  const out = new Float32Array(3 * 2 * STRIP_STRIDE), pts = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
  const cols = new Float32Array(12).fill(1);
  writeStrip(out, 0, pts, new Float32Array([1, .5, 0]), cols, new Float32Array([0, .5, 1]), new Float32Array(3), 0, 3, 3, [0, 0, 10]);
  const v = i => [...out.slice(i * STRIP_STRIDE, i * STRIP_STRIDE + 5)];
  // side is +-Y: perpendicular to both the strip (X) and the view (Z)
  assert.deepEqual(v(0).map(Math.abs), [0, .5, 0, 0, 0]); assert.equal(v(0)[1], -v(1)[1]);
  assert.equal(Math.abs(v(2)[1]), .25); assert.ok(Math.abs(v(4)[1]) === 0);
  assert.deepEqual(v(5).slice(3), [1, 1]);
  // degenerate: coincident points, and a strip pointing at the camera, stay finite
  for (const p of [[1, 1, 1, 1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 1, 0, 0, 2]]) { writeStrip(out, 0, new Float32Array(p), new Float32Array([1, 1, 1]), cols, new Float32Array(3), new Float32Array(3), 0, 3, 3, [0, 0, 10]); assert.ok(out.every(Number.isFinite)); }
  assert.deepEqual([...stripIndices(2, 2)], [0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
});
test('G8.19: trail history is bounded, follows ids through swaps, frees dead slots and resets on seek', () => {
  const h = createTrailHistory(4, 5), p = createPool(4); put(p, [0, 0, 0], { id: 10 }); put(p, [0, 5, 0], { id: 11 });
  const slots = [...h.update(p, 2, 0)];
  for (let k = 1; k <= 50; k++) { p.position[0] = p.position[3] = k; h.update(p, 2, k / 30); }
  const out = new Float32Array(15);
  assert.equal(h.read(slots[1], p.position, 1, out), 5); assert.deepEqual([...out.slice(0, 6)], [50, 5, 0, 49, 5, 0]);
  p.kill(0); const s2 = h.update(p, 1, 51 / 30)[0];
  assert.equal(s2, slots[1]); assert.equal(h.size, 1);
  assert.equal(h.read(s2, p.position, 0, out), 5);
  h.update(p, 1, 0); assert.equal(h.read(h.update(p, 1, 0)[0], p.position, 0, out), 1);
});
test('G8.19: a new trail is filled from velocity so a scrubbed frame is not bare', () => {
  const h = createTrailHistory(1, 8), p = createPool(1); put(p, [3, 0, 0], { velocity: [3, 0, 0], age: .1 });
  const out = new Float32Array(24), n = h.read(h.update(p, 1, 5)[0], p.position, 0, out);
  assert.equal(n, 4); assert.ok(Math.abs(out[3] - 2.9) < 1e-5); assert.ok(out[9] >= 2.69);
});
test('G8.19: ribbon joins particles by birth, beam runs from the emitter, budget is enforced', () => {
  const { scene, r } = setup(), s = sim({ render: { mode: 'ribbon' } }, { render: { mode: 'beam' }, transform: { position: [0, 1, 0] } }, { max: 25000, render: { mode: 'trail', trailLength: 64 } });
  [[2, 7], [0, 5], [1, 6]].forEach(([x, id]) => put(s.emitters[0].pool, [x, 0, 0], { id }));
  put(s.emitters[1].pool, [3, 1, 0], { id: 1 }); put(s.emitters[1].pool, [1, 1, 0], { id: 2 });
  for (let i = 0; i < 600; i++) put(s.emitters[2].pool, [0, 0, 0]);
  r.sync(s, camera(), 0);
  const strip = i => meshOf(scene, i).geometry.attributes.position.data.array, mid = (a, v) => (a[v * STRIP_STRIDE] + a[(v + 1) * STRIP_STRIDE]) / 2;
  assert.deepEqual([0, 2, 4].map(v => mid(strip(0), v)), [2, 1, 0]);
  assert.equal(meshOf(scene, 0).geometry.drawRange.count, 12);
  // a beam gets two extra points, a tenth in from each end, where its taper stops
  assert.deepEqual([0, 2, 4, 6, 8].map(v => +mid(strip(1), v).toFixed(4)), [0, .3, 1, 2.7, 3]);
  const widths = [0, 2, 4, 6, 8].map(v => Math.abs(strip(1)[v * STRIP_STRIDE + 1] - strip(1)[(v + 1) * STRIP_STRIDE + 1])); assert.deepEqual(widths.map(w => +w.toFixed(1)), [0, 1, 1, 1, 0]);
  const kept = Math.floor(MAX_STRIP_POINTS / 64);
  assert.equal(r.stats().droppedTrails, 600 - kept);
  assert.equal(strip(2).length, kept * 64 * 2 * STRIP_STRIDE);
});
test('G8.19: a one-particle ribbon and an empty trail draw nothing', () => {
  const { r } = setup(), s = sim({ render: { mode: 'ribbon' } }, { render: { mode: 'trail' } }); put(s.emitters[0].pool, [0, 0, 0]);
  r.sync(s, camera(), 0); assert.equal(r.stats().drawCalls, 0);
});
test('G8.10: frustum planes', () => {
  const c = camera(), pl = frustumPlanes(multiply(c.projectionMatrix.elements, c.matrixWorldInverse.elements));
  assert.equal(sphereVisible(pl, [0, 0, 0], 1), true); assert.equal(sphereVisible(pl, [0, 0, 20], 1), false); assert.equal(sphereVisible(pl, [0, 0, -95], 1), false);
});
test('G8.19: a trail outlives its particle, fading and shrinking to nothing', () => {
  const { scene, r } = setup(), s = sim({ max: 2, render: { mode: 'trail', trailLength: 8 }, over: { alpha: [[0, 1], [1, 1]] } }), p = s.emitters[0].pool;
  put(p, [0, 0, 0]);
  for (let k = 1; k <= 10; k++) { p.position[0] = k * .1; s.time = k / 30; r.sync(s, camera()); }
  const a = meshOf(scene).geometry.attributes.position.data.array, alpha = () => a[8], before = alpha();
  p.kill(0);
  const seen = [];
  for (let k = 11; k <= 20; k++) { s.time = k / 30; r.sync(s, camera()); seen.push(meshOf(scene).visible ? alpha() : 0); }
  assert.ok(seen[0] > .5 && seen[0] < before);
  assert.ok(seen.every((v, i) => !i || v < seen[i - 1] || v === 0)); assert.equal(seen.at(-1), 0); assert.equal(r.stats().drawCalls, 0);
  // Already invisible at death: nothing reappears.
  p.color[3] = 0; put(p, [0, 0, 0]); p.color[3] = 0; s.time += 1 / 30; r.sync(s, camera()); p.kill(0); s.time += 1 / 30; r.sync(s, camera());
  assert.equal(r.stats().drawCalls, 0);
});
test('G8.19: fading trails give their slot to new particles, and stop on a rewind', () => {
  const h = createTrailHistory(1, 5), p = createPool(1); put(p, [0, 0, 0], { id: 1, age: .2, velocity: [1, 0, 0] });
  h.update(p, 1, 1); p.kill(0); h.update(p, 0, 1.01); assert.equal(h.ghosts.length, 1);
  put(p, [0, 0, 0], { id: 2 }); assert.equal(h.update(p, 1, 1.02)[0], 0); assert.equal(h.ghosts.length, 0);
  p.kill(0); h.update(p, 0, 1.03); h.update(p, 0, 0); assert.equal(h.ghosts.length, 0);
});
test('G8.19: ribbon texture coordinates follow length, not the number of points', () => {
  const { scene, r } = setup(), s = sim({ render: { mode: 'ribbon' } });
  [[4, 3], [3, 2], [0, 1]].forEach(([x, id]) => put(s.emitters[0].pool, [x, 0, 0], { id })); r.sync(s, camera(), 0);
  const a = meshOf(scene).geometry.attributes.position.data.array; assert.deepEqual([0, 2, 4].map(v => a[v * STRIP_STRIDE + 3]), [0, .25, 1]);
});
test('G8.19: strips thinner than two pixels are widened and dimmed by the same factor', () => {
  const { scene, r } = setup(), s = sim({ render: { mode: 'ribbon' }, over: { alpha: [[0, 1], [1, 1]] } }), c = camera(); r.setSize(200, 200);
  [[1, 1], [0, 0]].forEach(([x, id]) => put(s.emitters[0].pool, [x, 0, 0], { id, size: .001 })); r.sync(s, c, 0);
  const a = meshOf(scene).geometry.attributes.position.data.array, width = Math.abs(a[1] - a[STRIP_STRIDE + 1]), want = 2 * 2 * 10 / (c.projectionMatrix.elements[5] * 200);
  assert.ok(Math.abs(width / want - 1) < 1e-4); assert.ok(Math.abs(a[8] - .001 / width) < 1e-4);
});
test('dispose frees everything, is repeatable, and later syncs do nothing', () => {
  const { THREE, scene, r } = setup(), s = sim(...['billboard', 'mesh', 'trail', 'ribbon', 'beam'].map(mode => ({ render: { mode } })));
  s.emitters.forEach(e => { put(e.pool, [0, 0, 0], { age: .2, velocity: [1, 0, 0] }); put(e.pool, [1, 0, 0]); }); r.sync(s, camera(), 0);
  assert.equal(r.stats().drawCalls, 5); assert.ok(THREE.live.size >= 10);
  r.dispose(); r.dispose(); r.sync(s, camera(), 1);
  assert.equal(THREE.live.size, 0); assert.equal(scene.children.length, 0);
});

test('G8.19: trails age by elapsed simulation time rather than render frame count', () => {
  const h = createTrailHistory(1, 16), p = createPool(1);
  put(p, [1, 0, 0], { id: 11, age: .5, velocity: [1, 0, 0] });
  h.update(p, 1, 0);
  p.kill(0); h.update(p, 0, 0);
  assert.equal(h.ghosts.length, 1);
  h.update(p, 0, .6);
  assert.equal(h.ghosts.length, 0, '16 samples at 30 Hz must expire within .6 seconds even at low render rates');
});

test('G8.19: trail opacity fades toward the tail even while the particle is alive', () => {
  const {scene, r} = setup(), s = sim({ render: { mode: 'trail', trailLength: 16 }, over: { alpha: [[0, 1], [1, 1]] } });
  put(s.emitters[0].pool, [1,0,0], { age: .5, velocity: [2,0,0] });
  r.sync(s,camera());
  const a = meshOf(scene).geometry.attributes.position.data.array;
  assert.equal(a[8], 1);
  assert.ok(a[16 * STRIP_STRIDE + 8] < 1);
  assert.equal(a[30 * STRIP_STRIDE + 8], 0);
});

test('G8.16: depth texture bound just after sync affects same frame', () => {
  const { scene, r } = setup(), s = sim({render:{soft:.5}});
  put(s.emitters[0].pool,[0,0,0]); r.setSize(100,100); r.sync(s,camera());
  const u=meshOf(scene).material.uniforms, depth={};
  assert.equal(u.uSoft.value,0);
  r.setDepthTexture(depth);
  assert.equal(u.uDepth.value,depth);
  assert.equal(u.uSoft.value,.5);
  r.setDepthTexture(null);
  assert.equal(u.uSoft.value,0);
});

test('G8.18: shared material graph driver uniforms remain local to each emitter and reset when absent', () => {
 const look={uniforms:{vfxTime:{value:0},vfxFlags:{value:[0,0,0,0]},vfxDriverTint:{value:[1,1,1,1]},vfxDriverEffects:{value:[0,0,0,0]},vfxDriverOffset:{value:[0,0]}}};
 const {scene,r}=setup({materials:{glsl:'',get:()=>look}}), s=sim({render:{material:'m'}},{render:{material:'m'}});
 s.emitters.forEach(e=>put(e.pool,[0,0,0]));
 s.emitters[0].materialDriver={tint:[.2,.4,.6],alpha:.5}; r.sync(s,camera());
 const a=meshOf(scene,0).material.uniforms,b=meshOf(scene,1).material.uniforms;
 assert.deepEqual(a.vfxDriverTint.value,[.2,.4,.6,.5]);
 assert.deepEqual(b.vfxDriverTint.value,[1,1,1,1]);assert.deepEqual(look.uniforms.vfxDriverTint.value,[1,1,1,1]);
 delete s.emitters[0].materialDriver; r.sync(s,camera()); assert.deepEqual(a.vfxDriverTint.value,[1,1,1,1]);
});

test('G8.16: cutout depth pass preserves each alpha mask and restores original materials', () => {
 const THREE=fakeThree(),scene=new THREE.Scene(),map={},source={alphaTest:.5,alphaMap:map,side:2},plain={};
 const cutout=new THREE.Mesh(null,source),solid=new THREE.Mesh(null,plain);
 scene.add(cutout);scene.add(solid);
 let target=null;
 const renderer={shadowMap:{autoUpdate:true},getRenderTarget:()=>target,setRenderTarget:t=>{target=t},clear(){},render(){
  assert.equal(cutout.material.alphaTest,.5);assert.equal(cutout.material.alphaMap,map);
  assert.notEqual(cutout.material,source);assert.notEqual(solid.material,plain);
 }};
 const d=createSceneDepth({THREE,renderer,width:32,height:32});d.render(scene,{});
 assert.equal(cutout.material,source);assert.equal(solid.material,plain);
 d.dispose();assert.equal(THREE.live.size,0);
});

test('G8.18 screen capture is bounded, restores state after errors and releases its target', () => {
  const THREE = fakeThree(), scene = new THREE.Scene(), fx = new THREE.Group(), invisible = new THREE.Group();
  invisible.visible = false;
  let target = 'canvas', fail = false, drawn;
  const renderer = { shadowMap: { autoUpdate: true }, getRenderTarget: () => target, setRenderTarget: t => { target = t; }, clear() {},
    render() { drawn = [target.width,target.height,fx.visible,invisible.visible,renderer.shadowMap.autoUpdate]; if(fail) throw Error('lost'); } };
  const color = createSceneColor({THREE,renderer,width:2560,height:1440});
  color.render(scene,{},[fx,invisible]);
  assert.deepEqual(drawn,[1024,576,false,false,false]);
  assert.equal(target,'canvas'); assert.equal(fx.visible,true); assert.equal(invisible.visible,false);
  color.setSize(320,640); fail=true;
  assert.throws(()=>color.render(scene,{},[fx]),/lost/);
  assert.deepEqual(drawn,[320,640,false,false,false]);
  assert.equal(target,'canvas'); assert.equal(fx.visible,true); assert.equal(renderer.shadowMap.autoUpdate,true);
  color.dispose(); assert.equal(THREE.live.size,0);
});
test('G8.18 screen color binds immediately to visible screen-only material and releases cleanly', ()=>{
  const look={screenDistortion:true,uniforms:{vfxTime:{value:0},vfxFlags:{value:[0,0,0,0]}}};
  const {THREE,scene,r}=setup({materials:{glsl:'',get:id=>id==='m'?look:null}});
  const s=sim({render:{material:'m'}},{}); const c=camera(), tex={};
  r.setSize(640,320);r.sync(s,c,0); assert.equal(r.stats().needsSceneColor,false);
  s.emitters.forEach(e=>put(e.pool,[0,0,0]));r.sync(s,c,0);
  assert.equal(r.stats().needsSceneColor,true);
  const a=meshOf(scene).material,b=meshOf(scene,1).material;
  assert.equal(a.defines.VFX_SCREEN_DISTORTION,1);assert.equal(b.defines.VFX_SCREEN_DISTORTION,undefined);
  r.setSceneColor(tex);assert.equal(a.uniforms.uSceneColor.value,tex);assert.equal(a.uniforms.uSceneColorEnabled.value,true);
  assert.equal(b.uniforms.uSceneColor.value,null);r.setSceneColor(null);assert.equal(a.uniforms.uSceneColorEnabled.value,false);
  r.dispose();assert.equal(THREE.live.size,0);
});
