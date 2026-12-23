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
