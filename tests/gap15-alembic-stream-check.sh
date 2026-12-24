#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
: "${BLENDER:=blender}"; : "${PYTHON:=python3}"
OUT="${1:?supply new output directory}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
run(){ "$BLENDER" -b --factory-startup --disable-autoexec -t 2 --python-exit-code 1 -P "$@"; }
run tests/gap15-alembic-fixture.py -- "$OUT"
for type in fixed changing; do
 run scripts/gap15-alembic-stream.py -- --trusted-input "$OUT/$type.abc" "$OUT/$type.scultacache" --start 1 --end 5 --fps 24
 run tests/gap15-alembic-stream-independent.py -- "$OUT/$type.scultacache" "$OUT/$type.abc.json"
done
initial="$(sha256sum "$OUT/fixed.scultacache")"
for mode in no-trust bad-range existing; do
 case $mode in
  no-trust) args=(--start 1 --end 5 --fps 24); dst="$OUT/no-trust.scultacache"; want='Explicit --trusted-input';;
  bad-range) args=(--trusted-input --start 1 --end 601 --fps 24); dst="$OUT/bad-range.scultacache"; want='Require 2–600 integer frames';;
  existing) args=(--trusted-input --start 1 --end 5 --fps 24); dst="$OUT/fixed.scultacache"; want='Output must be a new path';;
 esac
 if run scripts/gap15-alembic-stream.py -- "$OUT/fixed.abc" "$dst" "${args[@]}" > "$OUT/$mode.log" 2>&1; then echo "Unexpected success: $mode"; exit 1; fi
 grep -q -- "$want" "$OUT/$mode.log"
 if [[ "$mode" != existing ]]; then test ! -e "$dst"; fi
done
test "$initial" = "$(sha256sum "$OUT/fixed.scultacache")"
"$PYTHON" tests/gap15-alembic-stream-touch.py "$OUT/changing.scultacache" "$OUT/editor"
# Exact exported selected frame bytes from indexed cache; not a reconstruction.
"$PYTHON" - "$OUT" <<'PY'
import json,struct,sys
from pathlib import Path
root=Path(sys.argv[-1]);data=(root/'changing.scultacache').read_bytes();size=struct.unpack_from('<I',data,8)[0];m=json.loads(data[12:12+size]);f=m['frames'][4];at=12+size+f['offset'];assert (root/'editor/frame5.glb').read_bytes()==data[at:at+f['length']]
print('PASS exported displayed frame byte-identical')
PY
