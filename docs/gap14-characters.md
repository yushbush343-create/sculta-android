# Gap 14 character, rigging and motion evidence

Local character recipes wrap the existing Sculta CC0 human asset and procedural creature systems, not a neural human-generation model. Select a preset and editable control overrides in AI Studio, preview the validated recipe, then explicitly approve scene replacement. Existing face/eye/mouth, hair, wardrobe, rig, geometry and animation data stay editable via the inherited character editor. Source recipe and provenance are attached to Body. Human clothing and hair use bundled data and existing fitting; creature generator has distinct anatomies and authored locomotion clips.

Rig proposal inspects selected geometry using existing humanoid silhouette or side-aware creature template algorithms. Manual landmark overrides are supported. Binding creates a separate skinned copy with native insert undo, preserving the original mesh. This avoids destructive topology/animation changes. A proposal is not a guarantee of anatomical quality on arbitrary poses.

Motion prompts are deliberately constrained to walk, wave, idle/breathe plus speed/placement. Fitted humanoid walk uses the inherited IK gait with bone-estimated foot dimensions. Imported BVH/GLB/FBX references are retargeted with the existing Gap 6 solver; root extraction, floor contact/foot locking, reduction and manual maps remain available. Bone keys are authored tracks with main Undo/Redo; stale edits are rejected. Native editor combined-timeline audit samples an isolated skeleton copy, including imported, object and facial channels, joint limits, collapsed/compressed faces, stretched/compressed edges and floor drop. It is a diagnostic, not continuous scene/cloth collision validation.

The optional CPU worker provider `reference-motion-json` normalizes caller-owned version-1 motion JSON with bounded bones, times, keys, hierarchy, finite transforms, easing and scale validation. It neither fetches remote models nor executes imported code. Output is a `motion.json` asset consumed by the editor worker-apply operation. Provider output and local prompt output are not neural inference.

## Reproducible checks
- `node --test tests/gap14-character-motion.test.mjs`: 9 targeted tests passed, including strict control values, full rig/skin geometry, explicit scene replacement permission, malformed payload, stale undo, loading actual BVH fixture + reference retarget/root/foot locking, humanoid override and fitted gait.
- `python tests/gap14-motion-provider.py`: 3 passed.
- `CHROMIUM=/tmp/chromium node tests/gap14-character-browser.mjs`: mobile Chromium editor created real investigator (2,429 body triangles, 17 native bones, requested height 1.82m, saved recipe and clothing). Applied a local wave slowly: 3 native tracks, shoulder quaternion z=0.405 at 1s. Undo→0 tracks and redo→3; GLB animation round-trip max position error 3.80e-8m, max angle difference 0°, project JSON exactly matched. Exported 3.2 MB project then reopened with identical 17 bones/3 tracks. The separate rig diagnostic sampled 22 poses: zero invalid skin weights, zero collapsed faces, peak two compressed faces and world-floor drop 0.0042m; 22/22 samples have some strain. This explicitly does not certify deformation quality.
- `CHROMIUM=/tmp/chromium GAP14_EXISTING_PROJECT=/tmp/g14/character-qa/investigator.scultaproject node tests/gap14-character-browser.mjs`: fresh browser import of that saved project and actual touch reference workflow passed with zero page errors. Retargeted the repository-owned synthetic BVH fixture (3 seconds), mapped 17/17 bones, travel scale 0.918, left 3/right 4 detected contacts; reported planted drift 0.0719→0m for both. Root motion extracted in place, pelvis lowering 0.0307m. Key reduction 1,547→517 with max sampled position error 0.0072m and angle 0.82°. This is a controlled fixture, not real captured motion or general collision clearance.
- `CHROMIUM=/tmp/chromium node tests/gap14-character-assets-browser.mjs` and `blender -b -t 2 --python tests/gap14-character-blender.py`: four actual editable geometry/animation benchmark GLBs plus 960px WebGL posed stills, generated on cloud CPU concurrently with development. Zero invalid positions, normalized weights worst error <4.6e-8 across all four. Separate Blender 4.3.2 reimport confirms all four armatures and actions (additional helper mesh in Blender).

| Asset | Triangles (Sculta) | Bones (GLB) | Selected clip | Generated in | Blender actions |
|---|---:|---:|---|---:|---:|
| Investigator | 20,203 | 18 | Walk | 8.49s | 1 |
| Night nurse | 22,878 | 18 | Wave | 4.98s | 1 |
| Hound | 4,616 | 22 | Walk | 15.76s | 4 |
| Spider | 4,696 | 31 | Run | 22.62s | 4 |

