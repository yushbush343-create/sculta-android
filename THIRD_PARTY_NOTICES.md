# Third-party notices

This application packages the Sculta WebAssembly modeling engine from `sculta-3d@0.4.6`.

- Upstream source: https://github.com/wrong-nebula/sculta
- Upstream package: https://www.npmjs.com/package/sculta-3d
- Upstream license: GNU General Public License version 3 or (at your option) any later version (`GPL-3.0-or-later`).

The corresponding license text is included in `LICENSE`. Preserve this notice and the license when redistributing the app or its source.

## Three.js

The Android runtime includes selected modules from [Three.js r180](https://github.com/mrdoob/three.js/tree/0af9729d0c143a86a1d725d6e2c3ad83301f3f34), prepared by `scripts/prepare-engine.sh` with local import paths. Preserve [the MIT copyright and permission notice](app/src/main/assets/licenses/three-MIT.txt) in distributions. FBX import uses its `FBXLoader` and NURBS helpers, with the bundled [fflate 0.8.2](https://github.com/101arrowz/fflate) (`libs/fflate.module.js`, [MIT notice](app/src/main/assets/licenses/fflate-MIT.txt)).

## Other packaged components

| Component | Version | License | Prepared by | License text in the app |
| --- | --- | --- | --- | --- |
| [cloudflared](https://github.com/cloudflare/cloudflared) (arm64 binary, resolver path patched) | 2026.12.0 | Apache-2.0 | `scripts/prepare-cloudflared.sh` | `assets/licenses/cloudflared-Apache-2.0.txt` |
| [fflate](https://github.com/101arrowz/fflate) (from the Three.js package) | bundled with Three.js r180 | MIT | `scripts/prepare-engine.sh` | `assets/licenses/fflate-MIT.txt` |
| [JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js) | per `package-lock.json` | MIT | `scripts/prepare-effects.sh` | `assets/vendor/jolt/LICENSE` |
| [manifold-3d](https://github.com/elalish/manifold) | 4.0.0 | Apache-2.0 | `scripts/prepare-modifiers.sh` | `assets/vendor/modifiers/manifold-LICENSE.txt` |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | 0.23.0 | MIT | `scripts/prepare-modifiers.sh` | `assets/vendor/modifiers/meshoptimizer-LICENSE.txt` |
| MakeHuman assets (`assets/human`) | commits in the license file | CC0-1.0 | `scripts/bake-human.py` | `assets/licenses/MakeHuman-assets-CC0-1.0.txt` |
| ez-tree growing rules and tree shapes (`make-core.mjs`, `tree-presets.mjs`) | `dcf309bd` | MIT | adapted by hand, no textures | `assets/licenses/ez-tree-MIT.txt` |
| Droid Sans Bold and Droid Serif Bold (`assets/fonts/droid-*.json`) | three.js 0.180.0 | Apache-2.0 | copied from `three/examples/fonts/droid` | `assets/licenses/droid-fonts-Apache-2.0.txt` |
| KayKit models (`assets/models`) | commits in the license file | CC0-1.0 | `scripts/pack-starter-models.py` | `assets/licenses/KayKit-CC0-1.0.txt` |
| three-particles example effects (values in `js/vfx-open-effects.mjs`) | `f54737cabfec` | MIT | `scripts/import-open-effects.mjs` | `assets/licenses/three-particles-MIT.txt` |
| Pixi particle-emitter example effects (same file) | `0fffdd9d18ca` | MIT | `scripts/import-open-effects.mjs` | `assets/licenses/pixi-particle-emitter-MIT.txt` |
| [EffectCraft](https://github.com/storytold/effectcraft) bubble and star burst motion (`js/vfx-presets.mjs`) | `4d57c38` | MIT | rewritten as effect settings | `assets/licenses/effectcraft-MIT.txt` |

AI model weights are not packaged in the app. Their pins and licenses are recorded in `docs/gap14-provenance.json`.
