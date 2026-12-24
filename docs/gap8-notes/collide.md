# Gap 8: collisions and interaction

Files: `app/src/main/assets/js/vfx-collide.mjs`, `tests/gap8-collide*.test.mjs` (4 files).
Command: `node --test tests/gap8-collide*.test.mjs`: 65 pass, 0 fail. All `gap8-*.test.mjs`: 292 pass, 0 fail.
Checked in Node and, for timing and the scene builder, in headless Chromium. No phone. The phase text of the master prompt was not
available in this worktree, so the gates below are the gaps listed in `docs/gap8.md` and round 1.

## G8.14 collisions: module gaps closed; IN PROGRESS until wired and run on a phone
`createColliders(defs)` returns `{collide(pool, def, dt, emit, time), setTransform(id, position, rotation, over)}`.

| type | fields (defaults) |
|---|---|
| all | `id`, `type`, optional `name`, `enabled` (true), `response`, `restitution`, `friction` (replace the emitter's setting), `motion` |
| `plane` | `position` [0,0,0], `normal` [0,1,0]; solid behind the plane, infinite |
| `sphere` | `position`, `radius` (1); solid |
| `box` | `position`, `extent` half sizes ([.5,.5,.5]), `rotation` XYZ Euler radians in three.js order; solid |
| `mesh` | `points`, flat triangle list in world space; two-sided shell, counter-clockwise is the front. 33 333 triangles over all meshes |

- Moving, authored: `motion: {keys: [[t, x, y, z, rx, ry, rz], ...], loop}`, 2 to 64 absolute poses in effect time. A function of time, so seek is
  exact (tested with the real simulation). A loop whose last pose differs from the first jumps without pushing.
- Moving, from outside: `setTransform(id, position, rotation, over)`, for a bone or scene object. Call it once per frame with `over` = frame time;
  `over` 0 places it without pushing. Not replayed by seek, like emitter transforms. For a mesh or plane the pose applies to its points or normal.
- Each particle is swept in the moving collider's own frame, so neither passes through the other; surface velocity goes into bounce, friction and
  stick (stuck particles ride along). Tested: slabs at 3600 m/s, a tumbling closed box, a platform closing on a floor.
- Local-space emitters: `vfx-sim.mjs` keeps every pool in world space, so world colliders are already right for them (tested with the real
  simulation). One hole is left, see wiring 3.
- `sceneCollider(object3D, {id, maxTriangles = 20000, skip})` builds one mesh collider from all visible meshes: nested and mirrored transforms,
  skinning, morphs, instances. Above the limit it merges nearby vertices (120 000 to under 5 000 triangles in the test, within 5% of the radius).
  Tested with the real three.js. It is a snapshot: rebuild it after an edit. A skinned mesh that keeps animating needs primitive colliders
  moved by `setTransform`.
- Up to four contacts a step, motion left after that is dropped. Impacts under 0.5 m/s settle without repeated events. `stick` has no hidden state.

Limits: boxes grow with square corners; a gap narrower than the particle is not a passage; a collider should turn less than about half a radian per step.

## G8.15 interaction: module gaps closed; IN PROGRESS until wired and run on a phone
`interact(pool, def, dt, others = [])`: hashed grid, velocity only, mean of `(1 - q) * separation` away and `4q(1 - q) * attraction` towards.
- Cross-emitter: `others` are pools whose particles also count as neighbours; they are only read. One-way or mutual. Same caps: `neighbours`
  (at most 32) and `MAX_CHECKS` (256) per particle.
- Above `FULL_RATE` (8000 particles in one emitter) particles take turns: each is updated every 2nd to 4th step with a proportionally larger push. The turn comes
  from age and id, so seek stays exact. Visible effect: slightly coarser jostling in very large crowds.

## Performance
CPU time per step, 25 000 particles, old and new code on the same shared 4-core machine at load 35 to 40 (Node, not a phone). Ratios are more
reliable than milliseconds.

| case | before | after |
|---|---|---|
| interaction, 8 neighbours, sparse to dense | 9 to 50 ms | 4 to 11 ms |
| interaction, 32 neighbours, worst density | 138 ms | 23 ms |
| 8 spheres and boxes, bounce / stick | 29 / 59 ms | 7 / 11 ms |
| 20 000-triangle mesh, everything resting on it, bounce / stick | 48 to 67 / 38 to 40 ms | 29 to 32 / 19 to 27 ms |

Headless Chromium, whole simulation step at 25 000: interaction median 9 ms (p95 16); a 17 030-triangle mesh median 27 ms (p95 56), over a 60 fps frame.
Proposed budget (unproven on a phone): interaction up to 25 000 and primitives up to 25 000 on the desktop; mesh colliders up to 10 000 colliding
particles (median 17 ms on the loaded machine) and 20 000 triangles. On a phone start at 5 000 colliding or interacting particles and 5 000
triangles, then measure. Rerun on a quiet machine: the script pattern is in `tests/gap8-sim-bench.test.mjs` with `collide` and `interact` passed in.

## Wiring needed
1. `vfx-sim.mjs`, `advance`: pass the start-of-step time: `collide(pool, def, dt, e.collided, time)`. Without it authored motion stands still.
2. `vfx-contract.mjs`: `interaction.with`: up to 4 other emitter ids, checked like `links`. `vfx-sim.mjs`, `tickOnce`: before any `advance`, run
   `interact(e.pool, e.def, FIXED_STEP, pools of e.def.interaction.with)` for every active emitter, and remove the call from `advance`.
3. `vfx-sim.mjs`, `relocate`: a moved local emitter shifts `position` and `previous` together, so its particles can be carried through a thin
   mesh. Fix: leave `previous` unshifted, mark the emitter as carried, and skip the `previous = position` copy in the next `advance`.
4. `vfx-runtime.mjs`: `createColliders([...asset.colliders, scene].filter(Boolean))` with `scene = sceneCollider(modelRoot, {skip})` from the host (never
   the particle draw root), rebuilt when the model changes, not saved in the asset. Keep the returned object to call `setTransform`.
5. `vfx-gpu.mjs` already sends collision and interaction to the CPU; nothing to change. Editor: fields for `response`, `restitution`, `friction`, `motion`, `with`.

Phone gate (BLOCKED here): with 1, 2 and 4 wired, play "Rain with splashes" and "Debris explosion" over a sculpted model, move a collider, and
read the frame time at 5 000 particles.

## Reuse decision
`sculpt-spatial.mjs` was not reused: it keys cells by string and stores Sets, too slow to rebuild each step. `three-mesh-bvh` is not used because this module must run
without three.js. Swept sphere/triangle tests, the hierarchy and the counting-sort grid are standard published techniques, independently implemented; no third-party code copied.

## Follow-up at 5add26e (Gap 8 collision audit)
- Phase 14: local-emitter and whole-effect moves now retain the first pre-move
  particle positions as swept collision origins, rather than teleporting both
  current and previous coordinates through a thin collider. A newly spawned
  particle keeps its own origin. Repeated transform edits, collision kill and
  reset are covered. This closes the specific local-emitter movement gap; the
  physical-device visual/performance gate remains unverified.
- Phase 15: precomputed per-triangle AABBs narrow the cached BVH candidate list
  for each actual rebound sweep while preserving the conservative gathered cube.
  On the 20,000-triangle flat grid with 25,000 resting particles, deterministic
  triangle checks fell from 245,976 to 225,804 (8.2% fewer), with identical
  Float32 positions and velocities after 25 alternating paired steps.
  Loaded shared Node 24.24.0 machine median 325 -> 310 ms, p95 1,424 -> 1,381 ms
  (concurrent agents/tests; timing is noisy, not a device benchmark). This
  does **not** meet a 60 fps or 30 fps frame budget. Phase 15 remains BLOCKED
  for sustained physical-device performance and dense-mesh scalability.
- Red: `node --test --test-name-pattern='moving a local emitter sweeps' tests/gap8-collide-moving.test.mjs`
  failed because carry position was -1 instead of >=.049; green after fix.
- Red: `node --test --test-name-pattern='static mesh contact pruning' tests/gap8-collide-moving.test.mjs`
  rejected the original 245,976 checks; green with the 235,000 bound and unchanged resting positions.
- Reuse: existing Sculta BVH and fixed timestep pools, internal AABB pruning;
  independent implementation, no external source copied or new dependencies.
- Green combined regression: `node --test tests/gap8-collide*.test.mjs tests/gap8-sim*.test.mjs`:
  122 passed, 0 failed, 0 skipped, Node 24.24.0 with coordinator-prepared Three.js.

## Second swarm: zero-displacement static sweep

A further sweep is unnecessary if remaining particle displacement is exactly zero and no moving colliders exist. The unchanged moving-collider logic still sweeps relative motion. On 25k resting particles/20k triangles, 20 alternating runs (4 warmups) candidate checks 225,804→112,902, positions and velocities byte-identical. Median desktop 99.7→82.9 ms, noisy p95 154.6→235.8 ms; not a device FPS claim. Regression bound <120,000 fails previously; all 122 collision/simulation checks pass. G8.15 remains open.

Third swarm: isolated exactly coincident burst fast path skips the spatial table and evaluates one separation direction per scheduled particle. Repeated additions preserve floating-point rounding, candidate counts and Float32 velocities. 25k/32-neighbour deterministic regression 200,000 cosine evaluations before, 6,250 after; 123/123 collision/simulation tests passed. Agent's paired desktop benchmark 43.9→3.3 ms median, 54.7→8.5 ms p95; general/multi-emitter path unchanged. Real device and non-coincident dense mesh performance remain open.
