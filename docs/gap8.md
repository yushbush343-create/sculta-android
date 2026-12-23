# Gap 8: particles and visual effects

Branch `gap8`, based on `merged-gap1-5` at `1d1d516`. `gap6` and `gap7` are not merged. Module contract: `docs/gap8-contract.md`.
Sources and licences: `docs/gap8-sources.md`. Per-area detail, commands and gaps: `docs/gap8-notes/`.

**Phases complete: 0 of 30.** A phase is crossed out only when every gate passes, and the browser, phone and Roblox Studio
gates could not be run. 14 phases have their logic verified in Node, 15 are in progress, 1 is blocked.

Statuses: VERIFIED (Node) = tests pass under `node --test`; nothing seen on screen. IN PROGRESS = code exists, a required check or piece is missing.

| Phase | Status | Still missing |
|---|---|---|
| 01 baseline audit | IN PROGRESS | device baseline and measured budgets |
| 02 effect data model | VERIFIED (Node) | |
| 03 simulation core | VERIFIED (Node) | |
| 04 graph compiler | VERIFIED (Node) | |
| 05 node editor | IN PROGRESS | never run in a browser; no editors for colliders, volumes, materials, parameters, timeline, subgraphs |
| 06 core nodes | VERIFIED (Node) | noise node |
| 07 advanced graphs | VERIFIED (Node) | collapse to subgraph |
| 08 backend abstraction | IN PROGRESS | browser run |
| 09 GPU execution | IN PROGRESS | checked on software OpenGL only; the app preview uses the CPU simulation |
| 10 GPU rendering | IN PROGRESS | shaders never compiled |
| 11 emitters | VERIFIED (Node) | moving skinned-mesh emitters |
| 12 multiple emitters | VERIFIED (Node) | |
| 13 forces | VERIFIED (Node) | |
| 14 collisions | VERIFIED (Node) | moving colliders, local-space conversion, scene meshes not fed in automatically |
| 15 interactions | VERIFIED (Node) | cross-emitter; 25k particles cost more than a 60 fps frame on the build machine |
| 16 depth occlusion | IN PROGRESS | picture; volumes are not yet given scene depth |
| 17 transparency and lighting | IN PROGRESS | picture |
| 18 animated materials | IN PROGRESS | shader compile; sprite-sheet import has no UI |
| 19 trails and ribbons | IN PROGRESS | picture; trails do not fade after death |
| 20 timeline | IN PROGRESS | no timeline UI; model-animation events not connected |
| 21 volume representation | VERIFIED (Node) | |
| 22 smoke | VERIFIED (Node) | runs on the main thread |
| 23 fire and explosions | VERIFIED (Node) | |
| 24 clouds and atmosphere | VERIFIED (Node) | |
| 25 volume rendering | IN PROGRESS | compiled in Mesa software GL only |
| 26 effects library | IN PROGRESS | library logic only; no panel (presets are reachable in the editor) |
| 27 production presets | IN PROGRESS | 20 presets run; none looked at |
| 28 Android optimisation | IN PROGRESS | frame-time governor not connected; no phone |
| 29 export and Roblox | IN PROGRESS | Luau never run in Studio; bakes are descriptions only |
| 30 final integration and QA | BLOCKED | engine build and APK, browser, Tecno Spark 10 Pro, Roblox Studio |

## Test record
`node --test tests/*.test.mjs` on the build machine, engine and `node_modules` not prepared:
- base `1d1d516`: 757 tests, 638 pass, 119 fail, 0 skipped
- `gap8`: same 119 failures by name (missing three.js and engine), no new ones

## Next
1. `./scripts/prepare-engine.sh`, `npm ci`, `npm run check` (needs the owner's yes: downloads and builds).
2. Run the panel in mobile-size Chromium; compile the particle, material and volume shaders; look at all 20 presets.
3. Wire the GPU backend, frame-time governor, scene depth for volumes, and a library panel.
4. APK, phone and Studio checks.
