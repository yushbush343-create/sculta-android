#!/usr/bin/env bash
# SDK-only QA build: compile native Java, execute JVM tests, dex, package assets,
# align/sign using a caller-supplied QA keystore. No Gradle or network required.
# The source checkout must already contain prepared/pinned engine assets.
set -euo pipefail
ROOT="${1:?source root}"; OUT="${2:?output directory}"
: "${JAVA_HOME:?JDK 17 directory required}"
: "${ANDROID_JAR:?SDK35 platform android.jar required}"
: "${ANDROID_BUILD_TOOLS:?SDK build-tools 35 directory required}"
: "${JUNIT_JAR:?JUnit 4.13.2 required}"
: "${HAMCREST_JAR:?Hamcrest 1.3 required}"
: "${QA_KEYSTORE:?caller-owned QA keystore required}"
: "${QA_VERSION_CODE:?QA version code required}"
[[ "$QA_VERSION_CODE" =~ ^[0-9]+$ ]] || exit 2
[[ "$QA_VERSION_CODE" -gt 7 ]]
export PATH="$JAVA_HOME/bin:$ANDROID_BUILD_TOOLS:$PATH"
mkdir -p "$OUT"/{classes,testclasses,dex,gen}
OUT="$(cd "$OUT" && pwd)"
MAIN="$ROOT/app/src/main"; TEST="$ROOT/app/src/test/java"
# Prepare an explicit Three r180 runtime allowlist. QA checkout may contain a
# full npm examples tree for desktop tests; never package unreferenced examples.
ASSETS="$OUT/assets"
mkdir -p "$ASSETS"
cp -aL "$MAIN/assets/." "$ASSETS/"
THREE="$ASSETS/vendor/three"
if [[ -d "$THREE" ]]; then
  mkdir -p "$OUT/three-runtime"
  for file in build/three.module.js build/three.core.js examples/jsm/controls/OrbitControls.js examples/jsm/loaders/GLTFLoader.js examples/jsm/utils/BufferGeometryUtils.js examples/jsm/lights/RectAreaLightTexturesLib.js examples/jsm/lights/RectAreaLightUniformsLib.js examples/jsm/exporters/GLTFExporter.js; do
    mkdir -p "$OUT/three-runtime/$(dirname "$file")"
    cp "$THREE/$file" "$OUT/three-runtime/$file"
  done
  rm -rf "$THREE"
  mv "$OUT/three-runtime" "$THREE"
fi
sed -e 's/${appLabel}/Sculta Rendering and Media QA/g' -e 's/<manifest xmlns:android=/<manifest package="dev.sculta.mobile" xmlns:android=/' "$MAIN/AndroidManifest.xml" >"$OUT/AndroidManifest.xml"
# aapt2 applies version and renamed manifest package while resource package/source namespace remain intact.
aapt2 compile --dir "$MAIN/res" -o "$OUT/res.zip"
aapt2 link -I "$ANDROID_JAR" --manifest "$OUT/AndroidManifest.xml" --java "$OUT/gen" -A "$ASSETS" --min-sdk-version 26 --target-sdk-version 34 --version-code "$QA_VERSION_CODE" --version-name "0.4.3-gap9-10-qa$QA_VERSION_CODE" --rename-manifest-package dev.sculta.mobile.gap910 -0 wasm -o "$OUT/resources.apk" "$OUT/res.zip"
find "$MAIN/java" "$OUT/gen" -name '*.java' -type f -print0 | xargs -0 javac --release 17 -cp "$ANDROID_JAR" -d "$OUT/classes"
find "$TEST" -name '*.java' -type f -print0 | xargs -0 javac --release 17 -cp "$OUT/classes:$ANDROID_JAR:$JUNIT_JAR:$HAMCREST_JAR" -d "$OUT/testclasses"
mapfile -t cases < <(find "$TEST" -name '*Test.java' -type f | sort | sed -e "s|$TEST/||" -e 's|/|.|g' -e 's|\.java$||')
java -cp "$OUT/classes:$OUT/testclasses:$ANDROID_JAR:$JUNIT_JAR:$HAMCREST_JAR" org.junit.runner.JUnitCore "${cases[@]}" | tee "$OUT/jvm-tests.log"
(cd "$OUT/classes" && jar cf "$OUT/classes.jar" .)
d8 --release --min-api 26 --lib "$ANDROID_JAR" --output "$OUT/dex" "$OUT/classes.jar"
cp "$OUT/resources.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q -j "$OUT/unsigned.apk" classes*.dex)
if [[ -d "$MAIN/jniLibs" ]]; then
 mkdir -p "$OUT/native/lib"; cp -a "$MAIN/jniLibs/." "$OUT/native/lib/"
 (cd "$OUT/native" && zip -q -0 -r "$OUT/unsigned.apk" lib)
fi
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks "$QA_KEYSTORE" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$OUT/Sculta-Gap9-10-QA.apk" "$OUT/aligned.apk"
apksigner verify --verbose --print-certs "$OUT/Sculta-Gap9-10-QA.apk" | tee "$OUT/signature.txt"
zipalign -c -p 4 "$OUT/Sculta-Gap9-10-QA.apk"
aapt dump badging "$OUT/Sculta-Gap9-10-QA.apk" >"$OUT/badging.txt"
sha256sum "$OUT/Sculta-Gap9-10-QA.apk" | tee "$OUT/sha256.txt"