Visual review: Investigator has coherent fitted jacket and textures. Night nurse has visible sleeve/skin overlap in the raised-arm benchmark; the legacy low-detail garment fit is imperfect. Hound/Spider use mobile meshes (faceted silhouettes). These are existing parametric assets, not proof of production-realism, arbitrary automatic rigging, neural motion or Roblox Studio import. Phone not tested. A naive global/padded sleeve change was rejected: the rest and sampled pose signed nearest outer-triangle probe did not independently establish a reliable improvement, so no blanket inflation or hidden-body removal was introduced.

## Licensing and provider research
- [MakeHuman asset/code license](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md): official asset data is CC0; program source AGPL. This change only uses the already bundled, attributed CC0 assets and in-tree Sculta GPL-3.0 code (see Gap 3 records), not a new copy of AGPL code. No external dependencies installed for the local character adapter.
- [Human Motion Diffusion Model](https://github.com/GuyTevet/motion-diffusion-model): MIT source, separately licensed dependencies such as SMPL/SMPL-X, PyTorch3D, CLIP and datasets; checkpoint usage/commercial/license terms have not been established. Joint trajectories need a rotation/skeleton solve. No code, dataset, checkpoints or weights imported; MDM is a research candidate, not an available provider. The safe JSON result contract can accept an independently licensed/verified model provider later.

## Wave 4 geometry-derived creature skeleton proposals

The AI Studio now refines existing quadruped/spider templates from observed geometry: deterministic ground-contact clusters on each side, approximate hips and knees from bounded surface bands/sectors, and ankle centers from observed contact base. +Z forward, Y up, and separable contacts are required; ambiguous/flat geometry returns a reviewed template fallback. Manual overrides must name existing joints and stay within the model bounds plus 3% tolerance. The side-aware weighting solver is re-run on fitted landmarks. Opposite-side leakage and disconnected bones are checked using native rig validation.

Acceptance benchmark: on existing synthetic known-rig fixtures, recover four quadruped or eight spider contacts; summed Euclidean foot landmark error must be <55% of the original bounding-box template; validated normalized skin binding, zero wrong-side vertices and zero disconnected bones. Both passed: quadruped 0.43077→0.17372m summed error (59.7% lower), spider 1.29422→0.17490m (86.5% lower). These are benchmark-specific landmark results, not general automatic anatomical accuracy or proof of collision-free animation. Hip/knee estimates remain approximate. No claim about heavily occluded, flying or arbitrary poses.

`node --test tests/gap14-creature-fit.test.mjs tests/gap5-binding-g503.test.mjs`: 13/13, including editable known manual landmark and invalid/ambiguous inputs. Existing Gap5 fixture and randomized rig tests preserved. No garment changes.

Mobile Chromium actual editor fixture insertion, joint proposal, explicit manual ankle override, rigged-copy binding, original geometry preservation and main Undo/Redo passed both classes with zero page errors: `CHROMIUM=/tmp/chromium node tests/gap14-creature-fit-browser.mjs`. Quadruped 19 bones, four contacts, ankle-to-nearest observed surface mean/max 0.0434/0.0451m, max weight normalization error 3.54e-8. Spider 26 bones, eight contacts, mean/max 0.02186/0.02195m, max error 3.73e-8. A continuous slab was added as negative fixture: false clustered contacts are rejected. These are static fixture fits; arbitrary rig deformation and mobile hardware remain unverified.

## Wave 5 editable appearance controls and project persistence

The AI Studio now has an explicit **Edit appearance of selected human** action. It routes the selected generated Body recipe to the existing Person Generator's recall controls without changing the live mesh. The existing generator requires scene replacement confirmation before regenerating; saved sculpt edits/animation are not silently carried to a newly regenerated character. This keeps the original editor's full face, eyes, mouth, groom and wardrobe controls rather than duplicating them.

`node --test tests/gap14-character-motion.test.mjs`: 10/10, including exact conversion of appearance options back to the original generator controls.

`CHROMIUM=/tmp/chromium node tests/gap14-character-recall-browser.mjs`: real saved Investigator project opened in mobile-size Chromium; recall restored height 1.82m, jaw width 25, iris #5b6b4a, teeth stain 20, quiff #2e221b, jacket/jeans/brown leather shoes. Native editor controls changed nose width to 30, lip fullness to 25, iris #297aae, teeth stain 55, bob hair #6a3520 and sweater #395c68, then regenerated after confirmation. Output had actual body, eyes, teeth, lashes, bob hair mesh, knit sweater, jeans and shoes (17 native bones). Exported a 4.4 MB Sculta project and reopened the complete modified recipe and rig exactly; zero page errors. This verifies the existing human appearance integration and edit-by-regeneration, not arbitrary neural face reconstruction nor destructive mesh-edit preservation under regeneration.

## Wave 6 facial morph keyframes with existing animation timeline

Fixed the deferred face fitting callback: after human asset preparation, the original selected mesh, viewport, scene root, geometry and recipe must still match before edits; changed context fails explicitly. Added a targeted five-identity stale-selection regression.

`node --test tests/gap14-character-motion.test.mjs tests/original-face-motion.test.mjs`: 13/13 pass, including original shared-skeleton facial detail behavior. Actual mobile Chromium test (`CHROMIUM=/tmp/chromium node tests/gap14-face-browser.mjs`) opens the AI-generated investigator, fits ten real expression targets on the same Body UUID without replacing it, keeps prior three authored bone tracks and 17-bone rig, keys neutral at 0 s and Blink L=1/AA=0.6 at 0.5 s. Saved/reopened project preserves both facial keys and three authored bone tracks exactly. Actual GLB export contains Expression weight channels for Body, Teeth and Lashes. Roblox Studio compatibility is not implied by glTF/FBX export.
Binary FBX shape export passed: valid Kaydara FBX binary with BlendShapeChannel and d|DeformPercent animation records, 7,712,416 bytes; GLB 2,714,928 bytes. Complete browser workflow had zero page errors.
Independent Blender 4.3.2 import (`blender -b -t 2 --python tests/gap14-face-blender.py`) passed both formats. Both contained three shaped meshes, actual body with 11 shape keys including basis and the ten fitted targets, armature >=17 bones, facial Expression and walk actions. GLB Blender names body mesh Mesh_0 under Body armature; FBX Body.001. Test selects the actual non-detail body mesh by named target keys and vertex count rather than node-name equality. FBX omits neutral/unused shape deltas on detail meshes (Teeth 6 keys, Lashes 9, actual Body 11); not a full arbitrary cross-format equivalence claim.

## Third swarm: authored constraints, final contact audit and bounded collision cleanup

The AI motion adapter now clamps final authored keys to the actual editor's configured absolute XYZ joint-axis limit (degrees), so the stored/exported keys do not silently bypass a viewport-only constraint. This is the inherited Euler convention, not anatomical swing/twist limits. The solver preserves the original detected foot contact intervals and measures the final authored pose at twice the nominal source sample rate (bounded by the frame/key budget). Drift and floor-clearance estimates are therefore measured after key reduction, root extraction, relocation and joint clamping. The optional drift bound requires travelling motion and detected contacts; in-place motion slides by design. Floor violation measures the ankle/toe clearance relative to rest, not skin penetration.

Optional static collision checks use the actual Gap 7 physics document's explicit static box colliders (fallback body box sizes where no explicit collider exists), transformed to world AABBs. The selected rig's root-parent world matrix maps skeleton segments into the same frame. Every sampled segment is intersected with a conservative box expansion. Dynamic/kinematic bodies, sensors, non-box shapes, skeletal self-contact, garments, mesh surfaces and continuous collision are excluded. Rotated boxes use conservative world bounds, so false positives can occur. This is not a complete scene collision or dynamic avoidance solver.

With an explicit positive maximum root shift, the adapter searches at most 32 horizontal whole-clip translations (four radii and eight directions, maximum two world units); the first clear sampled candidate is applied to actual editable root position keys and independently re-audited. Other tracks are preserved. Upright transforms are required to preserve rig-floor clearance. Preview reports the proposed offset; application requires confirmation for the bounded relocation and rejects an unresolved collision before replacing keys. This relocates the complete path rather than rerouting at a specific time, does not ensure the original start/end location, and is not suitable when fixed world-space foot anchors must remain unchanged. Contact drift/clearance bounds are still evaluated after relocation.

- `node --test tests/gap14-character-motion.test.mjs tests/gap14-creature-fit.test.mjs`: 19 tests passed at Wave 4. In a final targeted actual 3 s BVH regression, travelling max planted drift was 0.01188182 rig units and clearance proxy violation 0.00199843. Artificial hip/knee locks degraded those to 0.65006533/0.11504017; explicit limits rejected the clip. Same authored travelling BVH with a 0.07-unit static body box at initial hip had 6 sampled intersections, cleared by a 0.25-unit horizontal root shift in one attempt; planted drift and floor clearance were unchanged within 1e-7, satisfying 0.02/0.01 bounds.
- `node --test tests/gap6-mocap.test.mjs tests/gap6-retarget-continuity.test.mjs`: 39/39 passed after additive native contact-span metadata.
- `CHROMIUM=/tmp/chromium GAP14_COLLISION_CHECK=1 GAP14_RELOCATE_CHECK=1 GAP14_EXISTING_PROJECT=<saved investigator.scultaproject> node tests/gap14-character-browser.mjs`: actual mobile Chromium preview detected 242 sampled collisions across 121 poses against a deliberately placed static shoulder box. Strict apply without relocation rejected and preserved prior keys. Opt-in 1-unit relocation found a clear 0.25-unit shift in six attempts, 242→0 and actual authored root offset [-0.1767767,0,-0.1767767]. Disabling collision checking then retargeted the real repository fixture with 17/17 bones and 517 keys, zero page errors. This verifies sampled static cleanup on supported rigs; time-local path planning, full-body/cloth collision resolution and learned motion inference remain open.

## Fourth swarm: registered rig LOD and sampled corrective validation

A native registered rig LOD copy preserves exact retained weights, bone IDs
(remapped to independent copy), transform and motion tracks with native
undo/redo. Actual browser fixture 288→144 triangles, 169→97 vertices, two
bones, two keyframes, three sampled silhouette IoUs 1.0. Mixed-weight test
reopened the Sculta project with both source and LOD. Independent Blender
import found 288/144 triangle meshes, two vertex groups, 143/71 mixed-weight
vertices, two independent two-bone armatures and two actions (10 fcurves
each). Bounds and stale attributes are checked before copy. Complex
morph/follower/material rigs and full arbitrary animation validation remain open.

The native manual corrective suggestion samples current and nearby ±10°
poses; candidate must not increase any strain category. Actual mobile-size
editor elbow.L at Y=150° reduced compressed faces 16→15 with no other
category worse; native rest positions unchanged and corrective reopened.
Blender independently imported the 18-bone armature and new corrective shape
key. Legacy saved-project multi-corrective audit now matches playback.
Invalid amount, disconnected/stale chain refuse before modifying a prior
corrective. No general anatomical/garment deformation guarantee.

```sh
node --test tests/gap14-geometry.test.mjs tests/limb.test.mjs tests/skinned-clip-audit.test.mjs
CHROMIUM=/tmp/chromium node tests/gap14-registered-rig-lod-browser.mjs
CHROMIUM=/tmp/chromium node tests/gap14-character-browser.mjs
```

## Fifth swarm: scoped native skin weighting and joint validation (G14.24)

Actual fitted quadruped/spider rigs received native touch weight painting
with exact undo/redo, normalized maximum error 3.45e-8/3.35e-8, manual
120-degree request clamped to authored 35-degree limit, keyed opposing bends.
Project reopen preserved indices, limits and track counts; maximum weight
perturbation 2.33e-10. Blender 4.3.2 imported both 19/26-bone rigs, skinned
geometry and actions. Deliberately aggressive manual painting exposes strain
(e.g. spider one collapsed face, four compressed), accurately diagnosed
rather than hidden. Original bind feet posed +/-35/70 degrees without risk
in measured categories, but extreme 120-degree rotations exposed failures.

An explicit optional bind-proposal refinement tests 35/70/120-degree
isolated poses and branch-local influence weights; accepts measurable
improvement only when no sampled strain category worsens. Spider 14 flagged
vertices, 216 candidates: at 35 degrees stretched edges 7→5; at 70 degrees
compressed faces 7→5 and stretch 28→25; at 120 degrees compressed faces
14→9 and stretch 56→45, compressed edges 3→2, collapsed faces unchanged
at 2. Quadruped no safe improvement, original preserved. Actual preview,
reviewed copy and undo/redo passed. Existing user-painted weights are not
silently changed. Supported human/creature weighting, joint limits,
manual override and measured corrective workflows are software-verified.
Extreme arbitrary anatomy, garment intersections and all-pose deformation
quality remain limitations. G14.25 learned motion inference remains open.

```sh
node --test tests/gap14-creature-fit.test.mjs tests/gap14-creature-weight-repair.test.mjs
CHROMIUM=/tmp/chromium GAP14_CREATURE_REFINE_CHECK=1 GAP14_CREATURE_DEFORM_CHECK=1 node tests/gap14-creature-fit-browser.mjs
```

## Sixth swarm: sampled multi-clip editable rig LOD (G14.18)

Detached registered rig LOD audits sample up to 16 authored clips, 5 samples
per clip plus three independent poses, bounded 4,096 keys; actual native
TRS channels only, unsupported bound channels refuse. Real mixed-weight
two-bone native LOD 288→144 triangles, 2 authored clips sampled (13 poses
total), minimum silhouette 1.0, retained position error 0, no sampled
strain. Original and output preserve two native timeline keyframes, undo/
redo and Sculta project reopen. Independent Blender import: two separate
2-bone armatures, 288/144 triangle skinned meshes, six actions (right/up
clips for both; two native timelines). Explicit unsupported morph and
follower guards verified. Existing native UV unwrap/baking, static LOD
and actual registered-rig LOD/deformation checks meet supported software
scope. Complex morph/follower topology, production dense rigged reduction
and exhaustive continuous animation sampling remain unsupported.

## Sixth swarm: neutral matrix motion and explicit text grammar (G14.25)

Existing reference-motion worker accepts versioned local-rotation-matrices
format with ordered skeleton, proper row-major orthonormal rotations,
Y-up metric root translations, 2–7,201 frames and <=100k keys. Strict JSON,
finite values, determinant +1, sign-continuous quaternion conversion,
periodic cancellation. Synthetic 14-bone 31-frame motion converted 434
keys, .36m root translation; 170→179→181→190-degree rotations preserve
continuity. Actual mobile editor imported and mapped 14/17 bones, 527→47
editable keys, GLB roundtrip max position 3.527e-7m, angle 0, project tracks
exact. Real 2.5MiB GLB and 7.2MiB binary FBX imported in Blender 4.3.2
with 18-bone armature and Timeline/walk actions, 170 curves each. Existing
BVH workflow passed. Grammar adds explicit right/left wave, rejects
contradictory modifiers and honors in-place root semantics.

Potential learned candidate (research only): NVIDIA Kimodo
https://github.com/nv-tlabs/kimodo (source Apache-2.0), model card
https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2 separately under
https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/.
No model weights downloaded, exact dependencies/checkpoint format and
redistribution/training-data requirements remain to be audited; no actual
adapter inference or integration claimed. The neutral format is independent
of any model. G14.25 learned generation remains open.

## Seventh swarm: portable external motion and stationary sequences

Offline converter `python scripts/gap14-convert-motion-npz.py SAMPLE.npz skeleton.json output.json`
accepts authorized numeric NPZ local_rot_mats [T,J,3,3], root_positions
[T,3], explicit ordered versioned skeleton, FPS, right-handed Y-up/+Z meter
basis. Bounded archive/expanded size, exact ZIP entries, preflight NPY
header shape/dtype/product byte count, allow_pickle=False, strict proper
rotations/finite input and source SHA evidence. Forged billion-frame tiny
archive, duplicate entries, object/pickle data, reflections, unsupported
basis and extra data refuse. This is offline external reference conversion,
not registered learned inference. User imports output JSON via AI Studio
reference path at scale1.

Actual synthetic 31x14 rotation NPZ converted 49KiB normalized editable
data, 14/17 mapping, 47 keys, GLB sampled 3.66e-7m/0°, project exact, GLB
and binary FBX independently imported into Blender (18 bones, Timeline
and walk, 170 curves each). Explicit stationary text sequence "wave left
then breathe slowly then wave right" produces one 9.142857s native timeline,
17 tracks, rest joins and correct left/right pose; only 2–6 wave/idle/
breathe clauses supported, unsupported motion refused. GLB sampled
worst all-rig positional error .000540m, angular .10355°, within explicit
1mm/.2° sampled-resampling test budget; project records exact tracks.
No actual Kimodo or other pretrained model output generated: G14.25 open.

```sh
python tests/gap14-motion-npz.py
python tests/gap14-motion-provider.py
node --test tests/gap14-character-motion.test.mjs
```

### Ninth swarm: candidate external learned-motion artifact review

See [compact SprongMotion candidate](gap14-sprongmotion-candidate.md) for pinned
model/runtime identity and independent binary inspection. A deliberate reference
BVH option validates the upstream format, centimetre scale and 22-joint / 20 fps
layout, maps ankle/toe semantics, records the exact digest, and retargets to native
editable keys while distinguishing compatible artifact from authenticated model
inference. Actual mobile Chromium loaded a synthetic ten-frame fixture,
applied 17 tracks/34 keys and restored the exact track count with Undo/Redo.
Worker JSON validation and immutable asset binding reject corrupted or stale
results before mutation. No model weights were installed or executed.
