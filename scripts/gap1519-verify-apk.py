"""Verify actual prepared SDK35 APK artifacts and Gradle JVM reports.

Usage:
  python scripts/gap1519-verify-apk.py --apk APK --build-tools DIR \
      --mode debug --package dev.sculta.mobile [--version-code 7] \
      --jvm-results app/build/test-results/testDebugUnitTest

Use mode release-unsigned for Gradle assembleRelease without a signing config.
This checks package structure and bytes, NOT installation or device operation.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_WASM = "2b1749738a68ca5adbb2387d2f282001b04d333cb765005693d6cea9a22d4b58"

def command(args, check=True):
    result = subprocess.run([str(a) for a in args], text=True, capture_output=True)
    if check and result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    return result

def verify(args):
    apk = args.apk.resolve(strict=True)
    bt = args.build_tools.resolve(strict=True)
    root = args.assets.resolve(strict=True)
    signature = command([bt/"apksigner", "verify", "--verbose", apk], check=False)
    signature_text = signature.stdout + signature.stderr
    if args.mode == "release-unsigned":
        if signature.returncode == 0 or "Missing META-INF/MANIFEST.MF" not in signature_text:
            raise RuntimeError("Expected unsigned release artifact; signature failure was not missing signing metadata")
    elif signature.returncode or not re.search(r"Verified using v[23] scheme .*: true", signature_text):
        raise RuntimeError("APK debug signature did not verify")
    command([bt/"zipalign", "-c", "-p", "4", apk])
    badging = command([bt/"aapt", "dump", "badging", apk]).stdout
    assert f"package: name='{args.package}'" in badging, "Wrong package ID"
    if args.version_code is not None:
        assert f"versionCode='{args.version_code}'" in badging, "Wrong version code"
    assert "sdkVersion:'26'" in badging and "targetSdkVersion:'34'" in badging
    assert "launchable-activity: name='dev.sculta.mobile.MainActivity'" in badging
    assert ("application-debuggable" in badging) == (args.mode == "debug")
    manifest = command([bt/"aapt", "dump", "xmltree", apk, "AndroidManifest.xml"]).stdout
    for field in ["android:allowBackup", "android:usesCleartextTraffic"]:
        assert any(field in line and "(type 0x12)0x0" in line for line in manifest.splitlines()), field
    assert "android.intent.action.MAIN" in manifest and "android.intent.category.LAUNCHER" in manifest
    with ZipFile(apk) as z:
        assert z.testzip() is None, "APK CRC failure"
        names = z.namelist()
        assert len(names) == len(set(names)), "Duplicate ZIP entries"
        assert "classes.dex" in names and "AndroidManifest.xml" in names
        actual = {p[7:] for p in names if p.startswith("assets/") and not p.endswith("/")}
        expected = {str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()}
        assert actual == expected, (expected-actual, actual-expected)
        for name in expected:
            assert sha256(z.read("assets/" + name)).digest() == sha256((root/name).read_bytes()).digest(), name
        wasm_hash = sha256(z.read("assets/engine/sculta.wasm")).hexdigest()
        assert wasm_hash == args.wasm_sha256, "Unexpected pinned engine artifact SHA256"
    report = {
        "apk": apk.name, "sha256": sha256(apk.read_bytes()).hexdigest(),
        "bytes": apk.stat().st_size, "mode": args.mode, "package": args.package,
        "exactAssets": len(expected), "engineSha256":wasm_hash,
        "signature": "verified debug" if args.mode == "debug" else "unsigned release",
        "zipalign": "passed", "crc": "passed", "launcher": "dev.sculta.mobile.MainActivity",
        "physicalDevice": "not tested by this script"
    }
    if args.jvm_results:
        totals = {key:0 for key in ("tests","failures","errors","skipped")}
        files = list(args.jvm_results.glob("TEST-*.xml"))
        if not files:
            raise RuntimeError("No Gradle JUnit result XML files")
        for path in files:
            data = ElementTree.parse(path).getroot().attrib
            for key in totals:
                totals[key] += int(data[key])
        assert totals["tests"] > 0 and not any(totals[k] for k in ("failures","errors","skipped")), totals
        report["jvm"] = totals
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk",type=Path,required=True)
    parser.add_argument("--build-tools",type=Path,required=True)
    parser.add_argument("--mode",choices=("debug","release-unsigned"),required=True)
    parser.add_argument("--package",required=True)
    parser.add_argument("--version-code",type=int)
    parser.add_argument("--assets",type=Path,default=ROOT/"app/src/main/assets")
    parser.add_argument("--wasm-sha256",default=EXPECTED_WASM)
    parser.add_argument("--jvm-results",type=Path)
    verify(parser.parse_args())
