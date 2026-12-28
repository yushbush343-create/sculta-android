# Gap 20 verification by Codex

## G20.30–31 on claude/gap20-01 at b97aba7

### G20.30 — tiled refinement

Before editing, a region of five 64-cell chunks across failed the 257-sample limit. The first regression also failed on the old generator. Shared terrain regions now allow 513 samples per axis. Set refinement to 2 on the Shared terrain region node to double tile counts and halve spacing without changing world extent. The graph charges the refined sample count before generation. Standalone heightfields retain their original limit.

- With seed 17, five by two 32-cell chunks become 321 × 129 samples and 40 tiles. After two hydraulic and two thermal steps, all 33 matching vertices along a central border have exactly equal positions, normals, colors and UVs. Returning to a tile reproduces it exactly. The minimum input spacing of 0.01 now works at 2×. Larger than 513 samples is rejected.
- Chromium with SwiftShader rendered the node output in a separate Three.js scene using normal shading. Camera x positions −8, 0, 8, −8 gave three distinct frames and a byte-identical return. Generation and four renders including PNG encoding took 3273 ms in one shared CPU run. No visible split in the center view. This is fixed refinement with shared erosion, without camera-driven LOD. Editor viewport navigation and phone frame times were not measured.

### G20.31 — local checkpoint transfer only, still open

Before editing, unpacking 26,214,401 bytes failed and the panel stored whole base64 revisions. The new checkpoint regression initially lacked a chunk implementation. Pack and unpack still cap project packages at 26,214,400 bytes. MainActivity import and export both declare the same ceiling, with additional import policy by type. Native limits were inspected in source only.

Save checkpoint now writes 1 MiB SHA-256-addressed chunks under a per-project Web Lock. A final IndexedDB transaction publishes the manifest and prunes unused chunks. Retrying rechecks chunks and reuses intact data. The previous intact distinct revision is retained. Old checkpoints remain readable before the first chunked save. Web Locks are required. A failed save can leave unpublished chunks until the next successful save.

- Injected storage-full on the second write. Recovery returned the old revision and retry reused one chunk. Corrupting the new tail also recovered the old revision and retry repaired the tail.
- Chromium touch saved and recovered a 30,633-byte editor project. Separately a synthetic package with a GLB header exercised IndexedDB at exactly 25 MiB in 25 distinct chunks, 2563 ms to save and read including verification. Pack and unpack rejected one extra byte. This checks packaging, not GLB validity or scene loading at that size.
- Still needed: native import/export boundary measurements, resumable external transfers and actual disk exhaustion. Serialization still allocates the full package.

### Reproduction

- `node --test tests/*terrain*.test.mjs tests/gap20*.test.mjs` passed 93/93.
- `python tests/gap20-30-31-browser.py /tmp/tiles3031` passed using locally prepared runtime assets.
- `gradle --offline --max-workers=2 --no-daemon :app:testDebugUnitTest :app:assembleDebug` succeeded. Debug APK passed apksigner verify and zipalign -c 4. All four changed JS files matched the packaged copies byte for byte. SHA-256 was 528d6f23e5be1ba4f7b11fb480f6b522d2a0ca27b282a883b1c3f7a173463414.
- No physical device, release build or Rust rebuild. Cargo unavailable.
- `python tests/gap20-touch.py` passed on retry with Chromium 156.0.8078.79, including checkpoint restore. First run failed at the 200-sphere frame comparison (25,435 differing bytes). The unchanged base passed. Retry showed 25,435 differing bytes between two pre-measurement frames and zero across measurement. Cause unresolved. No assertion changed.
- `npm run check` passed 3,300/3,300 with zero skips (518.9 s). The full run began before the final minimum-spacing and corruption assertions. The 93-test focused rerun covered those changes.

### G20.31 follow-up — Android project export bridge

At 25 MiB the old export required one 34,952,536-character Base64 argument and one decode. There was no way to acknowledge a prefix. Added a failing bridge test and JVM receiver tests before implementing transfer. The main project export now sends at most 262,144 bytes per call (349,528 encoded characters). Android accepts only the current SHA-256 identity and expected offset. A single automatic retry resumes from the acknowledged prefix in the same bridge session. Only a complete matching SHA-256 reaches the file picker. Older bridges retain the single-call path.

