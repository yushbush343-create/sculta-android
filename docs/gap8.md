# Gap 8: particles and visual effects

Branch `gap8`, based on `merged-gap1-5` at `1d1d516`. `gap6` and `gap7` are not merged. Module contract: `docs/gap8-contract.md`.
Sources and licences: `docs/gap8-sources.md`. Per-area detail, commands and gaps: `docs/gap8-notes/`.

**Phases complete: 0 of 30.** A phase is crossed out only when every gate passes, and the browser, phone and Roblox Studio
gates could not be run. 14 phases have their logic verified in Node, 15 are in progress, 1 is blocked.
The panel and all 20 presets now open in headless Chromium (software WebGL, 390x844) with no script or shader errors.

Statuses: VERIFIED (Node) = tests pass under `node --test`; nothing seen on screen. IN PROGRESS = code exists, a required check or piece is missing.

| Phase | Status | Still missing |
|---|---|---|
| 01 baseline audit | IN PROGRESS | device baseline and measured budgets |
| 02 effect data model | VERIFIED (Node) | |
| 03 simulation core | VERIFIED (Node) | |
| 04 graph compiler | VERIFIED (Node) | |
| 05 node editor | IN PROGRESS | opens in headless Chromium; wiring by touch not exercised; no editors for colliders, volumes, materials, parameters, timeline, subgraphs |
| 06 core nodes | VERIFIED (Node) | noise node |
| 07 advanced graphs | VERIFIED (Node) | collapse to subgraph |
| 08 backend abstraction | IN PROGRESS | browser run |
| 09 GPU execution | IN PROGRESS | checked on software OpenGL only; the app preview uses the CPU simulation |
| 10 GPU rendering | IN PROGRESS | draws in software WebGL; not seen on a phone GPU |
| 11 emitters | VERIFIED (Node) | moving skinned-mesh emitters |
| 12 multiple emitters | VERIFIED (Node) | |
| 13 forces | VERIFIED (Node) | |
| 14 collisions | VERIFIED (Node) | moving colliders, local-space conversion, scene meshes not fed in automatically |
| 15 interactions | VERIFIED (Node) | cross-emitter; 25k particles cost more than a 60 fps frame on the build machine |
| 16 depth occlusion | IN PROGRESS | occlusion not judged; volumes are not yet given scene depth |
| 17 transparency and lighting | IN PROGRESS | colours checked only in software WebGL |
| 18 animated materials | IN PROGRESS | not judged on a device; sprite-sheet import has no UI |
| 19 trails and ribbons | IN PROGRESS | arcs and sparks look faint; trails do not fade after death |
| 20 timeline | IN PROGRESS | no timeline UI; model-animation events not connected |
| 21 volume representation | VERIFIED (Node) | |
| 22 smoke | VERIFIED (Node) | runs on the main thread |
| 23 fire and explosions | VERIFIED (Node) | |
| 24 clouds and atmosphere | VERIFIED (Node) | |
| 25 volume rendering | IN PROGRESS | draws in software WebGL; the fireball shows smoke but hardly any flame |
| 26 effects library | IN PROGRESS | library logic only; no panel (presets are reachable in the editor) |
| 27 production presets | IN PROGRESS | looked at once in software WebGL: snow, rain, arcs and sparks are faint; fireball lacks fire |
| 28 Android optimisation | IN PROGRESS | frame-time governor not connected; no phone |
| 29 export and Roblox | IN PROGRESS | Luau never run in Studio; bakes are descriptions only |
| 30 final integration and QA | BLOCKED | Android APK (no Android SDK here), Tecno Spark 10 Pro, Roblox Studio |

## Test record
Build machine, after `./scripts/prepare-engine.sh` (run with the owner's yes): `npm run check` ran 1609 tests; 1608 passed, the one failure
was the MCP tool list not yet naming the five VFX tools, fixed and re-run.
The preview camera frames a newly chosen effect (sculpted models are centimetres, effects are metres) and returns when the panel closes.

## Next
1. APK build (GitHub workflow or a machine with the Android SDK), then phone and Studio checks.
2. Make snow, rain, arcs, sparks and the fireball read better.
3. Wire the GPU backend, frame-time governor, scene depth for volumes, and a library panel.
