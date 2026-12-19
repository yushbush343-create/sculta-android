# Gap 2 sculpting roadmap

Base: 691b725. Colab local development; push only after completion.

- [x] Audit initial sculpt modules and prepare pinned dependencies.
- [x] Establish baseline: 543/543 tests.
- [x] Add initial connectivity regression tests (5).
- [x] Implement initial strict directed-edge connectivity and validation.
- [ ] Integrate connectivity with dynamic topology operations and validate large meshes.
- [x] Initial spatial grid and dirty vertex relocation (standalone).
- [x] Optional spatial grid in brush core, cancellation and history.
- [ ] Wire index lifecycle into viewport and benchmark; remove full-buffer copy where safe.
- [ ] Edge split, collapse, flip, relaxation, adaptive tessellation and topology undo.
- [ ] Sparse adaptive voxel remeshing and attribute reprojection.
- [ ] High-resolution sculpting and memory benchmarks.
- [ ] Advanced brushes and custom brush creation.
- [ ] Sculpt layers and multiresolution.
- [ ] Anatomy tools.
- [ ] Automatic retopology and animation validation.
- [ ] Mask, symmetry, deformation, stylus and palm rejection reliability.
- [ ] Full APK and physical Android verification.

Current verification: 553/553 Node tests; connectivity is a standalone foundation, not yet wired into viewport. Generated assets excluded from commits.