- `node --test tests/gap20-project-transfer.test.mjs` passed both tests. A lost reply after chunk one of a 600,000-byte project produced the original bytes without duplicating the first chunk. Persistent rejection stopped before the picker.
- `python tests/gap20-30-31-browser.py` passed. Chromium touch used the editor Export button with a simulated bridge that lost one reply. Two starts yielded one verified 30,633-byte Untitled_Project.scultaproject. Unpacking recovered the project name. This was a simulated receiver, not an Android WebView run.
- `gradle --offline --max-workers=2 --no-daemon :app:testDebugUnitTest :app:assembleDebug` passed 28 JVM tests, zero skips. The extracted production stream reader accepted 26,214,400 bytes and refused 26,214,401. The Java receiver resumed at 262,144, delivered all 100 chunks byte-exactly at the limit, rejected oversize requests, stale identities, wrong offsets and hash mismatches. Debug APK SHA-256 0ed0c9e70c16f70fb8c7115dbb6565551faf5f40535dcda2ab1b631ad1b29d25 passed signature, four-byte alignment and comparison of both changed JS assets.
- Still open. The project cap remains 25 MiB. The bridge retains a complete byte array and does not survive process death. Android import still uses one Base64 payload. The final document-provider write cannot resume or guarantee rollback after disk exhaustion. No live provider, physical phone, release or Rust checks in this follow-up.
- `npm run check` passed 3,302/3,302 with zero skips in 437.3 s. The Java import reader extraction during this run was covered by the final Gradle run.

### G20.31 follow-up — chunked Android project imports

Previously the Android file reader sent up to 34,952,536 Base64 characters in one evaluateJavascript call with no retry point. The new JS and JVM regressions failed first on missing receiveProject and ProjectImport. Standard and linked .scultaproject and .scultabundle selections now send a token, byte length and SHA-256 digest. The editor pulls 256 KiB at a time, retries an interrupted offset once and verifies the entire payload before applying it. A new selection invalidates the old token. Cleanup releases only the corresponding selection. Older Base64 callbacks still work.

- `node --test tests/gap20-project-transfer.test.mjs` passed 3/3. On 524,295 bytes the read offsets were 0, 262144, 262144, 524288 after an injected failure. Damaged, oversized and permanently interrupted reads were rejected.
- `gradle --offline --no-daemon --max-workers=2 :app:testDebugUnitTest :app:assembleDebug` passed 29 JVM tests with no skips, including exact tail, invalid offset, replacement and release checks. Debug APK SHA-256 0926896592d4bc168e5cb6e681508c212d06234a6159a01b8c0100491e2561a0 passed apksigner verify, zipalign -c 4 and packaged JS comparison.
- This remains an in-memory transfer within a live session. The 25 MiB ceiling remains. No process restart recovery, Android document-provider rollback, device or release test. Linked and portable bundle routing was updated but not exercised end-to-end on Android.
- `python tests/gap20-30-31-browser.py` passed in Chromium. With a simulated bridge, a bad digest left the edited project name unchanged. A lost first response retried successfully and both token-based and legacy Base64 imports restored the exported project name. Both selections were released.
- Overriding quota on the already-open database did not force a failure. In a fresh context with a 1 MiB origin quota set before opening IndexedDB, attempting a 4 MiB random checkpoint raised QuotaExceededError. The previous manifest and all 30,633 project bytes were unchanged. This checks browser quota enforcement, not a full Android filesystem.
- First regression run caught the legacy direct decode assertion in gap7-project-wiring. Restored the legacy prefix and direct unpack path alongside the verified chunk path. The eight wiring and transfer cases then passed without changing existing assertions.
- Final `npm run check` passed 3,303/3,303 with zero skips in 511.1 s.

### G20.31 — restart and document write follow-up on 06e24c8

Before this change Android only held the current prefix in RAM and opened the selected document for truncation without checking its contents. Regression fixtures initially failed to compile against the old receiver and missing document wrapper. A 120-character name also lost its project extension under the 100-character file limit.

- The bridge now syncs one app-private transfer file in no-backup storage. Each acknowledged record has a SHA-256 digest. An identical request can resume at the last verified byte after recreating the receiver. A changed payload starts fresh. A JVM test interrupted a record after two of three payload bytes, resumed at offset two, appended the tail, recreated the receiver again and verified the exact completed bytes.
- For project and bundle saves, require a readable empty destination before opening for write. On write failure, attempt to truncate back to empty. If cleanup fails, warn that a partial file may remain. In a simulated provider that failed at byte three, the destination returned to zero bytes. A subsequent nonempty destination retained both original bytes when overwrite was refused. Long filenames now preserve both project extensions.
- `gradle --offline --no-daemon --max-workers=2 :app:testDebugUnitTest :app:assembleDebug` passed 31 JVM tests. Debug APK SHA-256 07cc19db057848d16914ccbcb1ce37d789777fd12a195dcf69337127deb9a904 passed apksigner and zipalign. Packaged core.mjs matched source. `node --test tests/core.test.mjs tests/gap20-project-transfer.test.mjs` passed 7/7 after the filename fix.
- Still partial. Verify on-device with a writable and read-only provider, interruption during the picker and a full filesystem. No atomic guarantees for third-party storage, including replacement before the provider returns a URI. A partial prefix can remain privately until transfer completion or replacement. Receiver recovery requires identical bytes, does not reconstruct unsaved edits, and ends before the destination picker. The 25 MiB serialized package cap remains. No Rust rebuild or physical Android test.
- Full npm run check passed 3,303/3,303, zero skips, in 798.7 seconds under concurrent load. It began before the final filename change, covered by the subsequent seven focused tests and APK rebuild.

