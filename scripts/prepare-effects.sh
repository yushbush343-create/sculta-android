#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --ignore-scripts --no-audit --no-fund
dest=app/src/main/assets/vendor/jolt
mkdir -p "$dest"
cp node_modules/jolt-physics/dist/jolt-physics.wasm-compat.js "$dest/jolt.mjs"
cp node_modules/jolt-physics/LICENSE "$dest/"
