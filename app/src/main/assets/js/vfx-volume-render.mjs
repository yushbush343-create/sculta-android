// Gap 8 volume ray march (G8.25). THREE is passed in; WebGL2 is required (3D textures).
// Single scattering is marched towards the light; extra octaves of the same optical depth stand in for multiple scattering.
import { blackbodyColor } from './vfx-volume-solver.mjs';
import { unturn, euler, noiseTile } from './vfx-volume.mjs';
import { TierGovernor } from './budget-core.mjs';

export const DENSITY_RANGE = 4, HEAT_RANGE = 3;
export const VOLUME_DEBUG = Object.freeze(['off', 'density', 'temperature', 'steps']);
const MAX_RAY = 128, MAX_SHADOW = 16;
const RISING = new Set(['smoke', 'fire', 'explosion']); // these leave through the top, so it fades over a longer stretch
const DETAIL = { smoke: .8, fire: .7, explosion: .9, cloud: .6, fog: .4 };
const FLAME_GAIN = [.5, 4.2]; // brightness of dull and of full flame, before tone mapping

export const VOLUME_VERTEX = `varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// three.js adds viewMatrix, cameraPosition, isOrthographic, sampler precision and the output colour.
export const VOLUME_FRAGMENT = `varying vec3 vWorld;
uniform sampler3D tVolume;
uniform sampler3D tNoise;
uniform sampler2D tRamp;
uniform sampler2D tDepth;
uniform bool uHasDepth;
uniform bool uFlat;
uniform mat4 uInvProjection;
uniform vec2 uResolution;
uniform vec3 uMin;
uniform vec3 uSize;
uniform mat3 uTurn;
uniform vec3 uFade;
uniform int uSteps;
uniform int uShadowSteps;
uniform float uStepLength;
uniform float uJitter;
uniform vec3 uColor;
uniform float uExtinction;
uniform float uEmission;
uniform float uAnisotropy;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uAmbient;
uniform float uDetail;
uniform float uDetailScale;
uniform vec3 uWarp;
uniform vec3 uDrift;
uniform vec4 uShock;
uniform float uShockStrength;
uniform int uDebug;

