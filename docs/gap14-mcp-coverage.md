# Gap 14 MCP coverage and QA matrix

This inventory maps editor subsystems to MCP operations, not model claims. `sculta_capabilities` is the machine-readable authoritative current tool list. `sculta_ai_editor_capability` adds live runtime hardware flags and memory estimates. Every `sculta_` name below is the real dispatch prefix. Existing relay and app schema parity is tested, but schema parity alone is not workflow evidence.

Status: **tested** = named code/test evidence; **partial** = an implemented subset exists, with other editor controls not exposed; **unsupported** = no typed MCP handler; **blocked** = needs physical/external access. Legacy tests are identified as such, not claims of a fresh end-to-end run. No autonomous script execution or bypass of MCP review is proposed.

| Editor workflow | MCP surface | Coverage / evidence / remaining work |
|---|---|---|
| Script editor / build / inspect | `status`, `get_script`, `set_script`, `build`, `inspect` | Implemented, legacy `tests/mcp-tools.test.mjs`, `mcp-touch.py`. Script supports engine's existing bounded language, not arbitrary JS/Python. |
| Scene hierarchy / object pose | `scene`, `select`, `transform`, `sequence`, `ai_scene_query`, `ai_batch_plan`, `ai_batch_apply` | New actual two-object transaction, validation/rollback and one history item tested in `ai-mcp-automation.test.mjs`; grouped undo/redo browser test `ai-mcp-browser.py`. Partial: arbitrary hierarchy edits, collections, linked instances, bulk materials and visibility not exposed by the grouped transform transaction; dynamic targets explicitly rejected. |
| Mesh and modeling tools | `transform`, `remesh` (`tests/physics-voxel-touch.py`), `unwrap`, `surface_detail`, `ai_mesh_diagnose`, `ai_mesh_repair_copy` | Partial: object transform, UV and AI diagnose/repair adapter. Vertex/edge/face select, extrude, inset, bevel, bridge, modifier stack, retopo cage, adaptive voxel/remesh and multires details still require UI unless separately exposed. |
| Sculpt, masks, face sets | `sculpt`, `paint` | Partial: normalized viewport dab, 8 brush/mask modes, UV dab, existing `mcp-touch.py`. Full brush library, custom brush, stroke pressure/path, subdivision levels, sculpt layers, region edits not typed MCP equivalents. |
| PBR materials and texture workflow | `material_get`, `material_set`, `material_preset`, `surface_{inspect,preview,uv,apply,layer,bake,roblox,detail}`, `unwrap`, Gap 14 texture tools | Existing surface tests `mcp-surface.test.mjs`, `mcp-surface-touch.py`. Partial: original procedural/UDIM and paint capabilities exceed MCP surface; new prompts/reference pipeline evidence must be separately reported. |
| Character generators and customization | `blocky_character`, `monster`, `clothing`, `ai_character_*` | Partial: existing R15/creature generators and new parametric workflow. Raw per-control full-person generator, hair curve editing, individual follower/cloth controls not fully typed MCP. |
| Rigging, weight painting, skeleton | `rig`, `pose`, `rig_*`, `skeleton_*`, `weight_*`, `ai_propose_rig`, `ai_bind_rig_copy` | Broad typed existing Gap 5 host (37 tools). `gap5-*` tests and legacy `mcp-touch.py`. Individual constrained workflows require matching editor state; arbitrary rig topology not guaranteed. |
| Animation / NLA / motion capture / facial | `keyframe`, `rig_retarget`, `rig_face_pose`, `ai_motion_*`, `roblox_animation_preflight` | Partial: selected object/bone keying, retarget/face pose, motion proposals/apply. Entire animation graph, nested NLA, timeline, individual curve handles, sound markers and all imported mocap workflows not comprehensively covered. |
| Physics simulation | `phys_*` (31) | `phys_ragdoll` drops a rigged model and keys the fall (`tests/ragdoll-sim.test.mjs`). `phys_sim_start`, `phys_sim_step` and `phys_sim_end` run jelly, cloth, liquid and tearing fabric on the visible model, `phys_sim_rip` pulls, cuts and punches that fabric (`tests/tear-sim.test.mjs`), kept cloth follows a rig and the last seconds can become an animation (`tests/sim-film-touch.py`), `phys_break_model` breaks it into solids (`tests/model-sim.test.mjs`). `phys_drop_model` and `phys_end_model` run rigid bodies on the visible model (`tests/physics-model.test.mjs`). Implemented scene/body/collider/constraint/emitter/fracture, settings, play/pause/step/reset/history, bake/cache/benchmark/export. `gap7-physics-host.mjs` dispatch; `tests/*physics*.test.mjs` and earlier live step/bake/project test. Physical Android and all systems in one verified integrated workflow still blocked. |
| VFX/SFX | `vfx_presets`, `vfx_get`, `vfx_set`, `vfx_add_preset`, `vfx_roblox`, `vfx_search`, `vfx_mix`, `vfx_tune`, `vfx_vary`, `vfx_show`, `vfx_emitters`, `vfx_emitter_update`, `vfx_emitter_duplicate`, `vfx_emitter_remove`, `starter_models`, `add_starter_model`, `add_text`, `add_tree`, `scatter`, `add_shape`, `draw`, `quick_motion` (`tests/fifteen-tools-touch.py`), `flipbook_get`, `flipbook_edit`, `flipbook_render`, `flipbook_to_scene`, existing `vfx_audio_*` | Existing `gap8-audio-mcp.test.mjs` plus VFX host; partial: not every live graph, timeline or mixer interaction individually typed. No musical or sound generation by this QA task. |
| Rendering / camera | `render`, `cinematic_{inspect,set,bake}`, `ai_editor_capability`, Gap 14 visual inspection tools | Actual raster PNG available via context, existing cinematic tests. Partial: advanced production path tracer, tiled HDR, render queue, compositor and all passes not exposed fully; live GPU timings not claimed. |
| Video and sound timelines | `ai_media_summary` | Read-only sequence metadata (no media bytes copied); actual native export, mix, proxy generation, edit operations remain UI-only. |
| Procedural modeling | `procedural_{list_nodes,list_presets,get_graph,validate,metrics}`, `ai_procedural_load`, `landscape_plan` | Existing `gap11-runtime-mcp.test.mjs`; new reviewed validated load into actual editor draft and local checkpoint. Partial: arbitrary graph mutations, editor wires, bake-to-scene, external presets/security and export package not fully typed MCP; rendering still requires UI. |
| Asset library, versions, links, cloud | `ai_asset_query` | Actual existing asset host paginated local catalogue, metadata only; real in-memory transactional store test plus browser QA. Partial: asset insertion, deletion, publication, remote sync, revision recovery and links require UI. Remote library is not exposed or sent by this endpoint. |
| Project import/export / interoperability | `project`, `export`, `roblox_animation_preflight`, `surface_roblox` | GLB, FBX, SCP and other supported local formats; MCP responses capped 4 MiB. Existing tests verify export paths/preflight. Partial: picker imports, large local exports, custom external source formats, file archives, cloud collaboration not typed; actual Studio import blocked. |
| Project save/recover / history | `undo`, `redo`, `rollback`, `project`, `export` | Main history + one authorized pre-edit project rollback; new transform batch is one normal ordered history item. Partial: recovery UI and external sync sessions remain UI-only. |
| Workspace / shortcut accessibility | None specifically | Unsupported typed MCP shortcut configuration, panel customization, mobile gesture remapping, stylus/palm and TalkBack. |
| Performance / archive paging | `ai_editor_capability` | Read-only hardware/workers + current allocated mesh buffers/texture estimate and submitted frame gap stats, not GPU time; partial. Archive page editing/lazy streaming and user performance-setting changes not typed MCP. |
| Addon SDK | None specifically | Unsupported direct arbitrary addon install/run, network or scripts. Existing declarative add-on editor permissions remain intact. |
| AI worker / job lifecycle | `ai_worker_health`, `ai_job_list`, `ai_job_status`, `ai_job_cancel`, `ai_job_resume` and task-specific tools | Implemented separately by transport and provider owners; authorized remote connection, actual inference, uploaded-asset provenance, reconnect and security evidence are distinct acceptance gates. No hidden worker assumption. |
| Physical Android and Roblox Studio | Not a desktop MCP capability | Blocked unless actual device/Studio access; never infer from unit tests, SwiftShader browser, APK compilation or Luau compilation. |

