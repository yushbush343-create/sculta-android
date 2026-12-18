// Phase 55: clothing fit, fabric behaviour and clipping checks. Position-based cloth on flat XYZ arrays.
// The body is a set of capsules (a bone segment plus a radius), which is cheap enough for a phone and
// good enough to expose clipping. Cloth against the real skinned mesh is not covered here.
export const FABRICS = Object.freeze({
  cotton: { stretch: .9, bend: .25, damping: .02, thickness: .004, friction: .4 },
  silk: { stretch: .85, bend: .03, damping: .01, thickness: .002, friction: .15 },
  denim: { stretch: .98, bend: .6, damping: .04, thickness: .006, friction: .5 },
  leather: { stretch: 1, bend: .85, damping: .05, thickness: .008, friction: .45 },
  wool: { stretch: .8, bend: .2, damping: .06, thickness: .008, friction: .6 }
});

export function fabricSettings(name = 'cotton', overrides = {}) {
  const base = FABRICS[name];
  if (!Object.hasOwn(FABRICS,name)) throw new RangeError(`Unknown fabric: ${name}.`);
  const out = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (!(k in base)) throw new RangeError(`Unknown fabric setting: ${k}.`);
    const max = k === 'thickness' ? .05 : 1;
    if (!Number.isFinite(v) || v < 0 || v > max) throw new RangeError(`${k} must be from 0 to ${max}.`);
    out[k] = v;
  }
  return out;
}

export function createGarment(positions, indices, { pinned = [], fabric = 'cotton', overrides = {} } = {}) {
  if (positions.length % 3 || indices.length % 3) throw new TypeError('Garment arrays must be flat triples.');
  const n = positions.length / 3;
  if (!positions.every(Number.isFinite)) throw new TypeError('Garment positions must be finite.');
  if (indices.some(i=>!Number.isInteger(i)||i<0||i>=n)) throw new RangeError('Garment indices point past the vertices.');
  if (pinned.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) throw new RangeError('Pinned vertex out of range.');
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), pinned: new Set(pinned), fabric: fabricSettings(fabric, overrides) };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function closest(p, cap) {
  const ab = sub(cap.b, cap.a), ap = sub(p, cap.a);
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  const t = l2 ? Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2)) : 0;
  return [cap.a[0] + ab[0] * t, cap.a[1] + ab[1] * t, cap.a[2] + ab[2] * t];
}

// Pushes a point out of every capsule by `margin` extra. Returns the corrected point and whether it moved.
function push(p, capsules, margin) {
  let moved = false;
  for (const cap of capsules) {
    const c = closest(p, cap), d = dist(p, c), r = cap.radius + margin;
    if (d < r - 1e-5) { // epsilon keeps a point that was just pushed out from counting as inside again after float32 rounding
      const axis = sub(cap.b, cap.a);
      const normal = Math.abs(axis[0]) < Math.abs(axis[1]) + Math.abs(axis[2]) ?
        [0, axis[2], -axis[1]] : [-axis[2], 0, axis[0]];
      const norm = Math.hypot(...normal);
      const dir = d > 1e-9 ? sub(p,c).map(v=>v/d) : norm>1e-9 ? normal.map(v=>v/norm) : [1,0,0];
      p = [c[0] + dir[0] * r, c[1] + dir[1] * r, c[2] + dir[2] * r];
      moved = true;
    }
  }
  return [p, moved];
}

// Fit: move every vertex outside the body by `ease`, leaving vertices that are already clear untouched.
export function fitGarment(garment, capsules, ease = .005) {
  const p = garment.positions;
  let moved = 0;
  for (let i = 0; i < p.length; i += 3) {
    if (garment.pinned.has(i / 3)) continue;
    const [q, hit] = push([p[i], p[i + 1], p[i + 2]], capsules, ease);
    if (hit) { p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2]; moved++; }
  }
  return moved;
}

