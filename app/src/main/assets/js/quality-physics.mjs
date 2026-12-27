import { canCollide } from './physics-colliders.mjs';
// Keep the simulation independent of renderer and editor modules.
export function guardStep(world, dt, { count = false, cacheBytes = 0, limit = 64 * 1024 * 1024 } = {}) {
  if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(cacheBytes) || cacheBytes > limit)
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
          !wall.halfExtents ||
          wall.rotation?.slice(0, 3).some(Boolean)
        )
          continue;
        for (let k = 0; k < 3; k++) {
          const a = prev.position[k] - wall.position[k],
            z = b.position[k] - wall.position[k],
            h = wall.halfExtents[k];
          if (a * z >= 0 || Math.min(Math.abs(a), Math.abs(z)) <= h) continue;
          const t = a / (a - z);
          if (
            b.position.every(
              (v, j) =>
                Math.abs(prev.position[j] + (v - prev.position[j]) * t - wall.position[j]) <
                wall.halfExtents[j],
            )
          )
            throw Error('Possible tunneling through ' + wall.id);
        }
      }
    }
    return r;
  } catch (error) {
    world.restore(saved);
    throw error;
  }
}
