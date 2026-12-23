# Simulation (G8.03, G8.11, G8.12, G8.13)

Files: `vfx-sim.mjs`, `vfx-sim-forces.mjs`, `tests/gap8-sim.test.mjs`, `tests/gap8-sim-forces.test.mjs`, `tests/gap8-sim-bench.test.mjs`.
Test command: `node --test tests/gap8-sim*.test.mjs`. Desktop Node 22 only.
First run, before any implementation: 3 files, 0 pass, 3 fail (`ERR_MODULE_NOT_FOUND vfx-sim.mjs`).
Final run: 37 tests, 37 pass, 0 fail.

| Phase | Status | Evidence |
| --- | --- | --- |
| G8.03 pools, fixed step, seek, reset, cleanup | VERIFIED in Node | bounded pool, lifetime, frame-rate independence, seek against straight runs, NaN removal, dispose |
| G8.11 emitters | VERIFIED in Node | all six shapes, bursts, continuous, one-shot, looping, distance |
| G8.12 multiple emitters | VERIFIED in Node | local/world space, effect root, delay, birth/death/collide links, circular links, shared budget |
| G8.13 forces | VERIFIED in Node | all eight types, curl divergence, grid interpolation, force frames |

Browser, WebView, phone and GPU parity: UNVERIFIED.

## Behaviour the other modules rely on
- `createSimulation(asset, {collide, interact, compile, maxSubsteps = 8, budget = 50000})`. Hooks default to nothing; the lead wires the real ones.
  Added to the contract: `setTransform(position, rotation)` on the simulation (effect root), the `budget` option, and `FIXED_STEP`.
- Pools always hold **world** positions. Moving a local emitter moves its particles, so renderers and colliders ignore `space`.
- `pool.size` and `pool.color` hold birth values. The consumer applies `def.over` curves at `age / life`.
- Tick order: linked spawns, emission, interaction, forces, graph update, integration, collision. `pool.previous` is the position before the tick.
- `collide` runs only when `def.collision.enabled`, `interact` only when `def.interaction.enabled`. A collider may call `pool.kill(i)`: the death event still fires.
- Links fire one tick after their event and ignore the target's delay; disabled emitters never spawn.
- `compile(graph, params, {seed})` per emitter. Optional plan members used: `init`, `update`, `spawn(time, dt)`, `events`, `snapshot`, `restore`, `reset`.
  Graph events come out of `drainEvents()` with the emitter id added.
- Undrained events are trimmed; at most 4096 are held. `stats().eventsDropped` counts events refused at that cap.
- `seek(t)` (0 to 1200 s) rebuilds the authored effect with current transforms. Manual triggers and past movement are not replayed. Seeking clears events.
- With `asset.loop`, one-shot emitters replay every `asset.duration`, or later if one of them needs longer. Looping emitters run on their own cycle.
  Without it, looping emitters stop at `asset.duration`.
- Shapes: `surface` launches along triangle normals (with no triangles it is a flat `extent` x/z patch), `mesh` launches along `shape.direction`; both are area weighted and spread by `angle`.
- Forces: gravity with a zero vector means 9.81 down; vortex with a zero vector turns about +Y. Gravity and wind use world axes. Other positions, axes and
  fields follow the effect root, or the emitter when `space` is `local`. Attract, vortex and field do nothing past `radius`.
  A field spans `radius` each way from `position`, x index fastest; empty data does nothing, mismatched dims throw.

## Benchmark: desktop Node, not a device
Median ms per 1/60 s step, 60 steps, one run on a 2.3 GHz Xeon. Simulation only, no rendering, collision or graph.

| Particles | gravity + drag | gravity + drag + turbulence + vortex |
| --- | --- | --- |
| 1000 | 0.06 | 0.38 |
| 5000 | 0.08 | 0.67 |
| 10000 | 0.16 | 2.00 |
| 25000 | 0.67 | 4.46 |

## Missing
- No live parameter change or graph trigger through the simulation: recreate it for now.
- Emitter rotation is not interpolated within a step; position is.
- Mesh emitters take static triangles, not a skinned mesh that moves.
- Seeking forward simulates every tick in one blocking call. Backward seeks use up to 16 snapshots holding at most 200,000 particles together (a single snapshot may always stay).

## Reuse
Contract helpers (`createPool`, `rng`, `vec`, `normalizeAsset`) are reused. `particles-core.mjs` was read for its emission and cone sampling approach
but not extended: it allocates per particle, caps at 5,000 and serves shipped scenes. Value noise, curl noise, trilinear sampling and
exponential damping are standard techniques, implemented independently here. No third-party code copied.
