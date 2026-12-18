# Sculta Android release checklist

## First session

Open **Quick start** below the model actions. Tap **Build** to run the current script. Use **Go to model** to inspect the mesh, then select **Choose workspace** to edit. **Find** locates a tool without running it. Escape dismisses Find even when the search has text.

Use **Export → Sculta project** to keep editable project data. Name the file, finish saving in Android and open the copy with **Import file** before replacing your scene. Local checkpoints can disappear if you clear app storage or uninstall. Export a separate GLB for viewers.

## Candidate verification

1. Use the Rust commit, Node, Java, SDK and Gradle versions in the Android APK workflow. Run scripts/prepare-engine.sh, then `npm run check`. Run the locked release tests in the Rust fork for core, lang, CLI, MCP, server and print.
2. Run the touch tests with Chromium and Python Playwright. Supply a multi-component GLB and --multi to glb-import-touch.py. Run export-roundtrip.py and check the vessel export with vessel-blender.py. The onboarding test repeats workspace switching and Find dismissal 40 times, then builds ten times.
3. Run `gradle :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease`. Verify the debug APK with apksigner. Compare the packaged assets against the prepared tree.
4. On the Tecno Spark 10 Pro, record the OS, WebView version, commit and APK hash. Check TalkBack reading order, large text, reduced motion, keyboard focus and the three Quick start links. Repeat the stress exercise, background and recover a project and check memory and responsiveness. Verify masks, touch pressure, file pickers, project migration and actual export in Studio using the roadmap checklists.

## Signing and handoff

Use a trusted signing machine with Android build-tools 35.0.0 on PATH. Confirm the application ID and increment the version code above the last distributed version before a new release. Keep the signing key and recovery backup outside Git. Obtain the expected SHA-256 certificate digest independently from the release owner.

Set SCULTA_KEYSTORE to an absolute keystore path, SCULTA_ALIAS to the signing alias and SCULTA_CERT_SHA256 to the expected 64 hex digits without separators. Inject SCULTA_STORE_PASS and SCULTA_KEY_PASS through a secret manager. Run `scripts/sign-release.sh`. The script checks alignment, signs the unsigned release APK and verifies the signature and certificate before writing app/build/outputs/apk/release/sculta-release.apk. Archive the printed file hash alongside the commit and test record. Clear the signing environment afterward.

Test clean installation and upgrade from the previous production build on the target phone. A debug signature cannot upgrade an app signed by a different key. Back up user projects before changing installs. Store distribution may require an app bundle and a separate upload key. Obtain publication approval separately. A Git merge does not publish a release.

## Phases 71–80 candidate

Run `scripts/verify-upgrade.sh previous.apk candidate.apk` with Android build tools on PATH. This verifies both APKs, the package name, the same signer and a strictly higher version code. It does not install anything. A debug comparison does not establish production upgrade compatibility. Back up projects, install the previous build on a test device, save fixtures, then update in place with the matching signed candidate. Check drafts, checkpoints, presets and exported files before clearing any storage.

Run `python tests/landscape-touch.py`, `python tests/mcp-touch.py` and `python tests/landscape-benchmark.py` after preparing assets. The synthetic browser benchmark counts draw calls and triangles, times synchronized renders and estimates matrix storage only. It compares separately rendered trees, instanced tiles, culled tiles and a smaller render target. Exported landscapes use ordinary geometry in tiles for editor and FBX compatibility.