### G20.31 — checkpoints saved before chunks (found in review by Claude)

After the first chunked save, a checkpoint from an older app version was never read again, even when the chunked one was damaged, and it was never deleted. Recovery now falls back to it, and the save that completes two chunked revisions removes it in the same transaction. Covered in `tests/gap20-30-31.test.mjs` and `tests/gap20-30-31-browser.py`.

## G20.32 and G20.33 — sculpting and retopology (continued by Claude)

### G20.32 Sculpting

- 220 dense adaptive dabs on a 40 by 40 grid made 1,669 topology edits. UV sets 0 and 1 and the color stayed within 1e-7 of their place on the surface, both face sets kept their area, all 492 masked points stayed, and there were no non-manifold edges or flipped UV triangles.
- 149 recorded topology edits undone and redone in full gave byte-identical buffers at every step. `tests/gap20-32-33.test.mjs` keeps a shorter version.
- `sculpt-adaptive-touch.cjs` (plain, RGBA, UV0 and UV1), `sculpt-adaptive-mirror-touch.cjs` and `sculpt-layers-touch.py` pass in Chromium. The two adaptive scripts stopped at the export list, which had moved to the Project page; only the scripts changed.
- Multiresolution was checked by its existing suites, not by a new measurement.

### G20.33 Retopology

- Fixed: voxel quads advertise sources up to 10,000 triangles, but in the shapes tried a 9,600 triangle source was refused at every density with "Sparse triangle visit budget exceeded" while a 3,120 triangle one worked. The visit budget is now 2,000,000. Outline match, front and side: sphere 99.3% and 99.3%, torus 98.3% and 95.5% on Auto. A cage takes 0.2 to 1.1 s here.
- A 24-cell cage of a dense limb with **Fit to surface**, with transferred weights, keeps 97.3% of the source volume bent by 110 degrees and stays within 0.6% of the limb width.
- Limit: Sculta's own body (9,928 triangles) is still refused by voxel quads, because fingers are thinner than the grid. Use **Pair existing triangles** for it.
- Fixed: pairing the body gave no closed edge loop at any main joint. With **Joint loops** on (default for a rest-pose copy of a rigged mesh), pairing cuts one closed loop and a support loop on each side into the surface. On the body it made loops at 22 of 41 joints, including knee, hip, elbow, shoulder, wrist and ankle on both sides, in about 0.6 s. The cage has 9,009 faces, 6,229 of them quads.
- Silhouette and landmarks: every source point is kept and new points lie on source edges. At rest the greatest distance from the source is 0.00 mm and the volume is equal.
- Deformation with transferred weights: with knees or elbows at 110 degrees, hips at 90 or shoulders at 60, volume stays within 0.3% of the source. Loop points sit up to 25 mm (elbow) and 15 mm (knee) from the bent source facets, mostly outward, because the new points round the bend. Sharp folds stay about level: 33 against 29 at the knee, 32 against 32 at the elbow, 26 against 28 at the hip, 20 against 22 at the shoulder.
- Fixed: weights could only go to 4,000 points while a cage may hold 10,000, and a cage with any triangle could not become a mesh. **Add quads with copied rig** and the plain copies now take such cages. Paint and texture copies still need quads only.
- Limits: **Add paired mesh with UVs** needs **Joint loops** off, since new points have no UVs. A joint is skipped when its loop would meet another loop, run around the torso, or pass the 10,000 face limit. On the body that is most finger joints and the root. New faces near a loop can be thin: 1,698 stretched faces against 709.
- Tests: `tests/gap20-33-joint-loops.test.mjs` and `tests/gap20-33-touch.py` (mobile size Chromium: auto-rigged base, rest-pose copy, pairing with loops at 12 joints, copied rig, exported GLB).
- Not checked: Android, a phone, or imported characters.

## G20.43, G20.44 and G20.46 — rendering, geometry nodes and compositing (continued by Claude)

Tests are in `tests/gap20-43-46.test.mjs`. The six that cover fixes fail on the code before them.

### G20.43 Rendering (production path tracer)

References are analytic: in an evenly lit white room, a white surface must return 1.

