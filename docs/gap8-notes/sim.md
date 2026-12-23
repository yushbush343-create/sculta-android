# Simulation (G8.02, G8.03, G8.11, G8.12, G8.13)

Files: `vfx-sim.mjs`, `vfx-sim-forces.mjs`, `vfx-sim-surface.mjs`, `vfx-sim-fields.mjs`, `tests/gap8-sim*.test.mjs`, `tests/gap8-contract.test.mjs`.
Command: `node --test tests/gap8-sim*.test.mjs tests/gap8-contract.test.mjs`.
Round 2 first failing run: 2 files, 0 pass, 2 fail (`ERR_MODULE_NOT_FOUND` for the surface and fields modules).

| Phase | Status | Evidence, and what remains |
| --- | --- | --- |
| G8.02 data model | IN PROGRESS until `sim-wiring.patch` is applied | Versions, ids, limits, extreme values, and three save/load rounds of all 20 presets pass. Found: `parameters` were not typed (`{type: 'banana'}` and `value: 'junk'` were accepted). The patch fixes it |
| G8.03 core | COMPLETE | Bounded pools, fixed step, seek, reset, cleanup, invalid values; runs in the real app in headless Chromium |
| G8.11 emitters | IN PROGRESS until the patch is applied | Moving meshes: `setSurface` and `createSurfaceReader` pass in Node with real three.js skinning. The patch adds the emitter setting and feeds it |
| G8.12 multiple emitters | COMPLETE | Transforms, delays, linked events, shared budget; presets with several emitters run in the real app |
| G8.13 forces and fields | IN PROGRESS until the patch is applied | All eight forces; five ready-made fields; strength, reach and centre animate from the timeline. The patch adds the panel buttons |

With the patch applied to a copy: all 290 `tests/gap8-*.test.mjs` tests pass, 0 skipped. That copy ran in the real app (headless Chromium, 390x844, software
WebGL2): particles covered a skinned arm and followed its bend, and "Fill with tornado" filled an empty field and moved the particles. No page errors other than
the known `frame-ancestors` notice. The arm was added to the scene by the test script; no imported or generated character was tried.
The phone was not tested; phone speed belongs to G8.28.
Emission order is unchanged: 20 presets, 240 steps each, give byte-identical particles before and after this round. The GPU driver tests pass.

## Wiring for the lead: `docs/gap8-notes/sim-wiring.patch`
`git apply docs/gap8-notes/sim-wiring.patch`, then delete the patch. Base `c3d116e`; it touches the contract, runtime, host, editor layout and fields, `package.json`,
one editor test (adds the mesh shape to the shapes it inspects) and adds `tests/gap8-sim-wiring.test.mjs`. It does this:
- Contract: typed parameters (`type`, `value`, `min`, `max`; the type is taken from the value when absent) and `shape.follow`, a scene mesh name.
- Runtime and host: `createSurfaceFollower(sim, scene)` runs before each step, so the emitter follows that mesh. A missing mesh falls back to `points`.
- Panel: "Follow model part (its name)" on surface and mesh emitters; "Fill with ..." buttons on field forces.
Also needed when the preview uses the GPU backend: `unsupportedFeature` must send emitters with `shape.follow` to the CPU, and the backend must pass on
`setParameter`, `fire` and `setSurface`. Not in the patch, because the GPU agent is editing that file.

## Added in round 2
- `sim.emitters[i].setSurface(points | null, { world })`: replaces the triangles of a surface or mesh emitter. The numbers are copied; at most 30,000 (3,333 triangles).
  Living particles stay where they are. `null` restores the authored triangles.
- `createSurfaceReader(mesh, { triangles = 2000 })` returns `read()`, world triangles after skinning and morphs. A larger mesh is thinned evenly.
  2000 skinned triangles cost 2.3 ms per update in desktop Node (median; not a device).
- `sim.setParameter(id, value)`: changes an exposed graph parameter while playing; a refused value changes nothing.
- `sim.fire(name)`: sends a named event to Receive event nodes on the next tick. A seek does not replay it.
- `createField(pattern, { size, seed, radius, strength, position })`, `FIELD_PATTERNS`: swirl, tornado, fountain, waves, noise.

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
- `seek(t)` (0 to 1200 s) rebuilds the authored effect with current transforms, surfaces and parameters. Manual triggers and past movement are not replayed. Seeking clears events.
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
- Emitter rotation is not interpolated within a step; position is.
- A followed surface is read once per frame, not interpolated between substeps, and particles do not inherit its speed.
- A seek replays with the surface as it is now, not as it was at that moment.
- Seeking forward simulates every tick in one blocking call. Backward seeks use up to 16 snapshots holding at most 200,000 particles together (a single snapshot may always stay).

## Reuse
Contract helpers (`createPool`, `rng`, `vec`, `normalizeAsset`) are reused. `particles-core.mjs` was read for its emission and cone sampling approach
but not extended: it allocates per particle, caps at 5,000 and serves shipped scenes. Value noise, curl noise, trilinear sampling and
exponential damping are standard techniques, implemented independently here. No third-party code copied.
