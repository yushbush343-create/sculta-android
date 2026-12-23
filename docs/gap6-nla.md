# Gap 6 · Nonlinear editing (G6.07–G6.12)

Panel "Nonlinear timeline" in the Animate workspace, under the dope sheet. Modules: `nla-core.mjs` (document, evaluation, bake, editing, history), `curve-core.mjs` (multi-key, reduction, continuity), `anim-asset.mjs` (versioned assets and presets), `nla-editor.mjs`, `nla-keys.mjs`, `nla-library.mjs`, `nla.css`. No new dependency, no third-party asset or data.

## How it behaves

* Strips reference imported clips by index and name; sources are never written by the timeline. "Play on timeline" bakes `Sequence: <name> (timeline)` at the document frame rate plus exact source keys; later edits rebake it in place. It plays and exports like any clip. `nlaDraft` is saved in the project and checkpoints.
* Layers apply top row first; later rows play over earlier ones. Additive strips add the change from their first trimmed frame. Masks are scene labels, so they survive reload. Trim and split are windows over the remapped strip; split is refused inside a fade. Crossfade fades the later strip in while the earlier stays at full strength.
* Sync groups share the first member's cycle length. There are no foot-phase markers.
* Timeline undo/redo joins the main Undo button's ordering (32 steps). Multi-key edits and library inserts share it.
* Events fire (status line and `sculta-animation-event`) only while the panel is open and the timeline clip is playing.
* Library: IndexedDB `sculta-animation-library`, JSON export/import `sculta-animation-assets` v1. Targets match by bone or object label; ambiguous labels are skipped and reported. Import skips existing names.
* Limits: 600 s, 32 layers, 128 strips, 300,000 samples × channels, 12 MiB of clip data, 200 kB document.

## Evidence and limits

Tolerances set before implementation: values 1e-4 scene units, rotation 1e-3 rad, undo and determinism exact, reduction error at most the requested value. `node --test tests/gap6-nla.test.mjs` covers remapping, events, editing, layering, sync, bake fidelity, a 600 s bake, 500 repeated edits, project round trip, multi-key tools and assets. `python tests/gap6-nla-touch.py` runs the panel at 390×844 in Chromium (some drags use a mouse pointer): drag and trim, split, layers, mask, events, scrub determinism, key tools, library save/use/import/export, undo, project reopen, GLB export and checkpoint recovery.

Open: no Android device, emulator, Blender check of the baked timeline, or frame-time measurement. Crossfade, curve text and Bézier pad dragging are not exercised in the browser test. Timing ease handles edit the first curve segment only; other points are typed as `time:progress`, and retyping drops eases. Cubic-spline tracks allow time shifts here (tangents stay in the dope sheet, numeric only). Renaming the timeline leaves the old baked clip behind. Native keyframes are not strip sources: save them as a clip first. Graph bakes appear as source clips; that route has no test of its own. `animation-document.mjs` is not used.

## Round 2

Where this section differs from the text above (ease handles, foot-phase markers, events, cubic tangents, browser coverage), this section is current.

* **G6.08:** a segment picker chooses which part of the timing curve the handle pad edits. Retyping the points keeps each ease with the point at the same time, or at the same position when only times changed. A new point has no ease.
* **G6.09:** "Multi-key editing" shows draggable incoming and outgoing tangent handles for the first selected imported cubic-spline track, at the first key at or after "From", for the chosen component. One undo step; export stays `CUBICSPLINE`. Cubic key values are still not offset here.
* **G6.10:** strips have "Foot plants" (source seconds, left then right), typed or filled by "Detect foot plants" (`nla-feet.mjs`: bones named foot or ankle with left/right, contact = lowest 10% of each foot's lift). In a sync group, a strip with the same number of plants as the leader is warped so the same foot lands at the same time. Otherwise only the cycle length is shared, and the panel says so. The warp wraps inside the cycle, so it assumes looping clips.
* The multi-select box never worked (the picker looked for a missing attribute), so "Crossfade selected" could not be reached. Fixed.
* **G6.12:** events now fire during timeline playback with the panel closed, and a looped lap finishes before the next starts. A graph bake is an ordinary source clip; if the graph is rebaked, the timeline picks it up at its next edit or "Play on timeline".

Tolerances set before implementation: foot plants within 0.05 of a cycle; dragged handle values within 0.03; graph clip and timeline root travel within 1e-4.

Evidence (Chromium with swiftshader at 390×844; handle drags are CDP touch events, strip drags are mouse):

* `node --test tests/gap6-nla.test.mjs tests/gap6-nla-feet.test.mjs`: retyped eases; warp and event mapping; the generated Hound's own Walk and Run, where the unsynced Run lands its right foot more than 0.2 cycle away from Walk and the synced one is within 0.05.
* `python3 tests/gap6-nla-touch.py`: now also drags the timing pad on two segments and retypes the points.
* `python3 tests/gap6-nla-curves-touch.py`: Bézier handles on native keys; cubic tangents, undo, redo and the exported GLB bytes.
* `python3 tests/gap6-nla-sync-touch.py`: foot plants on Walk and Run, equal cycle length, crossfade length and a changed pose.
* `python3 tests/gap6-nla-graph-touch.py`: graph-baked clip as timeline source; strip and marker events with the panel closed.

Still open: no Android device or emulator, no Blender check of the baked timeline, no frame-time measurement. Foot sync was tried on the generated Hound's Walk and Run only; skating of the planted feet was not measured. Feet are aligned by landing time, not stance length.