## New bounded multi-object batch

1. `sculta_ai_scene_query` returns paginated UUIDs, local transforms, exact input vertex/index triangle counts, lock/visibility and hierarchy (not arbitrary `userData`).
2. `sculta_ai_batch_plan` takes JSON steps `[ {"id":"UUID","operation":"move","x":1,"y":0,"z":0} ]`; 1–64 steps, finite transforms, positive non-collapsing scale. Read-only; returns each target before/after and SHA-256 digest of the exact request and current relevant scene state.
3. `sculta_ai_batch_apply` takes the same steps and digest. Native MCP review required. Rechecks editor availability, object/ancestor visibility and locks, topology/rig/animation restrictions, parent and current pose immediately before commit. No asynchronous boundary during commit. On transform error restores all prior poses; on success creates **one** ordered viewport history item. Undo/redo uses that same history, leaves selection unchanged, and refuses stale hierarchy.
4. `ai_asset_query` and `ai_media_summary` return bounded metadata from actual editor host, with no side-effectful upload/export. `ai_procedural_load` uses canonical graph validation and the actual draft's checkpoint. All edits call `granted` before mutation.

Deliberate constraints: independent non-skinned/non-instanced static meshes only; no animated scenes, live modifiers, non-trivial renderable children, locked/hidden ancestors, active tools, archived pages or unbounded graph data. Batch dry-run doesn't evaluate arbitrary editor actions. Project-wide rollback still replaces newer changes by existing documented design; normal grouped undo is preferred. Review timeout and mode revocation remain controlled by the existing `createAccess` guard.

