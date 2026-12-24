// Gap 8 particle renderer (G8.10, G8.16, G8.17, G8.19). Reads simulation pools and draws one mesh per emitter.
// Pools hold world positions and the values at birth; the over-life curves are applied here. Nothing is ever read back from the GPU.
// materials (optional): { glsl: VFX_MATERIAL_GLSL, get(id) -> { uniforms } | null }, where get returns what createMaterialTextures made.
// Textures stay owned by whoever made them. Without a material, particles are plain soft dots.
import { BLEND_MODES, sampleCurve, sampleGradient } from './vfx-contract.mjs';
import { STRIDE, STRIP_STRIDE, MAX_STRIP_POINTS, sortAscending, sortBackToFront, multiply, frustumPlanes, sphereVisible,
  createTrailHistory, stripIndices, writeStrip } from './vfx-render-geometry.mjs';
import { VERTEX, FRAGMENT } from './vfx-render-shaders.mjs';
import { applyMaterialDriver } from './vfx-materials.mjs';

// A fixed number 0..1 per particle.
const randomOf = id => (id * .6180339887) % 1;

export function createVfxRenderer({ THREE, scene, materials = null, depthTexture = null }) {
  const root = new THREE.Group();
  root.name = 'vfx';
  scene.add(root);
  const entries = new Map();
  const light = { direction: [.408, .816, .408], color: [.9, .9, .9], ambient: [.25, .25, .25] };
  let resolution = null, sceneColor = null, disposed = false, totals = {};
  // Scratch shared by all emitters; it only grows.
  let S = null;
  const scratch = n => {
    if (S && S.n >= n) return S;
    const f = () => new Float32Array(n);
    return (S = { n, index: new Uint32Array(n), order: new Uint32Array(n), swap: new Uint32Array(n), ids: new Uint32Array(n), size: f(), alpha: f(),
      depth: f(), points: new Float32Array(n * 3), width: f(), u: f(), age: f(), color: new Float32Array(n * 4) });
  };

  const signature = ({ render: r }, pool) => [r.mode, r.blend, r.lit, r.mesh, r.trailLength, pool.capacity].join();

  function build(def, pool, look, native = false) {
    const r = def.render, single = r.mode === 'ribbon' || r.mode === 'beam', strip = single || r.mode === 'trail', capacity = pool.capacity;
    let geometry, buffer, points = 0, strips = 0;
    if (strip) {
      points = single ? capacity + (r.mode === 'beam' ? 3 : 0) : r.trailLength;
      strips = single ? 1 : Math.min(capacity, Math.floor(MAX_STRIP_POINTS / points));
      geometry = new THREE.BufferGeometry();
      buffer = new THREE.InterleavedBuffer(new Float32Array(strips * points * 2 * STRIP_STRIDE), STRIP_STRIDE);
      geometry.setIndex(new THREE.BufferAttribute(stripIndices(strips, points), 1));
      for (const [name, size, offset] of [['position', 3, 0], ['uv', 2, 3], ['iColor', 4, 5], ['iLife', 2, 9]]) {
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, offset));
      }
    } else {
      const shape = r.mode === 'billboard' ? 'quad' : r.mesh;
      const base = shape === 'cube' ? new THREE.BoxGeometry(1, 1, 1) : shape === 'tetra' ? new THREE.TetrahedronGeometry(.5)
        : shape === 'sphere' ? new THREE.SphereGeometry(.5, 10, 6) : new THREE.PlaneGeometry(1, 1);
      geometry = new THREE.InstancedBufferGeometry();
      if (base.index) geometry.setIndex(base.index);
      for (const name of ['position', 'normal', 'uv']) geometry.setAttribute(name, base.getAttribute(name));
      base.dispose();
      buffer = new THREE.InstancedInterleavedBuffer(new Float32Array((native ? 0 : capacity) * STRIDE), STRIDE, 1);
      for (const [name, size, offset] of [['iPosSize', 4, 0], ['iColor', 4, 4], ['iVelRot', 4, 8], ['iLife', 2, 12]]) {
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, size, offset));
      }
    }
    buffer.setUsage(THREE.DynamicDrawUsage);
    const solid = r.mode === 'mesh', uniforms = { ...look?.uniforms };
    for (const [name, value] of Object.entries({ uStretch: 0, uPixel: 0, uDepth: null, uResolution: [1, 1],
      uSceneColor: null, uSceneColorEnabled: false, uNearFar: [.1, 1000], uOrtho: false, uSoft: 0, uEmissive: 0, uLightDir: light.direction, uLightColor: light.color, uAmbient: light.ambient })) uniforms[name] = { value };
    // The material's own blend mode may differ; the emitter decides, so the chunk must return that kind of colour.
    if (look) {
      uniforms.vfxFlags = { value: [...look.uniforms.vfxFlags.value.slice(0, 3), r.blend === 'premultiplied' ? 1 : 0] };
      for (const name of ['vfxDriverTint', 'vfxDriverEffects', 'vfxDriverOffset'])
        if (look.uniforms[name]) uniforms[name] = { value: [...look.uniforms[name].value] };
    }
    const material = new THREE.ShaderMaterial({
      defines: { [solid ? 'MESH' : strip ? 'STRIP' : 'BILLBOARD']: 1, BLEND: BLEND_MODES.indexOf(r.blend), ...(r.lit && { LIT: 1 }), ...(look && { MATERIAL: 1 }), ...(strip && look?.across && { VFX_ACROSS: 1 }), ...(look?.screenDistortion && { VFX_SCREEN_DISTORTION: 1 }), ...(native && { GPU_STATE: 1 }) },
      uniforms, vertexShader: VERTEX, fragmentShader: look ? materials.glsl + FRAGMENT : FRAGMENT, transparent: true, depthTest: true,
      // Closed meshes need their own depth to look solid; everything else must not hide what is behind it.
      depthWrite: solid && r.blend === 'alpha', side: solid && r.mesh !== 'quad' ? THREE.FrontSide : THREE.DoubleSide, forceSinglePass: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
    });
    const mesh = new THREE.Mesh(geometry, material);
    // Culling is done in sync(), before any buffer work.
    mesh.frustumCulled = false;
    mesh.visible = false;
    root.add(mesh);
    return { mesh, geometry, material, buffer, strip, points, look, native, nativeGeometries: new Map(), signature: signature(def, pool),
      // looks: size, colour, alpha, age, random of each trail as last drawn, for the time after its particle dies.
      history: r.mode === 'trail' ? createTrailHistory(strips, points) : null, looks: r.mode === 'trail' ? new Float32Array(strips * 7) : null };
  }

  function release(entry) {
    root.remove(entry.mesh);
    for (const geometry of entry.nativeGeometries.values()) {
      // Simulation owns the transform-feedback buffers. Three otherwise deletes them on geometry disposal.
      for (const name of ['gPosAge', 'gVelLife', 'gPrevSize', 'gRotation','gAlpha']) geometry.deleteAttribute(name);
      geometry.dispose();
    }
    entry.geometry.dispose();
    entry.material.dispose();
  }

  const upload = (buffer, floats) => { buffer.clearUpdateRanges(); buffer.addUpdateRange(0, floats); buffer.needsUpdate = true; };
  const rgb = [0, 0, 0];

  function draw(entry, emitter, camera, view, time) {
    const { def, pool } = emitter, r = def.render, { mesh, geometry, buffer } = entry, s = scratch(Math.max(pool.capacity + 3, 64));
    mesh.visible = false;
    const slots = entry.history?.update(pool, pool.count, time), ghosts = entry.history?.ghosts ?? [];
    if (!pool.count && !ghosts.length) return;
    const m = view.matrix, x = pool.position, v = pool.velocity;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const grow = (px, py, pz, e) => {
      lo[0] = Math.min(lo[0], px - e); lo[1] = Math.min(lo[1], py - e); lo[2] = Math.min(lo[2], pz - e);
      hi[0] = Math.max(hi[0], px + e); hi[1] = Math.max(hi[1], py + e); hi[2] = Math.max(hi[2], pz + e);
    };
    const ageOf = i => Math.min(1, Math.max(0, pool.age[i] / pool.life[i] || 0));
    // Ribbons and beams keep their faded points, or they would jump across them.
    const joined = entry.strip && !slots;
    let n = 0;
    for (let i = 0; i < pool.count; i++) {
      const age = ageOf(i), p = i * 3, size = pool.size[i] * sampleCurve(def.over.size, age);
      const alpha = pool.color[i * 4 + 3] * sampleCurve(def.over.alpha, age);
      if (!Number.isFinite(x[p] + x[p + 1] + x[p + 2] + size + alpha) || (!joined && (size <= 0 || alpha <= 0))) {
        if (slots?.[i] >= 0) entry.looks[slots[i] * 7 + 4] = 0;
        continue;
      }
      s.index[n] = i; s.size[n] = size; s.alpha[n] = alpha;
      s.depth[n] = -(m[2] * x[p] + m[6] * x[p + 1] + m[10] * x[p + 2] + m[14]);
      // .87 is half the diagonal of a unit cube.
      grow(x[p], x[p + 1], x[p + 2], size * (.87 + .5 * r.stretch * Math.hypot(v[p], v[p + 1], v[p + 2])));
      n++;
    }
    totals.particles += pool.count;
    if (!n && !ghosts.length) return;
    const origin = emitter.origin ?? def.transform.position;
    if (r.mode === 'beam') grow(origin[0], origin[1], origin[2], 0);

    const visible = () => {
      const c = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2);
      // Shader positions are already in the world; this position only tells THREE where to sort this mesh among other see-through objects.
      mesh.position.set(...c);
      const ok = sphereVisible(view.planes, c, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
      if (!ok) totals.culled++;
      return ok;
    };
    // Trails reach further than their particles, so they are tested after building.
    if (!slots && !visible()) return;

    if (joined) {
      for (let k = 0; k < n; k++) s.ids[k] = pool.id[s.index[k]];
      sortAscending(s.ids, n, s.order, s.swap);
    } else if (r.sort && r.blend !== 'additive') sortBackToFront(s.depth, n, s.order, s.swap);
    else for (let k = 0; k < n; k++) s.order[k] = k;

    const shade = (k, out, o) => {
      const i = s.index[k], c = i * 4;
      sampleGradient(def.over.color, ageOf(i), rgb);
      for (let j = 0; j < 3; j++) out[o + j] = pool.color[c + j] * rgb[j];
      out[o + 3] = s.alpha[k];
    };
    // World size of two pixels at one metre; strips thinner than that are kept that wide and dimmed instead.
    const pixel = resolution ? 4 / (camera.projectionMatrix.elements[5] * resolution[1]) : 0;
    const thin = j => {
      const p = j * 3, least = pixel * (camera.isOrthographicCamera ? 1 : -(m[2] * s.points[p] + m[6] * s.points[p + 1] + m[10] * s.points[p + 2] + m[14]));
      if (s.width[j] < least) { s.color[j * 4 + 3] *= s.width[j] / least; s.width[j] = least; }
    };
    if (!entry.strip) {
      const out = buffer.array;
      for (let q = 0, o = 0; q < n; q++, o += STRIDE) {
        const k = s.order[q], i = s.index[k], p = i * 3;
        shade(k, out, o + 4);
        out[o] = x[p]; out[o + 1] = x[p + 1]; out[o + 2] = x[p + 2]; out[o + 3] = s.size[k];
        out[o + 8] = v[p]; out[o + 9] = v[p + 1]; out[o + 10] = v[p + 2]; out[o + 11] = pool.rotation[i];
        out[o + 12] = ageOf(i); out[o + 13] = randomOf(pool.id[i]);
      }
      geometry.instanceCount = n;
      upload(buffer, n * STRIDE);
      totals.triangles += (geometry.index ?? geometry.attributes.position).count / 3 * n;
    } else {
      let strips = 0, points = entry.points;
      if (slots) {
        // look is an offset into entry.looks. Trails narrow to a point at the tail.
        const trail = (count, look, fade) => {
          const [size, red, green, blue, alpha, age, random] = entry.looks.subarray(look, look + 7);
          if (count < 2 || !(alpha > 0)) return;
          for (let j = 0; j < count; j++) {
            s.u[j] = j / (count - 1); s.age[j] = age; s.width[j] = size * (1 - s.u[j]);
            s.color[j * 4] = red; s.color[j * 4 + 1] = green; s.color[j * 4 + 2] = blue; s.color[j * 4 + 3] = alpha * fade * Math.pow(1 - s.u[j], .25);
            thin(j);
            grow(s.points[j * 3], s.points[j * 3 + 1], s.points[j * 3 + 2], s.width[j] / 2);
          }
          writeStrip(buffer.array, strips++, s.points, s.width, s.color, s.u, s.age, random, count, points, view.eye);
        };
        for (const { slot, start } of ghosts) {
          const count = entry.history.read(slot, entry.history.tips, slot, s.points);
          trail(count, slot * 7, Math.min(1, (count - 1) / start));
        }
        for (let q = 0; q < n; q++) {
          const k = s.order[q], i = s.index[k], look = slots[i] * 7;
          if (look < 0) { totals.droppedTrails++; continue; }
          entry.looks[look] = s.size[k]; shade(k, entry.looks, look + 1);
          entry.looks[look + 5] = ageOf(i); entry.looks[look + 6] = randomOf(pool.id[i]);
          trail(entry.history.read(slots[i], x, i, s.points), look, 1);
        }
        if (!strips || !visible()) return;
      } else {
        // One strip from the newest particle (u = 0) to the oldest (u = 1). A beam also starts at its emitter.
        const extra = r.mode === 'beam' ? 1 : 0;
        let count = n + extra;
        if (count < 2) return;
        strips = 1;
        for (let q = 0; q < count; q++) {
          const k = s.order[n - 1 - Math.max(0, q - extra)], i = s.index[k];
          s.points.set(q < extra ? origin : [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]], q * 3);
          s.u[q] = q && s.u[q - 1] + Math.hypot(...[0, 1, 2].map(c => s.points[q * 3 + c] - s.points[q * 3 - 3 + c]));
          s.width[q] = s.size[k];
          s.age[q] = ageOf(i);
          shade(k, s.color, q * 4);
        }
        const length = s.u[count - 1] || 1;
        if (extra && !s.u[count - 1]) return;
        for (let q = 0; q < count; q++) s.u[q] /= length;
        if (extra) {
          // Beams narrow over the last tenth at both ends; the taper needs a point where it stops.
          for (const at of [.1, .9]) {
            const q = s.u.findIndex(u => u >= at), t = (at - s.u[q - 1]) / (s.u[q] - s.u[q - 1]);
            for (const [a, size] of [[s.points, 3], [s.color, 4], [s.width, 1], [s.age, 1], [s.u, 1]]) {
              a.copyWithin((q + 1) * size, q * size, count * size);
              for (let c = q * size; c < (q + 1) * size; c++) a[c] = a[c - size] + (a[c + size] - a[c - size]) * t;
            }
            count++;
          }
          for (let q = 0; q < count; q++) s.width[q] *= Math.min(1, s.u[q] * 10, (1 - s.u[q]) * 10);
        }
        for (let q = 0; q < count; q++) thin(q);
        points = count;
        writeStrip(buffer.array, 0, s.points, s.width, s.color, s.u, s.age, 0, count, count, view.eye);
      }
      geometry.setDrawRange(0, strips * (points - 1) * 6);
      upload(buffer, strips * points * 2 * STRIP_STRIDE);
      totals.triangles += strips * (points - 1) * 2;
    }
    const u = entry.material.uniforms, soft = resolution && depthTexture ? r.soft : 0;
    entry.soft = r.soft;
    u.uStretch.value = r.stretch; u.uPixel.value = pixel; u.uEmissive.value = r.emissive;
    u.uDepth.value = soft ? depthTexture : null; u.uSoft.value = soft; u.uResolution.value = resolution ?? [1, 1];
    u.uNearFar.value = [camera.near, camera.far]; u.uOrtho.value = camera.isOrthographicCamera === true;
    u.uLightDir.value = light.direction; u.uLightColor.value = light.color; u.uAmbient.value = light.ambient;
    mesh.visible = true;
    totals.instances += n; totals.drawCalls++;
    if (r.soft > 0) totals.needsDepth = true;
    if (entry.look?.screenDistortion) { totals.needsSceneColor = true; u.uSceneColor.value = sceneColor; u.uSceneColorEnabled.value = !!(sceneColor && resolution); }
  }

  // Zero-copy native draw only for additive untextured billboards. Alpha,
  // ribbon, trail, mesh and texture variants still use the existing exact path.
  const nativeCapable = (e, look) => THREE.GLBufferAttribute && e.def.render.mode === 'billboard'
    && e.def.render.blend === 'additive' && !look;
  // An additive pass is order independent only with other additive passes.
  // Without CPU bounds, native particles cannot be sorted relative to alpha,
  // transmission or other transparent objects, so keep exact ordering there.
  const externalTransparency = object => {
    if (object === root || object.visible === false) return false;
    const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    return materials.some(m => m?.transparent || m?.transmission > 0) || (object.children ?? []).some(externalTransparency);
  };
  function drawNative(entry, emitter, gpu, camera) {
    const { mesh } = entry, def = emitter.def, r = def.render;
    mesh.visible = false;
    if (!gpu.live) return;
    let geometry = entry.nativeGeometries.get(gpu.buffer);
    if (!geometry) {
      // Three r180 accepts a GLBufferAttribute as the backing store of an
      // InterleavedBufferAttribute. A distinct geometry per fixed ping-pong
      // buffer keeps Three's VAO binding cache accurate.
      geometry = new THREE.InstancedBufferGeometry();
      geometry.setIndex(entry.geometry.index.clone());
      for (const name of ['position','normal','uv']) geometry.setAttribute(name, entry.geometry.getAttribute(name).clone());
      const data = new THREE.GLBufferAttribute(gpu.buffer, 0x1406, 1, 4, emitter.pool.capacity);
      Object.assign(data, { stride: gpu.layout.stride / 4, isInstancedInterleavedBuffer: true, meshPerAttribute: 1 });
      for (const [name, size, offset] of [['gPosAge',4,0],['gVelLife',4,4],['gPrevSize',4,8],['gRotation',1,12],['gAlpha',1,15]])
        geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(data,size,offset));
      entry.nativeGeometries.set(gpu.buffer, geometry);
    }
    mesh.geometry = geometry; geometry.instanceCount = gpu.slots;
    const u = entry.material.uniforms, set = (k,v) => (u[k] ??= {value:v}).value = v;
    const curve4 = points => Array.from({length:16}, (_,i) => {const p=points[Math.min(i,points.length-1)];return p.length===4?p:[...p,0,0];}).flat();
    set('gTint', [...def.init.color,def.init.alpha]);
    set('gSizeCurve',curve4(def.over.size)); set('gAlphaCurve',curve4(def.over.alpha)); set('gColorCurve',curve4(def.over.color));
    set('gCounts',[def.over.size.length,def.over.alpha.length,def.over.color.length]);
    const pixel=resolution ? 4/(camera.projectionMatrix.elements[5]*resolution[1]):0;
    const soft=resolution&&depthTexture?r.soft:0;
    entry.soft=r.soft;
    u.uStretch.value=r.stretch;u.uPixel.value=pixel;u.uEmissive.value=r.emissive;
    u.uDepth.value=soft?depthTexture:null;u.uSoft.value=soft;u.uResolution.value=resolution??[1,1];
    u.uNearFar.value=[camera.near,camera.far];u.uOrtho.value=camera.isOrthographicCamera===true;
    u.uLightDir.value=light.direction;u.uLightColor.value=light.color;u.uAmbient.value=light.ambient;
    mesh.visible=true;
    totals.particles+=gpu.live;totals.instances+=gpu.slots;totals.triangles+=gpu.slots*2;totals.drawCalls++;totals.nativeDrawCalls++;
    if(r.soft>0) totals.needsDepth=true;
  }

  const zero = () => ({ emitters: 0, particles: 0, instances: 0, drawCalls: 0, triangles: 0, culled: 0, droppedTrails: 0, needsDepth: false, needsSceneColor: false, nativeDrawCalls: 0 });
  totals = zero();

  return {
    root,
    // Both ping-pong geometries own GL bindings; only one is currently in the
    // scene. Dispose all native entries while the context is still lost.
    releaseNative() {
      for (const [id, entry] of entries) if (entry.native) { release(entry); entries.delete(id); }
    },
    sync(sim, camera, time = sim.time) {
      if (disposed) return;
      camera.updateMatrixWorld();
      const matrix = camera.matrixWorldInverse.elements, w = camera.matrixWorld.elements;
      const view = { matrix, eye: [w[12], w[13], w[14]], planes: frustumPlanes(multiply(camera.projectionMatrix.elements, matrix)) };
      totals = zero();
      const used = new Set();
      const nativeOrderSafe = !!THREE.GLBufferAttribute && sim.emitters.every(e => !e.def.enabled || e.def.render.blend === 'additive')
        && !externalTransparency(scene);
      for (const emitter of sim.emitters) {
        const { def, pool } = emitter;
        used.add(def.id);
        const look = def.render.material == null ? null : materials?.get(def.render.material) ?? null;
        const gpu = nativeOrderSafe && nativeCapable(emitter, look) ? emitter.gpu : null;
        const native=!!gpu;
        let entry = entries.get(def.id);
        if (entry && (entry.look !== look || entry.native !== native || entry.signature !== signature(def, pool))) { release(entry); entries.delete(def.id); entry = null; }
        if (!def.enabled) { if (entry) entry.mesh.visible = false; continue; }
        if (!entry) {
          if (!(native?gpu.live:pool.count)) continue;
          entries.set(def.id, entry = build(def, pool, look, native));
        }
        totals.emitters++;
        if (look) {
          look.uniforms.vfxTime.value = time;
          if (entry.material.uniforms.vfxDriverTint) applyMaterialDriver(entry.material.uniforms, emitter.materialDriver);
        }
        if(native) drawNative(entry, emitter, gpu, camera);
        else draw(entry, emitter, camera, view, sim.time ?? time);
      }
      for (const [id, entry] of entries) if (!used.has(id)) { release(entry); entries.delete(id); }
    },
    // Size of the drawing buffer in real pixels, not CSS pixels.
    setSize(w, h) {
      if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw new RangeError('Invalid render size.');
      resolution = [w, h];
    },
    setDepthTexture(texture) {
      depthTexture = texture;
      for (const e of entries.values()) {
        const u = e.material.uniforms, soft = resolution && texture ? e.soft ?? 0 : 0;
        u.uDepth.value = soft ? texture : null;
        u.uSoft.value = soft;
      }
    },
    setSceneColor(texture) {
      sceneColor = texture;
      for (const entry of entries.values()) if (entry.look?.screenDistortion) {
        entry.material.uniforms.uSceneColor.value = texture;
        entry.material.uniforms.uSceneColorEnabled.value = !!(texture && resolution);
      }
    },
    // direction points towards the light, in world space.
    setLight({ direction = light.direction, color = light.color, ambient = light.ambient }) {
      const n = Math.hypot(...direction);
      if (!(n > 0 && Number.isFinite(n))) throw new RangeError('Invalid light direction.');
      Object.assign(light, { direction: direction.map(c => c / n), color, ambient });
    },
    stats() {
      let bufferBytes = 0;
      for (const e of entries.values()) bufferBytes += e.buffer.array.byteLength + (e.strip ? e.geometry.index.array.byteLength : 0);
      return { ...totals, bufferBytes };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) release(entry);
      entries.clear();
      scene.remove(root);
      S = null; totals = zero();
    }
  };
}

