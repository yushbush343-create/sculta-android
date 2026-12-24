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

Still open (see Round 3 for skating): no Android device or emulator, no Blender check of the baked timeline, no frame-time measurement. Foot sync was tried on the generated Hound's Walk and Run only; skating of the planted feet was not measured. Feet are aligned by landing time, not stance length.


## Round 3 · G6.10 foot skating

Tolerance, set before any sync change: a planted foot drifts less than 1% of the body's longest dimension (the limit `tests/gait.test.mjs` uses). `tests/gap6-nla-skate.test.mjs` bakes Walk with Run layered over it through the timeline and follows the skin of each sole over every stance of the Walk, at whichever ground speed suits the clip best. A first measure that only looked at frames where the foot touched the floor was discarded: blended feet hovered and passed with almost no contact.

Landing-only sync (round 2) skated, so detection now records each leg's touchdown and lift-off (`limbs` on the strip), and in a sync group each leg's bones are retimed on their own so their stance matches the leader's. Body channels still follow the two landing plants. Hands that walk (quadrupeds, spiders) count as feet. Strips saved earlier have no `limbs` and play as before until "Detect foot plants" is run again. Typing plants by hand clears them.

Drift, unsynced → landing sync → stance sync (bold meets 1%):

| Body | Run weight 0.25 | 0.5 | 0.75 | 1 |
|---|---|---|---|---|
| Person | 10.84 → 1.45 → **0.17** | 21.47 → 2.94 → **0.33** | 31.60 → 4.45 → **0.50** | 40.88 → 5.98 → **0.67** |
| Spider | 5.01 → 1.32 → **0.47** | 9.78 → 2.55 → **0.81** | 14.50 → 3.80 → 1.16 | 19.23 → 5.05 → 1.49 |
| Demon | 13.94 → 3.29 → **0.54** | 27.70 → 6.76 → 1.09 | 41.07 → 10.36 → 1.64 | 53.39 → 14.01 → 2.19 |
| Hound | 10.30 → 9.27 → 1.75 | 19.51 → 17.76 → 3.25 | 27.08 → 24.53 → 4.53 | 32.37 → 29.63 → 5.69 |
| Crawler | 9.78 → 8.90 → 2.06 | 19.34 → 17.80 → 4.07 | 28.51 → 26.49 → 6.09 | 37.16 → 34.78 → 8.13 |

The Person pairs the app's walk with one cycle of a procedural run at 3 m/s taken in place; generated people have no ready Run clip. Figures are percentages. Cases over 1% are `todo` tests.

G6.10 stays partial. Why the rest skates (inferred, not isolated by experiment): the follower's hips and spine are timed by landings while each leg is timed by its own stance, so the body motion its feet were solved against no longer matches. Joint angle blending also moves a foot off the straight path. A likely fix is IK foot locking on the baked timeline (`motion-feet.mjs` has the pieces); it is not done.

Also not covered: height. No tolerance was set for it, and stance-synced soles are still up to 8.4% of body size off the walk's floor (Crawler at weight 1; Person 0.9–3.4%). The Crawler's height got worse than with landing sync at every weight. No rendered motion was watched.

## Round 4 · rounding at a foot mark

A time a rounding step before a foot mark could map most of a segment away (marks [0, 0.005]: 0.203 instead of 0.6). `warp` now measures every time from the first mark. `tests/gap6-nla-feet.test.mjs` sweeps 199 marks at ±2 rounding steps; it fails on the old `warp` and passes now. The table and height figures above were re-measured with `node --test tests/gap6-nla-skate.test.mjs`; only the Person row moved (cause not isolated), and the same 13 cases stay `todo`.

## Round 5 · G6.10 foot locking

Where this differs from Rounds 3 and 4 (skating, `todo` cases), this section is current.

**What complete needs** (docs/gap6.md): override/additive, masks, channel weights and crossfades (built in round 1, tested in `gap6-nla.test.mjs`), no double transforms (same), synchronized locomotion with planted feet, and no unintended facial change.

`nla-lock.mjs` runs after the bake, only for sync groups whose leader is audible and has recorded legs. While the leader has a foot down, that leg is solved (two-bone IK) onto the leader's footprint, carried at one ground speed shared by all feet (averaged over one leader cycle). The foot takes the leader's orientation. The hips drop where a leg would exceed 97% of its length. Only leg bones and hips are re-keyed, at 60 keys per second or the timeline rate if higher.

Tolerances, set before implementing: planted sole drift under 1% of body size (unchanged), height off the walk's floor under 1%, no joint faster than 1.5 times the fastest in the unlocked bake.

| Body, Run weight 0.25–1 | Drift, before lock → locked | Height, before → locked |
|---|---|---|
| Person | 0.17–0.67% → 0.10–0.40% | 0.9–3.4% → 0.35% |
| Spider | 0.47–1.49% → 0.40–0.75% | 0.6–2.0% → 0.40–0.55% |
| Demon | 0.54–2.19% → 0.08–0.38% | 1.0–3.6% → 0.36–0.41% |
| Hound | 1.75–5.69% → 0.37–0.57% | 1.8–7.0% → 0.32–0.33% |
| Crawler | 2.06–8.13% → 0.21–0.68% | 2.1–8.4% → 0.21% |

Figures from `node --test tests/gap6-nla-skate.test.mjs`. No `todo` remains. `gap6-nla-lock.test.mjs` adds a Walk-to-Run crossfade on Hound, Crawler and Demon (measured at the ankle) and checks that only leg and hip tracks change, so face and spine are untouched. `python3 tests/gap6-nla-sync-touch.py` plays synced layers in the app and checks the re-keyed legs in the exported GLB.

Limits: two-bone legs only; feet need detected plants (typed plants do not lock); two characters with the same bone names in one scene are not told apart; rendered motion was not watched.