## Reproducible checks

- `node --test tests/ai-mcp-automation.test.mjs`: uses real Three.js meshes and actual memory asset repository, including synthetic failure injection to verify rollback. Does not substitute a fake GPU renderer for editor evidence.
- `CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/ai-mcp-browser.py`: actual live editor mobile-size review; query, inspect asset/media, grouped edit and one undo/redo, stale token rejection, exported GLB and PNG, procedural graph load/metrics. Requires prepared engine/vendor assets and Playwright.
- `node --test tests/mcp-access.test.mjs tests/mcp-tools.test.mjs tests/gap11-runtime-mcp.test.mjs`: existing phone/relay schema parity, authorization and read-only compatibility. Run after regenerating relay definitions via `node scripts/gap14-relay-tools.mjs`.
- Current implementation remains partial for G14.32–36 whole-editor coverage. G14.35/36's bounded supported operations can be independently tested, but this does not promise that arbitrary editor commands compose atomically. G14.39–42 must remain open until full integrated regression and actual benchmark/release evidence.

**Wave 1 evidence:** `ai-mcp-automation.test.mjs` **8/8 passed** (zero skipped). `ai-mcp-browser.py` **passed** in actual Chromium/SwiftShader, 390×844 touch viewport: read-only/declined/stale writes refused, two object edits applied, one main Undo and Redo each restored both, GLB independently parsed from returned real export, PNG returned, local catalog and media queries passed, loaded procedural box evaluated to 12 triangles with exact `[-1,-2,-3]..[1,2,3]` bounds. No JS page errors. The existing meta CSP `frame-ancestors` warning remains (Chromium ignores this directive in HTML meta; deployment should send it as an HTTP header). These demonstrate supported editor paths, not a physical phone, GPU benchmark, or comprehensive MCP coverage.

