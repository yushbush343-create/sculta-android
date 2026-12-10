# Sculta Mobile — Android APK

A native Android application shell for the Sculta 3D modeling engine. The app bundles Sculta's official browser/WASM runtime into Android assets and runs modeling, inspection, rendering, and file export locally inside Android WebView.

## Target

- Android APK: installable on ARM64 Android phones, including Android 13.
- Minimum Android version: Android 8.0 (API 26).
- Runtime: Android System WebView + the Sculta Rust fork compiled to WebAssembly, using the upstream zero-dependency JavaScript C-ABI wrapper.
- Network: the optional MCP connection uses outbound HTTPS to the Vercel relay; no public tunnel provider is required.
- Viewport: locally bundled Three.js modules load the engine's scene-wide GLB export; touch orbit, pan, pinch zoom, camera presets, tap selection, and a scene outliner are provided when WebGL is available.
- Imports: `.sculta`, `.txt`, `.glb`, `.obj`, `.stl` (25 MB per-file limit); imported meshes are retained in app-private IndexedDB storage.
- Exports: `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.png`.

## Prepare the engines

The repository intentionally does not check in generated WASM or vendored Three.js build artifacts. The preparation script builds the pinned Rust fork and downloads the pinned JavaScript wrapper and Three.js modules.

Fetch the pinned official Sculta npm release:

```bash
./scripts/prepare-engine.sh
```

## Build the APK

Required locally: Rust stable with the `wasm32-unknown-unknown` target, Git, Node.js 22, Go 1.27.4, JDK 17, Android SDK Platform 35, Build Tools 35.0.0, and Gradle 8.9. Set `SCULTA_RUST_DIR` to an existing checkout of `sculta-androidrust` to avoid cloning it during preparation.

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
- Strict geometry evaluation and the interactive real-time GLB viewport (with the built-in quad PNG as a fallback).
- Scene inspection and craftsmanship lint report.
- Undo and reset, with local draft auto-save, script import/export, and restored imported mesh assets.
- Native Android document picker for mesh import and export.
- Fully offline geometry engine execution after installation.

The mobile file bridge caps individual imports and exports at 25 MB to protect app memory.

The current Phase 1 viewport renders the actual multi-part GLB exported by the Sculta engine. Camera navigation and object selection are view-only: camera gestures never alter model geometry, and editing gizmos are intentionally deferred until transforms can be committed safely back into the engine scene.

## Upstream engines and licenses

- Sculta: https://github.com/wrong-nebula/sculta (GPL-3.0-or-later).
- Cloudflare Tunnel: https://github.com/cloudflare/cloudflared (Apache-2.0).
- The bundled Cloudflare executable is built from the pinned upstream source release. Its license text is included at `app/src/main/assets/licenses/cloudflared-Apache-2.0.txt`.