// Vertices inside the body by more than `tolerance`. This is the clipping measure.
export function clipping(positions, capsules, tolerance = 0) {
  const bad = [];
  for (let i = 0; i < positions.length; i += 3) {
    const p = [positions[i], positions[i + 1], positions[i + 2]];
    if (capsules.some((c) => dist(p, closest(p, c)) < c.radius - tolerance)) bad.push(i / 3);
  }
  return bad;
}

function topology(indices, count) {
  const edges = new Map(), faces = new Map(), near = Array.from({ length: count }, () => new Set());
  const key = (a, b) => (a < b ? a * count + b : b * count + a);
  for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = indices[t + k], b = indices[t + (k + 1) % 3], c = indices[t + (k + 2) % 3];
    const id = key(a, b);
    edges.set(id, [a, b]);
    faces.set(id, [...(faces.get(id) || []), c]);
    near[a].add(b); near[b].add(a);
  }
  const bends = [];
  for (const [id, opposite] of faces) if (opposite.length === 2) bends.push(opposite);
  return { edges: [...edges.values()], bends, near };
}

// Non-neighbouring vertex pairs closer than `thickness`. Vertices within two edges of each other are ignored,
// since they are meant to be close.
export function selfCollisions(positions, indices, thickness) {
  return findSelfCollisions(positions,topology(indices,positions.length/3).near,thickness);
}

function findSelfCollisions(positions,near,thickness,budget=Infinity){
  if(!(thickness>0)) return [];
  const n=positions.length/3;
  const cell = Math.max(thickness, 1e-6), grid = new Map(), pairs = [];
  const k = (x, y, z) => `${x},${y},${z}`;
  for (let i = 0; i < n; i++) {
    const c = [0, 1, 2].map((a) => Math.floor(positions[i * 3 + a] / cell));
    let candidates=0;
    neighbours: for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of grid.get(k(c[0] + dx, c[1] + dy, c[2] + dz)) || []) {
        if(++candidates>budget) break neighbours;
        if (near[i].has(j) || [...near[i]].some((m) => near[m].has(j))) continue;
        if (dist([positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]], [positions[j * 3], positions[j * 3 + 1], positions[j * 3 + 2]]) < thickness) pairs.push([j, i]);
      }
    }
    const own = k(...c);
    if(!grid.has(own))grid.set(own,[]);
    grid.get(own).push(i);
  }
  return pairs;
}

// One bounded contact pass, sharing the headless solver's neighbour exclusion
// and spatial grid. Cache connectivity for the editor's fixed cape topology.
export function makeClothSelfContact(indices,count,pinned){
  const near=topology(indices,count).near,fixed=new Set(pinned);
  return (positions,thickness)=>{
    const pairs=findSelfCollisions(positions,near,thickness,48);
    let corrected=0;
    for(const [i,j] of pairs){
      const a=i*3,b=j*3,pa=fixed.has(i),pb=fixed.has(j);
      if(pa&&pb) continue;
      const x=positions[b]-positions[a],y=positions[b+1]-positions[a+1],z=positions[b+2]-positions[a+2];
      const d=Math.hypot(x,y,z);
      if(d>=thickness) continue;
      const k=(thickness-d)*(pa||pb?1:.5);
      const dx=d>1e-9?x/d*k:0,dy=d>1e-9?y/d*k:k,dz=d>1e-9?z/d*k:0;
      if(!pa){positions[a]-=dx;positions[a+1]-=dy;positions[a+2]-=dz;}
      if(!pb){positions[b]+=dx;positions[b+1]+=dy;positions[b+2]+=dz;}
      corrected++;
    }
    return corrected;
  };
}

