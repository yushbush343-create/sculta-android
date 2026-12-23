# Gap 8 library notes

| Phase | Status | Evidence or gap |
|---|---|---|
| G8.26 library | Panel built and passing in headless Chromium; not in the app until `library-wiring.patch` is applied | Remaining: wiring, a phone check (WebView file picker, native save), storage for imported sprite sheets |
| G8.27 benchmark effects | All 20 tuned and looked at from wide and close angles at two times | Remaining: phone GPU, Roblox Studio |

Files: `vfx-library.mjs`, `vfx-library-panel.mjs`, `vfx-library.css`, `vfx-presets.mjs`, `tests/gap8-library*.test.mjs`, `docs/gap8-evidence/`.

## Wiring (lead)
`git apply docs/gap8-notes/library-wiring.patch` changes `index.html` (stylesheet link, `#vfx-library` section) and `vfx-host.mjs` (mount, refresh, dispose). It was run in a copy of the app.

## Round 2 checks
- `node --test tests/gap8-library*.test.mjs`: the panel test first failed with `ERR_MODULE_NOT_FOUND`; now 29 pass, 0 fail. All `tests/gap8-*.test.mjs`: 276 pass, 0 fail.
- Patched app, headless Chromium, 390x844, touch, software WebGL2: 20 cards with decoded thumbnails, no control under 44 px, no sideways scroll, search, tag, apply, favourite (focus kept), save with tags, export download, import through the file picker, delete, and saved effect plus favourite still there after a reload. The only console message is the existing `frame-ancestors` CSP notice. `library-panel.jpg` shows it.
- `presets.jpg`: every preset wide and close at two times, rendered by the running app at medium quality. The effect clock was stepped by script and the camera placed by script. It uses these presets with the render, volume and simulation agents' uncommitted round 2 files as of 2026-12-23. Without the render fix the additive effects look paler and greyer; they still read apart. Reshoot after the merge.
- All 20 were also opened through the panel's Replace button in that combined copy: no status message, no script or shader error.

## What changed in the presets
- Thin sprites used the star picture, which averages to nothing at a few pixels wide. Streaks now use the soft glow, and strips read one column of it (`band`), so arcs, beams and trails are bright along their whole length.
- Arcs are streams of fast points joined in birth order, switched by timeline `spawn.rate` tracks. Snow fills its height from the start. Rain, ripples, sparks, embers and frost are larger. Fire, magic and beam colours are deeper with less glow, so they no longer burn to white.
- The aura veil no longer hides what is inside it. The creature has a closed body with larger ash and embers. The combat effect runs gather, slash, impact, then fire.
- Weak spots: dense smoke fills the view when close; close shots cut off the top of the arcs; fog shows round puffs at its edge.

## Behaviour
- Storage key `sculta.vfx.library`, at most 128 user effects, five earlier revisions each. Built-in effects are read-only.
- Saving under the name of one of your effects makes a new revision; any other name makes a new effect. Apply replaces the project's effect, resets the editor's undo history and offers "Put back previous effect" (one step, until the page closes).
- Damaged storage is copied to `sculta.vfx.library.damaged` before the next save. Unreadable entries stay in storage and are reported. A library from a newer Sculta is not written to.
- A package carries whole effects plus the PNG data of imported sprite sheets. The app has no sheet store, so the panel says when sheets could not be kept, and export of such an effect fails with a message.
- Package limit 16 MiB, but `localStorage` usually holds about 5 MB; a full device shows an error and the earlier library stays.
- Thumbnails are drawn swatches, not renders: they ignore noise, vortex, collisions and linked bursts.

## To run on a phone
Open Particles & VFX, Effect library: save, close and reopen the app, export (native save), import that file, then apply each preset and compare with `presets.jpg`.

## Reuse
The load/validate/store shape follows `surface-library.mjs`; the panel uses `make` and the controls from the effect editor. No third-party code or art.