// Depth of the solid scene, for soft particles. Run it before the main draw when stats().needsDepth is true:
// the effect may not sample a depth texture that is attached to the target it is drawn into.
export function createSceneDepth({ THREE, renderer, width, height }) {
  const texture = new THREE.DepthTexture(width, height, THREE.FloatType); // 24-bit steps are centimetres at 20 m with the viewport range
  const target = new THREE.WebGLRenderTarget(width, height, { depthTexture: texture, depthBuffer: true });
  const material = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const cutouts = new Map();
  const needsMask = m => m && (m.alphaTest > 0 || m.alphaHash);
  function maskedDepth(m) {
    let d = cutouts.get(m);
    const signature = [m.alphaMap, m.map, m.alphaTest, m.alphaHash, m.opacity, m.side];
    if (!d || d.signature.some((v, i) => v !== signature[i])) {
      d?.material.dispose();
      d = { signature, material: new THREE.MeshDepthMaterial({ map: m.map ?? null, alphaMap: m.alphaMap ?? null,
        alphaTest: m.alphaTest ?? 0, alphaHash: !!m.alphaHash, opacity: m.opacity ?? 1, side: m.side ?? THREE.DoubleSide }) };
      cutouts.set(m, d);
    }
    return d.material;
  }
  return {
    texture,
    // hide: groups to leave out, such as the effect renderer's root.
    render(scene, camera, hide = []) {
      const masks = [], originals = [], used = new Set(), shown = hide.map(o => o.visible);
      const { overrideMaterial = null, background = null } = scene, previous = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
      try {
        hide.forEach(o => { o.visible = false; });
        // Layers skip one object without skipping its children.
        scene.traverse(o => {
          if (o.material && (!o.isMesh || [o.material].flat().some(m => m.transparent || m.depthWrite === false || m.depthTest === false))) { masks.push([o, o.layers.mask]); o.layers.mask = 0; }
        });
        // Alpha-tested opaque cards have real holes: the blanket override would
        // turn them solid. Preserve the masks for their depth-only counterparts.
        let masked = false;
        scene.traverse(o => { if (o.isMesh && o.layers.mask && [o.material].flat().some(needsMask)) masked = true; });
        if (masked) {
          scene.traverse(o => {
            if (!o.isMesh || !o.layers.mask || !o.material) return;
            originals.push([o, o.material]);
            const depthOf = m => { if (!needsMask(m)) return material; used.add(m); return maskedDepth(m); };
            o.material = Array.isArray(o.material) ? o.material.map(depthOf) : depthOf(o.material);
          });
        }
        scene.overrideMaterial = masked ? null : material; scene.background = null; renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
        renderer.shadowMap.autoUpdate = shadows;
        scene.overrideMaterial = overrideMaterial; scene.background = background;
        for (const [o, mask] of masks) o.layers.mask = mask;
        for (const [o, m] of originals) o.material = m;
        for (const [m, entry] of cutouts) if (!used.has(m)) { entry.material.dispose(); cutouts.delete(m); }
        hide.forEach((o, i) => { o.visible = shown[i]; });
      }
    },
    setSize(w, h) { target.setSize(w, h); },
    dispose() { target.dispose(); texture.dispose(); material.dispose(); for (const {material: m} of cutouts.values()) m.dispose(); cutouts.clear(); }
  };
}

// Scene colour for heat haze / refraction. Effects are omitted to prevent
// feedback, and long dimensions are capped; sampling uses normalized screen UVs.
export function createSceneColor({ THREE, renderer, width, height, maxSize = 1024 }) {
  const dimensions = (w, h) => {
    if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw new RangeError('Invalid scene colour size.');
    const scale = Math.min(1, maxSize / Math.max(w, h));
    return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
  };
  const target = new THREE.WebGLRenderTarget(...dimensions(width, height), {
    depthBuffer: true, stencilBuffer: false,
    type: renderer.extensions?.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false
  });
  return {
    texture: target.texture,
    render(scene, camera, hide = []) {
      const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace?.(), mip = renderer.getActiveMipmapLevel?.();
      const shadows = renderer.shadowMap.autoUpdate, shown = hide.map(o => o.visible);
      try {
        hide.forEach(o => { o.visible = false; });
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous, face, mip);
        renderer.shadowMap.autoUpdate = shadows;
        hide.forEach((o, i) => { o.visible = shown[i]; });
      }
    },
    setSize(w, h) { const [x,y] = dimensions(w,h); if (target.width !== x || target.height !== y) target.setSize(x,y); },
    dispose() { target.dispose(); }
  };
}
