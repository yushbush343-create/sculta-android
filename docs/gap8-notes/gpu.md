# Gap 8 GPU backend

| Phase | Status |
| --- | --- |
| G8.08 capability probes, selection, fallback, context loss | IN PROGRESS: logic tested with a fake GL; no browser or phone run |
| G8.09 parallel spawn, update and expiry | IN PROGRESS: shaders and numbers checked on software OpenGL ES; no WebGL2 browser or Mali run |

Files: `vfx-gpu.mjs`, `vfx-gpu-sim.mjs`, `tests/gap8-gpu.test.mjs`, `tests/gap8-gpu-driver.test.mjs`, `tests/gap8-gpu-fake-gl.mjs`, `tests/gap8-gpu-replay.py`.

## Tests
- First run, before the modules existed: 1 failed, 0 passed (module not found).
- `node --test tests/gap8-gpu*.test.mjs`: 13 fake-GL tests pass. The 17 driver tests skip until `vfx-sim.mjs` is merged.
- With `GAP8_SIM=<sim worktree>/app/src/main/assets/js/vfx-sim.mjs`: 30 pass, 0 fail, 0 skipped.
- Driver tests record the GL calls of the real modules and replay them on an OpenGL ES 3 context (Xvfb, Mesa **llvmpipe, software GL**).
  Every particle is matched by id with the CPU simulation; the largest position difference was about 1.3e-5 m.
  This does not exercise WebGL's own validation. No Chromium was installed on the machine.

## Design
- One transform feedback pass per emitter per 1/60 s tick, at most `maxSubsteps` per frame. 140 bytes per particle slot; no passes while an emitter is empty.
- The CPU keeps emission counts, free slots and the expiry tick, and uploads 20 bytes per slot over the changed slot range. The shader draws the
  spawn values, applies forces, integrates and expires. mulberry32 can be entered at any draw, so particle N gets the CPU's exact random values.
  **If `vfx-sim.mjs` changes its draw order, forces or emission rules, change `vfx-gpu-sim.mjs` too; the driver tests will catch it.**
- GPU: point, sphere, box, cone, flat surface; gravity, drag, wind, noise, turbulence, attract, vortex; bursts, rate, distance, local space, triggers, seek.
- CPU, with the emitter and feature named in `reason`: graphs, collision, interaction, linked emitters, vector fields, triangle shapes. The whole effect moves, also when only one emitter needs it.
- `preferred`: `auto` (default), `gpu`, `cpu`. Auto needs 4096 particles or more and a hardware renderer. 4096 is a guess and needs calibration on a Mali-G52.

## For the renderer and lead
- Read `emitters[i].pool` every frame and `pool.count` before the arrays; reading `count` copies GPU state back and **waits for the GPU**.
  Particle order is slot order, not the CPU's. GPU pools are read only.
- To avoid the wait, draw from `emitters[i].gpu` = `{buffer, layout, slots, live}`; a slot with `life` 0 is empty. It is null on the CPU.
- `drainEvents()` is always empty on the GPU. Use `preferred: 'cpu'` when something listens for birth or death events.
- After a lost context the CPU simulation takes over at the same time and placement. Earlier triggers and movement are not replayed, and an effect
  that ran over 10 s catches up from an equivalent point in its loop. It does not go back to the GPU by itself: create a new backend.
- Particles beyond 1e6 m vanish as on the CPU, but still count in `stats().live` until their lifetime ends.

## Missing
WebGL2 browser run, Mali-G52 timing, a renderer that uses `gpu`, asynchronous readback.

Reuse: independently written from the WebGL2 API; emission and force rules follow this repo's `vfx-sim.mjs`. No third-party code.
