#!/usr/bin/env bash
set -euo pipefail

VERSION="${SCULTA_VERSION:-0.4.6}"
THREE_VERSION="${THREE_VERSION:-0.180.0}"
SCULTA_RUST_REF="${SCULTA_RUST_REF:-00e82449f6bc806a746f0d839e329c84250fed1c}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

if ! command -v cargo >/dev/null 2>&1; then
  echo "Rust/Cargo is required to build Sculta from the Android Rust fork." >&2
  exit 1
fi
if command -v rustup >/dev/null 2>&1 && ! rustup target list --installed | grep -qx 'wasm32-unknown-unknown'; then
  rustup target add wasm32-unknown-unknown
fi
if ! rustc --print target-list | grep -qx 'wasm32-unknown-unknown'; then
  echo "The wasm32-unknown-unknown Rust target is unavailable. Install it with rustup target add wasm32-unknown-unknown." >&2
  exit 1
fi

RUST_DIR="${SCULTA_RUST_DIR:-}"
if [[ -z "$RUST_DIR" ]]; then
  RUST_DIR="$TEMP_DIR/sculta-androidrust"
  git init "$RUST_DIR" >/dev/null
  git -C "$RUST_DIR" remote add origin https://github.com/yushbush343-create/sculta-androidrust.git
  git -C "$RUST_DIR" fetch --depth 1 origin "$SCULTA_RUST_REF"
  git -C "$RUST_DIR" checkout --detach FETCH_HEAD
fi
if [[ ! -f "$RUST_DIR/Cargo.toml" ]]; then
  echo "SCULTA_RUST_DIR must point to the root of sculta-androidrust." >&2
  exit 1
fi

echo "Building Sculta Rust fork at $SCULTA_RUST_REF…"
cargo build --locked --profile wasm-release --target wasm32-unknown-unknown -p sculta-wasm --manifest-path "$RUST_DIR/Cargo.toml"
WASM_PATH="$RUST_DIR/target/wasm32-unknown-unknown/wasm-release/sculta_wasm.wasm"
if [[ ! -s "$WASM_PATH" ]]; then
  echo "The Rust build did not produce $WASM_PATH." >&2
  exit 1
fi

# Keep the upstream pure-WebAssembly JS wrapper; the fork preserves its C-ABI.
NPM_TARBALL="$(npm pack "sculta-3d@${VERSION}" --pack-destination "$TEMP_DIR" --silent)"
mkdir -p "$TEMP_DIR/edge"
tar -xzf "$TEMP_DIR/$NPM_TARBALL" -C "$TEMP_DIR/edge" package/lib/edge.mjs
mkdir -p "$ROOT/app/src/main/assets/engine"
install -m 0644 "$TEMP_DIR/edge/package/lib/edge.mjs" "$ROOT/app/src/main/assets/engine/sculta-edge.mjs"
install -m 0644 "$WASM_PATH" "$ROOT/app/src/main/assets/engine/sculta.wasm"

# Bundle only the Three.js runtime modules used by the viewport. No CDN is
# required at runtime, so the app remains usable offline and keeps its CSP.
THREE_TARBALL="$(npm pack "three@${THREE_VERSION}" --pack-destination "$TEMP_DIR" --silent)"
mkdir -p "$TEMP_DIR/three"
tar -xzf "$TEMP_DIR/$THREE_TARBALL" -C "$TEMP_DIR/three" \
  package/build/three.module.js \
  package/build/three.core.js \
  package/examples/jsm/controls/OrbitControls.js \
  package/examples/jsm/loaders/GLTFLoader.js \
  package/examples/jsm/utils/BufferGeometryUtils.js \
  package/examples/jsm/lights/RectAreaLightTexturesLib.js \
  package/examples/jsm/lights/RectAreaLightUniformsLib.js \
  package/examples/jsm/exporters/GLTFExporter.js \
  package/examples/jsm/loaders/FBXLoader.js \
  package/examples/jsm/libs/fflate.module.js \
  package/examples/jsm/curves/NURBSCurve.js \
  package/examples/jsm/curves/NURBSUtils.js