## Wave 2 coverage expansion

Seven additional typed operations now extend the first seven: `ai_object_inspect` returns explicit mesh UUID material slots (never raw texture bytes), geometry counts and native/imported skeleton identities; `ai_animation_summary` reports editor animation state and paginated imported clip metadata; `ai_asset_history`, `ai_asset_dependencies`, `ai_asset_usage` read real local revision and storage state without blob reads or publication; `ai_metadata_plan` and `ai_metadata_apply` handle up to 64 independent static mesh UUIDs for rename, collection, tags and visibility as **one** undoable Gap16 transaction. Plans don't allocate persistent IDs. The existing Gap16 transaction validates entire hierarchy and captures before/after; applying checks exact digest and current permissions. Locked objects remain protected. Names must be unique; no arbitrary links, hierarchy reparent, unlocking, asset insertion, remote sharing, or scripts accepted. Hidden individual targets can explicitly be shown by a reviewed metadata transaction when their ancestors are visible and unlocked; transform batches still require visible targets.

Unit tests initially **11/11 passed** with no skip; additional cases verify actual local immutable manifest/dependency/usage, multiple material slots + texture metadata and selection preservation, grouped rename/hide/tag edit and existing undo, and invalid/locked/duplicate rejection. Browser expanded to cover explicit object inspection, animation and library usage, metadata transaction and undo/redo, plus actual project export/reopen of the authored procedural graph. Physical Android, external Studio, broad remote assets and all editor controls remain unverified or unsupported.

Wave 2 actual mobile Chromium/SwiftShader editor run passed: approved metadata transaction with one Undo/Redo, explicit mesh color `#ff3300` and 12 triangles, animation summary, local storage usage, existing project export and reopened procedural graph with 12 triangles and exact bounds, plus all Wave 1 checks. Screenshot captured from genuine editor. The stricter follow-up also checks the serialized procedural graph inside the project and confirms a changed scene root after reopen; record separately once rerun completes.

Final Wave 2 test update: **12/12 unit tests passed**, including explicitly showing an individually hidden object and preserving inherited ancestor locks. Strict live Chromium rerun **passed**, confirming exact serialized `proceduralGraph` width and changed root UUID on reopening, with the same 12-triangle metrics after reload. No JS page errors; actual screenshot captured. No physical-device or Studio evidence is claimed.

## Wave 4 incremental extension

Four additional operations: `ai_asset_revision` verifies an exact immutable asset/revision pair and returns safe blob descriptors and pinned dependency references (no contents, raw provenance or download); `ai_asset_reverse_dependencies` returns a bounded local dependency page; `ai_procedural_bake_plan` evaluates the current graph using the existing worker/runtime without changing scene state; `ai_procedural_bake_apply` validates the exact graph digest, re-evaluates, and adds a real editable mesh through the existing single-item insert/undo action rather than replacing the project. A dedicated worker terminates after completing evaluation. Multiple parts, >20,000 triangle single parts, archived pages, busy editors or active tools are refused instead of partially inserted. No full assembly bake or arbitrary graph command claims. **14/14** focused MCP tests passed. Existing actual Chromium GPU parity independently rerun on ANGLE/SwiftShader: seventeen CPU/GPU particle case pairs matched (largest measured error 1.3e-5), shared capped budget matched 290 live particles with 4,319 dropped and no GL errors. This is a software driver, not Mali hardware verification. Await complete context-loss/browser suite status before claiming full parity.

Wave 4 actual 390×844 Chromium editor completed procedural additive bake, verified the original two objects stayed unchanged during dry run, inserted the 12-triangle evaluated mesh after native review, then one Undo and Redo restored the exact before and after scene queries. Existing graph save/reopen still passed. Worker evaluation is capped at 15 seconds and 20,000 triangles / 60,000 vertices / 12 MiB before insertion. The GPU parity context-loss stage also verified exact CPU fallback continuity (including after restoration) and successful new GPU backend (position delta 1.79e-7, zero GL errors). Full legacy renderer and throughput stages were still running when this summary was written.

