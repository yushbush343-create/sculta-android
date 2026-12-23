# Gap 8 GPU backend

| Phase | Status |
| --- | --- |
| G8.08 capability probes, selection, fallback, context loss | COMPLETE once the lead applies the wiring below. Probes, selection, fallback and a forced context loss passed in Chromium WebGL2, also in the app itself with that wiring |
| G8.09 parallel spawn, update and expiry | IN PROGRESS. Validated against the CPU in Chromium WebGL2. The benchmark on a real GPU is BLOCKED: this machine only has software GL |

Files: `vfx-gpu.mjs`, `vfx-gpu-sim.mjs`, `tests/gap8-gpu.test.mjs`, `tests/gap8-gpu-driver.test.mjs`, `tests/gap8-gpu-cases.mjs`, `tests/gap8-gpu-fake-gl.mjs`, `tests/gap8-gpu-replay.py`, `tests/gap8-gpu-browser.mjs`.

## Wiring (lead, `vfx-runtime.mjs`)
```js
import { simulationFactory } from './vfx-gpu.mjs';
// in createRuntime:
const player = createTimelinePlayer(asset, { createSimulation: simulationFactory({ gl: renderer.getContext(), createSimulation }), simOptions: simOptions(asset) });
```
`runtime.stats()` then also has `kind` and `reason`, which the panel can show. Keep `effectBounds` on the CPU.
The browser check and the app run used exactly this change; `preferred: 'gpu'` forces the GPU, `'cpu'` the CPU.

## When auto takes the CPU
1. An unsupported feature: graph, collision, interaction, linked emitters, vector field, triangle shape, animated birth colour.
2. Fewer than 4096 particles in total (no trial is run).
3. No usable WebGL2, a failed probe, or a software renderer.
4. Otherwise a short trial on this device: both sides run the effect with every emitter full, **including the pool read that the renderer needs**.
   The GPU is taken only if it is faster. The trial is kept per GL context and kind of effect; it costs 7 CPU ticks and 7 GPU ticks once.

**Today none of the 20 presets would use the GPU**: 14 need the CPU and the other 6 have at most 334 particles. The GPU helps only large custom effects.
Reading pools back was never faster than the CPU here, but software GL cannot answer that for a phone; the trial answers it on the phone.
The renderer would gain more by drawing from `emitters[i].gpu`, but it then has to do its sorting, bounds and curves in shaders.

## Evidence (2026-12-23)
- `node --test tests/*.test.mjs`: 1612 pass, 0 fail, 0 skipped. This includes 17 driver cases on Mesa llvmpipe.
- `ROOT=$PWD/app/src/main/assets BROWSER=/tmp/br/run.mjs node tests/gap8-gpu-browser.mjs <folder>`: PASS on Chromium, ANGLE on **SwiftShader (software GL)**:
  - 17 cases and three emitters on a full shared budget: same particle ids as the CPU, largest difference 1.3e-5 in any column, no GL error.
  - Real `WEBGL_lose_context`: the CPU takes over in the same task, before the event arrives, with the same particles as an uninterrupted CPU run;
    a backend made while lost says so; after the restore the old one stays on the CPU and a new one uses the GPU again.
  - Preview (campfire, magic aura, a beam, 5000 particles, and the last with a loss and restore): 0 pixels differ between GPU and CPU.
- App at 390x844 with the wiring, campfire: `auto` picks the CPU, forced `gpu` plays, and it keeps playing through a loss and restore. Pictures were looked at.
- Benchmark, median ms per tick, software GL on a shared 4-core machine, so **not a statement about any GPU**:

| Particles | Forces | CPU | GPU with pool read | GPU step alone |
| --- | --- | --- | --- | --- |
| 4096 | gravity, drag | 0.1 | 1.7 | 1.1 |
| 25000 | gravity, drag | 0.4 | 9.1 | 5.9 |
| 4096 | also turbulence, vortex | 0.5 | 2.0 | 1.7 |
| 25000 | also turbulence, vortex | 2.8 | 11.1 | 7.9 |

Found by the browser and fixed: driver sine and cosine were too coarse (turbulence drifted 3e-3), so the shader has its own. Also fixed: a full shared budget
was split between emitters in another order than on the CPU; `origin` was missing, so beams started at the wrong place; animated birth colours were ignored.

## To run on a phone (BLOCKED here)
Open the app in Chrome on the Mali-G52 phone over remote debugging, serve this folder's `gap8-gpu-browser.mjs` steps against it, and record: the capability line, PASS, and the
benchmark table. Then play a 10000 particle turbulence effect with `auto` and note `runtime.stats().kind` and `reason`. That closes G8.09.

