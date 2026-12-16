#!/usr/bin/env bash
# Use Android build-tools 35.0.0 on PATH. Never put signing keys in this checkout.
set -euo pipefail
umask 077
: "${SCULTA_KEYSTORE:?Provide the path to an existing keystore}"
: "${SCULTA_ALIAS:?Provide a signing alias}"
: "${SCULTA_STORE_PASS:?Provide the store password via the environment}"
: "${SCULTA_KEY_PASS:?Provide the key password via the environment}"
: "${SCULTA_CERT_SHA256:?Provide the expected certificate digest (64 hex digits)}"
[[ $SCULTA_CERT_SHA256 =~ ^[[:xdigit:]]{64}$ ]] || { echo 'Invalid certificate digest' >&2; exit 1; }
cd "$(dirname "$0")/../app/build/outputs/apk/release"
input=app-release-unsigned.apk
output=sculta-release.apk
[[ ! -e $output ]] || { echo 'Archive the previous signed APK first.' >&2; exit 1; }
zipalign -c -P 16 4 "$input"
stage=$(mktemp -d .signing.XXXXXXXX)
trap 'rm -f "$stage/signed.apk" "$stage/signed.apk.idsig"; rmdir "$stage"' EXIT
apksigner sign --ks "$SCULTA_KEYSTORE" --ks-key-alias "$SCULTA_ALIAS" \
  --ks-pass env:SCULTA_STORE_PASS --key-pass env:SCULTA_KEY_PASS \
  --v4-signing-enabled false --out "$stage/signed.apk" "$input"
report=$(apksigner verify --print-certs "$stage/signed.apk")
digest=$(awk '/^Signer #1 certificate SHA-256 digest:/ {print $NF}' <<<"$report")
[[ $digest == "${SCULTA_CERT_SHA256,,}" ]] || { echo 'Unexpected signing certificate' >&2; exit 1; }
ln "$stage/signed.apk" "$output"
sha256sum "$output"