// Density and temperature at box coordinate q (0..1). The texture holds square roots.
vec2 gas(vec3 q) {
  vec2 s = texture(tVolume, q).rg;
  s *= s * vec2(${DENSITY_RANGE.toFixed(1)}, ${HEAT_RANGE.toFixed(1)});
  vec3 edge = smoothstep(vec3(0.0), uFade, vec3(min(q.x, 1.0 - q.x), 1.0 - q.y, min(q.z, 1.0 - q.z)));
  if (uFlat) edge.z = max(0.0, 1.0 - pow(2.0 * q.z - 1.0, 2.0));
  return s * edge.x * edge.y * edge.z;
}
vec2 boxHit(vec3 origin, vec3 inverseDir) {
  vec3 a = (uMin - origin) * inverseDir, b = (uMin + uSize - origin) * inverseDir, lo = min(a, b), hi = max(a, b);
  return vec2(max(max(lo.x, lo.y), lo.z), min(min(hi.x, hi.y), hi.z));
}
vec3 safeInverse(vec3 d) { return 1.0 / (d + (1.0 - step(vec3(1e-6), abs(d))) * 1e-6); }
// Henyey-Greenstein, scaled so that isotropic scattering is 1.
float phase(float c, float g) { return (1.0 - g * g) / pow(max(1e-4, 1.0 + g * g - 2.0 * g * c), 1.5); }
float lightDepth(vec3 p, vec3 lightDir, vec3 inverseLight) {
  // Steps grow with distance: folds close to the point shape the shading most.
  float len = max(0.0, boxHit(p, inverseLight).y) / float(max(1, uShadowSteps * uShadowSteps)), sum = 0.0;
  for (int i = 0; i < ${MAX_SHADOW}; i++) {
    if (i >= uShadowSteps) break;
    float a = float(i), step = 2.0 * a + 1.0;
    sum += step * gas((p + lightDir * (a * a + 0.5 * step) * len - uMin) / uSize).x;
  }
  return sum * len * uExtinction;
}
void main() {
  vec3 forward = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 dir = isOrthographic ? forward : normalize(vWorld - cameraPosition);
  vec3 origin = isOrthographic ? vWorld - forward * dot(vWorld - cameraPosition, forward) : cameraPosition;
  // View depth along the ray per metre, then everything below is in the box's own (unturned) space.
  float facing = dot(dir, forward);
  vec3 centre = uMin + 0.5 * uSize, lightDir = uTurn * uLightDir;
  origin = uTurn * (origin - centre) + centre;
  dir = uTurn * dir;
  vec2 span = boxHit(origin, safeInverse(dir));
  span.x = max(span.x, 0.0);
  if (uHasDepth) {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float depth = texture(tDepth, uv).r;
    if (depth < 1.0) {
      vec4 view = uInvProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
      span.y = min(span.y, -view.z / view.w / facing);
    }
  }
  float len = span.y - span.x;
  if (len <= 0.0) discard;
  int count = clamp(int(ceil(len / uStepLength)), 1, uSteps);
  float dt = len / float(count);
  float offset = mix(0.5, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), uJitter);
  float cosine = dot(dir, lightDir), through = 1.0, total = 0.0, heat = 0.0;
  // Ray/light direction and anisotropy do not change along this ray.
  vec3 scatter = vec3(phase(cosine, uAnisotropy), 0.5 * phase(cosine, 0.5 * uAnisotropy), 0.25 * phase(cosine, 0.25 * uAnisotropy));
  vec3 light = vec3(0.0), inverseLight = safeInverse(lightDir);
  int used = 0;
  for (int i = 0; i < ${MAX_RAY}; i++) {
    if (i >= count) break;
    used++;
    vec3 p = origin + dir * (span.x + (float(i) + offset) * dt), q = (p - uMin) / uSize;
    vec4 n = vec4(0.5);
    if (uDetail > 0.0) { // bends the soft grid into billows
      n = texture(tNoise, (p - uDrift) * uDetailScale);
      q += (n.gba - 0.5) * uDetail * uWarp;
    }
    vec2 g = gas(q);
    if (uShockStrength > 0.0) {
      // The glow fades out before the box walls, which would otherwise cut the shell into flat faces.
      vec3 wall = smoothstep(vec3(0.0), vec3(0.25), min(q, 1.0 - q));
      float ring = (distance(p, uShock.xyz) - uShock.w) / max(uShock.w * 0.06, 1e-4);
      light += through * uLightColor * uShockStrength * wall.x * wall.y * wall.z * exp(-ring * ring) * dt / uSize.y;
    }
    if (g.x < 0.001 && g.y < 0.05) continue;
    float crevice = 1.0;
    if (uDetail > 0.0) {
      // Finer lumps: thin gas is cut away, thick gas keeps its core and gets darker folds.
      float fine = 0.55 * n.r + 0.45 * texture(tNoise, (p - uDrift) * uDetailScale * 2.7 + 0.37).r;
      g.x *= mix(1.0, smoothstep(0.3, 0.6, fine + 0.3 * min(g.x, 1.0)), uDetail);
      g.y *= mix(1.0, 0.3 + 1.4 * fine, uDetail);
      crevice = mix(1.0, 0.1 + 1.8 * fine, uDetail);
    }
    total += g.x * dt;
    heat = max(heat, g.y);
    // Hot gas both glows and hides what is behind it, so a deep flame settles at its own colour instead of adding up to white.
    vec4 flame = texture(tRamp, vec2(g.y / ${HEAT_RANGE.toFixed(1)}, 0.5));
    float smoke = g.x * uExtinction, fire = flame.a * uEmission, both = smoke + fire;
    if (both <= 0.0) continue;
    vec3 source = flame.rgb * (${FLAME_GAIN[0].toFixed(1)} + ${FLAME_GAIN[1].toFixed(1)} * flame.a) * fire;
    if (smoke > 0.0) {
      float tau = lightDepth(p, lightDir, inverseLight);
      float t1 = exp(-0.25 * tau), t2 = t1 * t1;
      float direct = dot(scatter, vec3(t2 * t2, t2, t1));
      source += smoke * uColor * crevice * (uLightColor * direct * 0.7 + uAmbient * (0.6 + 0.4 * q.y) * (0.4 + 0.6 * t2));
    }
    float absorbed = 1.0 - exp(-both * dt);
    light += through * absorbed * source / both;
    through *= 1.0 - absorbed;
    if (through < 0.01) { through = 0.0; break; }
  }
  gl_FragColor = vec4(light, 1.0 - through);
  if (uDebug == 1) gl_FragColor = vec4(vec3(1.0 - exp(-total * uExtinction)), 1.0);
  if (uDebug == 2) gl_FragColor = vec4(heat / ${HEAT_RANGE.toFixed(1)}, 0.1, 0.3, 1.0);
  if (uDebug == 3) gl_FragColor = vec4(float(used) / float(uSteps), 0.2, 0.1, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Interior cells as two 8-bit channels (square root of density and of temperature above ambient), x fastest.
export function packVolume(volume, out) {
  if (volume.packed) return volume.packed; // a worker volume arrives packed
  const { dims: [nx, ny, nz], stride: [sx, sy], density, temperature, ambientTemp } = volume.grid, size = nx * ny * nz * 2;
  const data = out?.length === size ? out : new Uint8Array(size);
  let peak = 0;
  for (let to = 0, k = 0; k < nz; k++) for (let j = 1; j <= ny; j++) {
    let from = 1 + j * sx + (nz > 1 ? k + 1 : 0) * sx * sy;
    for (let i = 0; i < nx; i++, from++, to += 2) {
      const d = data[to] = Math.min(255, Math.sqrt(density[from] / DENSITY_RANGE) * 255 + .5) | 0;
      const t = data[to + 1] = Math.min(255, Math.sqrt(Math.max(0, temperature[from] - ambientTemp) / HEAT_RANGE) * 255 + .5) | 0;
      if (d > peak || t > peak) peak = Math.max(d, t);
    }
  }
  return { data, peak: peak / 255 };
}

// Exact byte comparison avoids uploading unchanged quantized fields.
function samePackedVolume(a, b) {
  return !!a && !!b && a.peak === b.peak && a.data.length === b.data.length &&
    (a.peak === 0 || a.data.every((byte, i) => byte === b.data[i]));
}

// Fewer steps for far-away boxes and for a lower quality scale.
export function rayBudget(profile, { distance = 0, size = 1, scale = 1 } = {}) {
  const near = Math.min(1, 3 * size / Math.max(distance, 1e-6)), k = scale * near;
  return { raySteps: Math.min(MAX_RAY, Math.max(8, Math.round(profile.raySteps * k))), shadowSteps: Math.min(MAX_SHADOW, Math.round(profile.shadowSteps * k)) };
}

export function createRayGovernor(options = {}) {
  return new TierGovernor([1, .7, .45, .25].map(scale => ({ name: String(scale), scale })), { start: '1', cost: t => t.scale, ...options });
}

// Linear flame colour, with how strongly gas at that temperature glows in alpha.
function heatRamp(THREE) {
  const data = new Uint8Array(256 * 4), linear = c => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  for (let i = 0; i < 256; i++) {
    const heat = Math.min(1, Math.max(0, (i / 255 * HEAT_RANGE - .16) / 1.34)), glow = Math.min(1, heat * heat * 1.6); // the CPU preview's range and curve
    const c = blackbodyColor(.16 + 1.34 * heat, { minTemp: .16, maxTemp: 1.5, kelvinMin: 1000, kelvinMax: 3000 });
    data.set([...c.map(x => Math.round(linear(glow ? x / glow : 0) * 255)), Math.round(glow * 255)], i * 4);
  }
  const t = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Red is the lump noise; green, blue and alpha are the same noise shifted, read together as a direction.
function noiseTexture(THREE) {
  const tile = noiseTile(1), n = Math.round(Math.cbrt(tile.length)), data = new Uint8Array(tile.length * 4), m = tile.length - 1;
  for (let i = 0; i < tile.length; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = Math.round(tile[i + c * (11 + 7 * n + 13 * n * n) & m] * 255);
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export function createVolumeRenderer({ THREE, scene, depthTexture = null, scale = 1 }) {
  const box = new THREE.BoxGeometry(1, 1, 1), edges = new THREE.EdgesGeometry(box), line = new THREE.LineBasicMaterial({ color: 0x66ccff });
  const ramp = heatRamp(THREE), noise = noiseTexture(THREE), entries = new Map();
  const shared = {
    tDepth: { value: depthTexture }, uHasDepth: { value: !!depthTexture }, uResolution: { value: new THREE.Vector2(1, 1) }, uInvProjection: { value: new THREE.Matrix4() },
    uLightDir: { value: new THREE.Vector3(.6, .8, .45).normalize() }, uLightColor: { value: new THREE.Vector3(1, .96, .88) }, uAmbient: { value: new THREE.Vector3(.22, .26, .34) },
    uDebug: { value: 0 }, uJitter: { value: 1 }, tRamp: { value: ramp }, tNoise: { value: noise }
  };
  let uploads = 0, bounds = false, disposed = false;

  function add(volume) {
    const { def } = volume, matrix = euler(def.rotation), v3 = a => new THREE.Vector3(...a);
    const material = new THREE.ShaderMaterial({
      vertexShader: VOLUME_VERTEX, fragmentShader: VOLUME_FRAGMENT, transparent: true, premultipliedAlpha: true, depthWrite: false,
      uniforms: {
        ...shared, tVolume: { value: null }, uFlat: { value: false }, uMin: { value: v3(def.position.map((p, a) => p - def.size[a] / 2)) }, uSize: { value: v3(def.size) },
        uTurn: { value: matrix }, // row-major read as column-major: the inverse, world to box
        uFade: { value: v3([0, 1, 2].map(a => Math.max(a === 1 && RISING.has(def.kind) ? def.fade * 4 : def.fade, 1e-4))) }, uSteps: { value: 8 }, uShadowSteps: { value: 0 }, uStepLength: { value: 1 },
        uColor: { value: v3(def.color) }, uExtinction: { value: def.extinction }, uEmission: { value: def.emission }, uAnisotropy: { value: def.anisotropy },
        uDetail: { value: 0 }, uDetailScale: { value: 1 }, uWarp: { value: v3(def.size.map(s => .12 * Math.min(...def.size) / s)) }, uDrift: { value: v3([0, 0, 0]) }, uShock: { value: { x: 0, y: 0, z: 0, w: 0 } }, uShockStrength: { value: 0 }
      }
    });
    const mesh = new THREE.Mesh(box, material), wire = new THREE.LineSegments(edges, line);
    mesh.position.fromArray(def.position); mesh.scale.fromArray(def.size); if (def.rotation.some(Boolean)) mesh.rotation.set(...def.rotation);
    mesh.name = `volume:${def.id}`;
    mesh.add(wire); scene.add(mesh);
    const entry = { matrix, mesh, wire, material, texture: null, data: null, scratch: null, version: -1, peak: 0 };
    entries.set(volume, entry);
    return entry;
  }
  function updateDepthMode(e) {
    e.material.side = shared.uHasDepth.value || e.inside ? THREE.BackSide : THREE.FrontSide;
    e.material.depthTest = !shared.uHasDepth.value;
  }
  function drop(volume) {
    const e = entries.get(volume);
    scene.remove(e.mesh); e.material.dispose(); e.texture?.dispose(); entries.delete(volume);
  }
  function upload(volume, e) {
    const packed = packVolume(volume, e.scratch), dims = volume.grid.dims, image = e.texture?.image;
    const replace = !image || [image.width, image.height, image.depth].some((n, a) => n !== dims[a]);
    const unchanged = !replace && samePackedVolume({ data: e.data, peak: e.peak }, packed);
    e.version = volume.version;
    if (unchanged) { if (!volume.packed) e.scratch = packed.data; return; }
    e.peak = packed.peak;
    if (replace) {
      e.texture?.dispose();
      const t = e.texture = new THREE.Data3DTexture(packed.data, ...dims);
      t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.generateMipmaps = false;
      e.material.uniforms.tVolume.value = t;
    }
    // Preserve the latest uploaded bytes for context recovery; pack the next local tick into the other buffer.
    if (!volume.packed) e.scratch = e.data;
    e.data = e.texture.image.data = packed.data;
    e.texture.needsUpdate = true;
    uploads++;
  }
  const positive = (x, name) => { if (!Number.isFinite(x) || x <= 0) throw new RangeError(`Invalid ${name}.`); return x; };

  return {
    // Only renderer-owned volume boxes, for excluding effects from scene-colour passes.
    objects: () => [...entries.values()].map(e => e.mesh),
    // Draws these volumes from now on. Call once per frame after stepping them.
    sync(volumes, camera) {
      if (disposed) throw new Error('This volume renderer is disposed.');
      for (const v of [...entries.keys()]) if (!volumes.includes(v)) drop(v);
      shared.uInvProjection.value.copy(camera.projectionMatrixInverse);
      const eye = camera.matrixWorld.elements.slice(12, 15);
      for (const volume of volumes) {
        const e = entries.get(volume) ?? add(volume), { def, profile } = volume, u = e.material.uniforms;
        if (e.version !== volume.version) upload(volume, e);
        // The shell's glow uses the strongest front; earlier ones have mostly faded.
        const shock = volume.shocks.reduce((a, s) => (s.strength > (a?.strength ?? 0) ? s : a), null);
        e.mesh.visible = def.enabled && (e.peak > 0 || !!shock);
        const near = unturn(e.matrix, eye.map((x, a) => x - def.position[a])), apart = Math.hypot(...near.map((x, a) => Math.max(0, Math.abs(x) - def.size[a] / 2)));
        const size = Math.max(...def.size), budget = rayBudget(profile, { distance: apart, size, scale });
        u.uFlat.value = volume.grid.dims[2] === 1;
        u.uSteps.value = budget.raySteps; u.uShadowSteps.value = budget.shadowSteps; u.uStepLength.value = profile.cell * .5;
        u.uDetail.value = profile.detail * DETAIL[def.kind];
        u.uDetailScale.value = RISING.has(def.kind) ? 2 / size : 2 / (3 * def.scale); // noise tiles per metre
        const [dx, dy, dz] = volume.drift; u.uDrift.value.set(dx, dy + (RISING.has(def.kind) ? volume.time * size * .2 : 0), dz); // the detail climbs with the gas
        u.uShockStrength.value = shock ? shock.strength : 0;
        if (shock) Object.assign(u.uShock.value, { x: shock.position[0], y: shock.position[1], z: shock.position[2], w: shock.radius });
        // With scene depth the shader stops at surfaces, so back faces are drawn and the camera may be inside.
        // Without it the box is depth-tested as a whole: front faces outside, back faces inside.
        e.inside = apart < 1e-7;
        updateDepthMode(e);
        e.wire.visible = bounds;
        e.fetches = budget.raySteps * (1 + budget.shadowSteps);
      }
    },
    // Must not be the depth buffer of the target being drawn to; standard (not logarithmic or reversed) depth only.
    setDepthTexture(texture) {
      shared.tDepth.value = texture; shared.uHasDepth.value = !!texture;
      for (const e of entries.values()) updateDepthMode(e);
    },
    setSize(width, height) { shared.uResolution.value.set(positive(width, 'width'), positive(height, 'height')); }, // drawing-buffer pixels
    // direction points towards the light; colours are linear.
    setLight({ direction, color, ambient }) {
      if (direction) shared.uLightDir.value.fromArray(direction).normalize();
      if (color) shared.uLightColor.value.fromArray(color);
      if (ambient) shared.uAmbient.value.fromArray(ambient);
    },
    setScale(x) { scale = Math.min(1, positive(x, 'ray scale')); },
    setDebug(mode = 'off', showBounds = false) {
      const i = VOLUME_DEBUG.indexOf(mode);
      if (i < 0) throw new RangeError('Invalid volume debug view.');
      shared.uDebug.value = i; bounds = showBounds;
    },
    stats() {
      const shown = [...entries.values()].filter(e => e.mesh.visible);
      return { volumes: entries.size, visible: shown.length, uploads, textureBytes: [...entries.values()].reduce((n, e) => n + (e.data?.byteLength ?? 0), 0), maxFetches: shown.reduce((n, e) => n + e.fetches, 0) };
    },
    dispose() {
      if (disposed) return;
      for (const v of [...entries.keys()]) drop(v);
      box.dispose(); edges.dispose(); line.dispose(); ramp.dispose(); noise.dispose(); disposed = true;
    }
  };
}