## Wave 5 machine-readable inventory and GPU verification

[Machine-readable MCP inventory](gap14-mcp-inventory.json) records full typed schemas and the actual initial editor DOM control snapshot, generated from a live 390×844 browser after its local engine and scene load. Exact observed counts: **167** typed tool schemas (**69** read-only, **98** review-gated), **44** individually identified by explicit browser/unit evidence and **123** registered without individual proof in this inventory; **1,616** mounted editor controls in 31 categories, **41** mapped to specific typed equivalents, **1,575** unsupported or not individually mapped (includes form inputs, selection alternatives, UI navigational controls, and operations supported at workflow level). Three separately blocked external validation domains. This is deliberately conservative: it is an inventory of the actual initial state including dynamic mounted controls, not a claim that every tool on every conditional dialog or every possible data-dependent scene row is exposed. The `tested` label distinguishes named test evidence from schema declaration; it never guarantees all operation modes. Script refuses duplicate names or mismatched phone/relay schemas. Reproduction:

```sh
PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node scripts/gap14-mcp-inventory.mjs > docs/gap14-mcp-inventory.json
```

New `ai_render_summary` returns current production render configuration and bounded queue summaries without starting a render or reading media bytes; queue entries distinguish current status from reopen recovery status. **15/15** MCP focused tests passed. Actual MCP call via `__scultaMcpDispatch` during the inventory passed: CPU/raster supported, GPU compute explicitly false, 320×240 CPU, 8 spp, five bounces, empty live queue; no page errors (existing meta CSP warning identified separately).

Legacy GPU suite completed **PASS**: `PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-gpu-browser.mjs`. All 17 CPU/GPU simulation case pairs, shared budget and context loss/restore checks passed; eight rendered preview comparisons had seven exact pixel outputs and two differing pixels in the 10,757 lit-pixel case. 500–25k particle throughput measurements and automatic CPU fallback completed with zero GL or page errors. On the actual **SwiftShader software** renderer, 25k particles with gravity, drag, turbulence and vortex measured median CPU 6.2ms, GPU with pool readback 39.9ms, GPU step plus fence read 38.9ms, so auto detected software and chose CPU. These host measurements are not physical Mali GPU or Android thermal results. Existing driver-only Node tests still skip without Xvfb; the actual browser parity suite is additional evidence, not falsely reported as the same test invocation.

## Wave 6 animation and production rendering integration

`ai_animation_seek` is review-gated and invokes the actual viewport animation timeline API; it refuses active tools, playback, archived pages and invalid times and checkpoints the updated playhead. It does not replace authored keyframes or select a different clip. `ai_render_still` is a read-only actual production still render, using the native CPU Monte Carlo worker or WebGL raster preview backend, returning a bounded PNG without creating a project file, saving, publishing, or changing authored settings. Input capped at 16–512 px dimensions, 1–16 samples, 1–6 bounces, one million pixel-samples and 15-second cancellation timeout. No claims of GPU path tracing or physical phone speed.

**17/17 focused tests passed**. `CHROMIUM_EXECUTABLE_PATH=/path/to/chromium python tests/ai-mcp-render-seek.py` passed in real 390×844 Chromium editor: read-only seek refused, review denial preserved playhead zero, approval sought 2s; CPU 64×48 PNG (1452 bytes, 282 distinct RGB values), raster 64×48 PNG (1379 bytes, 199 distinct RGB values), independently decoded dimensions; before/after authored render config/queue and scene identical, no page errors. Full conditional editor MCP coverage remains partial.

## Wave 7 final inventory and authorization audit

On integrated head `333e92a`, exact phone/relay schema and annotation equality passed: **170 tools** (54 Gap 14 AI tools, 70 read-only, 100 review-gated); the machine-readable inventory matched all 170 schemas, status annotations and 1,618 initial mounted control rows. `node --test tests/ai-mcp-automation.test.mjs tests/mcp-access.test.mjs tests/mcp-tools.test.mjs tests/gap11-runtime-mcp.test.mjs`: **41/41 passed, no skipped or failed**.