VENDOR="$ROOT/app/src/main/assets/vendor/three"
mkdir -p "$VENDOR/examples/jsm/lights" "$VENDOR/build" "$VENDOR/examples/jsm/controls" "$VENDOR/examples/jsm/loaders" "$VENDOR/examples/jsm/utils" "$VENDOR/examples/jsm/exporters"
install -m 0644 "$TEMP_DIR/three/package/build/three.module.js" "$VENDOR/build/three.module.js"
install -m 0644 "$TEMP_DIR/three/package/build/three.core.js" "$VENDOR/build/three.core.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/controls/OrbitControls.js" "$VENDOR/examples/jsm/controls/OrbitControls.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/loaders/GLTFLoader.js" "$VENDOR/examples/jsm/loaders/GLTFLoader.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/utils/BufferGeometryUtils.js" "$VENDOR/examples/jsm/utils/BufferGeometryUtils.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/lights/RectAreaLightTexturesLib.js" "$VENDOR/examples/jsm/lights/RectAreaLightTexturesLib.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/lights/RectAreaLightUniformsLib.js" "$VENDOR/examples/jsm/lights/RectAreaLightUniformsLib.js"
install -m 0644 "$TEMP_DIR/three/package/examples/jsm/exporters/GLTFExporter.js" "$VENDOR/examples/jsm/exporters/GLTFExporter.js"

mkdir -p "$VENDOR/examples/jsm/libs" "$VENDOR/examples/jsm/curves"
for file in loaders/FBXLoader.js libs/fflate.module.js curves/NURBSCurve.js curves/NURBSUtils.js; do
  install -m 0644 "$TEMP_DIR/three/package/examples/jsm/$file" "$VENDOR/examples/jsm/$file"
done

# r180 FBXLoader assumes the X, Y and Z curves of a property share their key times. Exporters that drop
# redundant keys (Blender's default) then lose whole rotations. Give the three curves the same times first.
FBX_LOADER="$VENDOR/examples/jsm/loaders/FBXLoader.js"
sed -i 's/this\.parseAnimationCurves( curveNodesMap );/& scultaAlignCurves( curveNodesMap );/' "$FBX_LOADER"
grep -q 'scultaAlignCurves( curveNodesMap )' "$FBX_LOADER" || { echo "FBXLoader changed; update the curve patch." >&2; exit 1; }
cat "$ROOT/scripts/fbx-align-curves.js" >> "$FBX_LOADER"

for module in \
  "$VENDOR/examples/jsm/loaders/FBXLoader.js" \
  "$VENDOR/examples/jsm/curves/NURBSCurve.js" \
  "$VENDOR/examples/jsm/curves/NURBSUtils.js" \
  "$VENDOR/examples/jsm/controls/OrbitControls.js" \
  "$VENDOR/examples/jsm/loaders/GLTFLoader.js" \
  "$VENDOR/examples/jsm/utils/BufferGeometryUtils.js" \
  "$VENDOR/examples/jsm/lights/RectAreaLightTexturesLib.js" \
  "$VENDOR/examples/jsm/lights/RectAreaLightUniformsLib.js" \
  "$VENDOR/examples/jsm/exporters/GLTFExporter.js"; do
  sed -i "s/from 'three'/from '..\/..\/..\/build\/three.module.js'/g; s/from \"three\"/from \"..\/..\/..\/build\/three.module.js\"/g" "$module"
done

printf 'Prepared Sculta %s fork WASM (%s bytes) and Three.js %s viewport modules.\n' \
  "$VERSION" "$(wc -c < "$ROOT/app/src/main/assets/engine/sculta.wasm" | tr -d ' ')" "$THREE_VERSION"
bash "$ROOT/scripts/prepare-modifiers.sh"
bash "$ROOT/scripts/prepare-effects.sh"
