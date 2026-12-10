# Sculta Mobile — Android APK

A native Android application shell for the Sculta 3D modeling engine. The app bundles Sculta's official browser/WASM runtime into Android assets and runs modeling, inspection, rendering, and file export locally inside Android WebView.

## Target

- Android APK: installable on ARM64 Android phones, including Android 13.
- Minimum Android version: Android 8.0 (API 26).
- Runtime: Android System WebView + the official Sculta WASM engine.
- Network: the optional MCP connection uses outbound HTTPS to the Vercel relay; no public tunnel provider is required.
- Imports: `.sculta`, `.txt`, `.glb`, `.obj`, `.stl` (25 MB per-file limit); imported meshes are retained in app-private IndexedDB storage.
- Exports: `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.png`.

## Prepare the engines

The repository intentionally does not check in the upstream WASM or Cloudflare tunnel binaries.

Fetch the pinned official Sculta npm release:

```bash
./scripts/prepare-engine.sh
```

## Build the APK

Required locally: Go 1.27.4, JDK 17, Android SDK Platform 35, Build Tools 35.0.0, and Gradle 8.9.

```bash
./scripts/prepare-engine.sh
npm run check
gradle --no-daemon :app:testDebugUnitTest
gradle --no-daemon :app:assembleDebug
```

APK output:

```text
app/build/outputs/apk/debug/app-debug.apk
```

## GitHub Actions build

The workflow at `.github/workflows/android-apk.yml` downloads the pinned Sculta runtime, runs the Node and Android unit tests, builds the APK, and uploads `sculta-mobile-debug-apk` as a downloadable workflow artifact.

## MCP tunnel

The optional MCP connection registers the phone with the Vercel relay, then the phone polls for pending tool calls over outbound HTTPS and posts results back. This removes the need for a public tunnel, tunnel hostname, Cloudflare account, or custom domain.

The permanent MCP endpoint remains `https://sculta-mcp-relay.vercel.app/api/mcp`. Keep Sculta Mobile open while connected. Upstash Redis queues tool calls and matches results to their waiting MCP requests; the geometry engine and tool execution stay on the phone.

## First mobile build scope

- Sculta-Pipe editor with working example scripts.
- Strict geometry evaluation and quad-view PNG render.
- Scene inspection and craftsmanship lint report.
- Undo and reset, with local draft auto-save, script import/export, and restored imported mesh assets.
- Native Android document picker for mesh import and export.
- Fully offline geometry engine execution after installation.

The mobile file bridge caps individual imports and exports at 25 MB to protect app memory.

The current preview uses Sculta's built-in raster studio renderer. A manipulable real-time 3D viewport, project browser, and parametric UI controls are later product features, not claimed as implemented in this first APK build.

## Upstream engines and licenses

- Sculta: https://github.com/wrong-nebula/sculta (GPL-3.0-or-later).
- Cloudflare Tunnel: https://github.com/cloudflare/cloudflared (Apache-2.0).
- The bundled Cloudflare executable is built from the pinned upstream source release. Its license text is included at `app/src/main/assets/licenses/cloudflared-Apache-2.0.txt`.
