# Gap 8: particles and visual effects

Branch `gap8`, based on `merged-gap1-5` at `1d1d516`. `gap6` and `gap7` are not merged. Module contract: `docs/gap8-contract.md`.
Sources and licences: `docs/gap8-sources.md`. Per-area detail, commands and gaps: `docs/gap8-notes/`.

**Phases complete: 17 of 30** on this machine (Node, and headless Chromium with software WebGL2). No phone, APK or Studio check.

| Phase | Status | Still missing |
|---|---|---|
| 01 | BLOCKED | device baseline figures (docs/gap8-baseline.md has the desktop ones) |
| 02 | COMPLETE | |
| 03 | COMPLETE | |
| 04 | COMPLETE | |
| 05 | BLOCKED | touch and screen reader on a phone |
| 06 | COMPLETE | |
| 07 | COMPLETE | |
| 08 | COMPLETE | |
| 09 | BLOCKED | benchmark on a real GPU |
| 10 | COMPLETE | |
| 11 | COMPLETE | |
| 12 | COMPLETE | |
| 13 | COMPLETE | |
| 14 | IN PROGRESS | a moved local emitter can carry particles through a thin collider |
| 15 | BLOCKED | frame time on a phone; mesh collision at 25k is over a frame |
| 16 | IN PROGRESS | a volume partly cut by an object is not measured |
| 17 | COMPLETE | |
| 18 | IN PROGRESS | graphs cannot drive materials; no screen distortion |
| 19 | COMPLETE | |
| 20 | COMPLETE | |
| 21 | COMPLETE | |
| 22 | COMPLETE | |
| 23 | COMPLETE | |
| 24 | COMPLETE | |
| 25 | BLOCKED | phone GPU timing and context loss |
| 26 | IN PROGRESS | library does not store imported sprite sheets; thumbnails are drawn swatches |
| 27 | IN PROGRESS | most presets are settings, not node graphs |
| 28 | BLOCKED | phone frame times and Android background |
| 29 | BLOCKED | Roblox Studio import; Luau not parsed |
| 30 | BLOCKED | APK build, Tecno Spark 10 Pro, Roblox Studio |

## Test record
`npm run check` after `./scripts/prepare-engine.sh`: see the latest commit message.
Per-area evidence is in `docs/gap8-notes/`; screenshots in `docs/gap8-evidence/`.

## Next
1. Finish 14, 16, 18, 26 and 27.
2. APK build, then the phone and Roblox Studio checks.
