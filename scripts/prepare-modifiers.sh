#!/usr/bin/env bash
set -euo pipefail
out="$(cd "$(dirname "$0")/.." && pwd)/app/src/main/assets/vendor/modifiers"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"
cd "$tmp"
unpack() {
  local file
  file=$(npm pack "$1" --ignore-scripts --silent)
  echo "$2  $file" | sha256sum -c -
  tar -xzf "$file"
}
unpack manifold-3d@4.0.0 156cb8f8e693d1b13bf3702618cd17ba0e3779133584d1160d4b3295ef4bfa65
install -m 0644 package/manifold.{js,wasm} "$out"
install -m 0644 package/LICENSE "$out/manifold-LICENSE.txt"
unpack meshoptimizer@0.23.0 258da90dab31909ae483d5f4d7d2003d2dafca53453924183d12fce0e1e587b7
install -m 0644 package/meshopt_simplifier.module.js "$out"
install -m 0644 package/LICENSE.md "$out/meshoptimizer-LICENSE.txt"
