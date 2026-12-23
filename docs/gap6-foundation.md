# G6.01 foundation audit

Partial at `1d1d51619330e31e879926472e38d7889c2f0826`. The first-parent history includes the Gap 5 and Gap 4 merges at `2e24ea1` and `c480f2b`. Paths below are relative to `app/src/main/assets/js`.

## What playback already does

- `app.mjs` connects the timeline and imported clip picker to `viewport.mjs`. Standalone GLB animations populate `importedClips` and a Three.js AnimationMixer. The viewport also samples facial weights, object transforms by animation ID and rig tracks by bone ID. A keyed transform can overwrite a mixer result. Any graph integration needs an explicit rule for who writes each channel.
- `animation-core.mjs` validates at most 10,000 keys per track within 0–3,600 seconds, normalizes XYZW rotations and supports step, interpolation and easing. `motion.mjs` edits imported channels and cubic tangents. The `motion-editor.mjs` strip workflow uses `strip-composer.mjs` to bake a named sequence with limits of 16 strips, 60 seconds and 120,000 keys. The pure sequence helpers in `animation-editor.mjs` alone do not establish live multitrack playback.
- `viewport.mjs` builds skeletons, applies keyed local bone poses and limits, updates followers and handles spring playback. `followers.mjs` also generates export tracks. `morph.mjs` handles facial and corrective animation. Preserve the original face detail synchronization in `original-face-motion.mjs` alongside morph weights.
- `constraints.mjs` orders dependencies, checks cycles and bakes tracks through the skeleton panel. `rig-deform-panel.mjs` exposes retarget mapping and preview/bake using `retarget.mjs`. MCP declarations in `mcp-tools.mjs` include `sculta_skeleton_evaluate_constraints`, `sculta_skeleton_bake_constraints` and `sculta_rig_retarget`. End-to-end relay execution with source and target rigs remains unverified.
- [Export matrix](EXPORT_AND_STUDIO.md) distinguishes standalone GLB animation import from geometry in CAD scripts. Preserve editable projects separately from GLB and binary FBX delivery. Studio GLB checks require one selected clip. FBX export support gives no evidence of mocap import.

## Baseline evidence

Node v24.22.3 on a shared Linux host. A single CPU sampling run took 1.71 ms p50 and 4.81 ms p95 per 60 tracks. Each track had 120 keys at 30 Hz with position [k,0,0], unit scale and identity rotation. Sample each track once per frame at `(abs(f) % 119 + 0.5) / 30` seconds for f from −60 through 599. Discard negative frames for timing and use nearest-rank percentiles. The sum of sampled X positions including warmup was 2,236,500. `sampleAnimationTrack` rebuilds the normalized track and scans keys on each call. This measurement excludes scene traversal, skinning, rendering and device overhead.

A clean checkout initially lacked vendored Three.js. After `bash scripts/prepare-engine.sh` built the pinned fork and bundled Three.js 0.180.0, this Bash command passed 90 tests with zero failures or skips in 6.94 seconds.

```bash
node --test tests/{animation-core,animation-editor,motion,followers,morph,rig-contract,rigging-core,skinned-clip-audit,gap5-skeleton-constraints,original-face-motion,strip-composer,gap5-deform-retarget}.test.mjs
```

This run covered module behavior only. Replay `tests/motion-touch.py`, `tests/strip-composer-touch.py` and `tests/morph-touch.py`, verify saved projects and exported motion independently, and measure sustained playback on Android before closing the workflow and performance gates.
