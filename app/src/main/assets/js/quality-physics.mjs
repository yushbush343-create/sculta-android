import { canCollide, rotateVec } from './physics-colliders.mjs';
// Keep the simulation independent of renderer and editor modules.
export function guardStep(world, dt, { count = false, cacheBytes = 0, limit = 64 * 1024 * 1024 } = {}) {
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(cacheBytes) || cacheBytes < 0 ||
      !Number.isFinite(limit) || limit < 0 || cacheBytes > limit)
    throw Error('Invalid time or simulation cache budget exceeded');
  const saved = world.snapshot();
  try {
    const r = count ? world.stepN(dt) : world.step(dt);
    const bodies = world.bodies?.() ?? world.snapshot().bodies;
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
