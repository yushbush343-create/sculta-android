# Third-party registry

What Sculta takes from outside, where it came from, under which terms, and what happens if it has to go. Runtime notices for the engine stay in `THIRD_PARTY_NOTICES.md`.

Rule for generated characters: only CC0 art may end up in a file the user exports. App code is GPL-3.0-or-later, so GPL, LGPL, MIT, BSD and Apache code can be combined with it.

## Art used in generated humans

| Source | Version | Exact files | Licence and evidence | Used for | Changed by Sculta | Fallback |
|---|---|---|---|---|---|---|
| [MakeHuman](https://github.com/makehumancommunity/makehuman) base data | `a8bc2d54ff0ac92e78ff71431b1023eda42bf482` | `makehuman/data/3dobjs/base.obj`, `targets/**`, `rigs/default.mhskel`, `rigs/default_weights.mhw`, `poseunits/face-poseunits.*` | CC0 1.0. `LICENSE.md` puts everything under `data/` that is part of the core assets in CC0; text shipped as `assets/licenses/MakeHuman-assets-CC0-1.0.txt` | Body mesh, body and face shapes, asymmetry shapes, face poses | T-pose, mannequin smoothing, reduction to 9,920 and 18,182 triangles, painted base layer, proportion solver | Previous baked `base.bin` in git history |
| [MPFB2](https://github.com/makehumancommunity/mpfb2) | `30c159e` | `src/mpfb/data/rigs/standard/rig.game_engine.json`, `weights.game_engine.json`, `src/mpfb/data/textures/mpfb_*.jpg` | CC0. The weights file carries `"license": "CC0"`; `LICENSE.ASSETS.md` covers the textures. The add-on's code is GPLv3 and is not used | Collarbone, finger and toe weights, region masks for skin | Jaw and eye bones, half-angle, roll, twist and collarbone followers | 17-joint weights from the base rig, still offered as "Light" |
| [MakeHuman system assets](https://files2.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip) | `makehuman_system_assets_cc0.zip`, September 2020 | listed in `scripts/human/catalog.py` | CC0. Pack name and `.mhclo` headers (Data Collection AB, Joel Palmius, Jonas Hauquier) | Hair, clothes, shoes, hats, teeth, tongue, brows, lashes, eyes, skin textures, lighter bodies | Fit to the T-pose, closed cloth with thickness, reduction, logos removed, textures cropped, skin made neutral and covered by the base layer | Garments cut from the body (`garments.mjs`), locks from `human-hair.mjs` |
| MakeHuman community assets | per item, node numbers in `scripts/human/catalog.py` | Dresses, T-shirt, sweater and trousers by MargaretToigo, tunic by WDG, hair by Cortu, culturalibre and Faydaen, bag and cap | CC0 stated for each item in the pack's JSON index | More hair and clothes | Same as above | Drop the item from the catalogue |

Provenance check for the system assets: 122 of the 338 files were first read from the MakeHuman 1.1.1 tarball, whose release licence is AGPL. They were kept only because each is byte-identical (CRC-32 and size) to the same file in the official CC0 pack. The other 216 came from the CC0 pack directly.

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
| Müller et al., *Position Based Dynamics*, 2007; Macklin et al., *XPBD*, 2016 | Cloth and hair motion comparison |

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
| Game rips and marketplace bodies | — | unclear | Rights cannot be shown |

## Updating

`scripts/bake-human.py` and `scripts/bake-wear.py` rebuild every file from checkouts of the sources above. Change the commit here and in the script together, rebuild, then run `npm run check` and the human touch suites.
