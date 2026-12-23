// Gap 8 renderer: buffer layout, sorting, trail history and strip building. No THREE and no GPU here.
// Instance layout: position 3, size 1, colour 4, velocity 3, rotation 1, age 0..1, random 0..1.
export const STRIDE = 14;
// Strip vertex layout: position 3, uv 2, colour 4, age 0..1, random 0..1.
export const STRIP_STRIDE = 11;
// Per emitter. Trails beyond it are not drawn and are counted in stats().droppedTrails.
export const MAX_STRIP_POINTS = 32768;
export const TRAIL_STEP = 1 / 30;
const TRAIL_GAP = 1;

// Stable LSD radix sort of indices by unsigned 32-bit key. scratch has the same length as order.
export function sortAscending(keys, n, order, scratch) {
  for (let i = 0; i < n; i++) order[i] = i;
  let from = order, to = scratch;
  for (let shift = 0; shift < 32; shift += 8) {
    COUNTS.fill(0);
    for (let i = 0; i < n; i++) COUNTS[(keys[i] >>> shift) & 255]++;
    if (n && COUNTS[(keys[0] >>> shift) & 255] === n) continue;
    for (let i = 0, sum = 0; i < 256; i++) { const c = COUNTS[i]; COUNTS[i] = sum; sum += c; }
    for (let i = 0; i < n; i++) { const k = from[i]; to[COUNTS[(keys[k] >>> shift) & 255]++] = k; }
    [from, to] = [to, from];
  }
  if (from !== order) order.set(from.subarray(0, n));
  return order;
}
const COUNTS = new Uint32Array(256);
let depthKeys = new Uint32Array(0);

// Farthest first. Depth is quantised to 16 bits over the emitter's own range.
export function sortBackToFront(depth, n, order, scratch) {
  if (depthKeys.length < n) depthKeys = new Uint32Array(n);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { lo = Math.min(lo, depth[i]); hi = Math.max(hi, depth[i]); }
  const scale = hi > lo ? 65535 / (hi - lo) : 0;
  for (let i = 0; i < n; i++) depthKeys[i] = (hi - depth[i]) * scale;
  return sortAscending(depthKeys, n, order, scratch);
}

// Column-major, as THREE stores them.
export function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return out;
}
// Six inward planes [a, b, c, d] from projection * view.
export function frustumPlanes(m) {
  const planes = [];
  for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1]) {
    const p = [0, 4, 8, 12].map(c => m[c + 3] + sign * m[c + axis]), n = Math.hypot(p[0], p[1], p[2]) || 1;
    planes.push(p.map(v => v / n));
  }
  return planes;
}
export const sphereVisible = (planes, c, radius) => planes.every(p => p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] >= -radius);

// Every strip has `points` pairs of vertices; short strips repeat their last point, so the index never changes.
export function stripIndices(strips, points) {
  const out = new Uint32Array(strips * (points - 1) * 6);
  for (let s = 0, k = 0; s < strips; s++) for (let i = 0; i < points - 1; i++) {
    const v = (s * points + i) * 2;
    out[k++] = v; out[k++] = v + 1; out[k++] = v + 2; out[k++] = v + 2; out[k++] = v + 1; out[k++] = v + 3;
  }
  return out;
}

// Writes strip number `strip`: n points widened across the view, padded to `points`. u = us[i], v = 0 and 1.
export function writeStrip(out, strip, pos, widths, colors, us, ages, rand, n, points, eye) {
  let o = strip * points * 2 * STRIP_STRIDE, sx = 1, sy = 0, sz = 0;
  for (let k = 0; k < points; k++) {
    const i = Math.min(k, n - 1), a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3, p = i * 3;
    const tx = pos[b] - pos[a], ty = pos[b + 1] - pos[a + 1], tz = pos[b + 2] - pos[a + 2];
    const ex = eye[0] - pos[p], ey = eye[1] - pos[p + 1], ez = eye[2] - pos[p + 2];
    const cx = ty * ez - tz * ey, cy = tz * ex - tx * ez, cz = tx * ey - ty * ex, len = Math.hypot(cx, cy, cz);
    // Pointing at the eye or not moving: keep the last usable side.
    if (len > 1e-9) { sx = cx / len; sy = cy / len; sz = cz / len; }
    for (let v = 0; v < 2; v++) {
      const h = (v - .5) * widths[i];
      out[o++] = pos[p] + sx * h; out[o++] = pos[p + 1] + sy * h; out[o++] = pos[p + 2] + sz * h;
      out[o++] = us[i]; out[o++] = v;
      out[o++] = colors[i * 4]; out[o++] = colors[i * 4 + 1]; out[o++] = colors[i * 4 + 2]; out[o++] = colors[i * 4 + 3];
      out[o++] = ages[i]; out[o++] = rand;
    }
  }
}

