#!/usr/bin/env bash
# Reproducible local QA build with official Android SDK command-line tools.
# Supply prepared assets, JDK17, SDK35/platform, build-tools35 and a local key.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
: "${ANDROID_PLATFORM_JAR:?set android.jar from SDK35}"
: "${ANDROID_BUILD_TOOLS:?set build-tools 35 directory}"
: "${QA_KEYSTORE:?set local QA keystore path}"
: "${QA_KEY_ALIAS:?set QA key alias}"
: "${QA_KEY_PASSWORD:?set QA key password}"
: "${QA_APK:?set output APK path}"
qa_code="${QA_VERSION_CODE:-88}"
# QA signing material is deliberately local. A new QA key cannot upgrade an
# installed previous track. Use an opt-in isolated track instead of uninstalling
# or overwriting the original package.
qa_app_id="${QA_APPLICATION_ID:-dev.sculta.mobile.gap14qa}"
qa_label="${QA_APP_LABEL:-Sculta Gap 14 QA}"
case "$qa_app_id" in
    dev.sculta.mobile.gap1519|dev.sculta.mobile.gap1519qa|dev.sculta.mobile.gap1519qa2|dev.sculta.mobile.gap14qa|dev.sculta.mobile.gap14qa2|dev.sculta.mobile.gap14qa3|dev.sculta.mobile.gap14qa4|dev.sculta.mobile.gap14qa5|dev.sculta.mobile.gap14qa6|dev.sculta.mobile.gap14qa7|dev.sculta.mobile.gap14qa8) ;;
    *) echo "Invalid QA_APPLICATION_ID: use designated Gap14 QA track" >&2; exit 2 ;;
esac
if ! [[ "$qa_code" =~ ^[0-9]{1,10}$ ]] || (( 10#$qa_code < 8 || 10#$qa_code > 2100000000 )); then
    echo "Invalid QA_VERSION_CODE: expected 8..2100000000" >&2; exit 2
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
bt="$ANDROID_BUILD_TOOLS"
src="$root/app/src/main"
test -s "$src/assets/engine/sculta.wasm"
test -s "$src/assets/vendor/three/build/three.module.js"
test -s "$src/assets/vendor/jolt/jolt.mjs"
mkdir -p "$tmp/res" "$tmp/classes" "$tmp/gen" "$tmp/dex"
python3 - "$src/AndroidManifest.xml" "$tmp/AndroidManifest.xml" "$qa_label" <<'PY'
import sys
from pathlib import Path
from xml.sax.saxutils import escape
s=Path(sys.argv[1]).read_text().replace('<manifest ', '<manifest package="dev.sculta.mobile" ',1).replace('${appLabel}', escape(sys.argv[3], {'"': '&quot;', "'": '&apos;'}))
Path(sys.argv[2]).write_text(s)
PY
"$bt/aapt2" compile --dir "$src/res" -o "$tmp/res.zip"
"$bt/aapt2" link -I "$ANDROID_PLATFORM_JAR" --manifest "$tmp/AndroidManifest.xml" --min-sdk-version 26 --target-sdk-version 34 --version-code "$qa_code" --version-name "0.4.3-gap14-qa$qa_code" --rename-manifest-package "$qa_app_id" --debug-mode -A "$src/assets" --auto-add-overlay -R "$tmp/res.zip" --java "$tmp/gen" -o "$tmp/unsigned.apk"
find "$src/java" "$tmp/gen" -name '*.java' -print0 | xargs -0 javac -source 17 -target 17 -classpath "$ANDROID_PLATFORM_JAR" -d "$tmp/classes"
find "$tmp/classes" -name '*.class' -print0 | xargs -0 "$bt/d8" --lib "$ANDROID_PLATFORM_JAR" --min-api 26 --output "$tmp/dex"
(cd "$tmp/dex"; zip -q "$tmp/unsigned.apk" classes*.dex)
"$bt/zipalign" -f -p 4 "$tmp/unsigned.apk" "$tmp/aligned.apk"
"$bt/apksigner" sign --ks "$QA_KEYSTORE" --ks-key-alias "$QA_KEY_ALIAS" --ks-pass env:QA_KEY_PASSWORD --key-pass env:QA_KEY_PASSWORD --out "$QA_APK" "$tmp/aligned.apk"
"$bt/apksigner" verify --verbose "$QA_APK"
"$bt/zipalign" -c -p 4 "$QA_APK"
"$bt/aapt" dump badging "$QA_APK" | head -8
python3 - "$src/assets" "$QA_APK" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import hashlib,sys
root=Path(sys.argv[1])
with ZipFile(sys.argv[2]) as z:
    assert z.testzip() is None
    paths={str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}
    packed={p[7:] for p in z.namelist() if p.startswith('assets/') and not p.endswith('/')}
    assert paths==packed, (paths-packed,packed-paths)
    for p in paths:
        assert hashlib.sha256((root/p).read_bytes()).digest()==hashlib.sha256(z.read('assets/'+p)).digest(), p
    print(f'{len(paths)} exact packaged asset files')
PY
sha256sum "$QA_APK"