The central MCP access guard independently validates the caller's outer schema, denies disabled or unreviewed writes, serializes requests, reviews edits against target selection/revision, snapshots before editing, rechecks target and mode after snapshot, and applies the generation-based permission guard. New explicit-target transform/metadata/bake handlers additionally validate nested data, check digest/scene stability before mutation and use native ordered history. Read-only production still and asset metadata calls do not publish, replace or save authored content. Existing whole-project MCP rollback is a separate deliberate user-reviewed restore operation.

Remaining limitation: legacy generic non-batch editor handlers do not all implement automatic transactional rollback on exception; central access checks the target before delegating, while the `granted()` callback itself checks generation/mode, not the target fingerprint. Long-running operations therefore need their own stale-target checks before mutation. This audit does not certify every legacy operation, every dynamic modal, arbitrary script execution, or arbitrary mixed-tool atomic batches. No physical Android or live Studio acceptance is implied. G14.33–34 remain partial for full coverage: component-level selection/editing/brush/layer operations, all animation curves/NLA/editor-specific controls, full UV/material graph interactions, production queue manipulation/compositor/all format imports, external assets and cloud workflows, arbitrary addons, archived scene editing and all visual/audio graph controls are not fully exposed or individually verified.

### Explicit component selection and native mesh tools
- `ai_component_query` returns paginated vertex coordinates, edges with adjacent-face counts, or triangular face vertex IDs, using the existing mesh topology builder. Its digest binds the mesh UUID, geometry UUID, position/index/UV/mask buffers, current selection, queried component mode, and scene identity.
- `ai_component_select` requires reviewed permission, a fresh digest, and up to 512 distinct explicit IDs; it updates the real selection mode, overlay and editor metadata. No simulated click coordinates.
- `ai_model_plan` and `ai_model_apply` bind the exact native operation/options and selection to a digest. They use the viewport's existing preview and modeling history pathways for refine, ring, slide, loop, knife, dissolve, merge, bridge, fill, snap, soft, normals, cleanup and separate.
- Static independent indexed meshes only (100k vertices/triangles), reject active tools, live modifier dependencies, rigs/animation, shared geometry, shape keys, layers, face sets, unsupported attributes and multires. Each native operation retains its own validity and size checks. Full arbitrary dynamic topology, brush/layer, UV and specialized modal coverage remain open; not a claim that every modeling operation was visually verified.
- Evidence: `node --test tests/ai-mcp-automation.test.mjs` (18/18 at this batch); `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-components.py` (mobile-size touch Chromium, real imported two-mesh project, explicit face selection, permission rejection, stale selection rejection, native refine and exact topology count after undo and redo). No physical Android test.

### Explicit native sculpt layers
- `ai_layer_query` inspects the current selected static mesh in Sculpt mode (40,000 vertex limit), reporting layer names, opacity, lock, active index and whether detail exists without returning raw displacement buffers.
- `ai_layer_apply` reviews and validates the exact current topology, masks, base and layer content digest, previews via `changeLayers`, then calls the native `editLayer`. Supports add, select, rename, opacity, lock, move, duplicate, toggle visibility, split by mask, mirror, merge, remove and bake. Shared meshes and unfinished strokes are rejected. Native sculpt history is preserved.
- Evidence: `node --test tests/ai-mcp-automation.test.mjs` (19/19); `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-layers.py` actual mobile-size Chromium reviewed add/rename, declined approval, stale digest rejection and sculpt undo/redo. No physical Android claim. Detailed brush trajectories and specialized material graph controls remain incomplete.

