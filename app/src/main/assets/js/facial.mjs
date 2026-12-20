// Phase 52: facial creation. Pure math on flat XYZ arrays. +x is the character's left.
// A feature is a soft-falloff displacement around a landmark. Left and right are applied together so
// the face stays symmetric, and expression morph deltas are rescaled to the new shape so blinks still close.
export const FEATURES = Object.freeze({
  eyeSize: { landmark: 'eye', axis: 'radial', radius: .6, unit: .12 },
  eyeSpacing: { landmark: 'eye', axis: 'x', radius: .7, unit: .1, mirror: true },
  browHeight: { landmark: 'brow', axis: 'y', radius: .55, unit: .08 },
  noseWidth: { landmark: 'nose', axis: 'x', radius: .45, unit: .14, mirror: true },
  noseLength: { landmark: 'nose', axis: 'z', radius: .5, unit: .12 },
  lipFullness: { landmark: 'mouth', axis: 'z', radius: .5, unit: .08 },
  mouthWidth: { landmark: 'mouth', axis: 'x', radius: .6, unit: .1, mirror: true },
  cheekFullness: { landmark: 'cheek', axis: 'z', radius: .6, unit: .1 },
  jawWidth: { landmark: 'jaw', axis: 'x', radius: .7, unit: .1, mirror: true },
  chinLength: { landmark: 'chin', axis: 'y', radius: .5, unit: .12 }
});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

function check(landmarks) {
  for (const name of ['eye', 'brow', 'nose', 'mouth', 'cheek', 'jaw', 'chin']) {
    const p = landmarks?.[name];
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new TypeError(`Face landmark ${name} is required.`);
  }
}

// Smooth cosine falloff: 1 at the centre, 0 at `radius`, zero slope at both ends.
const falloff = (d, r) => (d >= r ? 0 : .5 + .5 * Math.cos(Math.PI * d / r));

// landmarks: { eye, brow, nose, mouth, cheek, jaw, chin } for the character's left side (x > 0) or the centre.
// scale: the head height in model units so radii and amounts follow the head size.
// settings: feature name -> -1..1. protect(i) may return true to leave vertex i untouched (masks, seams).
export function applyFaceFeatures(positions, landmarks, settings, scale, protect = () => false) {
  if (positions.length % 3) throw new TypeError('Positions must be a flat XYZ array.');
  check(landmarks);
  if (!(scale > 0)) throw new RangeError('Head scale must be positive.');
  const out = Float32Array.from(positions);
  for (const [name, raw] of Object.entries(settings)) {
    const f = FEATURES[name];
    if (!f) throw new RangeError(`Unknown face feature: ${name}.`);
    const amount = Number(raw);
    if (!Number.isFinite(amount) || Math.abs(amount) > 1) throw new RangeError(`${name} must be from -1 to 1.`);
    if (!amount) continue;
    const centre = landmarks[f.landmark], radius = f.radius * scale, move = amount * f.unit * scale;
    // Any off-centre landmark is applied on both sides so the face stays symmetric.
    const sides = centre[0] ? [1, -1] : [0];
    // Both sides read the same snapshot, so overlapping falloffs cannot make one side depend on the other.
    const src = Float32Array.from(out);
    for (const side of sides) {
      const c = side ? [Math.abs(centre[0]) * side, centre[1], centre[2]] : centre;
      for (let i = 0; i < out.length; i += 3) {
        if (protect(i / 3)) continue;
        const p = [src[i], src[i + 1], src[i + 2]];
        const d = sub(p, c), w = falloff(len(d), radius);
        if (!w) continue;
        if (f.axis === 'radial') {
          // Use a bounded local scale. A normalized radial offset folds
          // vertices near the eye centre through their opposite neighbours.
          const l = radius;
          for (let k = 0; k < 3; k++) out[i + k] += d[k] / l * move * w;
        } else if (f.axis === 'x') {
          // A constant +/- offset folds the dense nose and mouth rows through
          // X=0 on negative width settings. Ease from zero at the centreline.
          const direction=side || Math.sign(p[0])*Math.min(1,Math.abs(p[0])/(radius*.55));
          out[i] += direction * move * w;
        }
        else out[i + (f.axis === 'y' ? 1 : 2)] += move * w;
      }
    }
  }
  return out;
}