- Fixed: rough metal lost the light that bounces between microfacets. Full roughness returned 0.32 and half roughness 0.90; now 0.98 and 1.00.
- Fixed: glass ignored its base color. A solid ball now tints light by its color once.
- Fixed: subsurface amount also dimmed the highlight, to about half at amount 1. The highlight is now unchanged.
- Error against a 700 sample reference, raw then denoised: 4 samples 0.067 and 0.063, 16 samples 0.032 and 0.025, 64 samples 0.0246 and 0.0242. The default denoiser helps little on very noisy or already clean pictures.
- Soft and hard shadows were covered by the existing suite only.
- Limits: directional, point and spot lights do not shine through glass. Rough clear glass returns 0.93. No comparison with Blender was made.

### G20.44 Geometry nodes

No fault found. A module, a module inside a module and the saved and reopened graph give the same buffers as the plain graph, sync and async, including random nodes and simulated water. Realized instances equal direct instancing. Editing an exposed input with a warm cache equals a fresh run, and preview equals final for the water graph. Mirrored and unevenly scaled transforms keep outward faces and normals.

### G20.46 Compositing

- Fixed: glow stopped growing at strength 1 on a solid picture, though the control goes to 8.
- Fixed: shrinking a picture skipped source pixels. A one pixel line vanished at quarter size; its light is now kept.
- Fixed: hiding one object during a film renumbered later ones, so an ID mask could jump to another object. Hidden objects now keep their number.
- Linear 0.18, 0.5 and 1 become 118, 188 and 255 in sRGB. Depth, alpha edges and passes are covered by the existing suite.
- Limits: ID masks have hard edges, so a cut-out can keep a thin rim of its background. Adding or deleting objects still renumbers.
- New: clips in the video sequencer can have an ellipse or box mask with feather and invert, drawn by touch or set by numbers. **Track forward** and **Track backward** follow the picture inside it (move, turn and size). A mask is stored in source time and source position, so split, trim, speed and reverse keep it in place, and preview and export use the same code.
- Tracker on made-up 960 x 540 footage, 90 frames, worst error of the center: move, turn and grow 1.2 px; with a moving camera 1.0; with noise 1.0; with light falling by a third 1.1; behind a passing bar 1.3; one full turn 1.1 px and 7 degrees. 25 px a frame is followed, 60 px a frame is not. It stops at a hard cut, and stops as the object leaves the picture, by then up to 8 px off. About 15 ms a frame here, without decoding.
- In the app with an encoded WebM clip: 60 frames tracked both ways from a mask drawn by touch, shown area within 0.8 px and 6% of the object.
- Tracker limits: one flat shape per clip, no freehand outline, no perspective. It needs texture or corners, and 3,600 keys a mask (two minutes at 30 fps). It was not tried on camera footage of real objects.
- Tests: `tests/gap20-46-tracker.test.mjs`, `tests/gap20-46-tracker-browser.mjs`.
- No Android package or phone check.

## G20.48 and G20.49 (2026-12-28)

Tests: `tests/gap20-48-49.test.mjs`, `tests/gap20-48-49-browser.py`. Outside readers: `bpy` 5.1.2 and `usd-core` 25.11.

### G20.48 Import/export

- Fixed: STL held only the first object of a scene. A two object scene wrote 672 of 1,344 triangles. The engine's STL writer still does this; the app now builds STL from the engine's OBJ, which holds every object.
- Fixed: STL, OBJ, 3MF, STEP and SVG showed no notes on units or lost content. The export panel now opens with them when the format is chosen, and says when live edits block the format.
- Fixed: import notes (skipped OBJ materials, unknown GLB extensions) were computed and never shown. OBJ and STL imports also say that numbers are read as millimeters.
- Both desktop bridges now print their notes before writing. The Blender bridge without a target, and the USD `glb` command without a target, report and write nothing.
- GLB, Studio GLB, binary FBX, STL and OBJ reopened in Blender with the right size. 3MF and STEP were checked by reading the file only.
- Bridge runs: Blender to GLB, FBX, STL and USDC; USD inspect, flatten, package and GLB; both Alembic checks pass.
- Not checked: static ASCII FBX (Blender cannot read it), the bridge's FBX file with a light (the reader failed in this Blender module), Android file picker, phone, Roblox Studio.

### G20.49 Collaboration

- Fixed: sending a queued edit moved the base revision past remote edits that were never shown. The next edit to such a field replaced the remote value with no conflict.
- Fixed: a repeated request after a lost reply put the old value over a newer one in the local copy.
- Fixed: discarding the queue, or a scene change during a push, moved the base the same way.
- Pulling over unsent local edits first saves them as the project version "Local edits before pull". History holds 12 versions, so this can push out the oldest.
- Connecting with a scene that differs from the host now says so, and queueing it asks first.
- Two older browser tests could not reach the panel; the tests were repaired. All 14 `gap16` browser tests pass.
- Not checked: two real devices or a real network. The transport is localhost only.