## Design
- One transform feedback pass per emitter per 1/60 s tick, at most `maxSubsteps` per frame. 140 bytes per particle slot; no passes while an emitter is empty.
- The CPU keeps emission counts, free slots and the expiry tick, and uploads 20 bytes per slot over the changed slot range. The shader draws the
  spawn values, applies forces, integrates and expires. mulberry32 can be entered at any draw, so particle N gets the CPU's exact random values.
  **If `vfx-sim.mjs` changes its draw order, forces or emission rules, change `vfx-gpu-sim.mjs` too; the driver tests will catch it.**
- Slots are reused instead of compacted: passes cover the highest slot used, never more than `max`.
- Any unsupported emitter moves the whole effect to the CPU.

## Limits
- Read `emitters[i].pool` every frame and `pool.count` before the arrays; reading `count` **waits for the GPU**. Order is slot order. GPU pools are read only.
- `drainEvents()` is always empty on the GPU. Use `preferred: 'cpu'` when something listens for birth or death events.
- After a lost context earlier triggers and movement are not replayed, and an effect that ran over 10 s catches up from an equivalent point in its loop.
- A trigger fired between frames while `init.*` is animated gets the next frame's birth values, one tick later than on the CPU.
- Particles beyond 1e6 m vanish as on the CPU, but still count in `stats().live` until their lifetime ends.

Reuse: independently written from the WebGL2 API; emission and force rules follow this repo's `vfx-sim.mjs`. No third-party code.

## Follow-up: graph-enabled presets

All twenty presets now have an editable primary graph and correctly choose CPU when graph evaluation is required. Native GPU parity fixtures use graph-free copies of the equivalent effects and retain all precision, shared budget and context-loss checks. This does not imply native GPU graph execution. The CPU fallback API now forwards the live material plan, surface, fire and parameter operations.

## Native untextured additive billboard draw (wave follow-up)
- Scope: GPU-backed additive billboards without a material texture. Other draw modes retain the existing CPU-pool renderer, including sorted alpha and trails. Native instancing directly consumes both fixed transform feedback buffers, with the existing age curves evaluated on the vertex shader. No extra GPU copy, CPU readback or per-particle upload. Slots with zero life/size/alpha are clipped. CPU frustum/array compaction is skipped for this path, so submitted slot count may exceed the live count.
- Uses Three r180's GLBufferAttribute and interleaved attribute binding; each fixed ping-pong buffer has a dedicated VAO geometry. External attributes are detached before geometry disposal so the simulation remains the buffer owner. Unbinding ARRAY_BUFFER before transform feedback was essential: without it the browser returned INVALID_OPERATION on later ticks.
- Runtime forwards lazy GPU descriptors from live views, not from cached frames. A lost context still falls back to CPU; materials, sorted blend modes, mesh and trails remain on the exact preexisting path.
- Real software Chromium 25,000 particle comparison (multiple age curve values, wind, rotation/stretch, expiry): six sampled frames mean per-channel differences at most 0.000069 against CPU, both native buffers used, zero simulation readbacks, no GL errors, complete expiry and buffer ownership preserved. Capability probing itself still reads four bytes once; Chrome emits the known READ-usage stall warning there.
- Native preview is opt-in to existing selected GPU backend, not a claim of faster Mali hardware. Existing automatic GPU decision still compares the conservative readback path; it can therefore select CPU where this direct path might improve performance. True hardware timing and faster selection criteria remain open.

- Follow-up: forced GPU/CPU plus persistent Auto/CPU/GPU selector now wired in the actual runtime and settings. Three renderer state is reset before raw probe when changing previews, preventing deleted-program errors. Transparency/transmission restrict zero-copy path; test toggles visibility and falls back only when required. Native context-loss fallback renders after restoration, and the separate volume-runtime recovery test removes stale resource deletion warnings. Auto still benchmarks the conservative readback path.

Native context loss regression: the inactive ping-pong geometry was not in the scene traversal and retained the old GL binding. Release both native geometries during loss, detaching simulation-owned attributes before disposal; ordinary entries keep histories. Exact production 5k case reproduced 1282 before and 0 after, pixel mismatch 0, alive 4291.

## Exact primary opacity graph GPU lowering
The five-node graph used by presets (Particle age01 -> Curve -> Multiply by a declared float parameter -> Set Alpha, update/set) now executes in the native transform feedback shader, preserving alpha in each particle record. Other graph structures, alternate modes, subgraphs and bounds remain CPU. The extra float raises slot storage from 140 to 148 bytes; native untextured billboards read alpha directly, textured/other draw modes read it into the same pool used by CPU rendering. Compile-graph inspector and parameter hooks remain available; changing the validated [0,1] parameter is applied on the next tick, and seeking re-evaluates the current parameter just as on CPU.
Real Chromium SwiftShader parity: max alpha difference 2.98e-8 initially, after parameter change and after backward seek; GL error zero. Compatible presets are candle, campfire, magic-aura, clouds, ground-fog, projectile-trail, but auto selection still considers size and software GL. Collision, linked emission, surface triangles and shock coupling still fall back; no arbitrary GPU graph compilation or hardware performance claim.
