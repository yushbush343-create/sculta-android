# Sculta Mobile — Android APK

A native Android application shell for the Sculta 3D modeling engine. The app bundles Sculta's official browser/WASM runtime into Android assets and runs modeling, inspection, rendering, and file export locally inside Android WebView.

## Target

- Android APK: installable on ARM64 Android phones, including Android 13.
- Minimum Android version: Android 8.0 (API 26).
- Runtime: Android System WebView + the Sculta Rust fork compiled to WebAssembly, using the upstream zero-dependency JavaScript C-ABI wrapper.
- Network: the optional MCP connection uses outbound HTTPS to the Vercel relay; no public tunnel provider is required.
- Viewport: locally bundled Three.js modules load the engine's scene-wide GLB export; touch orbit, pan, pinch zoom, camera presets, object/vertex/edge/face selection, numeric transforms, viewport undo, and a scene outliner are provided when WebGL is available.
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

## Animation timeline

The first animation slice adds object-level transform keyframes in the live viewport. Position and scale interpolate linearly; rotation uses quaternion interpolation. Select an object, set a pose, add keyframes at different playhead times, then play or scrub the timeline. Keyframes are currently held in memory for the open scene only; saving animation tracks into `.scultaproject` files and exporting animated GLB clips are follow-up work. Rigging, skeletal animation, and graph editing are not included in this first slice.

## Project files

Version-2 `.scultaproject` files preserve the editable Sculta-Pipe script and an optional binary GLB scene snapshot. Reopening a snapshot restores the evaluated scene, mesh geometry, object transforms, and GLB-supported materials/textures directly, including unscripted viewport mesh edits. Version-1 script-only projects remain importable and migrate in memory to version 2.

The current snapshot is an evaluated GLB scene: non-destructive modifier stacks, edit undo history, current selection, and viewport camera state are not yet serialized. Embedded scene snapshots are limited to 12 MB to control WebView memory use; the complete project remains subject to Android's 25 MB file limit. Larger scenes should be exported separately as GLB.

## Materials and textures

The Phase 4 material inspector edits the selected mesh with physically based base color, metallic, roughness, opacity, and emission settings. Five starter presets are included: Plastic, Metal, Glass, Rubber, and Ceramic. PNG, JPEG, and WebP base-color textures can be loaded from the Android device (12 MB limit). Material settings and image textures are included in edited GLB exports; material changes can be undone in the viewport history. The MCP interface also exposes material read, set, and preset tools for the currently selected mesh.

## Mesh editing

Mesh editing currently operates on indexed triangle meshes in the live GLB viewport. Non-indexed meshes are welded into indexed geometry for component selection. Object and component transforms are available from the mobile edit panel; hold Shift while tapping to add/remove vertices, edges, or triangular faces. Live mesh changes can be exported as GLB or PNG. Bevel currently accepts manifold edges between non-coplanar triangles; it rejects boundary edges, coplanar triangulation diagonals, overly wide bevels, and selected edges that share a triangle. Rebuilding the Sculta-Pipe script returns the viewport to the parametric engine scene.

## First mobile build scope

- Sculta-Pipe editor with working example scripts.
- Strict geometry evaluation and the interactive real-time GLB viewport (with the built-in quad PNG as a fallback).
- Scene inspection and craftsmanship lint report.
- Undo and reset, with local draft auto-save, script import/export, and restored imported mesh assets.
- Native Android document picker for mesh import and export.
- Fully offline geometry engine execution after installation.

The mobile file bridge caps individual imports and exports at 25 MB to protect app memory.

The Phase 2 viewport supports object, vertex, edge, and triangle-face selection, component-aware move/rotate/scale, and a 20-step mesh-edit undo history. Component edits modify the actual Three.js geometry buffer, not just the selection highlight. After live edits, GLB and PNG exports use the viewport scene; script, STEP, 3MF, STL, OBJ, and SVG exports are blocked with an explanation because they still represent the last Sculta engine build. Rebuilding the script also resets live viewport edits. Camera navigation remains independent of mesh geometry.

## Upstream engines and licenses

- Sculta: https://github.com/wrong-nebula/sculta (GPL-3.0-or-later).
- Cloudflare Tunnel: https://github.com/cloudflare/cloudflared (Apache-2.0).
- The bundled Cloudflare executable is built from the pinned upstream source release. Its license text is included at `app/src/main/assets/licenses/cloudflared-Apache-2.0.txt`.
