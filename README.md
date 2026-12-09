# Sculta Mobile — Android APK

A native Android application shell for the Sculta 3D modeling engine. The app bundles Sculta's official browser/WASM runtime into Android assets and runs modeling, inspection, rendering, and file export locally inside Android WebView.

## Target

- Android APK: installable on ARM64 Android phones, including Android 13.
- Minimum Android version: Android 8.0 (API 26).
- Runtime: Android System WebView + the official Sculta WASM engine.
- Network: no `INTERNET` permission; the engine is loaded from the app's own assets.
- Imports: `.sculta`, `.txt`, `.glb`, `.obj`, `.stl` (25 MB per-file limit); imported meshes are retained in app-private IndexedDB storage.
- Exports: `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.png`.

## Prepare the engine

The repository intentionally does not check in the upstream WASM binary. Fetch the pinned official npm release and copy the runtime into the app assets:

```bash
./scripts/prepare-engine.sh
```

This creates:

- `app/src/main/assets/engine/sculta-edge.mjs`
- `app/src/main/assets/engine/sculta.wasm`

The script pins `sculta-3d@0.4.6` by default. Set `SCULTA_VERSION` only when intentionally upgrading and retesting the engine.

## Build the APK

Required locally: JDK 17, Android SDK Platform 35, Build Tools 35.0.0, and Gradle 8.9.

```bash
./scripts/prepare-engine.sh
npm run check
gradle --no-daemon :app:assembleDebug
```

APK output:

```text
app/build/outputs/apk/debug/app-debug.apk
```

## GitHub Actions build

The workflow at `.github/workflows/android-apk.yml` downloads the pinned Sculta runtime, runs the Node tests, builds the APK, and uploads `sculta-mobile-debug-apk` as a downloadable workflow artifact. Run it with **Actions → Build Android APK → Run workflow** after pushing this project to a GitHub repository.

## First mobile build scope

- Sculta-Pipe editor with working example scripts.
- Strict geometry evaluation and quad-view PNG render.
- Scene inspection and craftsmanship lint report.
- Undo and reset, with local draft auto-save, script import/export, and restored imported mesh assets.
- Native Android document picker for mesh import and export.
- Fully offline engine execution after installation.

The mobile file bridge caps individual imports and exports at 25 MB to protect app memory.

The current preview uses Sculta's built-in raster studio renderer. A manipulable real-time 3D viewport, project browser, and parametric UI controls are later product features, not claimed as implemented in this first APK build.

## Upstream engine and license

- Source: https://github.com/wrong-nebula/sculta
- npm runtime: https://www.npmjs.com/package/sculta-3d
- Sculta is licensed under GPL-3.0-or-later. This app uses the upstream engine package; preserve its license and notices when distributing builds.
