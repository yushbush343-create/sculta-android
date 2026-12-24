# Gap 14: AI-assisted modeling, reconstruction, quality control and MCP

Branch `gap14`, created from `integratedgaps` at a1d9ed8, the only branch that contains every other gap (no `gap14` branch or roadmap existed).
Baseline on that commit with the pinned engine built: 2,947 tests, 2,945 passed, 0 failed, 2 skipped.
Contracts: [gap14-contract.md](gap14-contract.md). A phase is crossed out only with evidence. An open phase says what is missing.

## Roadmap
Each phase requires real editor integration, tests, documentation and reproducible evidence.

#### Foundation and text-to-3D
- [ ] G14.01 Audit current AI/MCP coverage, baseline tests and hardware capabilities.
- [ ] G14.02 Define provider interfaces, asset contracts, job lifecycle and provenance.
- [ ] G14.03 Implement provider registry, capability detection and local/remote worker adapters.
- [ ] G14.04 Build mobile AI workspace with prompt, references, progress, preview and cancellation.
- [ ] G14.05 Integrate at least one licensed text-to-3D pipeline (direct or text-to-image-to-3D), with reproducible seeds.
- [ ] G14.06 Support prompt constraints, dimensions, styles, negative prompts where supported, and variant generation.
- [ ] G14.07 Convert generated results into editable meshes, materials and scene objects; distinguish mesh from splat-only output.

#### Image reconstruction
- [ ] G14.08 Single-image reconstruction with foreground masks and camera assumptions.
- [ ] G14.09 Multi-image ingestion, camera calibration, matching and registration.
- [ ] G14.10 Dense reconstruction, fusion, mesh extraction and scale calibration.
- [ ] G14.11 Texture projection, seam correction and visibility-aware blending.
- [ ] G14.12 Confidence maps, missing-view warnings and user-guided correction; never claim hidden geometry is recovered exactly.

#### Characters and topology
- [ ] G14.13 Parametric human and creature generation with editable proportions.
- [ ] G14.14 Face, eyes, mouth, hair and clothing integration with existing character tools.
- [ ] G14.15 Mesh diagnostics: degeneracy, non-manifold edges, intersections, normals and disconnected components.
- [ ] G14.16 Automated cleanup, hole repair and topology correction with before/after metrics.
- [ ] G14.17 Retopology with edge-flow constraints, silhouette preservation and editable output.
- [ ] G14.18 UV unwrapping, baking, LODs and deformation-ready topology validation.

#### Textures and PBR
- [ ] G14.19 Prompt/reference texture generation with UV-aware projection and seam handling.
- [ ] G14.20 Generate editable base color, roughness, metallic, normal and optional height/AO maps with correct color spaces.
- [ ] G14.21 Material consistency across views, tileable textures, masks and regional regeneration.
- [ ] G14.22 Integrate existing material editor, texture compression, baking and asset library.

#### Rigging and animation
- [ ] G14.23 Automatic skeleton proposal for humanoids and supported creature classes.
- [ ] G14.24 Skin weighting, joint constraints and deformation tests; manual override.
- [ ] G14.25 Text-to-motion and reference-motion adapters with editable keyframes.
- [ ] G14.26 Retargeting, root motion, foot locking and collision-aware cleanup.
- [ ] G14.27 Integrate existing animation graph, facial tools and timeline; validate exports.

#### Autonomous visual inspection
- [ ] G14.28 Render deterministic multi-view turntables, wireframes and material diagnostics.
- [ ] G14.29 Combine geometric metrics and optional vision-language critique against explicit user intent.
- [ ] G14.30 Implement bounded inspect–plan–edit–render loops with rollback and measurable improvement criteria.
- [ ] G14.31 Provide comparison views, user approval for destructive changes and stop conditions for stalled quality.

#### MCP and automation
- [ ] G14.32 Inventory every editor tool and publish a coverage matrix (implemented, tested, blocked, unsupported).
- [ ] G14.33 Expose typed MCP operations for scene, mesh, sculpt, materials, rigging and animation.
- [ ] G14.34 Extend MCP to physics, VFX/SFX, rendering, procedural nodes, assets, import/export and other integrated editor features.
- [ ] G14.35 Add scene queries, selection, screenshots, tool discovery, capability negotiation and structured errors.
- [ ] G14.36 Implement multi-object automation, atomic batches, undo/redo, dry runs and permission checks.
- [ ] G14.37 Add asynchronous job start/status/cancel/resume, durable checkpoints and idempotent retries.
- [ ] G14.38 Implement authenticated persistent endpoint configuration, reconnect, health checks and safe background behavior.

#### Integration and release
- [ ] G14.39 End-to-end benchmarks, cross-gap regression and Roblox-compatible mesh/rig/animation export.
- [ ] G14.40 Android APK, physical-device touch and memory/thermal tests, interruption and recovery tests.
- [ ] G14.41 Security, license, model provenance, malformed-input and endpoint isolation audit.
- [ ] G14.42 Final acceptance matrix, reproducible demo assets, documentation, build artifacts and verified commit.

