# Gap 19: local extensibility SDK, schema 1

## Design and license audit

The app already has a privileged editor command API (MCP with user review), native import/export, typed shader graph groups, and viewport history. An interpreted third-party Python/JS/Lua addon would acquire far more privileges than a material recipe needs. Blender's extension manifest model is useful for compatibility and consent, but not a runtime sandbox (see [Blender extension manifest](https://docs.blender.org/manual/en/latest/advanced/extensions/getting_started.html)). Wasmtime can isolate code under explicit host imports ([security documentation](https://docs.wasmtime.dev/security.html)); it would need a second native runtime, Android build integration, execution fuel, allocation limits, and careful host API review. Extism, QuickJS and Luau were not introduced. Existing code remains GPL per repository LICENSE. No external code, assets or dependencies were copied. SHA-256 uses the platform Web Crypto API per W3C Web Cryptography API: https://www.w3.org/TR/WebCryptoAPI/ .

Choose a narrow, original data-only SDK instead. `.scultaaddon` is UTF-8 JSON, no ZIP, JS, Python, WASM, HTML, CSS, executable shader strings, filesystem path or URL. Nothing calls `eval`, merges untrusted JavaScript prototypes or exposes a WebView bridge to addon code. This is a capability-limited declarative domain, not Blender `bpy` compatibility or a general code sandbox. Content digest is not a signature or publisher authentication; a known digest can establish integrity but a malicious author can sign neither identity nor trust by supplying their own SHA-256.

## Public interface

`addonCapabilities()` reports schema and SDK versions and fixed allowlist. `sealAddon(manifest)` validates and hashes canonical lexicographically-key-sorted JSON including arrays in original order; returns `{manifest,sha256}`. A prepared package is bound to an in-memory token; installation requires explicit same digest and each declared permission. Dependency pins are exact MAJOR.MINOR.PATCH; no remote resolution or implicit downloading. Dependencies must be installed and compatible; enabled dependents require enabled dependencies. Install updates are monotonic, rollback retains one previous verified version and requires fresh approval. Disable, revoke, regrant and uninstall invalidate pending plans. These operations are atomic with a successful synchronous local storage write; restore independently validates stored hashes, permissions and dependency graph before replacing state. Stored permission grants assume trusted local app storage; packages cannot change them. Corrupt storage leaves existing state unchanged and app UI fails closed.

Package manifest example:

```json
{
  "schema": 1, "sdk": 1, "id": "author.example", "version": "1.0.0", "name": "Move and finish",
  "permissions": {"scene.transform":"Move selected mesh", "material.edit":"Set its roughness"},
  "dependencies": {},
  "operators": [{"id":"run","label":"Adjust","steps":[{"op":"move","values":[0,0.25,0]},{"op":"material","changes":{"roughness":0.45}}]}],
  "nodes": []
}
```

