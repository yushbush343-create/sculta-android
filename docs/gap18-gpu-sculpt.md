# Gap 18 continuation — GPU sculpt dab and boundary work

## Wave 1: live native sculpt history

A new opt-in Performance panel action runs one local-coordinate round Draw or
Crease dab with smooth or linear falloff, strength, pressure, and protection
mask. It uses a dedicated WebGL2 transform-feedback kernel through the
existing bounded worker pool, validated and restricted to an independent
static indexed mesh of at most 200,000 vertices. CPU fallback uses the
existing `applySculptBrushSample` implementation, not a second approximation.
GPU output is bounded and validated, including exact fully protected and
outside-radius vertices. Unsafe Float32 magnitude/radius combinations
choose CPU. A stale selection, topology, geometry, mask, active edit tools or
cancellation refuses publication. Successful publication refreshes the actual
live geometry and uses one existing undo/redo record with changed vertices
only. Native pause/visibility loss cancel the operation. No original raw
source is detached. General interactive GPU strokes, symmetric and custom
brushes, and full simulation are not yet supported.

Verification:

`node --test tests/gap18-sculpt-gpu.test.mjs tests/gap18-gpu.test.mjs` — 9/9
pass, CPU fallback, malformed requests, protection, private snapshot,
cancellation, stale writes and history rejection covered.

`CHROMIUM=/tmp/chromium python3 tests/gap18-sculpt-gpu-browser.py` PASS on
desktop SwiftShader under concurrent host load. Real native app action
changed 664 vertices using WebGL2. Actual viewport fixture has 10,201
vertices/20,000 triangles, 2,956 changed vertices, 82,768 bytes compact
history, maximum CPU/GPU position error 2.2352e-8, fully masked vertices,
UVs and topology exact. Native undo restores byte-identical prior GLB,
redo restores edited GLB, independent GLTFLoader reimports exact positions,
and canceled edit leaves original positions/history untouched. All four
Draw/Crease smooth/linear kernel variants were executed on WebGL2, maximum
parity error 2.2352e-8. The authored edited GLB was 475,104 bytes.

CPU timings ~42–86 ms; GPU worker ~9,857–19,102 ms including transfer,
shader/context creation under concurrent host load. Editor elapsed ~7,107
ms for large fixture, ~10,781 ms for smaller app control. This software
renderer was substantially slower; the implementation is explicit opt-in,
not a claim of GPU acceleration and not the default pointer stroke route.
No actual Mali/phone, battery/thermal or general GPU simulation performance
claim. Phase 18-02 remains open.

## Wave 2: live film particle integration and measured Jolt boundary work

The existing deterministic film emitter now optionally passes only position,
velocity and live slots to a dedicated persistent WebGL2 transform-feedback
kernel. Authored emission, seeded RNG, expiry, lifetime size/color/alpha,
trail history and smoke remain unchanged. Explicit GPU setting is saved
in the existing effect recipe; old recipes default to CPU. Buffer allocation
is bounded to 2,000 slots per emitter; same-sized inputs use buffer updates
and output buffers are reused, and the film owns/disposes its compute context
on completion/cancellation. Failure or lost context falls back to CPU without
publishing a partial GPU step; CPU remains the default and Jolt retains
authoritative rigid collision/constraint simulation. No implication of full
fluid, cloth, collision or general GPU physics parity.

Actual Chromium fixture (desktop software WebGL): 12/12 GPU steps, no
fallback, 280 live particles, same seeded lifetime/alpha/trail timing,
maximum position/trail error 1.49012e-8. CPU took 30.9ms vs GPU 2,450.6ms
(including repeated readbacks); no acceleration claim. Real editor film
export used GPU Dust and ordinary Jolt floor/box collision over three
frames at 12fps, reported 8 GPU steps, 0 CPU fallback. RIFF AVI output
verified, no page errors; no external soundtrack added. The existing film
editor uses the same simulation/edit code as before except new opt-in backend.

Actual film worker previously requested all body transforms (including
unused static floor) only to retain Body pose. Added targeted single-body
Jolt read, updating the live worker. Same two-body floor/box test replayed
240 steps twice with exact JSON pose equality. Getter invocations counted
from the actual implementation: 4,320→2,160 (50% fewer transform-getter
calls; 480→240 body reads). Read-only wall time 1.8→10.9ms in one concurrent
host run; not a speed claim. Scene export reported 27 getter calls for
three sampled poses. Existing full Jolt solver and tests unchanged.
Boundary result is a measurable eliminated call/copy path, not comprehensive
native profiling.