// Fixed-size ring of past positions per particle id, sampled every TRAIL_STEP of simulation time.
export function createTrailHistory(capacity, points) {
  const data = new Float32Array(capacity * points * 3), head = new Uint16Array(capacity), length = new Uint16Array(capacity);
  const seen = new Uint32Array(capacity), byId = new Map(), free = [];
  // Trails whose particle is gone: { slot, start } with the point count at death. They lose one sample per step.
  const tips = new Float32Array(capacity * 3), ghosts = [];
  let slots = new Int32Array(0), frame = 0, last = NaN, sampled = 0;
  const push = (slot, x, y, z) => {
    head[slot] = (head[slot] + 1) % points;
    data.set([x, y, z], (slot * points + head[slot]) * 3);
    if (length[slot] < points) length[slot]++;
  };
  const clear = () => { byId.clear(); ghosts.length = free.length = 0; for (let i = capacity; i--;) free.push(i); };
  clear();
  return {
    get size() { return byId.size; },
    bytes: data.byteLength,
    ghosts,
    tips,
    // Returns the slot of each particle index, or -1 when no slot is left.
    update(pool, count, time) {
      if (!(time >= last && time - last <= TRAIL_GAP)) { clear(); sampled = time; }
      const previous = last;
      last = time;
      // Preserve the exact sampling clock across irregular redraws. A stalled renderer
      // must not lengthen the history or slow the fade in simulation time.
      const ticks = Math.max(0, Math.floor((time - sampled + 1e-6) / TRAIL_STEP));
      const firstTick = sampled + TRAIL_STEP;
      sampled += ticks * TRAIL_STEP;
      if (slots.length < count) slots = new Int32Array(pool.capacity);
      frame = (frame + 1) >>> 0;
      for (let i = 0; i < count; i++) {
        const slot = slots[i] = byId.get(pool.id[i]) ?? -1, p = i * 3;
        if (slot < 0) continue;
        seen[slot] = frame;
        if (ticks) {
          // Reconstruct intermediate samples between the last observed point and
          // the current point; bound work to the ring's capacity.
          const x = tips[slot * 3], y = tips[slot * 3 + 1], z = tips[slot * 3 + 2];
          for (let k = Math.max(0, ticks - points); k < ticks; k++) {
            const f = Math.min(1, Math.max(0, (firstTick + k * TRAIL_STEP - previous) / (time - previous)));
            push(slot, x + (pool.position[p] - x) * f, y + (pool.position[p + 1] - y) * f, z + (pool.position[p + 2] - z) * f);
          }
        }
      }
      if (ticks) for (let g = ghosts.length; g--;) {
        const slot = ghosts[g].slot;
        length[slot] = Math.max(0, length[slot] - ticks);
        if (length[slot] < 2) free.push(ghosts.splice(g, 1)[0].slot);
      }
      for (const [id, slot] of byId) if (seen[slot] !== frame) { byId.delete(id); ghosts.push({ slot, start: length[slot] + 1 }); }
      for (let i = 0; i < count && (free.length || ghosts.length); i++) {
        if (slots[i] >= 0) continue;
        const slot = slots[i] = free.length ? free.pop() : ghosts.shift().slot, p = i * 3, x = pool.position, v = pool.velocity;
        byId.set(pool.id[i], slot); seen[slot] = frame; length[slot] = 0;
        // A particle first seen mid-life (after a scrub) gets a straight tail from its velocity.
        for (let k = Math.min(points - 1, Math.floor(pool.age[i] / TRAIL_STEP)); k >= 0; k--) {
          const t = k * TRAIL_STEP;
          push(slot, x[p] - v[p] * t, x[p + 1] - v[p + 1] * t, x[p + 2] - v[p + 2] * t);
        }
      }
      for (let i = 0; i < count; i++) if (slots[i] >= 0) for (let k = 0; k < 3; k++) tips[slots[i] * 3 + k] = pool.position[i * 3 + k];
      return slots;
    },
    // Copies the current position, then older samples newest first. Returns the point count.
    read(slot, position, i, out) {
      const at = k => (slot * points + (head[slot] + points - k) % points) * 3;
      out[0] = position[i * 3]; out[1] = position[i * 3 + 1]; out[2] = position[i * 3 + 2];
      const first = at(0);
      let n = 1, k = data[first] === out[0] && data[first + 1] === out[1] && data[first + 2] === out[2] ? 1 : 0;
      for (; k < length[slot] && n < points; k++, n++) {
        const q = at(k); out[n * 3] = data[q]; out[n * 3 + 1] = data[q + 1]; out[n * 3 + 2] = data[q + 2];
      }
      return n;
    }
  };
}
