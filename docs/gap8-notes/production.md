# Gap 8 production notes (G8.20, G8.28, G8.29)

| Phase | Status | Files |
|---|---|---|
| G8.20 triggers, keyframes, scrub, loop, cache, animation events | Module and UI pass in Node and in headless Chromium **on a patched copy of the app**. COMPLETE only once the wiring below is merged and re-run | `vfx-timeline.mjs`, `vfx-transport.mjs` |
| G8.28 profiles, governor, memory estimate, pause, saved choice | Same as above for the desktop part; not COMPLETE: phone frame times and Android background behaviour BLOCKED (no device) | `vfx-quality.mjs`, `vfx-transport.mjs` |
| G8.29 `.sculta` package, Roblox mapping, Luau, bake descriptor, loss report | Package and mapping VERIFIED in Node; the script in Roblox Studio BLOCKED (no Studio) | `vfx-roblox.mjs` |

Tests: `node --test tests/gap8-production*.test.mjs`. First run, before the modules existed: 3 files, 0 pass, 3 fail
(`ERR_MODULE_NOT_FOUND` for each module). Round 1: 33 tests, 33 pass.

One extra throwaway run used the unmerged `vfx-sim`, `vfx-materials` and `vfx-volume` from the sibling worktrees: scrubbing matched live
playback exactly, event replay matched, and cached frames matched `seek`. Those modules may have changed since; repeat after the merge.

Round 2 (G8.20, G8.28): first run of `tests/gap8-production-sync.test.mjs` before the code: 0 pass, 1 fail (missing export
`createModelFollower`). Now 52 tests in `tests/gap8-production*.test.mjs`, 52 pass.

## Round 2: what was added
- **One clock.** `createTimelinePlayer(asset, {volumes, onVolumeTick, onSeekFrame})` steps the smoke and fire volumes too. Before, volumes ran on
  their own: scrubbing and Restart did not cover them, and a looping explosion went off only once. Blasts (and gas that stops
  before the effect ends) now restart with the loop; steady smoke does not. New: `reset()`, `duration`, `loop`, `replay(time, events)`.
- **Trails after a scrub.** `onSeekFrame` hands the renderer the last second of a seek, so ribbons and trails are rebuilt. Without it the
  picture at 1.5 s depended on how you got there.
- **Cache.** `createScrubber(player, makeCache)` shows recorded frames during a drag and simulates the real state on release. Recording
  starts after the first drag, 4 frames per drawn frame while paused. Effects with volumes are not recorded.
- **Model animation events.** `timeline.markers: [{id, name, time, clip?}]`, seconds in the model's clip, saved with the effect.
  `createModelFollower(player, viewport).update()` fires them while the model plays; when the stopped model is scrubbed, the effect is shown as
  it would be at that moment. `markersForSequence(strips, markers, name)` converts them for a sequence made from `animation-editor.mjs` strips.
- **Panel.** `mountTransport(root, {getPlayer, getAsset, setAsset, getModel})` returns `{refresh, dispose}`; only `getPlayer` is required.
- **Quality.** `createPacer(document, {start, auto, onProfile})` with `begin(rafTime)` and `end()` is the helper the frame loop calls: background
  pause plus governor. Script time does not include GPU work, so a gap over 25 ms between frames counts as the frame's cost. A level that was
  too slow twice is not tried again until the user chooses. `mountQuality` is Low, Medium, High and Custom; `readQuality` and `writeQuality`
  keep the choice on the device (localStorage), not in the project.

## Wiring for the lead (exact)
`docs/gap8-notes/production-wiring.patch`, made against `c3d116e`; apply with `git apply docs/gap8-notes/production-wiring.patch`. It changes:
- `vfx-runtime.mjs`: volumes go into the player, `player` is exposed on the runtime, `model` option, `draw.sync(player.view, camera, player.time)`.
- `vfx-host.mjs`: mounts both panels, calls `pacer.begin/end` around the frame, keeps the play position over edits and quality changes, applies the
  profile's picture size to the viewport unless the viewport's own performance mode is on.
