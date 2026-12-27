# Gap 20 diagnostic batch

Branch `gap20` from `b745dee1`. Use `git log -1 --format=%H -- tests/gap20-reference.json` to identify the reference commit. Codex reviewed the implementation and captured fixtures. Independent human review remains open.

Open **Export checks → Quality dashboard**. Select an editable mesh, pin a baseline, then scan. Red points are temporary and can include warnings. Review the individual findings before editing. The percentage counts tested categories without warnings. Any blocking finding suppresses the percentage. This measures diagnostic results, not artistic quality. The baseline stays in memory.

| Item | Delivered and exercised | Remaining scope |
|---|---|---|
| 01 | Live schema and control inventory with subsystem, candidate source and test files and missing-evidence flags. 257 operations and 1,847 controls. | 1,306 rows lack a literal handler match and 1,198 lack a literal test match. Dynamic registration and per-operation success and denial need review. Neither count proves a broken control. |
| 02 | Selected surface reports coincident vertices, degenerate triangles, winding, inverted vertex normals, nonmanifold edges and bounded transverse crossings. Existing reviewed cleanup inserts a separate copy. MCP inspection receives bounded examples. | No general coplanar intersection solver or automatic shell surgery. The pair search flags exhaustion. |
| 03 | Temporary markers for high valence, slivers, collapsed or stretched regions and pose edge extremes. | No complete joint loop tracing or neutral/bent overlay registration. |
| 04 | Six named joint probes restore bone rotations and report sample number, stretch, contraction and local crossing depth. Missing bone matches are untested. | These are local rotations. Probe numbers are not timeline frames. Depth is the shorter crossed edge segment in local coordinates. Full coordinated poses, clip sampling and body penetration distances remain open. |
| 05 | Four-slot skin correction compares unrestricted nearest and same-side donors, keeps binding indices, honors session and explicit locks and skips incompatible donors. Crossed-arm fixture and history tested. | Requires recognizable bone names and compatible slots. No new bone assignment. Full editor validation with crossed animated arms remains open. |
| 06 | Select an inner mesh after scanning and enter garment vertex IDs. Preview, cancel, stale checks, apply, undo, redo, project recovery and both exports tested. Split seam selections are refused. | Static nearest-face projection assumes outward winding. No continuous layered collision or animated seam guarantee. |
| 07 | UV0 orientation, strict area overlap, stretch, relative density, source map dimensions, tangent and two-texel border warnings. No UV writes. | Chart-to-chart mip distances, all UV layers and separate visualization modes remain open. |
| 08 | Clip key inspection reports target misses, duplicate root channels, sign flips, holds, possible local foot slide and end differences. Quaternion antipodes are equivalent. | Local thresholds cannot establish world-space ground contact, loop intent or deliberate holds. |
| 09 | Rigid panel snapshots before stepping and restores on nonfinite values, extreme state and detected static box crossings. Cache budget guard tested separately. | No universal constraint or streaming-cache watchdog. Rotated and moving obstacle tunneling remains unverified. |
| 10 | GLB and binary FBX reimport with ordered world matrices, joint and morph names, per-corner UV comparison, map metadata and five time samples. | Reordered meshes, animation baking, texture pixels, skin matrices and detailed morph values need deeper comparison. |
| 11 | Adds profile limits, duplicate names, attachment presence and named cage pairing to existing Studio preflight. | No Studio verification, complete attachment semantics or geometric cage fit validation. |
| 12 | Six browser animation callbacks, scan duration, mesh arrays, map estimates, bone matrices and direct history buffers. | Frame interval includes scheduling. Per-pass GPU time, resident bytes, effects and nested shared history are unmeasured. |
| 13 | Local two-revision project checkpoint per displayed name, SHA-256 verification, atomic IndexedDB replacement, corruption fallback and confirmed restore. | Identical names share a slot. No collection of arbitrary external audio, links or caches. Offline clean-install migration recovery unverified. |
| 14 | Existing rendered cleanup review and explicit local repair previews. Cancel, stale and unchanged selection tested on fit. | Unified diff and denial across all AI operations and MCP repair parity remain open. |
| 15 | Pinned scene comparison by traversal order, field changes, raw findings, untested categories and score suppression. | Per-finding confidence estimates, persistent identity comparison and complete diagnostic coverage remain open. |
| 16 | Pinned geometry, lighting, camera implementation, browser, renderer, stills and eight-frame orbits reproduced twice. Both rates checked with ffprobe. | Static synthetic patch and factory flange only. Back-facing views of the one-sided patch can be empty. No claim of animated clothing quality. |

## Reproduction

Use Node 22.24, the prepared WASM and Three.js assets, Chromium 156.0.8078.79 with SwiftShader, Playwright, Pillow 13, FFmpeg 7.1.5 and Blender 4.3.2. Fixture hashes are strict. Review changes before refreshing references.

```sh
CHROMIUM=/usr/bin/chromium node scripts/gap14-mcp-inventory.mjs > /tmp/inventory.json
node scripts/gap20-audit.mjs < /tmp/inventory.json > /tmp/audit.json
node --test tests/gap20.test.mjs
npm run check
python tests/gap20-touch.py /tmp/quality
python tests/gap20-visual.py /tmp/quality
blender -b --factory-startup --python-exit-code 1 -P tests/gap20-blender.py -- /tmp/quality
gradle --offline --no-daemon --max-workers=2 :app:testDebugUnitTest :app:assembleDebug
```

The default 672-triangle flange produced two false crossings at duplicated seam endpoints. A reduced fixture failed before the shared-edge fix. The repeat scan had zero blockers. Scans took 41.6 and 52.5 ms. Mean frame intervals over five intervals were 83.32 and 66.68 ms under concurrent testing. Baseline browser heap samples were 28,189,580 and 26,037,694 bytes. These are whole-page observations on Cloud, not phone or GPU measurements.

The static fit changed one point from −0.04 to +0.001 relative to a unit lining triangle. Blender measured +0.00100000005 after both exports. Two untouched offsets stayed zero within 1e−5. Both scenes had 674 triangles. The 384×384 nine-view sheet changed by 7,477 pixels. Frame differences at 128×128 were 2,895, 2,111, 0, 0, 0, 0, 97 and 2,133 pixels. The left and right halves of each playback show before and after. Eight frames play in one second at 8 fps and four seconds at 2 fps.

## Device checklist

- [ ] On Android, select the factory flange and check marker removal, scrolling and profile switching.
- [ ] Reopen a checkpoint offline. Check failure handling with storage pressure and two projects with distinct names.
- [ ] Verify crossed-arm weights and fitted garments on three body shapes through six coordinated poses in the editor, Blender and Studio.
- [ ] Measure frame time and memory on the Tecno Spark 10 Pro when device testing resumes.

## Build evidence

The full run passed 3,239 checks before adding the final seam fixture. The focused run passed 13/13 including that case. The prepared Rust fork at `00e82449` passed 458 locked release tests across CLI, lang, core, MCP, print and server. Gradle 8.9 reported 25 passing JVM tests. The debug package uses version 0.4.3 code 7, launcher `dev.sculta.mobile.MainActivity`. APK v2 signature and four-byte alignment passed. All 817 source assets matched the packaged bytes. SHA-256 `80aef2c0f26fc1f777a8a3c54354cbb271676aa40971ae54441782de2d609ce2`. No emulator, physical phone or Roblox Studio run.
