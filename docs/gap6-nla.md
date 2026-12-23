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
