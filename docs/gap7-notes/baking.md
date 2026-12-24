# Gap 7 baking notes (G7.29, G7.30, G7.33)

Modules: `physics-bake.mjs` (tracks and caches), `physics-roblox.mjs` (Roblox export and preflight).
Tests: `tests/gap7-bake.test.mjs`.

## G7.29 Rigid and ragdoll track baking
- Samples are resampled to uniform times `t_i = start + i/fps` (computed, not accumulated). Position and scale use lerp, rotation uses slerp.
- Quaternion hemisphere continuity is enforced on the dense stream and again on the kept keys, so there are no sign-flip pops.
- Key reduction is Ramer-Douglas-Peucker with a slerp/lerp reconstruction check against per-channel tolerances (position m, rotation rad, scale).
- Final `maxError` is measured against every dense sample, not assumed. It is reported as `maxError` (position, m) in the contract. Rotation and scale errors go in `provenance.maxRotationErrorRad` and `maxScaleError`.
- Tracks come from `createAnimationTrack`. Ragdoll bakes return a NEW clip appended to a copy of `existingClips`. A duplicate clip id is rejected, so authored clips are never overwritten.

## G7.30 Caches
| Representation | Contract kind | topologyChanging |
|---|---|---|
| per-vertex positions (cloth, soft body) | `vertex-cache` | false |
| morph targets (capped at 128, default 32) | `vertex-cache`, `provenance.representation='morph-targets'` | false |
| fracture, liquid surface, volume mesh | `mesh-sequence` | true |
| smoke, fire, liquid impostor sprite sheet | `flipbook` | optional |

- `topologyChanging: true` with `targetKind: 'skeleton'` is rejected by `validateBakeContract` (`BAKE_TOPOLOGY_SKELETON_MISMATCH`). `checkTopologyLabel` exposes this check.
- `computeTopologyHash` is a double FNV-1a over vertex count, indices and optional UVs. Frames carry checksums. `verifyBakeCache` detects bad checksums, NaN, wrong lengths, hash mismatch, time disorder and a mismatch with the target mesh.
- Flipbooks are marked `notLiveVolumetric`. They are baked 2D approximations.

## G7.33 Roblox export
Verified from the Creator Hub on 2026-12-23:
- Meshes: max 20,000 triangles each, watertight, at most 4 bone influences per vertex, root bone at the origin with no root influences, frozen transforms. Only one animation track can be exported per FBX, so several clips become separate exports.
  https://create.roblox.com/docs/art/modeling/specifications
- `ParticleEmitter.FlipbookLayout` is one of None, Grid2x2, Grid4x4, Grid8x8 or Custom (`FlipbookSizeX`/`FlipbookSizeY`). `FlipbookFramerate` is capped at 30 fps. The texture size must be an exact multiple of the layout. Modes are Loop, OneShot, PingPong and Random.
  https://create.roblox.com/docs/reference/engine/classes/ParticleEmitter
- Texture size: the repo's existing `ROBLOX_LIMITS.maxTextureSize` (2048) is reused. See https://create.roblox.com/docs/art/modeling/texture-specifications. Treat it as unverified for flipbook atlases until it is checked in Studio.
- Collision: Part shapes (Block, Ball, Cylinder) and MeshPart `CollisionFidelity` (Box, Hull, Default, PreciseConvexDecomposition). https://create.roblox.com/docs/reference/engine/classes/MeshPart

Not natively importable, so reported and never silently converted: live XPBD, cloth, soft body, liquid, volume caches, fracture dynamics, vertex-cache and mesh-sequence. The report always carries `nativeLiveSimulationImport: false`. Alternatives offered are a static fragment pack, a flipbook effect, or bake to skeletal/object animation only when the topology is unchanged. Roblox scale keyframes are not supported, so the preflight warns that scale is dropped.

Open (needs real Studio): import and playback of exported FBX animation, MeshPart fragment import, flipbook atlas rendering, and the exact `CollisionFidelity` triangle caps. This pass only covers the file-level checks.

## OSS and spec references
- Blender Alembic, PC2 and Point Cache (vertex-cache and mesh-sequence model, topology-change semantics): https://docs.blender.org/manual/en/latest/files/import_export/alembic.html
- Khronos glTF 2.0 (animation samplers, morph targets, quaternion `xyzw`, linear/step interpolation): https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
- ozz-animation (keyframe reduction with a tolerance, runtime sampling design): https://github.com/guillaumeblanc/ozz-animation
- Roblox Creator Docs (above).