### Reviewed local asset catalogue writes
- `ai_asset_favorite`, `ai_asset_pin` and `ai_asset_rollback` target explicit local asset IDs and the caller's expected immutable head revision. The native store compares the head inside its actual read-write transaction and rechecks current approval before and after staged writes; cancellation aborts the transaction.
- Pin/unpin is local only. Revision rollback creates a new child revision while retaining all previous history, requires matching asset identifiers and verified source blobs/dependencies, and cannot overwrite newer edits. No cloud publication, arbitrary file access, or scene replacement.
- Evidence: `node --test tests/gap12-storage.test.mjs tests/gap12-host.test.mjs tests/ai-mcp-automation.test.mjs` (38/38, including rollback on permission revocation after staged writes), and `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-assets.py` (actual mobile-size Chromium IndexedDB favorite, rejected permission, stale-head rejection, pin, immutable revision restoration preserving history and unpin). Physical Android/cloud/Studio remain unverified.

### Native PBR property edits
- `ai_material_plan` and `ai_material_apply` preview and apply typed color, metallic, roughness, opacity/transparency and emission changes on an explicit selected standard/physical single-slot material. The digest binds the exact material revision, object UUID, properties and changes. Refuses multiple slots or implicit material conversion; never replaces texture resources. Uses native material history and shared material copy-on-write behavior.
- Evidence: `node --test tests/ai-mcp-automation.test.mjs` (21/21), `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-material.py` (actual imported two-mesh mobile viewport, reviewed PBR edits, rejection and stale digest, undo/redo, untargeted material unchanged). No arbitrary node graph or physical device claim.

### Reviewed native object keyframes
- `ai_keyframe_plan` and `ai_keyframe_apply` record the current explicit selected mesh transform at an exact time (add/replace), or delete exactly one existing key. The digest binds current track, target and parent identities, current pose and playhead. Uses native track normalization and the pre-existing editor animation undo pathway; independent edits to the track invalidate stale history. No rig, imported motion, animated parents, cloth, or live modifiers accepted. No implicit seek or other authored-track loss.
- Evidence: `node --test tests/ai-mcp-automation.test.mjs` (22/22); `CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-keyframe.py` verifies actual mobile editor track creation, exact pose seek at both keys, deletion, rejected/stale approval, native undo and redo. Does not certify keyframe curves, rig constraints, or every animation modality.

### Third swarm inventory checkpoint
Fresh mobile Chromium inventory: 187 tools (77 read-only, 110 reviewed),
59 individually tested, 128 registered without individually enumerated
evidence; 1,649 mounted controls, 75 exact mappings, 1,574 unsupported/unmapped,
3 external blockers. Exact phone and relay schemas. Added 13 native MCP
operations in the component, modeling, layer, local asset, material and object
keyframe domains, plus reconstruction, winding, and rig/LOD audit tools.
Conditional/dynamic panels and complete arbitrary editor workflows remain partial.

## Fourth swarm: 196 tools, scoped native workflows

Exact phone/relay schema parity and a live 390x844 editor inventory give 196
tools (81 read-only, 115 reviewed); 71 explicitly evidenced, 125 registered
without individual proof. The initial DOM has 1,667 controls (76 exact typed
mappings, 1,591 unmapped/unsupported, including navigation and form controls).
New reviewed native tools: ai_stroke_plan/apply (1–32 pressure-aware dabs);
ai_rig_pose_plan/apply (joint limits); ai_rig_key_plan/apply (specific bone
track add/replace/delete); ai_physics_step_plan/apply (paused, bounded, unlinked
rigid-only scene, 1–120 actual solver steps, <=64 bodies). Rig LOD copy adds a
ninth tool and the existing stereo submit gains landmark and volume inputs.
Actual Chromium demonstrated denied review, stale state refusal and native
undo/redo for strokes, rig poses/keys and rigid-body stepping. The physics
operation rejects linked viewport meshes, constraints and non-rigid bodies;
restarts the solver from the documented state, not a live continuation cache.
These are targeted additions, not full editor-wide MCP closure.

```sh
node --test tests/ai-mcp-automation.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-stroke.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-rig-keyframe.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-physics-step.py
```

## Fifth swarm: 208 typed tools