// Verlet cloth with edge, bend, body and self collision constraints. Mutates garment.positions and returns stats.
export function simulate(garment, capsules = [], { steps = 60, dt = 1 / 60, gravity = -9.8, iterations = 6, selfCollide = true } = {}) {
  if (!Number.isSafeInteger(steps) || steps < 0 || !Number.isSafeInteger(iterations) || iterations < 1 ||
      !Number.isFinite(dt) || dt <= 0 || !Number.isFinite(gravity)) throw new RangeError('Invalid cloth step settings.');
  const p = garment.positions, n = p.length / 3, f = garment.fabric;
  const prev = Float32Array.from(p), { edges, bends, near } = topology(garment.indices, n);
  const rest = edges.map(([a, b]) => dist([p[a * 3], p[a * 3 + 1], p[a * 3 + 2]], [p[b * 3], p[b * 3 + 1], p[b * 3 + 2]]));
  const bendRest = bends.map(([a, b]) => dist([p[a * 3], p[a * 3 + 1], p[a * 3 + 2]], [p[b * 3], p[b * 3 + 1], p[b * 3 + 2]]));
  const at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  const move = (i, d) => { if (!garment.pinned.has(i)) for (let a = 0; a < 3; a++) p[i * 3 + a] += d[a]; };
  const pair = (a, b, target, stiffness) => {
    const pa = garment.pinned.has(a), pb = garment.pinned.has(b);
    if (pa && pb) return;
    const d = dist(at(a), at(b)) || 1e-9, corr = (d - target) / d * stiffness, v = sub(at(b), at(a));
    if (pa) move(b, v.map((x) => -x * corr));
    else if (pb) move(a, v.map((x) => x * corr));
    else { move(a, v.map((x) => x * corr * .5)); move(b, v.map((x) => -x * corr * .5)); }
  };
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < n; i++) {
      if (garment.pinned.has(i)) { for (let a = 0; a < 3; a++) prev[i * 3 + a] = p[i * 3 + a]; continue; }
      for (let a = 0; a < 3; a++) {
        const cur = p[i * 3 + a], vel = (cur - prev[i * 3 + a]) * (1 - f.damping);
        prev[i * 3 + a] = cur;
        p[i * 3 + a] = cur + vel + (a === 1 ? gravity * dt * dt : 0);
      }
    }
    for (let it = 0; it < iterations; it++) {
      edges.forEach(([a, b], k) => pair(a, b, rest[k], f.stretch));
      bends.forEach(([a, b], k) => pair(a, b, bendRest[k], f.bend * .5));
      for (let i = 0; i < n; i++) {
        if (garment.pinned.has(i)) continue;
        const [q, hit] = push(at(i), capsules, f.thickness);
        if (hit) for (let a = 0; a < 3; a++) {
          p[i * 3 + a] = q[a];
          prev[i * 3 + a] += (p[i * 3 + a] - prev[i * 3 + a]) * f.friction; // friction removes part of the velocity
        }
      }
      if (selfCollide) for (const [a, b] of findSelfCollisions(p,near,f.thickness*2)) {
        const pa=garment.pinned.has(a),pb=garment.pinned.has(b);
        if(pa&&pb)continue;
        const v=sub(at(b),at(a)),d=Math.hypot(...v);
        const direction=d>1e-9?v.map(x=>x/d):[0,1,0];
        const over=Math.max(0,f.thickness*2-d)*(pa||pb?1:.5);
        move(a,direction.map(x=>-x*over));move(b,direction.map(x=>x*over));
      }
    }
  }
  return { clipped: clipping(p, capsules, f.thickness * .5).length, selfPairs: findSelfCollisions(p,near,f.thickness).length, finite: p.every(Number.isFinite) };
}

// Largest edge stretch relative to rest length; a quick way to see whether a fabric setting tears or sags.
export function maxStretch(garment, restPositions) {
  let worst = 0;
  for (const [a, b] of topology(garment.indices, garment.positions.length / 3).edges) {
    const now = dist([garment.positions[a * 3], garment.positions[a * 3 + 1], garment.positions[a * 3 + 2]], [garment.positions[b * 3], garment.positions[b * 3 + 1], garment.positions[b * 3 + 2]]);
    const was = dist([restPositions[a * 3], restPositions[a * 3 + 1], restPositions[a * 3 + 2]], [restPositions[b * 3], restPositions[b * 3 + 1], restPositions[b * 3 + 2]]);
    if (was > 1e-9) worst = Math.max(worst, now / was);
  }
  return worst;
}
