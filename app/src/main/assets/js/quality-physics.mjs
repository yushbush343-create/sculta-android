import { canCollide, rotateVec } from './physics-colliders.mjs';
// Keep the simulation independent of renderer and editor modules.
export function guardStep(world, dt, { count = false, cacheBytes = 0, limit = 64 * 1024 * 1024 } = {}) {
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(cacheBytes) || cacheBytes < 0 ||
      !Number.isFinite(limit) || limit < 0 || cacheBytes > limit)
    throw Error('Invalid time or simulation cache budget exceeded');
  const saved = world.snapshot();
  try {
    const r = count ? world.stepN(dt) : world.step(dt);
    const current = world.snapshot();
    checkSolver(saved, current, limit - cacheBytes);
    const bodies = current.bodies;
    for (const [i, b] of bodies.entries()) {
      const values = [
        ...b.position,
        ...(b.rotation || []),
        ...(b.linearVelocity || []),
        ...(b.angularVelocity || []),
      ];
      if (!values.every(Number.isFinite) || values.some((x) => Math.abs(x) > 1e7))
        throw Error('Unstable rigid body ' + (b.id ?? i));
      const prev = saved.bodies[i];
      for (const wall of saved.bodies) {
        if (
          !canCollide({ layer: prev.group, mask: prev.mask }, { layer: wall.group, mask: wall.mask }) ||
          wall.mode !== 'static' ||
          wall.shape !== 'box' ||
          !wall.halfExtents || prev.mode === 'static'
        ) continue;
        // Sweep the centre in the wall frame. Allow contact or starts inside the box.
        const [x, y, z, w] = wall.rotation || [0, 0, 0, 1];
        const inv = [-x, -y, -z, w];
        const local = (p) => rotateVec(inv, p.map((v, j) => v - wall.position[j]));
        const start = local(prev.position), end = local(b.position);
        let enter = 0, exit = 1;
        for (let k = 0; k < 3; k++) {
          const h = wall.halfExtents[k], d = end[k] - start[k];
          if (!d) {
            if (Math.abs(start[k]) >= h) exit = 0;
            continue;
          }
          const a = (-h - start[k]) / d, b = (h - start[k]) / d;
          enter = Math.max(enter, Math.min(a, b));
          exit = Math.min(exit, Math.max(a, b));
        }
        if (enter > 0 && enter < exit && exit < 1)
          throw Error('Possible tunneling through ' + wall.id);
      }
    }
    return r;
  } catch (error) {
    world.restore(saved);
    throw error;
  }
}

// Snapshot cache accounting covers numeric payload and pair keys, excluding JS overhead.
function checkSolver(before, current, budget) {
  for (const [key, contacts] of current.prevImpulses || []) {
    budget -= String(key).length * 2;
    for (const { point, sums } of contacts) {
      budget -= 8 * (point.length + sums.length);
      if (!point.every(Number.isFinite) || !sums.every(Number.isFinite))
        throw Error('Invalid contact cache');
    }
    if (budget < 0) throw Error('Simulation cache budget exceeded');
  }
  if (!current.constraints?.length) return;
  const index = state => new Map(state.bodies.map(b => [b.id, b]));
  const old = index(before), now = index(current);
  const anchor = (body, offset) => rotateVec(body.rotation || [0,0,0,1], offset)
    .map((v,i) => v + body.position[i]);
  for (const c of current.constraints) {
    if (c.enabled === false || c.broken || !['fixed','ball','hinge','coneTwist'].includes(c.kind)) continue;
    if (![old, now].every(map => map.has(c.bodyA) && map.has(c.bodyB))) continue;
    const distance = map => {
      const a = anchor(map.get(c.bodyA), c.anchorA), b = anchor(map.get(c.bodyB), c.anchorB);
      return Math.hypot(...a.map((x,i) => x - b[i]));
    };
    const scale = Math.max(1, Math.hypot(...c.anchorA), Math.hypot(...c.anchorB));
    const gap = distance(now);
    if (!Number.isFinite(gap) || gap > 4 * Math.max(scale, distance(old)))
      throw Error('Unstable constraint ' + c.id);
  }
}
