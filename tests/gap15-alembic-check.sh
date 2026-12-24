#!/usr/bin/env bash
# Actual Alembic, mobile Chromium project roundtrip, and independent Blender bake QA.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${BLENDER:=blender}"
: "${PYTHON:=python3}"
OUT="${1:?supply new output directory}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
run(){ "$BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 --python "$@"; }
run tests/gap15-alembic-fixture.py -- "$OUT"
run scripts/gap15-alembic-bridge.py -- --trusted-input "$OUT/fixed.abc" "$OUT/fixed.glb" --start 1 --end 5 --fps 24
run tests/gap15-alembic-independent.py -- "$OUT/fixed.abc.json" "$OUT/fixed.glb"

# Negative fixture must fail for intended reason; no output or sidecar.
if run scripts/gap15-alembic-bridge.py -- --trusted-input "$OUT/changing.abc" "$OUT/changing.glb" --start 1 --end 5 --fps 24 >"$OUT/changing.log" 2>&1; then
  echo "ERROR: changing topology unexpectedly accepted"; exit 1
fi
grep -q 'changing topology, materials or UVs at frame 2; refused' "$OUT/changing.log"
test ! -e "$OUT/changing.glb"
test ! -e "$OUT/changing.glb.json"

# Explicit trust and bounded request validation; ensure no output publication.
for mode in no-trust invalid-range; do
  if [[ "$mode" == no-trust ]]; then options=(--start 1 --end 5 --fps 24); else options=(--trusted-input --start 1 --end 61 --fps 24); fi
  if run scripts/gap15-alembic-bridge.py -- "$OUT/fixed.abc" "$OUT/$mode.glb" "${options[@]}" >"$OUT/$mode.log" 2>&1; then
    echo "ERROR: $mode unexpectedly accepted"; exit 1
  fi
  test ! -e "$OUT/$mode.glb"
  test ! -e "$OUT/$mode.glb.json"
done
grep -q 'Explicit trusted-input' "$OUT/no-trust.log"
grep -q 'Require 2–60 integer frames' "$OUT/invalid-range.log"

# Never overwrite prior output, even with an identical source.
initial=$(sha256sum "$OUT/fixed.glb" "$OUT/fixed.glb.json")
if run scripts/gap15-alembic-bridge.py -- --trusted-input "$OUT/fixed.abc" "$OUT/fixed.glb" --start 1 --end 5 --fps 24 >"$OUT/existing.log" 2>&1; then
  echo "ERROR: overwrite unexpectedly accepted"; exit 1
fi
grep -q 'Output and sidecar must be new paths' "$OUT/existing.log"
test "$initial" = "$(sha256sum "$OUT/fixed.glb" "$OUT/fixed.glb.json")"

"$PYTHON" tests/gap15-alembic-editor.py "$OUT/fixed.glb" "$OUT/editor"
run tests/gap15-alembic-independent.py -- "$OUT/fixed.abc.json" "$OUT/editor/editor-cache-reopened.glb"
echo "PASS actual Alembic sample bake, editor retention, independent Blender geometry and refusal gates"