// Per-vertex ratio of new to old average incident edge length; 1 means the local scale is unchanged.
export function localScale(indices, before, after) {
  const n = before.length / 3, sum = new Float64Array(n), count = new Uint32Array(n);
  const d = (arr, a, b) => Math.hypot(arr[a * 3] - arr[b * 3], arr[a * 3 + 1] - arr[b * 3 + 1], arr[a * 3 + 2] - arr[b * 3 + 2]);
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + (k + 1) % 3], old = d(before, a, b);
      if (old < 1e-9) continue;
      const r = d(after, a, b) / old;
      sum[a] += r; sum[b] += r; count[a]++; count[b]++;
    }
  }
  return Float32Array.from(sum, (s, i) => (count[i] ? s / count[i] : 1));
}

// Rescales each morph-target delta by the local scale change so expressions keep their size on the new face.
export function rebaseMorph(delta, scales) {
  if (delta.length !== scales.length * 3) throw new RangeError('Morph delta and scale counts differ.');
  return Float32Array.from(delta, (v, i) => v * scales[Math.floor(i / 3)]);
}

// How far an expression displacement moved relative to the neutral face: 0 means unchanged.
export function expressionDrift(deltaBefore, deltaAfter) {
  let a = 0, b = 0;
  for (let i = 0; i < deltaBefore.length; i++) { a += deltaBefore[i] ** 2; b += deltaAfter[i] ** 2; }
  return a ? Math.sqrt(b / a) - 1 : 0;
}

// Check ring spacing and, when given triangles, require every step to follow an actual mesh edge.
export function checkFaceLoops(positions, loops, minimum = 8, triangles) {
  const issues = [], edges = triangles ? new Map() : null;
  const key = (a,b) => a < b ? a+':'+b : b+':'+a;
  if (edges) {
    const count = positions.length / 3;
    if (triangles.length % 3 || triangles.some(i => !Number.isInteger(i) || i < 0 || i >= count))
      return ['Invalid face triangles.'];
    for (let i=0;i<triangles.length;i+=3) {
      const a=triangles[i],b=triangles[i+1],c=triangles[i+2];
      if (a===b || b===c || c===a) return ['Invalid face triangle.'];
      for (const edge of [key(a,b),key(b,c),key(c,a)]) edges.set(edge,(edges.get(edge)??0)+1);
    }
  }
  for (const [name, ring] of Object.entries(loops)) {
    if (!Array.isArray(ring) || ring.length < minimum) { issues.push(`${name} needs at least ${minimum} vertices.`); continue; }
    if (new Set(ring).size !== ring.length) { issues.push(`${name} repeats a vertex.`); continue; }
    if (ring.some(i=>!Number.isInteger(i)||i<0||i*3+2>=positions.length||
      ![positions[i*3],positions[i*3+1],positions[i*3+2]].every(Number.isFinite))) {
      issues.push(`${name} references a missing or invalid vertex.`); continue;
    }
    if (edges && ring.some((v,i) => {
      const uses=edges.get(key(v,ring[(i+1)%ring.length]));
      return !uses || uses>2;
    })) {
      issues.push(`${name} does not follow connected mesh edges.`); continue;
    }
    const gaps = ring.map((v, i) => {
      const w = ring[(i + 1) % ring.length];
      return Math.hypot(positions[v * 3] - positions[w * 3], positions[v * 3 + 1] - positions[w * 3 + 1], positions[v * 3 + 2] - positions[w * 3 + 2]);
    });
    const sorted = [...gaps].sort((x, y) => x - y), median = sorted[sorted.length >> 1];
    if (gaps.some((g) => g < 1e-9 || g < median / 3 || g > median * 3)) issues.push(`${name} has uneven spacing.`);
  }
  return issues;
}

// Left/right difference after features, measured on mirrored vertex pairs. 0 is perfectly symmetric.
export function asymmetry(positions, pairs) {
  let worst = 0;
  for (const [l, r] of pairs) {
    worst = Math.max(worst, Math.abs(positions[l * 3] + positions[r * 3]), Math.abs(positions[l * 3 + 1] - positions[r * 3 + 1]), Math.abs(positions[l * 3 + 2] - positions[r * 3 + 2]));
  }
  return worst;
}
