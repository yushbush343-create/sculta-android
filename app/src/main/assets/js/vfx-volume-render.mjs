// Gap 8 volume ray march (G8.25). THREE is passed in; WebGL2 is required (3D textures).
// Single scattering is marched towards the light; extra octaves of the same optical depth stand in for multiple scattering.
import { blackbodyColor } from './volume-solver.mjs';
import { TierGovernor } from './budget-core.mjs';

export const DENSITY_RANGE = 4, HEAT_RANGE = 3;
export const VOLUME_DEBUG = Object.freeze(['off', 'density', 'temperature', 'steps']);
const MAX_RAY = 128, MAX_SHADOW = 16;

export const VOLUME_VERTEX = `varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// three.js adds viewMatrix, cameraPosition, isOrthographic, sampler precision and the output colour.
export const VOLUME_FRAGMENT = `varying vec3 vWorld;
uniform sampler3D tVolume;
uniform sampler2D tRamp;
uniform sampler2D tDepth;
uniform bool uHasDepth;
uniform bool uFlat;
uniform mat4 uInvProjection;
uniform vec2 uResolution;
uniform vec3 uMin;
uniform vec3 uSize;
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
uniform vec3 uDrift;
uniform vec4 uShock;
uniform float uShockStrength;
uniform int uDebug;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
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
float lightDepth(vec3 p, vec3 inverseLight) {
  float len = max(0.0, boxHit(p, inverseLight).y) / float(max(1, uShadowSteps)), sum = 0.0;
  for (int i = 0; i < ${MAX_SHADOW}; i++) {
    if (i >= uShadowSteps) break;
    sum += gas((p + uLightDir * (float(i) + 0.5) * len - uMin) / uSize).x;
  }
  return sum * len * uExtinction;
}
void main() {
  vec3 forward = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 dir = isOrthographic ? forward : normalize(vWorld - cameraPosition);
  vec3 origin = isOrthographic ? vWorld - forward * dot(vWorld - cameraPosition, forward) : cameraPosition;
  vec2 span = boxHit(origin, safeInverse(dir));
  span.x = max(span.x, 0.0);
  if (uHasDepth) {
    vec2 uv = gl_FragCoord.xy / uResolution;
    float depth = texture(tDepth, uv).r;
    if (depth < 1.0) {
      vec4 view = uInvProjection * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
      span.y = min(span.y, -view.z / view.w / dot(dir, forward));
    }
  }
  float len = span.y - span.x;
  if (len <= 0.0) discard;
  int count = clamp(int(ceil(len / uStepLength)), 1, uSteps);
  float dt = len / float(count);
  float offset = mix(0.5, fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), uJitter);
  float cosine = dot(dir, uLightDir), through = 1.0, total = 0.0, heat = 0.0;
  vec3 light = vec3(0.0), inverseLight = safeInverse(uLightDir);
  int used = 0;
  for (int i = 0; i < ${MAX_RAY}; i++) {
    if (i >= count) break;
    used++;
    vec3 p = origin + dir * (span.x + (float(i) + offset) * dt), q = (p - uMin) / uSize;
    vec2 g = gas(q);
    if (uShockStrength > 0.0) {
      float ring = (distance(p, uShock.xyz) - uShock.w) / max(uShock.w * 0.06, 1e-4);
      light += through * uLightColor * uShockStrength * exp(-ring * ring) * dt / uSize.y;
    }
    if (g.x < 0.001 && g.y < 0.05) continue;
    if (uDetail > 0.0) g.x = max(0.0, g.x - uDetail * noise((p - uDrift) * uDetailScale) * max(0.0, 1.0 - g.x));
    total += g.x * dt;
    heat = max(heat, g.y);
    light += through * texture(tRamp, vec2(g.y / ${HEAT_RANGE.toFixed(1)}, 0.5)).rgb * uEmission * dt;
    float absorbed = 1.0 - exp(-g.x * uExtinction * dt);
    if (absorbed <= 0.0) continue;
    float tau = lightDepth(p, inverseLight), direct = 0.0, k = 1.0;
    for (int o = 0; o < 3; o++) { direct += k * exp(-tau * k) * phase(cosine, uAnisotropy * k); k *= 0.5; }
    light += through * absorbed * uColor * (uLightColor * direct + uAmbient * (0.6 + 0.4 * q.y));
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

// Fewer steps for far-away boxes and for a lower quality scale.
export function rayBudget(profile, { distance = 0, size = 1, scale = 1 } = {}) {
  const near = Math.min(1, 3 * size / Math.max(distance, 1e-6)), k = scale * near;
  return { raySteps: Math.min(MAX_RAY, Math.max(8, Math.round(profile.raySteps * k))), shadowSteps: Math.min(MAX_SHADOW, Math.round(profile.shadowSteps * k)) };
}

export function createRayGovernor(options = {}) {
  return new TierGovernor([1, .7, .45, .25].map(scale => ({ name: String(scale), scale })), { start: '1', cost: t => t.scale, ...options });
}

function heatRamp(THREE) {
  const data = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const c = blackbodyColor(i / 255 * HEAT_RANGE, { minTemp: .16, maxTemp: 1.5 }); // the CPU preview's range
    data.set([...c.map(x => Math.round(x * 255)), 255], i * 4);
  }
  const t = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function createVolumeRenderer({ THREE, scene, depthTexture = null, scale = 1 }) {
  const box = new THREE.BoxGeometry(1, 1, 1), edges = new THREE.EdgesGeometry(box), line = new THREE.LineBasicMaterial({ color: 0x66ccff });
  const ramp = heatRamp(THREE), entries = new Map();
  const shared = {
    tDepth: { value: depthTexture }, uHasDepth: { value: !!depthTexture }, uResolution: { value: new THREE.Vector2(1, 1) }, uInvProjection: { value: new THREE.Matrix4() },
    uLightDir: { value: new THREE.Vector3(.6, .8, .45).normalize() }, uLightColor: { value: new THREE.Vector3(1, .96, .88) }, uAmbient: { value: new THREE.Vector3(.22, .26, .34) },
    uDebug: { value: 0 }, uJitter: { value: 1 }, tRamp: { value: ramp }
  };
  let uploads = 0, bounds = false, disposed = false;

  function add(volume) {
    const { def } = volume, v3 = a => new THREE.Vector3(...a);
    const material = new THREE.ShaderMaterial({
      vertexShader: VOLUME_VERTEX, fragmentShader: VOLUME_FRAGMENT, transparent: true, premultipliedAlpha: true, depthWrite: false,
      uniforms: {
        ...shared, tVolume: { value: null }, uFlat: { value: false }, uMin: { value: v3(def.position.map((p, a) => p - def.size[a] / 2)) }, uSize: { value: v3(def.size) },
        uFade: { value: v3([1, 1, 1].map(() => Math.max(def.fade, 1e-4))) }, uSteps: { value: 8 }, uShadowSteps: { value: 0 }, uStepLength: { value: 1 },
        uColor: { value: v3(def.color) }, uExtinction: { value: def.extinction }, uEmission: { value: def.emission }, uAnisotropy: { value: def.anisotropy },
        uDetail: { value: 0 }, uDetailScale: { value: 1 }, uDrift: { value: v3([0, 0, 0]) }, uShock: { value: { x: 0, y: 0, z: 0, w: 0 } }, uShockStrength: { value: 0 }
      }
    });
    const mesh = new THREE.Mesh(box, material), wire = new THREE.LineSegments(edges, line);
    mesh.position.fromArray(def.position); mesh.scale.fromArray(def.size); mesh.name = `volume:${def.id}`;
    mesh.add(wire); scene.add(mesh);
    const entry = { mesh, wire, material, texture: null, data: null, version: -1, peak: 0 };
    entries.set(volume, entry);
    return entry;
  }
  function drop(volume) {
    const e = entries.get(volume);
    scene.remove(e.mesh); e.material.dispose(); e.texture?.dispose(); entries.delete(volume);
  }
  function upload(volume, e) {
    const packed = packVolume(volume, e.data), dims = volume.grid.dims, image = e.texture?.image;
    e.peak = packed.peak; e.version = volume.version;
    if (!image || image.data !== packed.data || [image.width, image.height, image.depth].some((n, a) => n !== dims[a])) {
      e.texture?.dispose();
      const t = e.texture = new THREE.Data3DTexture(packed.data, ...dims);
      t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
      t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.generateMipmaps = false;
      e.data = packed.data; e.material.uniforms.tVolume.value = t;
    }
    e.texture.needsUpdate = true;
    uploads++;
  }
  const positive = (x, name) => { if (!Number.isFinite(x) || x <= 0) throw new RangeError(`Invalid ${name}.`); return x; };

  return {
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
        const apart = Math.hypot(...eye.map((x, a) => Math.max(0, Math.abs(x - def.position[a]) - def.size[a] / 2)));
        const size = Math.max(...def.size), budget = rayBudget(profile, { distance: apart, size, scale });
        u.uFlat.value = volume.grid.dims[2] === 1;
        u.uSteps.value = budget.raySteps; u.uShadowSteps.value = budget.shadowSteps; u.uStepLength.value = profile.cell * .5;
        u.uDetail.value = profile.detail * (def.kind === 'cloud' ? .45 : def.kind === 'fog' ? .15 : .1);
        u.uDetailScale.value = 9 / def.scale; u.uDrift.value.set(...volume.drift);
        u.uShockStrength.value = shock ? shock.strength : 0;
        if (shock) Object.assign(u.uShock.value, { x: shock.position[0], y: shock.position[1], z: shock.position[2], w: shock.radius });
        // With scene depth the shader stops at surfaces, so back faces are drawn and the camera may be inside.
        // Without it the box is depth-tested as a whole: front faces outside, back faces inside.
        const back = shared.uHasDepth.value || apart < size * .02;
        e.material.side = back ? THREE.BackSide : THREE.FrontSide;
        e.material.depthTest = !shared.uHasDepth.value;
        e.wire.visible = bounds;
        e.fetches = budget.raySteps * (1 + budget.shadowSteps);
      }
    },
    // Must not be the depth buffer of the target being drawn to; standard (not logarithmic or reversed) depth only.
    setDepthTexture(texture) { shared.tDepth.value = texture; shared.uHasDepth.value = !!texture; },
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
      box.dispose(); edges.dispose(); line.dispose(); ramp.dispose(); disposed = true;
    }
  };
}