Commands: `CHROMIUM=/tmp/chromium python3 tests/gap18-particle-gpu-browser.py`
and `node --test tests/gap18-particle-gpu.test.mjs tests/particles.test.mjs
tests/effects.test.mjs tests/gap18-physics-boundary.test.mjs tests/physics.test.mjs
tests/gap18-sculpt-gpu.test.mjs tests/gap18-gpu.test.mjs`; 36/36 tests passed.
Both 18-02 and 18-07 remain partial: actual GPU geometry/sculpt/particle
kernels and targeted boundary improvement are verified, but broad compute
kernels, actual Mali profiling and comprehensive boundary profile remain open.

## Wave 3: measured standard remesh JS/WASM binary boundary

The existing Standard remesh worker automatically uses an indexed, position-only
GLB input when the normalized coordinates are exactly representable Float32;
otherwise retains text OBJ with Float64 normalization. This avoids changing
precision on arbitrary extents, very small meshes or offset geometry. The
engine GLB import maps Y-up to native Z-up, so binary encoding pre-rotates
the inverse to match the old local XYZ semantics. Asymmetric box fixtures
caught and corrected an initial Y/Z swap. The regular engine-bound checks,
volume preservation, mask/face-region projection, output OBJ decode and
cancelable worker transfer remain unchanged; auto retries the original
transport only if the binary source load fails before validation.
The actual editor preview reports the input format/bytes and measured
WASM source/remesh timings.

`node scripts/profile-gap18-remesh-boundary.mjs` measured an 825-vertex,
1,472-triangle sphere at density 16 using the exact pinned engine, five warmed
alternate-path trials. Both outputs gave exactly identical positions and
indices, 2,496 triangles and 61,187B OBJ output. Input payload reduced
67,100→19,264 bytes (71.29% smaller). Median source eval 31.04→31.85ms,
remesh eval 51.98→60.36ms, full elapsed 124.15→117.51ms (desktop concurrent
host noise; no speed guarantee). Input encode 5.32→5.58ms, insertion
0.058→0.053ms and output export/decode 21.40→25.33ms. The 71% measured
boundary payload reduction is the principal improvement.

`node --test tests/gap18-remesh-boundary.test.mjs tests/remesh.test.mjs
tests/remesh-worker-transfer.test.mjs`: 12/12 passed. Exact binary vs
legacy sphere vertices/indices/mask/regions, asymmetric box XYZ ranges,
deliberate non-dyadic OBJ fallback and legacy millimeter/invalid/volume/
undo/transfer tests passed. Explicit GLB on arbitrary normalized torus
showed 1.30e-6m geometric difference; auto deliberately retains OBJ
where normalization would round. Comprehensive native memory/API
profiling and hardware behavior remain outside this evidence.

## Wave 4: context loss, corrupted output, actual worker message path

`CHROMIUM=/tmp/chromium python3 tests/gap18-gpu-context-loss.py` ran an
actual WebGL offscreen particle context, performed three GPU integration
steps, explicitly lost the context using WEBGL_lose_context, and then
performed five CPU fallback steps. All 113 particles retained their identity,
lifetime and trail lengths; max observed coordinate error 1.49e-8, no page
errors. Dispose was called twice safely. A newly reproduced malformed
integrator returning finite but impossible positions/velocities is now
rejected before commit; private inputs and dormant-slot equality protect
CPU fallback. New RED/GREEN and existing particle regressions passed 13/13.

Actual Standard remesh worker message test uses pinned real WASM (file fetch
adapter only) and structured transfer, validates direct reference output
for both binary and OBJ route, exact unchanged snapshot return and render
normals/indices transfer. All 13 focused remesh/worker tests passed.
Initial full-editor remesh browser test selected the wrong workspace
(Modeling hides sculpt button), corrected to Sculpt; subsequent browser
launch stalled >89 seconds under shared-host load and was canceled to
release lane. The worker test gives actual runtime transfer evidence but
does not claim the complete editor touch dialog rerun passed.

### Actual editor Standard remesh verification

`CHROMIUM=/tmp/chromium python tests/gap18-remesh-boundary-browser.py` passed
on 390×844 Chromium touch input and pinned WASM. A closed indexed GLB board
with exactly dyadic local coordinates used binary input (displayed 1 KiB),
previewed 450 vertices / 896 triangles and 0.00% volume change. Applied native
history, exported real GLB through MCP, and restored identical exported bytes
on undo and redo. Changing the extent to 3 selected the precision-preserving
legacy OBJ input (displayed 37 KiB); same output counts and volume delta.
Cancelling left the source intact. No page errors. This comparison is transport
eligibility and real workflow evidence, not a claim of relative mobile speed;
the two fixture dimensions differ. The earlier engine-generated box correctly
selected OBJ because its dense authored geometry was not exactly normalized.
