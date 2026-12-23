# Phase 28: preview cadence and lifecycle follow-up

## Implementation and verification

- Preview quality now offers Display refresh (default), 30 fps and 60 fps, persisted in local storage independently of the project. Legacy settings and malformed frame-cap values retain display refresh. Explicitly invalid new values are rejected.
- The pacer exposes `shouldFrame(rafTime)` to skip expensive VFX update calls when the next presentation deadline is not due. It advances an absolute deadline, rather than adding an interval after each actual callback, to avoid cadence drift at 90 Hz and other non-divisor refresh rates.
- Accepted preview frames accumulate the elapsed simulation time; the simulation's existing fixed-step behavior is unchanged. Hiding the page and reopening the panel reset timing without replaying hidden/closed-panel elapsed time.
- The quality governor samples actual RAF gaps (before VFX gating) and timed work separately, so deliberately skipped updates at 30 fps do not cause needless quality reduction. At a selected 30 fps cap it tolerates a native 30 Hz display.
- Tests: `node --test tests/gap8-production-sync.test.mjs tests/gap8-production-transport.test.mjs` initially failed on missing cap/gate/persistence/UI; after implementation 22/22 passed, no failures/skips. Deterministic ten-second fixtures at 60, 90, and 120 Hz allow ~301 preview updates (including frame zero), instead of 601, 901 or 1201, without losing simulated time; that's about 50–75% fewer VFX update calls. Hidden/restarted panel and cap-change clocks restart with zero dt.

## Host wiring and limitations

Host must set the frame cap on create/update, call `resetClock()` when replacing/stopping a runtime and gate just before `begin()`; implemented separately by the integration owner. These are synthetic cadence checks, not whole-app GPU frame-rate or thermal measurements. The separate viewport render loop is not capped. At a 30 fps setting the output may still be presented on every display frame, and the same simulation steps per second may still be required. The uncapped mode's 25 ms slow-frame heuristic can still misclassify native 30 Hz displays or GPU delays, while the explicit 30 fps mode may not detect moderate slowdown at higher refresh rates. Android MainActivity currently does not forward `webView.onPause/onResume`; verify actual Android visibility dispatch or add native lifecycle wiring in a separate desktop/phone-tested change. Phone performance, GPU cost, memory and thermal measurements remain unverified; Phase 28 stays open.

## Reuse

Extends existing `createLifecycle`, `createPacer` and `TierGovernor`; no external source or dependencies copied.

## Integrated native lifecycle

Android MainActivity dispatches matching native pause/resume events, and the VFX clock respects native suspension independently of document visibility/manual pause. Global WebView timers, media and MCP are unchanged. Combined production quality/sync/transport tests: 31 passed, no skips. Chromium rain timeline froze at 0.216667s and resumed to 0.466667s; user pause stayed active. Java compiled in a manual debug APK. Physical Android background/thermal behavior remains open.

Third swarm: bounded rolling diagnostic series records VFX JS work, display RAF gap and selected preview update gap independently of auto quality, p50/p95 in ms. Host refreshes every 750ms. Native pause resets timing without including background interval. Known-buffer budget now covers duplicate feedback state, readback and renderer storage conservatively; excludes driver overhead, unknown textures/targets, and is not PSS. No live device FPS inference. Native-pause board and curve gesture rollback verified in real mobile-sized Chromium synthetic event and 35 editor regressions.