- `vfx-store.mjs`: checks the timeline before storing it (until now a bad timeline from MCP was saved and only failed at playback).
- `index.html`: `#vfx-play`, `#vfx-restart` and the old quality select give way to `#vfx-quality` and `#vfx-transport`.

Not in the patch:
- `package.json` `check`: add `node --check app/src/main/assets/js/vfx-transport.mjs`.
- `strip-composer.mjs`, in `bake.onclick` after `view.addSequenceClip(clip)`, if events should carry over to a composed sequence: call a host function
  that runs `markersForSequence(strips, timeline.markers, clip.name)`, gives the results free ids and appends them to `timeline.markers`. The function
  is tested; this call is not written.
- Android: `MainActivity.onPause` does not call `webView.onPause()`. Check on a phone that `visibilitychange` arrives and
  the effect stops; if not, call `webView.onPause()` and `webView.onResume()`.

## Browser run (headless Chromium, SwiftShader software GL, 390x844, patched copy)
Passed: play, pause, restart, frame step, scrubbing Magical aura to 1.5 s, 0.4 s and 1.5 s gives the identical picture; adding a burst keeps the position; buttons are
at least 44 px and nothing scrolls sideways; a simulated hidden page holds the time; a "land" event set at 0.60 s of a two-key model animation; the
effect follows the model's time slider and repeats exactly; playing the model plays the effect; slow frames step High down to Low while the chosen
level stays High; Custom and its values survive a reload. Volumetric fireball at 0.6 s, 0 s and 0.6 s gives the identical picture once the camera has settled
(the first visit differed from later ones; the simulated state did not, so this is camera easing or trail sampling, not traced further).
In Node all 20 presets scrub to exactly the state live playback gives. No script or shader errors. The hidden page was faked with a `visibilitychange` event.

Frame times are in `docs/gap8-baseline.md`.

## Rules for callers
- Simulate `applyProfile(asset, profile).asset`; keep the original for editing, saving and export.
- `vfx-sim` copies `shape.*`, bursts and `enabled` behaviour at creation, so these are not animatable. Reading `shape` live in `shapeSampler`
  would allow it; then add the paths to `PATHS`.
- Show `report.losses` before an export is saved. `mapToRoblox(asset, {textures, bakes})` takes uploaded image ids.
- `bakeDescriptor` only describes frames and camera; rendering them to an atlas still has to be wired (`packFlipbookSheet` packs them).

## Known gaps
- Volume effects replay from 0 on a backward scrub and are not cached, so a long fire scrubs slowly.
- `fitProfile` and `estimateMemory` are not used by the app: the memory limit has to come from a phone measurement.
- Easing handles and stepped tracks work in the data but have no control in the panel. Undo does not cover timeline edits.
- The 25 ms threshold and 12 ms budget are not calibrated. A 30 Hz screen (battery saver) reads as slow and ends at Low.
- Memory numbers are estimates. Trails in the cache are positions only; the renderer rebuilds trail history.
- Roblox: only the spawn rate is animated. Trails follow the emitter part, not particles.
- Assumptions to check in Studio: 0.28 m per stud, rotation sign, Disc axis with a sideways EmissionDirection, Squash strength, whether drag and
  acceleration combine as in the preview, and the 60 stud light range cap (not stated on the pages read).
- No Luau parser was available, so the script was only checked for balanced blocks and safe strings.

## Reuse
`bezierProgress` (animation-core), `TierGovernor` (budget-core), `robloxFlipbookLayoutName` (volume-solver) and the emitter normalizer for key
ranges. The rest is independently implemented; no third-party code copied. Roblox property names, enums and limits (rate 400, mobile 100; lifetime
20 s; flipbook 30 fps; 20 sequence keys) were read from `Roblox/creator-docs` on 2026-12-23.
