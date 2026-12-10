#!/usr/bin/env bash
set -euo pipefail

# Pinned upstream cloudflared source release. SHA-256 is published by the
# Termux package recipe for this exact upstream source archive.
VERSION="2026.12.0"
SOURCE_SHA256="9fc06845ea8ca992ecdfb08874253a38020bb978693b4446822f8f004d19547f"
WORK_DIR="${RUNNER_TEMP:-/tmp}/sculta-cloudflared"
ARCHIVE="$WORK_DIR/cloudflared-$VERSION.tar.gz"
SOURCE_DIR="$WORK_DIR/cloudflared-$VERSION"
OUTPUT_DIR="app/src/main/jniLibs/arm64-v8a"
OUTPUT="$OUTPUT_DIR/libcloudflared.so"

mkdir -p "$WORK_DIR" "$OUTPUT_DIR"
curl --fail --location --retry 4 --retry-delay 2 \
  "https://github.com/cloudflare/cloudflared/archive/refs/tags/$VERSION.tar.gz" \
  --output "$ARCHIVE"

echo "$SOURCE_SHA256  $ARCHIVE" | sha256sum --check --status
tar -xzf "$ARCHIVE" -C "$WORK_DIR"
test -f "$SOURCE_DIR/go.mod"

pushd "$SOURCE_DIR" >/dev/null
export GOOS=android GOARCH=arm64 CGO_ENABLED=0 GOTOOLCHAIN=local
BUILD_TIME="$(date -u '+%Y.%m.%d-%H:%M UTC')"
go build -trimpath \
  -ldflags "-s -w -X main.Version=$VERSION -X 'main.BuildTime=$BUILD_TIME'" \
  -o "$OLDPWD/$OUTPUT" ./cmd/cloudflared
popd >/dev/null

python3 - "$OUTPUT" <<'PY'
from pathlib import Path
import sys

binary = Path(sys.argv[1])
data = binary.read_bytes()
old = b"/etc/resolv.conf"
new = b"//proc/self/fd/0"
if len(old) != len(new):
    raise SystemExit("Resolver patch strings must have identical lengths.")
if old in data:
    data = data.replace(old, new)
elif new not in data:
    raise SystemExit("cloudflared binary has no recognized resolver path to patch.")
binary.write_bytes(data)
binary.chmod(0o755)
PY

file "$OUTPUT"
readelf -h "$OUTPUT" | grep -q "AArch64"
test -x "$OUTPUT"
echo "Prepared Cloudflare cloudflared $VERSION for Android arm64: $OUTPUT"
