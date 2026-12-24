# Gap 8 sources

No third-party code or art was copied into Gap 8, with one possible exception to credit:

| Source | Licence | Where | How |
|---|---|---|---|
| "Hash without sine" form, D. Hoskins (https://www.shadertoy.com/view/4djSRW) | MIT | `vfx-volume-render.mjs` shader `hash()` | the well-known form and constants; revision not verified |
| Sculta `gap7` at `cecd271` | this repository | `volume-solver.mjs`, `volume-render.mjs`, `physics-contract.mjs` and two tests | copied unchanged, so a later merge of gap7 does not conflict |

## Candidate audit

Checked on 2026-12-23, read-only over the web. Nothing was downloaded into the repository, and **nothing in this list is integrated by the materials module**. Other modules record their own reuse in their notes.

- Revision: the `HEAD` commit that `git ls-remote` returned that day. "not verified" means no revision or no licence text could be checked.
- Licence: read in the project's own licence file or licence page, unless the row says otherwise. Other files inside a project can carry other terms; that was not audited.
- Status: `audited` = licence read, not needed now; `selected` = first choice if the need comes up; `integrated` = code or assets really came from it; `rejected` = do not take from it.
- Sculta is GPL-3.0-or-later. Art that reaches an exported file must be CC0 (`docs/THIRD_PARTY.md`).

## Code and techniques

| Candidate | Licence | Checked revision | Status | Reason |
|---|---|---|---|---|
| [EffectCraft](https://github.com/storytold/effectcraft) | MIT or Apache-2.0 | `49de2faf493ff8191977f49cf1c1d56cd04c8974` | audited | A Rust motion-graphics compositor, not a WebView particle library |
| [FigCraft](https://github.com/storytold/figcraft) | Apache-2.0 (GitHub label only; licence file not read) | `8a5c462f8bdc80a5356182d29219079750101aa1` | rejected | A Rust interface-design tool. It does not cover particle materials |
| [The Book of Shaders](https://github.com/patriciogonzalezvivo/thebookofshaders) | All rights reserved | `5a537e76d7367dbbcda537723394b5dc03114449` | rejected | The licence forbids redistribution. No text or code copied |
| [three.js examples](https://github.com/mrdoob/three.js) | MIT | `0afe8702092e61fe4e42aaaae21eeabcb1d3c8a0`; the app stays on r180 | audited | The app already ships the r180 library. No example code was taken for materials |
| [Godot demo projects](https://github.com/godotengine/godot-demo-projects) | MIT | `64e8cd6dd1495acf1dfa1461d632b9b18abeab0e` | audited | Godot scenes and shader language; would need rewriting |
| [godotshaders.com](https://godotshaders.com/license/) | Per shader: CC0, MIT, GPL-3.0 or "Shadertoy port" | no site revision | audited | Each shader needs its own check. Shadertoy ports default to CC BY-NC-SA 3.0 and must be refused |
| [Effekseer](https://github.com/effekseer/Effekseer) | MIT | `b5700082b49bc5f919610880dafddc90211a9a4e` | audited | A full runtime with its own format; a second effect engine beside the contract |
| [three.quarks](https://github.com/Alchemist0823/three.quarks) | MIT | `9d0445c5949c7da570f412ad7007efecd0357886` | selected | The closest match for three.js particles, but a new dependency. Use as the comparison if Sculta's renderer falls short |
| [LYGIA](https://github.com/patriciogonzalezvivo/lygia) | Prosperity 3.0.0 (noncommercial) or Patron | `5a0a52309830c71c67782699d0e92d73f28f42ef` | rejected | The noncommercial term conflicts with the GPL |
| [ashima/webgl-noise](https://github.com/ashima/webgl-noise) | MIT | `6abed1e77ed1e18b181627c35f688eb30c9fe75e`; the author points to [stegu/webgl-noise](https://github.com/stegu/webgl-noise) `22434e04d7753f7e949e8d724ab3da2864c17a0f` | selected | First choice if simplex or curl noise is needed. Not used: the lattice noise already in `surface-graph.mjs` was enough |
| [WebGL-Fluid-Simulation](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) | MIT | `a2d292931f19d9b3b9f564e23e6c32729d2121c3` | audited | A 2D fluid. Sculta has its own volume solver from Gap 7 |
| [Mantaflow](http://mantaflow.com/download.html) | Apache-2.0, stated on the download page | not verified | audited | An offline C++/Python solver, not for a phone |
| [Rete.js](https://github.com/retejs/rete) | MIT | `2aae19950180dc12725306f06c0440f64473bd21` | audited | A node-editor dependency; the contract asks for none. The editor area decides |
| [LiteGraph.js](https://github.com/jagenjo/litegraph.js) | MIT | `0555a2f2a3df5d4657593c6d45eb192359888195` | audited | Same as Rete.js |
| [Blender](https://github.com/blender/blender) | GPL, per `COPYING`; individual files not checked | `fd544825489ae00bc60451a5adcd85de71648eef` (GitHub mirror) | audited | Nothing here needs its code |
| [Babylon.js](https://github.com/BabylonJS/Babylon.js) | Apache-2.0 | `2e1d46e447e81259402867a65a2323314db53a5e` | audited | A second 3D engine |
| [Bevy](https://github.com/bevyengine/bevy) | MIT file read; other licence options not checked | `83c7de065a30d15dda51580fd612bd0f498b825a` | audited | A Rust engine |
| [Hanabi](https://github.com/djeedai/bevy_hanabi) | MIT file read; other licence options not checked | `e5d32795d0c1f70c5730661ddf79cb53d3ce3b6d` | audited | GPU particles for Bevy, not for this WebView runtime |
| [OpenVDB](https://github.com/AcademySoftwareFoundation/openvdb) | Apache-2.0 | `d59cb0cbb4cc48a363d21892ed2ff0f216bdc4af` | audited | Sparse volumes in C++; too large for the bounded grids used here |
| [NVIDIA Flow, original](https://github.com/NVIDIAGameWorks/Flow) | NVIDIA Source Code License (1-Way Commercial) | `5f7db82d72bb7427ea09d14b50aaed276e553632` | rejected | A vendor licence, not an open-source one, so not safe to combine with GPL code |
| NVIDIA Flow in [PhysX](https://github.com/NVIDIA-Omniverse/PhysX) | BSD-3-Clause at the repository root; no separate licence found in `flow/` | `f87feb8a733d81fe168e427656bdcc11be104187` | audited | Desktop GPU code, not WebGL2 |

## Art

| Candidate | Licence | Checked revision | Status | Reason |
|---|---|---|---|---|
| [holokat/game-assets](https://github.com/holokat/game-assets) | MIT for its own art, per README and `LICENSE` | `3d07a13c4c300c5e5b19388f77ae90346b4568d2` | audited | Has 6 by 6 fire and smoke sheets that suit the importer, but MIT art would put a notice duty on exported files |
| [Zuujis effects](https://github.com/zuujis-cc0/free-game-assets-effects) | CC0-1.0 | `88e94d3c7cc3f2193571ceb69735b62b7d1996f9` | selected | 48 pixel effects as sprite strips. First choice for testing the importer on real art; origin of each file not checked |
| [Kenney](https://kenney.nl/support) | CC0, stated on the support page | no site revision | selected | Good source of particle sprites later. Check the licence file in each pack |
| [OpenGameArt](https://opengameart.org/content/faq) | Per item; several licences | no site revision | audited | Only items marked CC0, with their page recorded one by one |
| [Poly Haven](https://polyhaven.com/license) | CC0 | no site revision | audited | HDRIs, textures and models, not effect sheets |
| [ambientCG](https://docs.ambientcg.com/license/) | CC0-1.0 | no site revision | audited | Surface materials, not effect sheets |

No art was taken because the module draws its own textures in code.

## Swarm integration follow-up

No new external source or art copied. Uses existing Sculta modules and Three.js r180. The follow-up integrates swept collision origins, local BVH pruning, bounded scene-colour/depth targets, emitter-wide graph material outputs, sprite records and runtime thumbnails, graph-authored presets, and worker shock intervals. Standard geometric and rendering methods are independently implemented. The license audit above remains unchanged.

The second swarm continues with existing Three.js r180 native buffer APIs, internal geometry/worker/editor changes and the pinned Sculta Rust fork. Official Luau 0.751 is an external QA compiler, not bundled or copied. No new dependencies or artwork added.
