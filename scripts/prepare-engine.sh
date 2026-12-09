#!/usr/bin/env bash
set -euo pipefail

VERSION="${SCULTA_VERSION:-0.4.6}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TEMP_DIR"' EXIT

TARBALL="$(npm pack "sculta-3d@${VERSION}" --pack-destination "$TEMP_DIR" --silent)"
tar -xzf "$TEMP_DIR/$TARBALL" -C "$TEMP_DIR" package/lib/edge.mjs package/wasm/sculta.wasm
mkdir -p "$ROOT/app/src/main/assets/engine"
install -m 0644 "$TEMP_DIR/package/lib/edge.mjs" "$ROOT/app/src/main/assets/engine/sculta-edge.mjs"
install -m 0644 "$TEMP_DIR/package/wasm/sculta.wasm" "$ROOT/app/src/main/assets/engine/sculta.wasm"
printf 'Prepared Sculta %s WASM engine (%s bytes).\n' "$VERSION" "$(wc -c < "$ROOT/app/src/main/assets/engine/sculta.wasm" | tr -d ' ')"
