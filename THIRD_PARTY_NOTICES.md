# Third-party notices

This application packages the Sculta WebAssembly modeling engine from `sculta-3d@0.4.6`.

- Upstream source: https://github.com/wrong-nebula/sculta
- Upstream package: https://www.npmjs.com/package/sculta-3d
- Upstream license: GNU General Public License version 3 or (at your option) any later version (`GPL-3.0-or-later`).

The corresponding license text is included in `LICENSE`. Preserve this notice and the license when redistributing the app or its source.

## Three.js

The Android runtime includes selected modules from [Three.js r180](https://github.com/mrdoob/three.js/tree/0af9729d0c143a86a1d725d6e2c3ad83301f3f34), prepared by `scripts/prepare-engine.sh` with local import paths. Preserve [the MIT copyright and permission notice](app/src/main/assets/licenses/three-MIT.txt) in distributions. FBX import uses its `FBXLoader` and NURBS helpers, with the bundled [fflate 0.8.2](https://github.com/101arrowz/fflate) (`libs/fflate.module.js`, [MIT notice](app/src/main/assets/licenses/fflate-MIT.txt)).
