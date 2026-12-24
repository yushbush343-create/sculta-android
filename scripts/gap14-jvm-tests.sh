#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
: "${JUNIT_JAR:?JUnit 4.13.2 jar}"
: "${HAMCREST_JAR:?Hamcrest core 1.3 jar}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
java_root="$root/app/src/main/java/dev/sculta/mobile"
test_root="$root/app/src/test/java"
javac -cp "$JUNIT_JAR:$HAMCREST_JAR" -d "$tmp" \
 "$java_root"/{AddonExternalLinkPolicy,CloudflareTunnelUrlParser,ImportFilePolicy,NativeFileJob,ProductionMediaPixels,SurfaceMip,AiWorkerPolicy,EditorMcpException,AiWorkerConnection}.java \
 "$test_root"/dev/sculta/mobile/*.java
mapfile -t tests < <(cd "$test_root"; find dev -name '*Test.java' | sed 's|/|.|g;s|.java$||')
java -cp "$tmp:$JUNIT_JAR:$HAMCREST_JAR" org.junit.runner.JUnitCore "${tests[@]}"
