#!/usr/bin/env bash
# Compare ordinary same-key APK upgrades offline. Never install or sign a build here.
set -euo pipefail
if [[ $# != 2 ]]; then echo "Usage: $0 previous.apk candidate.apk" >&2; exit 2; fi
for apk in "$@"; do
  apksigner verify "$apk"
  package=$(aapt dump badging "$apk" | sed -n '/^package:/p')
  [[ "$package" == "package: name='dev.sculta.mobile' "* ]] || { echo "Unexpected package"; exit 1; }
  code=$(sed -n "s/.*versionCode='\([0-9]*\)'.*/\1/p" <<<"$package")
  cert=$(apksigner verify --print-certs "$apk" | grep 'certificate SHA-256 digest:')
  [[ -n "$cert" && -n "$code" ]]
  echo "$apk · version $code"
  if [[ -n ${previous:-} ]]; then
    [[ "$previous" == "$cert" ]] || { echo "Signing certificate changed"; exit 1; }
    (( code > last )) || { echo "Release requires a higher version code"; exit 1; }
  fi
  previous=$cert
  last=$code
done
echo "Package, signer and version checks passed. Test the actual upgrade on Android."