Allowed operations: `move` (parent units), `rotate` (degree deltas in actual Euler order), `scale` (multiply), `material` (validated existing PBR fields), `rename` (bounded name) / `visibility` (boolean) using native selected mesh management, `mesh-cleanup`/`mesh-normals` (existing indexed static mesh operations with exact validated preview and single native history entry), `export` (GLB/binary FBX/OBJ/project/PNG through the user's chooser), `import` (existing chooser only). File and geometry actions are singleton operators and cannot be combined with scene mutations. No direct path, bytes, network, clipboard or native APIs in the manifest; user still chooses the file via existing app flow. Export format support remains subject to the existing editor format limitations. A `nodes` contribution takes `{id,label,graph}` where graph is a validated existing `surface-graph.mjs` typed *group* node with only known safe ordinary graph operations. The copy command adds it to the actual local shader library; copied authored content remains usable independently of the addon even after uninstall, as disclosed to user. A `terrain-group` contribution requires `nodes.geometry` and defines one scalar height input/output, maximum 8 existing noise/hill/scale/add members. Expanded into actual editable Landscape graph; no custom renderer or executable shader strings. General geometry/VFX/SFX node types and arbitrary shader code remain unsupported.

`createAddonRegistry({save})` exposes `prepare(input)`, `install(token,{confirmDigest,grant})`, `list`, `setEnabled`, `revoke`, `grant`, `uninstall`, `rollbackCandidate`, `rollback`, `exportRegistry`, `restore`, `preview(id,operator,scene)`, `commit(token,host,signal)`, `cancel`, `materialNode`. `preview` plans pure bounded state changes without running anything; stale scene snapshots, changed registry epoch, tampered tokens or cancellation reject. Every commit attempt consumes the token. Trusted host receives only validated planned data; no arbitrary dispatch. Actual viewport adapter permits only independent unlocked static single-material meshes without active tools/animation/live modifiers/dependent child hierarchies, and creates one native ordered undo entry for the full macro. No cross-tool history reset. Project GLB keeps modified geometry/material state; local addon library remains separate from project. The file-action preview is bound to current project/root/revision. A new explicit preview and confirmed run are required each time. Runtime does not evaluate addon code.

Limits: package 256 KiB, registry 2 MiB and 24 installed, max 16 operators and 8 nodes per addon, max 64 steps/operator and 256 steps/package, config/graph bounded by common strict JSON contract, position/rotation/scale safe bounds, scale nonzero. Unknown fields, special keys/accessors, untrusted prototypes, cycles, malicious URLs/script operations, malformed parameters and wrong hashes fail before mutation. Macro recorder records explicit user-entered steps and successful Object-mode transform/material controls while explicitly started, up to64; no arbitrary recording of all app clicks, does not track passwords or other private fields. Dry-run output and cancel are visible in the editor. Install/update/revoke do not automatically execute or reapply anything.

## Example packages

Sixteen original installable examples, bundled in `gap19-examples.mjs` and serialized under `docs/gap19-examples/`: lift, quarter turn, scale, copper, ceramic, display pose (combined multi-step macro), roughness noise, roughness weave, export GLB, import local model, export editable project, mesh cleanup, face winding repair, selected mesh rename/hide, and layered dunes terrain node. All examples run through actual SDK validation and operations. The two node examples compile real existing shader graph GLSL, not pseudo-node descriptions. No generated model binaries or dependencies committed.

Reproduce with `node --test tests/gap19-sdk.test.mjs`, and `CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/gap19-browser.py` after preparing engine assets. Native Android/physical device verification recorded by integration gate, not assumed here.

## Acceptance status (independent SDK test batch)

- 19-01 supported scoped SDK and documented contract verified (no arbitrary code).
- 19-02 verified manifest schema, exact dependencies, integrity, bounded registry.
- 19-03 installation/updates/disable/uninstall/revocation/rollback implemented; Actual mobile-sized browser and native-like chooser callback verified, physical Android acceptance pending.
- 19-04 partial: transform/material/mesh repair, scene metadata + file chooser APIs, not full scene/mesh/animation/assets/project scripting.
- 19-05 supported custom declarative operators and editor history, scoped static mesh.
- 19-06 partial: material subgraphs and terrain geometry heightfield node groups; general geometry/VFX/SFX custom node domains await integration.
- 19-07 supported explicit user-step and actual successful editor transform/material recording, macro authoring, replay plan, cancellation; not all-tool automatic recording.
- 19-08 supported strict declarative isolation, host quotas and permission revocation; no general-purpose runtime.
- 19-09 sixteen working examples and SDK reference; native packaging/host usability documented.
- 19-10 partial until physical Android install lifecycle verified. Node adversarial checks and Chromium simulated touch distinguish from actual physical Android.

## Wave 1–2 evidence
- Node 15/15 SDK tests (wave 2) with no skipped cases, including adversarial input, digest tampering, permission and dependency denial, storage atomicity, rollback, stale or forged preview tokens, runtime scale bounds, file chooser context, geometry preview and 13 bundled addon packages.
- Wave1 real Chromium 390×844 with prepared engine: permission denial, preview/cancel with unchanged GLB, mixed transform/material transaction, one main undo/redo restoring exact GLB values, project save/reopen preserved values, disable/enable, permission revoke/regrant, material-node copy into real shader library, GLSL generation, simulated native package callback and GLB export chooser, reload persisted installation and uninstall. Zero page errors. Wave2 browser rerun passed geometry repair with native undo/redo and actual successful UI transform/material control recording followed by grouped replay, exact GLB-state undo. Actual WebGL2 renderer compiled and rendered the copied validated noise group as a 64×64 texture with >10 distinct channel values. Zero page errors.

## Wave 3 security review
- Reproduced two defects before fixing: callback-driven revocation during trusted host snapshot previously could pass initial permission verification, and a shared source-material pointer mutated elsewhere could invalidate exact undo. Recheck epoch and cancellation immediately before every apply/chooser call; material entries now clone independently and preserve every authored texture pointer without mutating another mesh.
- New host-state tests use actual Three.js mesh and material classes. Revoke-during-snapshot/geometry-preview and abort-during-snapshot regression tests pass, with host apply not called. Focused SDK+host suite **18/18**, zero skips/failures.
- Explicit recording indicator and native pause/visibility cancellation added. Final Wave3 browser rerun passed all prior workflows on the security-patched source, plus explicit recording indicator and cancellation on a synthetic native pause event. Zero page errors. Native interruption test is synthetic browser event, not physical Android. Device-side verification remains a separate gate.

## Wave 5 extension
- `scene.metadata` separate explicit permission extends declarative SDK to selected static mesh rename and visibility via Gap16's existing atomic management transaction. Preview is target/state bound; no mixed metadata/file/geometry commands. Undo uses actual existing managed-scene history, not a detached copy.
- `nodes.geometry` separate explicit permission adds a bounded typed terrain node macro (one scalar height input and output, max eight existing safe built-in operations). Strict exact fields, port references, acyclic/reachable member graph, expansion collision-free stable IDs, native 24-node/quota and generated-height validation. Insert operation expands ordinary nodes into real Landscape draft; the existing heightmap preview, graph editing, local recipe undo and Create landscape are retained. Existing applied copies remain authored local data after addon permission revocation.
- 16 working original bundled example packages including selected mesh rename/hide and layered dunes. Focused SDK/host/terrain **22/22** tests passed, zero skips/failures. Scoped scene metadata and terrain geometry improve 19-04/19-06 but do not complete broad scripting or all node domains. No new dependencies, arbitrary code, filesystem privileges, network access, or physical Android claim.
- Final wave5 actual 390×844 Chromium browser passed full regression workflow including native scene rename/visibility and undo, terrain-node insertion updates actual Landscape preview map pixels, graph expands three editable nodes, Landscape Undo restores exact prior graph, and installed packages survive reload (8 installed). Zero page errors; actual physical Android still deferred. Cross-module + focused total 25/25 passed.
