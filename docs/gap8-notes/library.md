# Gap 8 library notes

| Phase | Status | Notes |
|---|---|---|
| G8.26 library | VERIFIED in Node, UNVERIFIED in the app | No panel exists yet; the host must mount one and pass `localStorage`. |
| G8.27 benchmark effects | VERIFIED as data and motion, look UNVERIFIED | No browser, GPU, phone or Roblox Studio check was run. |

Files: `vfx-library.mjs`, `vfx-presets.mjs`, `tests/gap8-library.test.mjs`, `tests/gap8-library-presets.test.mjs`, `tests/gap8-library-integration.test.mjs`.

## Tests
`node --test tests/gap8-library*.test.mjs`

- First run, before the modules existed: 0 pass, 2 fail (`ERR_MODULE_NOT_FOUND`).
- In this worktree: 20 pass, 3 skipped. The three integration tests need `vfx-sim`, `vfx-collide`, `vfx-materials` and `vfx-volume`.
- In a scratch copy with those four modules as they stood uncommitted in their worktrees on 2026-12-23: 23 pass, 0 skipped. Rerun after the merge, because those files may have changed.

The integration test steps every effect: each emitter spawns, none drops particles at its limit, colliding particles stay above the floor, and one-shot effects end with no live particles.

## Behaviour
- Storage key `sculta.vfx.library`, at most 128 user effects, five earlier revisions each. Built-in effects are read-only; save a copy under a new id.
- Damaged storage is copied to `sculta.vfx.library.damaged` before the next save. Unreadable entries stay in storage and are reported. A library from a newer Sculta is not written to.
- A package carries whole effects plus the PNG data of imported sprite sheets they use (`texture: {type: 'sheet', sheet: id}`). The caller supplies those PNGs on export and stores the ones `importPackage` returns.
- The limit is 16 MiB for a package, but `localStorage` usually holds about 5 MB; a full device throws and the earlier library stays.

## For the lead
- The brief names volumes by `type`; `vfx-volume.mjs` reads `kind` and falls back to smoke. The presets carry both. Pick one name.
- Materials carry the brief's `type` and the `texture`/`flipbook` fields `vfx-materials.mjs` reads.
- Projectile trail keeps its head at the origin. Move the host object to string out the wake.

## Missing
Library panel, rendered thumbnails (swatches ignore noise, vortex, collisions and linked bursts), authored graphs, parameters and timelines in the presets, visual tuning on a real renderer.

## Reuse
The load/validate/store shape follows `surface-library.mjs`. Effects, silhouettes and swatches are independently implemented from `vfx-contract.mjs`. No third-party code or art.
