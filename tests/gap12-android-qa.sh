#!/usr/bin/env bash
# Manual isolated test APK builder. Does not alter app sources or upload APKs.
# Requires official SDK35/build-tools35.0.0, JDK17, prepared engine/vendor and a
# development signing key. This is not an official AGP release or device test.
set -euo pipefail
SOURCE=${1:?Usage: gap12-android-qa.sh FROZEN_SOURCE OUTPUT_DIRECTORY [VERSION_CODE]}
OUT=${2:?Specify output directory outside repository}
CODE=${3:-73}
: "${JAVA_HOME:?Set to JDK17}"
: "${ANDROID_HOME:?Set to Android SDK directory}"
: "${QA_KEYSTORE:?Set to dedicated Gap12 QA keystore outside repository}"
QA_ALIAS=${QA_ALIAS:-sculta-gap12}
[[ "$CODE" =~ ^[0-9]+$ ]] || { echo "Invalid version code"; exit 1; }
SOURCE=$(realpath "$SOURCE"); mkdir -p "$OUT"; OUT=$(realpath "$OUT")
[[ "$OUT" != "$SOURCE"* ]] || { echo "Build output must be outside source"; exit 1; }
BT="$ANDROID_HOME/build-tools/35.0.0"
JAR="$ANDROID_HOME/platforms/android-35/android.jar"
export PATH="$JAVA_HOME/bin:$BT:$PATH"
A="$SOURCE/app/src/main"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"
python3 - "$A/AndroidManifest.xml" "$OUT/manifest.xml" "$CODE" <<'PY'
import sys,xml.etree.ElementTree as E
ns='http://schemas.android.com/apk/res/android'; E.register_namespace('android',ns); q=lambda key:'{'+ns+'}'+key
p=E.parse(sys.argv[1]); root=p.getroot()
root.set('package','dev.sculta.mobile.gap12qa');root.set(q('versionCode'),sys.argv[3]);root.set(q('versionName'),'0.4.3-gap12-qa'+sys.argv[3])
uses=E.SubElement(root,'uses-sdk');uses.set(q('minSdkVersion'),'26');uses.set(q('targetSdkVersion'),'34')
app=root.find('application'); app.set(q('label'),'Sculta Asset Library QA')
act=app.find('activity');act.set(q('name'),'dev.sculta.mobile.MainActivity')
p.write(sys.argv[2],encoding='utf-8',xml_declaration=True)
PY
aapt2 compile --dir "$A/res" -o "$OUT/resources.zip"
aapt2 link -o "$OUT/resources.apk" --manifest "$OUT/manifest.xml" -I "$JAR" --java "$OUT/gen" --custom-package dev.sculta.mobile -A "$A/assets" "$OUT/resources.zip" --auto-add-overlay
find "$A/java" "$OUT/gen" -name '*.java' -print0 | xargs -0 javac --release 17 -classpath "$JAR" -d "$OUT/classes"
find "$OUT/classes" -name '*.class' -print0 | xargs -0 d8 --release --min-api 26 --lib "$JAR" --output "$OUT/dex"
cp "$OUT/resources.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q -X "$OUT/unsigned.apk" classes*.dex)
zipalign -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
# Passwords are optional environment variables consumed by apksigner, never
# logged or persisted. If unset apksigner prompts interactively.
PASSARGS=()
if [[ -n "${QA_KS_PASS:-}" ]]; then PASSARGS+=(--ks-pass env:QA_KS_PASS); fi
if [[ -n "${QA_KEY_PASS:-}" ]]; then PASSARGS+=(--key-pass env:QA_KEY_PASS); fi
apksigner sign --ks "$QA_KEYSTORE" "${PASSARGS[@]}" --ks-key-alias "$QA_ALIAS" --out "$OUT/Sculta-Gap12-QA.apk" "$OUT/aligned.apk"
apksigner verify --verbose "$OUT/Sculta-Gap12-QA.apk"
zipalign -c 4 "$OUT/Sculta-Gap12-QA.apk"
aapt2 dump badging "$OUT/Sculta-Gap12-QA.apk"
python3 - "$A/assets" "$OUT/Sculta-Gap12-QA.apk" <<'PY'
import sys,zipfile,pathlib,hashlib,os
root=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2]); assert z.testzip() is None
expected={f'assets/{p.relative_to(root).as_posix()}':p for base,dirs,files in os.walk(root,followlinks=True) for f in files if (p:=pathlib.Path(base)/f).is_file()}
actual={n for n in z.namelist() if n.startswith('assets/') and not n.endswith('/')}
assert set(expected)==actual,(set(expected)-actual,actual-set(expected))
assert all(z.read(n)==p.read_bytes() for n,p in expected.items())
print('Packaged asset bytes exact:',len(expected))
print('APK SHA256:',hashlib.sha256(pathlib.Path(sys.argv[2]).read_bytes()).hexdigest())
PY
