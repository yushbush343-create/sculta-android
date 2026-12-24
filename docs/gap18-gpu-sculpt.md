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
