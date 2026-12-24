# Gap 15-05 — indexed Alembic mesh-sample streaming playback

Continuation of the earlier bounded fixed-topology editable morph bridge. New trusted desktop converter `scripts/gap15-alembic-stream.py` evaluates Alembic polygon meshes and transforms per integer frame; each frame is a regular self-contained static GLB with original ABC SHA256/name and stable source ID. Unlike morph conversion, topology/UV/material-assignment changes between samples are retained in independent geometry. `SCACHE1\0` container consists of 12-byte header, bounded strict JSON index of exact contiguous frame payload offsets/lengths and SHA256, then raw GLB byte ranges. The converter writes one evaluated frame at a time to a temporary file, appends to disk stream, publishes only the validated archive via exclusive link, no overwrite, no copied Blender code. Bounds: ≤600 frames at 1–120 fps, ≤25 MiB archive, ≤8 MiB each GLB, ≤128KiB index, source ABC ≤1GiB. Unsupported non-mesh cache objects fail closed; transforms are baked, topology can change.

Actual app `Alembic cache playback` isolated panel opens `.scultacache` through Android file import or browser File, presents a real Three.js preview, play/pause/seek, exports selected frame GLB, disposes the previous frame on replacement and GPU resources on close; active editable project remains untouched. Index reads only header and JSON; selected frames are read as bounded Blob slices with SHA256 and existing strict GLB validator before decoder; no external URLs. Frame budgets cap geometry/nodes/decoded/texture data. UI serializes seeks so at most displayed frame plus one candidate are decoding; staleness and native pause prevent late publication. The package itself is still fully read/Base64-transferred by existing Android bridge (≤25 MiB), not native file-range reads. Browser File selection uses on-demand slices. If frame decode is slower than the requested frame interval, playback slows; no phone FPS or real-time claim.

A displayed frame is read-only in the player, but the exported GLB is ordinary editable static geometry. For fixed topology and editable animated morph workflow use existing `gap15-alembic-bridge.py`. Samples are held between frame times rather than interpolating incompatible topology. ABC remains source; no native Alembic decoder, general particles/volumes/curves, authored modifier/constraint simulation or arbitrary material node reconstruction. Physical Android and Studio unverified.

## Verification

TDD 4 new Node contracts plus existing parser suite 25/25: index-only read counters, selected-slice exact byte read, overlap/trailing/forged/SHA/URI/refusal gates, stale candidate disposed and prior frame release. Native Java file policy five tests (JUnit4.13.2) passed, including uppercase extension and normal bounded read limit; raw ABC and spoofed suffix rejected. Real official Blender 4.3.2 (`32f5fdce0a0a`, archive SHA256 `4da1c956673c0485e63054e563ee69198cc8f80d8157dd7592dffc8a6a5592e6`) converter and independent import against original fixtures:

- Fixed: 13,769-byte archive, 5 frames, 32 triangles each, max symmetric world-space nearest-point error 1.68587e-7 m.
- Changing: 24,865-byte archive, 5 frames, triangle counts 32→128→128→128→128; source vertices 25→81, exported UV corners yield 25→108 imported vertices; max symmetric world-space point error 1.33280e-7 m. Native parser validates all five.
- Explicit trust, >600-frame range and overwrite rejected, existing file preserved.

```
node --test tests/gap15-stream-cache.test.mjs tests/gap15-interchange.test.mjs
BLENDER=/path/to/official/blender CHROMIUM=/path/to/chromium bash tests/gap15-alembic-stream-check.sh /tmp/new-abc-stream-qa
```

Actual mobile-sized Chromium touch editor fixture passed (390×844): opened changing cache through native import callback, previewed 32-triangle first frame and 128-triangle fifth frame with real rendered canvas, saved displayed frame as byte-identical 5,484-byte GLB, played, paused via native pause event and closed, editor script and visible scene items exactly unchanged. Zero page errors. Screenshots generated from actual canvas. Supported mesh-cache playback acceptance is software verified, not raw native ABC streaming or universal cache fidelity.
