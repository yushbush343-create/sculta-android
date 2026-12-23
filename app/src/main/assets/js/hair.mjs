// Phase 54: hair grooming. Guides are polylines rooted on the scalp, strand groups interpolate between
// them, and cards are camera-friendly ribbons built from those strands under a triangle budget.
// Pure math on arrays of [x, y, z]; no three.js.
const MAX_GUIDES = 400, MAX_POINTS = 24, MAX_CARDS = 600;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return mul(a, 1 / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, t) => add(mul(a, 1 - t), mul(b, t));
const vec = (v, label) => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) throw new TypeError(`${label} must be three finite numbers.`);
  return v;
};

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A guide starts at `root`, leaves along `direction`, and bends down under `gravity`, with an optional curl.
export function createGuide(root, direction, length, { segments = 6, gravity = .25, curl = 0 } = {}) {
  vec(root, 'Root'); vec(direction, 'Direction');
  if (!Number.isFinite(length) || length <= 0) throw new RangeError('Guide length must be positive.');
  if (!Number.isInteger(segments) || segments < 2 || segments > MAX_POINTS - 1) throw new RangeError(`Segments must be an integer from 2 to ${MAX_POINTS - 1}.`);
  const d = unit(direction), step = length / segments;
  const side = unit(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0]));
  const points = [root];
  let p = root, dir = d;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    dir = unit(add(add(dir, [0, -gravity * t * .5, 0]), mul(side, Math.sin(i * 1.7) * curl * .25)));
    p = add(p, mul(dir, step));
    points.push(p);
  }
  return { points };
}

export const guideLength = (g) => g.points.slice(1).reduce((n, p, i) => n + len(sub(p, g.points[i])), 0);

// Moves one point by `delta` with a falloff along the strand. The root never moves, and segment lengths are kept
// so grooming reshapes a strand instead of stretching it.
export function editGuide(guide, index, delta, { falloff = 2, keepLength = true } = {}) {
  vec(delta, 'Delta');
  const n = guide.points.length;
  if (!Number.isInteger(index) || index < 1 || index >= n) throw new RangeError('Point index must be 1 or more and on the guide; the root is fixed.');
  const rest = guide.points.slice(1).map((p, i) => len(sub(p, guide.points[i])));
  const moved = guide.points.map((p, i) => {
    if (i === 0) return p;
    const w = Math.max(0, 1 - Math.abs(i - index) / (falloff + 1));
    return add(p, mul(delta, w));
  });
  if (keepLength) for (let i = 1; i < n; i++) {
    const next = sub(moved[i], moved[i - 1]);
    const direction = len(next)>1e-9 ? next : sub(guide.points[i],guide.points[i-1]);
    moved[i] = add(moved[i - 1], mul(unit(direction), rest[i - 1]));
  }
  return { points: moved };
}

export function createStrandGroup(name, guides, { width = .012, taper = .6, clump = .3, spread = .04 } = {}) {
  if (!name || typeof name !== 'string') throw new TypeError('Strand group needs a name.');
  if (!Array.isArray(guides) || !guides.length || guides.length > MAX_GUIDES) throw new RangeError(`A group needs 1–${MAX_GUIDES} guides.`);
  const counts = new Set(guides.map((g) => g.points.length));
  if (counts.size !== 1) throw new RangeError('All guides in a group need the same point count.');
  if (!(width > 0) || taper < 0 || taper > 1 || clump < 0 || clump > 1 || spread < 0) throw new RangeError('Invalid strand group settings.');
  return { name, guides, width, taper, clump, spread };
}

// Strands are blends of the nearest two guides by root distance, jittered by `spread`, then pulled toward
// the nearest guide by `clump`. Output is deterministic for a seed.
export function growStrands(group, count, seed = 1) {
  if (!Number.isInteger(count) || count < 1 || count > 5000) throw new RangeError('Strand count must be an integer from 1 to 5000.');
  const rand = rng(seed), g = group.guides;
  const neighbors = g.map(a => {
    let closest = a, minimum = Infinity;
    for(const b of g) if(b!==a){
      const distance = len(sub(a.points[0], b.points[0]));
      if(distance<minimum){closest=b;minimum=distance;}
    }
    return closest;
  });
  const strands = [];
  for (let s = 0; s < count; s++) {
    const i=Math.floor(rand()*g.length), a=g[i], near=neighbors[i];
    const t = rand() * .5, jitter = [(rand() - .5) * group.spread, 0, (rand() - .5) * group.spread];
    strands.push({
      points: a.points.map((p, i) => {
        const blended = lerp(p, near.points[i], t * (1 - group.clump));
        return i === 0 ? add(blended, mul(jitter, .25)) : add(blended, mul(jitter, i / (a.points.length - 1)));
      })
    });
  }
  return strands;
}

// Builds ribbon cards from strands. A card is a quad strip whose width follows the group taper. The triangle budget
// first reduces segments (down to 2) and then the card count, so the result always fits.
export function generateCards(group, strands, { budget = 2000, scalpNormal = [0, 1, 0], cardWidth = .06 } = {}) {
  if (!Array.isArray(strands) || !strands.length) throw new RangeError('Cards need at least one strand.');
  if (!Number.isInteger(budget) || budget < 4) throw new RangeError('Triangle budget must be at least 4.');
  let cards = Math.min(strands.length, MAX_CARDS), segments = strands[0].points.length - 1;
  while (cards * segments * 2 > budget && segments > 2) segments--;
  while (cards * segments * 2 > budget && cards > 1) cards--;
  const stride = strands.length / cards;
  const positions = [], uvs = [], indices = [];
  for (let c = 0; c < cards; c++) {
    const strand = strands[Math.floor(c * stride)], n = strand.points.length - 1;
    const base = positions.length / 3;
    let previousSide;
    for (let i = 0; i <= segments; i++) {
      const f = i / segments * n, lo = Math.min(n - 1, Math.floor(f)), p = lerp(strand.points[lo], strand.points[lo + 1], f - lo);
      const tangent = unit(sub(strand.points[lo + 1], strand.points[lo]));
      let side = cross(tangent, scalpNormal);
      if (len(side) < 1e-6) side = cross(tangent, Math.abs(tangent[0]) < .9 ? [1, 0, 0] : [0, 1, 0]);
      side = unit(side);
      if(previousSide&&side.reduce((sum,v,j)=>sum+v*previousSide[j],0)<0) side=mul(side,-1);
      previousSide=side;
      const w = cardWidth * .5 * (1 - group.taper * (i / segments));
      positions.push(...add(p, mul(side, -w)), ...add(p, mul(side, w)));
      uvs.push(0, i / segments, 1, i / segments);
    }
    for (let i = 0; i < segments; i++) {
      const a = base + i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), triangles: indices.length / 3, cards, segments };
}

// Reports problems with a groom so a UI can list them: wrong lengths, NaN, or roots away from the scalp.
export function checkGroom(groups, scalpDistance = () => 0, tolerance = .01) {
  const issues = [];
  for (const group of groups) for (const [i, guide] of group.guides.entries()) {
    if (!guide.points.every((p) => p.every(Number.isFinite))) { issues.push(`${group.name} guide ${i} has invalid points.`); continue; }
    if (guideLength(guide) < group.width * 2) issues.push(`${group.name} guide ${i} is shorter than two strand widths.`);
    if (Math.abs(scalpDistance(guide.points[0])) > tolerance) issues.push(`${group.name} guide ${i} root is off the scalp.`);
  }
  return issues;
}
