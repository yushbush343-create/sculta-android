# Gap 8 production notes (G8.20, G8.28, G8.29)

| Phase | Status | Files |
|---|---|---|
| G8.20 triggers, keyframes, scrub, loop, cache, animation events | VERIFIED in Node with a fake simulation; UNVERIFIED in the app | `vfx-timeline.mjs` |
| G8.28 profiles, governor, memory estimate, pause | VERIFIED in Node; phone frame times and Android background behaviour BLOCKED (no device) | `vfx-quality.mjs` |
| G8.29 `.sculta` package, Roblox mapping, Luau, bake descriptor, loss report | Package and mapping VERIFIED in Node; the script in Roblox Studio BLOCKED (no Studio) | `vfx-roblox.mjs` |

Tests: `node --test tests/gap8-production*.test.mjs`. First run, before the modules existed: 3 files, 0 pass, 3 fail
(`ERR_MODULE_NOT_FOUND` for each module). Now 33 tests, 33 pass.

One extra throwaway run used the unmerged `vfx-sim`, `vfx-materials` and `vfx-volume` from the sibling worktrees: scrubbing matched live
playback exactly, event replay matched, and cached frames matched `seek`. Those modules may have changed since; repeat after the merge.

## Integration
- Simulate `applyProfile(asset, profile).asset`; keep the original for editing, saving and export.
- Drive time with `createLifecycle(document).advance(now)` then `player.step(dt)`. Give a cache its own player.
- Feed the governor measured work time. The interval between frames never falls below the display rate, so it may not step back up on that.
- `vfx-sim` copies `shape.*`, bursts and `enabled` behaviour at creation, so these are not animatable. Reading `shape` live in `shapeSampler`
  would allow it; then add the paths to `PATHS`.
- `VOLUME_BASE` in `vfx-quality.mjs` mirrors `VOLUME_QUALITY` in `vfx-volume.mjs`. Keep them equal.
- Show `report.losses` before an export is saved. `mapToRoblox(asset, {textures, bakes})` takes uploaded image ids.
- `bakeDescriptor` only describes frames and camera; rendering them to an atlas still has to be wired (`packFlipbookSheet` packs them).

## Known gaps
- Backward scrubbing of animated effects replays from 0. Use the cache for long or heavy ones.
- Memory numbers are estimates. Trails in the cache are positions only; the renderer rebuilds trail history.
- Roblox: only the spawn rate is animated. Trails follow the emitter part, not particles.
- Assumptions to check in Studio: 0.28 m per stud, rotation sign, Disc axis with a sideways EmissionDirection, Squash strength, whether drag and
  acceleration combine as in the preview, and the 60 stud light range cap (not stated on the pages read).
- No Luau parser was available, so the script was only checked for balanced blocks and safe strings.

## Reuse
`bezierProgress` (animation-core), `TierGovernor` (budget-core), `robloxFlipbookLayoutName` (volume-solver) and the emitter normalizer for key
ranges. The rest is independently implemented; no third-party code copied. Roblox property names, enums and limits (rate 400, mobile 100; lifetime
20 s; flipbook 30 fps; 20 sequence keys) were read from `Roblox/creator-docs` on 2026-12-23.
