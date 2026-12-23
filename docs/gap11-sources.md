# Gap11 source and license audit

Existing Sculta code GPL-3.0-or-later; reuse only version-pinned compatible modules. No imported upstream implementation or external assets in the initial workstream preflight.

| Candidate | Revision / license | Use decision |
|---|---|---|
| Three.js | r180 / 0.180.0, MIT; existing notice | Existing viewport, triangulation, mesh types and GLB export; no new dependency |
| Manifold | 4.0.0, pinned package SHA256 156cb8f8e693d1b13bf3702618cd17ba0e3779133584d1160d4b3295ef4bfa65; existing bundled license | Existing boolean implementation, only supported topology |
| meshoptimizer | 0.23.0 MIT; existing notice | Existing simplification tools |
| FastNoiseLite | 785f37a9ad76e283586a379675085f2063ae03f7 MIT | Research terrain noise; no source imported |
| Terrain3D | ea9067bfcecf8f91d2db0cf96697b4ff7010f5a7 MIT | Research regions/chunking; Godot-specific code not copied |
| WorldEngine | c2c365489bb094a5a1a4525bb7adc035f44c9395 MIT | Climate/hydrology concepts; no Python stack imported |
| poisson-disk-sampling | 9536e50c682c8e1d5a5add44a729b7414a276c61 MIT | Research minimum-distance placement; no source imported |
| WFC | https://github.com/mxgmn/WaveFunctionCollapse MIT code only | Constraint layout concept; no upstream assets/code |
| Recast Navigation | https://github.com/recastnavigation/recastnavigation zlib | Research walkability; no imported files |
| OSM2World | https://github.com/tordanik/OSM2World current MIT, older versions differ | Road/building concept only; no OSM data or files |
| Runions et al. | https://www.algorithmicbotany.org/papers/colonization.egwnp2007.html | Space colonization research, independently implemented |
| Bridson | https://www.cs.ubc.ca/~rbridson/docs/bridson-siggraph07-poissondisk.pdf | Spatial sampling concept, independently implemented |
| Blender | https://github.com/blender/blender GPL-covered | Geometry nodes/field concepts; no direct port this batch |

No new source files from upstreams in preflight. Source decisions, dependencies and any later imported notices must be recorded before claiming a port. Candidate entries are research, not evidence that an implementation is complete.
