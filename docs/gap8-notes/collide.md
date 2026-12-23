# Gap 8: collisions and interaction

Files: `app/src/main/assets/js/vfx-collide.mjs`, `tests/gap8-collide.test.mjs`, `tests/gap8-collide-interact.test.mjs`.
Command: `node --test tests/gap8-collide*.test.mjs`. First run, before the module existed: 0 pass, 2 fail (`ERR_MODULE_NOT_FOUND`).
Now: 43 pass, 0 fail. Node only; no browser, phone, GPU or Roblox check was run.

## G8.14 collisions: VERIFIED in Node, UNVERIFIED on a device and with the real `vfx-sim.mjs`
`createColliders(defs)` validates the list (at most 32, unique ids, unknown fields rejected) and returns `collide(pool, def, dt, emit)`.

| type | fields (defaults) |
|---|---|
| all | `id`, `type`, optional `name`, `enabled` (true) |
| `plane` | `position` [0,0,0], `normal` [0,1,0]; solid behind the plane, infinite |
| `sphere` | `position`, `radius` (1); solid |
| `box` | `position`, `extent` half sizes ([.5,.5,.5]), `rotation` XYZ Euler radians in three.js order; solid |
| `mesh` | `points`, flat triangle list x,y,z in world space; two-sided shell, counter-clockwise is the front. 33 333 triangles over all meshes |

`meshCollider(id, positions, index, matrixElements)` turns scene geometry into a `mesh` def. `normalizeCollider(def)` validates one def.

- The particle's sphere (`collision.radius`) is swept from `pool.previous` to `pool.position`. Up to four contacts a step; motion left after that is dropped.
- Triangles sit in a median-split bounding volume hierarchy. Test: 20 000 triangles, under 60 triangle tests per particle.
- `bounce` uses restitution and Coulomb friction (tangential change is at most friction x normal change). `stick` holds position with no hidden
  state, so snapshots and seek stay exact. `kill` emits, then calls `pool.kill`.
- Resting or sliding contact emits no repeated events. Impacts under 0.5 m/s settle.

What the simulation must do: set `previous` to the start-of-step position (and to the spawn position at birth), and keep pool positions in
collider space. `emit` runs before a kill, so `index` is valid only inside the callback.

Missing: moving colliders (rebuild with `createColliders`, contact velocity is not transferred), per-collider response overrides,
transforming colliders into `space: 'local'` emitters. Boxes grow with square corners, so a large particle meets a box corner slightly early.
A gap narrower than the particle's diameter is not a supported passage.

## G8.15 interaction: VERIFIED in Node, UNVERIFIED on a device
`interact(pool, def, dt)` uses a hashed grid with cells of `interaction.radius`, sorted into reused arrays. It changes velocity only. Acceleration is the mean over
the neighbours found: `(1 - q) * separation` away and `4q(1 - q) * attraction` towards, q = distance / radius.
Each particle stops at `interaction.neighbours` neighbours or `MAX_CHECKS` (256) candidates. 25 000 particles on one spot stay within 33 checks each.
In very dense cells the candidates are a repeatable sample, so the result there is approximate. It works within one emitter only.

Timing on the build machine (not a phone), 25 000 particles: interaction about 22 to 42 ms, collision with 20 000 triangles about 9 to 38 ms. Use lower counts on phones.

## Reuse decision
`sculpt-spatial.mjs` was not reused: it keys cells by string and stores Sets, too slow to rebuild each step. `three-mesh-bvh` is not used because this module must run
without three.js. Swept sphere/triangle tests, the hierarchy and the counting-sort grid are standard published techniques, independently implemented; no third-party code copied.
