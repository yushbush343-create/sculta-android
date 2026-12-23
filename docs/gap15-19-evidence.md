# Gaps 15–19 shared contracts and integration evidence

Base `merged-gap1-5` 1d1d51619330e31e879926472e38d7889c2f0826, branch `gap15-19`. Companion implementation notes and individual roadmaps are authoritative for phase-specific completion. Earlier gaps remain separate branches; no merge claimed.

## Shared contract v1 (I-01)
- `js/gap1519-contract.mjs`: preserves stable ID text (128-character, non-control, no reserved prototype keys); content references require lowercase SHA-256 hex, exact safe integer byte length and MIME. Bounded JSON clone checks both count/depth and exact UTF-8/escape size, rejects getters, custom prototypes, holes, symbols, unsupported values and cycles without invoking getters. This is an inert JSON boundary, not a sandbox for user code/Proxy traps. Revision tickets are opaque object identities; stale, foreign, forged or aborted tickets cannot publish results.
- Used directly by the Gap19 declarative SDK. Existing project version 5, animation IDs and the existing transactional viewport loader are retained, not replaced. Gap16 stable scene metadata/project bundle schemas, Gap18 worker/job interfaces and Gap19 capabilities are additive; domain-specific stricter identifiers are documented in those modules.
- I-01 is limited to the supported local schema/API contract. No cloud service, arbitrary-code execution or cross-branch contract compatibility inferred.
- RED test initially failed (module missing). Six contract tests passed; three cross-module tests exercise actual chunked geometry -> hashed project bundle/version diff/corruption refusal; local lease-controlled sync transaction vs cancelled/stale asynchronous mesh work; revoked addon permission surviving registry serialization, project bundling and restore. No real cloud or device implied.

## Import transaction regression and I-02
On Chromium 158.0.8127.0 (headless SwiftShader; 390x844 touch-enabled viewport; temporary QA-only npm `@sparticuz/chromium` binary, not packaged), real Sculta editor:
1. Import same-name case variants `Bench.glb`, `bench.glb`; durable stores remain `Bench.glb`, `bench-2.glb`. Script points at the new immutable path.
2. Inject deterministic IndexedDB `QuotaExceededError` at the mesh store write boundary. Durable keys and script remain unchanged. This is fault injection, not a full-disk measurement.
3. Malformed bytes refused before persistent publication. Simultaneous imports admit only one. Reload restores the imported scene from actual IndexedDB storage.
4. Original animated rigged fixture from Blender, two materials, movable unrigged prop alongside skinned geometry. Touch transform the prop by +0.25 m; export GLB; undo then redo; project export, reset, reopen and final GLB export. Independent Three GLTFLoader verifies four files: prop X = [1.25, 1.00, 1.25, 1.25], 2 skinned primitives, 2 bones in each rig, 1 clip, Ochre and Teal materials. Zero page errors. Actual GLB inspector reports 56 vertices, 32 source triangles (Blender armature/primitive grouping counts differ), no warnings for every sample. This is total source geometry (not a claim of general interchange fidelity).
5. Independent Blender 4.3.2: original and exported project-restored GLB each report 32 authored triangles (excluding Blender’s extra 80-triangle Icosphere bone-display widget), normalized vertex weights, 2 bones, one action, both materials. Prop world position moves from [1,0,0.5] to [1.25,0,0.5] in Blender coordinates. Authored object count 2 -> 3 due to split material primitives; geometry and supported animation retained. Independent Godot 4.8 GLTFDocument: source 2 mesh instances, reexport 3, 2 bones, 1 animation, same two materials.
6. Rerun after Gap16/Gap19 live mounting and pinned engine replacement passed the same actual mobile-size Chromium sequence with WASM SHA-256 `2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58`. No device or live Studio. Independent external verification applies only to this supported fixture.
7. Actual human rig secondary-weight-set denial: initial run failed waiting for 55-bone creation under 5-second default. A QA-only copy with a 120-second wait and CSP-compatible polling passed unchanged semantic assertions: GLB with JOINTS_1 / WEIGHTS_1 denied prior to storage, current character and script preserved. Not a bypass of validation, no test assertions weakened.

## Reproduce
```sh
node --test tests/gap1519-contract.test.mjs tests/gap1519-cross-module.test.mjs tests/gap1519-import-name.test.mjs
mkdir -p /tmp/gap1519-qa /tmp/gap1519-godot
blender -b -t 1 --python-exit-code 1 -P tests/gap1519-blender-fixture.py -- create /tmp/gap1519-qa/Bench.glb
CHROMIUM_EXECUTABLE_PATH=/path/to/chromium SCULTA_OUT=/tmp/gap1519-qa python tests/gap1519-import-touch.py /tmp/gap1519-qa/Bench.glb
blender -b -t 1 --python-exit-code 1 -P tests/gap1519-blender-fixture.py -- inspect /tmp/gap1519-qa/reopened.glb
printf 'config_version=5\n[application]\nconfig/name="Sculta QA"\n' > /tmp/gap1519-godot/project.godot
godot --headless --path /tmp/gap1519-godot --script "$PWD/tests/gap1519-godot-check.gd" -- /tmp/gap1519-qa/reopened.glb
```

Fixture source is original programmatically constructed geometry, not copied external assets. Temporary Chromium, Blender and Godot QA tools are not distributed with Sculta. No physical Mali GPU, battery/thermal, long real Android session, real cloud accounts or live Roblox Studio verification. I-03 actual deployed sync, I-04 full scene instancing/source fidelity, I-05 arbitrary custom node categories and final I-06 remain conditional on additional documented phase evidence.

## Wave 2 adversarial live integration
`CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/gap1519-adversarial-touch.py /tmp/gap1519-qa/Bench.glb`:
- Real browser bundle conflict (valid different GLB hash targeting an already imported filename, plus another missing file) rejects entire publication without changing the existing file or script.
- RED reproduced: a valid SHA-256 manifest and valid source paired with an invalid four-byte GLB inside an otherwise valid SCP5 project envelope left a new resource in IndexedDB after project restore failed. Gap16 preflights the scene before source installation and adds only with compensation for deeper restore errors. GREEN confirmed exact keys/hashes and original editor script preserved.
- Actual repeated project export and same-project reopen preserve the project identity, not a new random ID per save.
- Actual native-like `.scultaaddon` import callback leaves registry empty, presents unchecked permissions, refuses install without grants, and cancelling review leaves registry unchanged. Zero page errors.
- Further scope: source publication and preview restore are separate systems, not a distributed transaction across tabs/processes. Hash-preserving add-only storage, strict staged prevalidation and rollback improve local safety; cross-process failures still need a full persistent recovery journal.
