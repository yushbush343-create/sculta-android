# Gap 6 · graph workstream (G6.03–G6.06)

## Added
- `channel-ownership.mjs`: one writer per channel, following `applyAnimationPose`: imported clip, then facial keys, object keys, rig keys (last wins). A baked `Sequence:` clip owns playback and pauses all authored keys. Bake now says how many.
- `animation-project.mjs`: project object and rig keys to the v1 animation document and back. Legacy v3 and new v5 round-trip exactly. Morph keys are refused: they live in the scene GLB.
- Runtime: loop timing, phase-synced blend spaces, errors that name the failing node.
- Drafts: authored state machine (up to 8 states, 32 transitions, parameter changes), 1D/2D blend space, parameters, channel masks saved as node names, clip references by name and length.
- Editor: sockets, cycle refusal, multi-select drag/group/remove, background pan, error highlight, channel plot, temporary "Play on model" preview.

## Limits
- Playback is still a 30 Hz bake on one global clock. Parameters are fixed per bake except state machine parameter changes, so a blend space cannot be driven over time.
- Phase sync needs clip inputs that loop cleanly. Loop timing does not add root travel between cycles.
- Quaternion blends take the shortest arc each frame; poses near 180 degrees apart can flip.
- Masks use node names (duplicates numbered by traversal order). Drafts saved before this change have no clip reference until opened and edited.
- The editor does not load or save the v1 document itself. It saves projects. Imported-clip channels overridden by keys are computed but not shown.
- No pinch zoom or box selection. Undo graph does not remove baked clips.
- Desktop Chromium with simulated touch only. No phone, emulator, Blender or Studio run.
- No new dependency.

## Evidence
- `node --test tests/graph-gaps.test.mjs` (tolerance 1e-5, set before implementation)
- `python3 tests/gap6-graph-touch.py`
- `python3 tests/gap6-graph-gaps-touch.py`

## Round 2

### G6.06 closed on desktop
- Graph parameters can carry keys (`curves`, "seconds:value" in Graph parameters): linear between keys, held outside. They drive 1D/2D blend spaces and blend/additive weights within one bake. Phase sync integrates the changing cycle length. State machines and transition times refuse a curved parameter.
- Blend and additive rotations keep the arc chosen on the first frame instead of re-picking the shortest one each frame, and output quaternions stay in one hemisphere.
- Limit: inputs that wind a full 360° apart can still jump.
- Evidence: `node --test tests/gap6-graph-time.test.mjs` (1e-5; 1e-4 for integrated phase; 3° per frame for flips, all set before the code; all five failed first), `python3 tests/gap6-graph-round2-touch.py`.

### G6.03 closed on desktop
- "Animation file & channel owners" (`animation-file.mjs`) saves object, rig-bone and active facial clip keys as the v1 document and loads it back. Morph keys round-trip exactly. Loading checks targets, rig parents and rest poses, shape names and the 0–1 face range before changing anything, never writes rest or bind, and offers one Undo load.
- The same panel names imported-clip channels overridden by keys, and keyed channels paused by a baked clip.
- Limits: imported clips are not written to the file. Only the active facial clip is. Shape tracks with different times are merged onto one face timeline. Load replaces all object and rig keys. The document format itself was not changed. File picking on Android is untested.
- Wiring: two lines and an import in `app.mjs`, three rules in `styles.css`, one check entry in `package.json`.
- Evidence: `node --test tests/gap6-animation-file.test.mjs` (1e-5), `python3 tests/gap6-graph-round2-touch.py` (Chromium, simulated touch, includes save, edit, load, undo, project reopen).

## Round 4 (review fixes)

- Camera Undo refuses when the sequence was changed outside the panel (for example `sculta_cinematic_set`).
- Procedural and motion capture bakes release a selected baked clip, so their keys play. The timeline picker then shows "Authored keys (no baked clip)"; that state is saved as a clip index one past the last clip.
- Timeline key-edit undo finds imported clips by object, not index.
- Open: procedural and motion capture bakes are not on the app-wide Undo. Hand keys made while a baked clip is selected still stay paused.
- Evidence: `python3 tests/gap6-review-r4.py`.