Exact phone/relay schema and live 390x844 editor inventory: 208 typed tools
(87 read-only, 121 reviewed), 85 with individual test evidence, 123 registered
without individual proof. Mounted controls 1,675, 77 exact mapped, 1,598
unmapped/unsupported including navigation and form inputs. Twelve new tools
include explicit shell inspect/remove; aligned limb flow extends existing retopology
geometry operations where supported, plus ten native MCP operations:
ai_vfx_emitter_plan/apply, ai_vfx_key_plan/apply, ai_weight_brush_plan/apply,
ai_sfx_cue_plan/apply, ai_uv_atlas_plan/apply. Actual paused VFX emitter and
timeline changes, staged native selected skinned weight painting with
normalized four-influence cap and exact undo/redo, existing disabled SFX
cue metadata only, and native UV atlas creation for static untextured
meshes verified. All review tokens bind exact authored state and reject stale
or denied actions; no audio synthesis or audition required. Full dynamic
editor coverage remains partial.

```sh
node --test tests/ai-mcp-automation.test.mjs
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-vfx-emitter.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-weight.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-sfx-cue.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-uv.py
```

## Sixth swarm: 218 typed operations

Actual phone/relay parity and mobile editor inventory: 218 tools (91
read-only, 127 reviewed), 95 individually evidenced, 123 not individually
tested. Mounted controls 1,678, 77 direct mappings, 1,601 unmapped or
unsupported (navigation/forms included). Ten new operations:
ai_reconstruct_voxel_quad_copy; ai_render_queue_plan/apply,
ai_asset_package_export/plan/import, ai_compositor_plan/apply and
ai_procedural_node_plan/apply. Actual editor review, stale/deny, native
render queue bounded settings (without starting render), compositor native
undo/redo, portable immutable IndexedDB revisions and exact package
bytes/dependencies with preserve-head atomic import, actual generated
box bounds/native procedural graph undo/redo passed. Portable export
returns bounded bytes, does not upload or write; import explicit reviewed.
All named domains now have supported typed workflows; full dynamic tool
coverage remains open under G14.33/34.

```sh
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-render-queue.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-asset-package.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-procedural-node.py
```

## Seventh swarm: scoped software-core named domain coverage (G14.33/34)

227 exact phone/relay typed tools (96 read-only, 131 reviewed), 104
individually evidenced, 123 registered without individual proof. Live
390x844 inventory: 1,680 controls, 89 exact mappings, 1,591 unmapped or
unsupported (includes forms/navigation). Nine newly verified tools:
ai_face_edit_plan/apply (native extrusion/inset/bevel), ai_modifier_plan/apply
(seven static modifier types, native array edit/bake), ai_ik_plan/apply
(native two-bone and bounded multi-joint kernels, isolated review),
ai_export_preflight (actual GLB/FBX/Roblox native report),
ai_physics_body_plan/apply (native box/sphere collision dimensions/material
and filters, real solver settling near .5m). Actual five mobile workflows
passed denied/stale state and native undo/redo; missing export clip rejects.

Core named domains now individually represented in live native typed
operations: scene/query/transaction, mesh component/topology/modifiers,
sculpt stroke/layer, material/UV, rig/weights/IK, animation/timeline;
physics native rigid step/body, VFX graph emitter/timeline, existing
SFX cue metadata, render queue/still/compositor, procedural graph,
local asset package/revisions, project/import/export/preflight. This meets
the documented core software functionality of G14.33 and G14.34
within the supported workflows. It **does not** mean every editor control
or conditional operation has a typed MCP equivalent. No generic unreviewed
JS dispatch, arbitrary live-target modifier links, follower/cloth/imported
rig IK, live complex/constraint physics solver, all material/format/
dynamic controls or production remote asset workflows certified. No
physical-device or live Studio claims; no audio generated/auditioned.

```sh
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-face-edit.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-modifier.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-ik.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-export-preflight.py
CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/ai-mcp-physics-body.py
```
