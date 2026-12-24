# Third-party registry

What Sculta takes from outside, where it came from, under which terms, and what happens if it has to go. Runtime notices for the engine stay in `THIRD_PARTY_NOTICES.md`.

Rule for generated characters: only CC0 art may end up in a file the user exports. App code is GPL-3.0-or-later, so GPL, LGPL, MIT, BSD and Apache code can be combined with it.

## Art used in generated humans

| Source | Version | Exact files | Licence and evidence | Used for | Changed by Sculta | Fallback |
|---|---|---|---|---|---|---|
| [MakeHuman](https://github.com/makehumancommunity/makehuman) base data | `a8bc2d54ff0ac92e78ff71431b1023eda42bf482` | `makehuman/data/3dobjs/base.obj`, `targets/**`, `rigs/default.mhskel`, `rigs/default_weights.mhw`, `poseunits/face-poseunits.*` | CC0 1.0. `LICENSE.md` puts everything under `data/` that is part of the core assets in CC0; text shipped as `assets/licenses/MakeHuman-assets-CC0-1.0.txt` | Body mesh, body and face shapes, asymmetry shapes, face poses | T-pose, levelled shoulders, mannequin smoothing, reduction to 9,920 and 18,182 triangles, painted base layer, proportion solver | Previous baked `base.bin` in git history |
| [MPFB2](https://github.com/makehumancommunity/mpfb2) | `30c159e` | `src/mpfb/data/rigs/standard/rig.game_engine.json`, `weights.game_engine.json`, `src/mpfb/data/textures/mpfb_*.jpg` | CC0. The weights file carries `"license": "CC0"`; `LICENSE.ASSETS.md` covers the textures. The add-on's code is GPLv3 and is not used | Collarbone, finger and toe weights, region masks for skin | Jaw and eye bones, half-angle, roll, twist and collarbone followers | 17-joint weights from the base rig, still offered as "Light" |
| [MakeHuman system assets](https://files2.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip) | `makehuman_system_assets_cc0.zip`, September 2020 | every `sys/` path in `scripts/human/catalog.py`, the skins `young`, `middleage` and `old` of both sexes, `eyes/high-poly` | CC0. Pack name, pack index, and a header in every file: "explicitly released as CC0 in september 2020" (Data Collection AB, Joel Palmius, Jonas Hauquier) | Ten hairstyles, most clothes, shoes, hats, teeth, tongue, brows, lashes, eyes, skin textures, lighter bodies | Fitted to the T-pose, closed cloth with thickness, reduction, logos and labels painted out, textures cropped, skin made neutral and covered by the base layer | Garments cut from the body (`garments.mjs`), locks from `human-hair.mjs` |
| [MakeHuman community packs](https://static.makehumancommunity.org/assets/assetpacks.html) `shirts01`, `pants01`, `dress01`, `hair01` | page number of each item in `scripts/human/catalog.py` | T-shirt, sweater, wool trousers and two dresses by MargaretToigo; hair by Cortu Johnstone (3) and culturalibre (2) | CC0 in the pack index and again in the header of each `.mhclo` | More hair and clothes | Same as above | Drop the item from the catalogue |

An item ships only when its pack index and its own file header both say CC0. Provenance check for the system assets: 122 of the 338 files were first read from the MakeHuman 1.1.1 tarball, whose release licence is AGPL. They were kept only because each is byte-identical (CRC-32 and size) to the same file in the official CC0 pack. The other 216 came from the CC0 pack directly.

## Code

| Source | Version | Licence | Used for | Fallback |
|---|---|---|---|---|
| [sculta-3d](https://github.com/wrong-nebula/sculta) | 0.4.6 fork at `00e82449f6bc806a746f0d839e329c84250fed1c` | GPL-3.0-or-later | WebAssembly modelling engine | none, core |
| [three.js](https://github.com/mrdoob/three.js) | 0.180.0 | MIT | Rendering, glTF and FBX reading | none, core |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 0.10.1 | MIT | Development tests only | three.js raycaster |
| [manifold-3d](https://github.com/elalish/manifold) | 4.0.0 | Apache-2.0 | Booleans | none |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | 0.23.0 | MIT | Reduction in the app and in the bake | none |
| [jolt-physics](https://github.com/jrouwe/JoltPhysics.js) | 1.1.2 | MIT | Rigid bodies | none |
| [cloudflared](https://github.com/cloudflare/cloudflared) | see `scripts/prepare-cloudflared.sh` | Apache-2.0 | Optional MCP tunnel | local network only |

## Methods implemented from papers

| Paper | Used for |
|---|---|
| Kavan, Collins, O'Sullivan, *Automatic Linearization of Nonlinear Skinning*, 2009 | Half-angle follower bones that bring ordinary skinning close to dual quaternions |
| Kavan et al., *Skinning with Dual Quaternions*, 2007 | Reference in the deformation report |
| Müller et al., *XPBD: Position-Based Simulation of Compliant Constrained Dynamics*, 2016 | Small-steps XPBD soft-body and cloth solvers (`softbody-solver.mjs`, `cloth-solver.mjs`) |
| Macklin & Müller, *Position Based Fluids*, 2013 | PBF/SPH liquid preview solver (`liquid-solver.mjs`) |
| Stam, *Stable Fluids*, 1999 & Fedkiw, Stam, Jensen, *Visual Simulation of Smoke*, 2001 | Eulerian gas solver with vorticity confinement (`volume-solver.mjs`) |
| Rycroft, *Voro++* (BSD ref) / convex half-space clipping | Seeded Voronoi fracture authoring (`fracture-core.mjs`) |
| Constant-volume muscle belly on two attachments, a textbook model | Moving muscles: the belly thickens by the root of how much it shortens |
| Mitchell, *Spectrally Optimal Sampling for Distribution Ray Tracing*, 1991 | Best-candidate sampling: even hair follicles in a fixed order |
| Kolluri, *Provably Good Moving Least Squares*, 2005 | Height over skin and clothes from points with normals, which hair rests on |
| Müller et al., *Position Based Dynamics*, 2007; Macklin et al., *XPBD*, 2016; Macklin et al., *Small Steps in Physics Simulation*, 2019 | The two cloth solvers and their comparison |
| Verlet chains as in the [VRM spring bone specification](https://github.com/vrm-c/vrm-specification/tree/master/specification/VRMC_springBone-1.0) | Loose hair, skirts and tails. Sculta's own code with a gravity balance, contact with the skin itself and baked tracks |
| Two-bone inverse kinematics by the law of cosines, a textbook method | Planted feet in walks and creature clips |

## Measured against, nothing shipped

| Source | Version | Terms | Used for |
|---|---|---|---|
| [ANSUR II](https://www.openlab.psu.edu/ansur2/), US Army Natick, 2012 | public files, 4,082 men and 1,986 women, read from the copy at [senihberkay/us-army-ansur-ii](https://github.com/senihberkay/us-army-ansur-ii) | US Government work approved for public release | Girth trends, lengths and head sizes of real people. The bake and `tests/body-survey.test.mjs` hold a few dozen summary numbers, no records |
| [opensim-models](https://github.com/opensim-org/opensim-models) `arm26.osim` (adapted from a model by Kate Holzbaur) and `gait2392_thelen2003muscle.osim` (Delp, Loan, Hoy, Zajac, Topp, Rosen, Thelen, Anderson, Seth) | `d9b05d47` | CC BY 3.0, stated in each file | Length of a muscle at each joint angle, as the yardstick in `tests/muscles.test.mjs`. Sculta's attachments are its own, so exported characters carry no attribution duty |
| [OpenSim](https://pypi.org/project/opensim/) | 4.6 | Apache-2.0 | Reading those lengths, outside the repository |
| Arm girth relaxed and flexed: [Talavera-Hernández et al. 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12221942/), [Monterrosa-Quintero et al. 2026](https://pmc.ncbi.nlm.nih.gov/articles/PMC13692339/) | — | figures cited | How much an arm swells when flexed |

## Looked at and not used

| Candidate | Version | Licence | Why not |
|---|---|---|---|
| [MB-Lab](https://github.com/animate1978/MB-Lab) | `063bff0` | AGPL-3.0 for code and base meshes | Its terms would reach every exported character |
| [Blender Studio Human Base Meshes](https://download.blender.org/demo/asset-bundles/human-base-meshes/) | 1.4.1 | CC0 | Excellent topology but no rig, no shapes and no mouth. Replacing the base would lose more than it gains, and the audit shows topology is not the fault |
| [Quaternius Universal Base Characters](https://quaternius.com/) | page checked, not downloaded | CC0 | Stylised, no face, no shape targets |
| [creature-kit](https://github.com/kblood/creature-kit) | `5e4612f` | MIT | Read as a reference for foot timing. Nothing copied |
| [anyCreature](https://github.com/Ariescar/anyCreature) | `5b627fa` | MIT | Generates skeletons only, weaker than `monster.mjs` |
| [eidoverse-video](https://github.com/SkyeShark/eidoverse-video) | `0be523c` | AGPL | Licence |
| [three-vrm](https://github.com/pixiv/three-vrm) | `d381848` | MIT | Spring bones need VRM data. Sculta writes baked tracks instead. Its integration step was compared with ours |
| [Procedural-Creature-Generator](https://github.com/ChiranjivMalhi/Procedural-Creature-Generator), [procedural-character-engine](https://github.com/KurikLeonid/procedural-character-engine) | `86c535e`, `0875318` | no licence file | Rights cannot be shown |
| Newsboy cap and paper bag by jujube, Mycenaean tunic by WDG | community packs `hats01`, `dress01` | unclear | The pack index says CC0, the header inside each file says AGPL3. Left out until the authors settle it |
| System shoes 05 and 06 | system pack | CC0 | The textures show real brand marks. CC0 does not cover trademarks |
| System shoes 03, hair 1 by Faydaen, tiered dress by MargaretToigo | system pack, `hair01`, `dress01` | CC0 | Nearly the same as shoes 04; hair cards too rough next to the fifteen styles kept; the two halves of the dress do not meet at the waist |
| Game rips and marketplace bodies | — | unclear | Rights cannot be shown |

## Updating

`python3 scripts/bake-human.py <makehuman> <mpfb2> <asset packs>` rebuilds every file from checkouts of the sources above. Change the commit here and in the script together, rebuild, then run `npm run check` and the human touch suites.
