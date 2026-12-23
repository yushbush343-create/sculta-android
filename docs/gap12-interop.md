# Gap 12 assembly interoperability evidence

Tests use original small geometry fixtures, no downloaded assets. Scope: library package restore to supported existing GLB and binary FBX render assets; no custom format import into Roblox Studio.

## Reproduce

`node --test tests/gap12-roblox.test.mjs` (after preparing the existing Three dependency).
Set `GAP12_INTEROP_DIR=/path/to/output` to retain generated GLB/FBX fixtures; existing folder required.

Each test constructs original geometry with Three.js, exports actual GLB, captures a Sculta project assembly, stores its content-addressed revision in a memory library, exports and imports its complete package into another library, verifies exact source GLB bytes through assembly inspection, then loads the recovered scene through Three GLTFLoader. The recovered scene is exported again through the existing GLTFExporter and Sculta binary FBX exporter (single selected animation take). Preflight checks finite positions, maximum 20,000 triangles per mesh and 2,048 Scene units per mesh dimension (one unit intended as one stud), normalized four-slot skin weights, materials and nesting.

Independent Blender 4.3.2 background imports:

| Asset | Format | Imported geometry | Materials | Armatures / bones | Actions |
|---|---|---|---:|---|---:|
| NestedCabinet | GLB | 2 meshes, 12 triangles | 2 | 0 / 0 | 0 |
| NestedCabinet | FBX | 2 meshes, 12 triangles | 2 | 0 / 0 | 0 |
| RiggedWalker | GLB | Character mesh 12 triangles; Blender adds its 80-triangle Icosphere display shape | 1 | 1 / 2 | 1 |
| RiggedWalker | FBX | 1 mesh, 12 triangles | 1 | 1 / 2 | 1 |

The nested model material primitives may import as separate mesh objects; this is acceptable for this fixture. The two-bone character includes authored weighted geometry and a one-second animation. Neither result is a Roblox character-avatar certification or a physical-device test.

Official references: [Roblox mesh specifications](https://create.roblox.com/docs/art/modeling/specifications), [Studio Importer](https://create.roblox.com/docs/studio/importer), [artist onboarding](https://create.roblox.com/docs/onboarding/artists). A single FBX take is selected intentionally; full Sculta project behavior (constraints, editing metadata, morph mappings, effects, audio, procedural graphs) stays in the library package and is not claimed to execute in Studio. Unsupported shaders, physics and effects are not represented as native Roblox behavior.

Roblox Studio import/runtime remains unverified. No asset upload occurred.
