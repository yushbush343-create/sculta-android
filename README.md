# Sculta Mobile — Android APK

A native Android application shell for the Sculta 3D modeling engine. The app bundles Sculta's official browser/WASM runtime into Android assets and runs modeling, inspection, rendering, and file export locally inside Android WebView.

[Quick start, device tests and release signing](docs/RELEASE.md)

## Target

- Android APK: installable on ARM64 Android phones, including Android 13.
- Minimum Android version: Android 8.0 (API 26).
- Runtime: Android System WebView + the Sculta Rust fork compiled to WebAssembly, using the upstream zero-dependency JavaScript C-ABI wrapper.
- Network: the optional MCP connection uses outbound HTTPS to the Vercel relay; no public tunnel provider is required.
- Viewport: locally bundled Three.js modules load the engine's scene-wide GLB export; touch orbit, pan, pinch zoom, camera presets, object/vertex/edge/face selection, numeric transforms, viewport undo, and a scene outliner are provided when WebGL is available.
- Imports: `.sculta`, `.txt`, `.glb`, `.obj`, `.stl` (25 MB per-file limit); imported meshes are retained in app-private IndexedDB storage.
- Exports: `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.png`.

## Prepare the engines

The repository intentionally does not check in generated WASM or vendored Three.js build artifacts. The preparation script builds the pinned Rust fork and downloads the pinned JavaScript wrapper and Three.js modules. It also runs `scripts/prepare-modifiers.sh` to verify and bundle Manifold 4.0.0 (Apache-2.0) and meshoptimizer 0.23.0 (MIT), including their licenses. Existing build environments can run `bash scripts/prepare-modifiers.sh` separately.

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

Use **Replace code and disconnect** to stop the phone and replace its private code and both device tokens. Confirm only when ready to pair each client again. See the [relay upgrade notes](mcp-relay/README.md#credential-replacement).

### MCP permissions and rollback (Phase 38)

The phone starts in **Read only**. A paired client can read scripts, images and project data. Choose **No access** to block project access, **Review each edit** to allow one request at a time, or **Always allow edits** to let the paired client edit without asking. Always allow ends when you stop the connection, change the Connect Code, hit a connection error or close the app. It survives a reconnect. Review the target and arguments on the phone. Decline or let the dialog expire after 30 seconds to leave the scene unchanged. Disconnecting cancels a pending review.

Use **Roll back** to restore the project saved just before the last successful MCP edit, including selection changes. This replaces any newer edits and resets the ordinary undo history. The backup is held in memory and disappears on reload. Save an independent project file before a long session.

Install the updated APK and deploy the matching [relay catalogue](mcp-relay/README.md#available-mcp-tools) together for remote discovery. Existing relay deployments do not update when you install an APK.

## Animation timeline

Key object and bone transforms, create facial expressions, and scrub or play clips. Standalone GLB import supports clip selection and editing of linear and stepped keys. Compound CAD scripts still require valid solids. Choose GLB for morph animation, binary FBX for skeletal animation or ASCII FBX for static geometry. See [export checks](docs/EXPORT_AND_STUDIO.md).

## Undo and Redo

The toolbar and MCP follow the order of supported edits across object transforms, components, modifiers, materials, remeshing, sculpting, masks, face sets, cages, texture strokes and skin weights. A new tracked edit clears the redo branch. Tool-specific buttons ask you to undo intervening actions first. Close the paint or cage editor before reverting geometry.

Histories are bounded and session-local. Closing the editor keeps up to 30 cage edits and up to 12 texture strokes (8 MiB of stroke pixels) for the last target in each tool. Switching targets, replacing the geometry or texture, or loading another scene can clear those records. Changing UV topology invalidates incompatible vertex edits. Save before rigging, unwrapping or rebuilding. Script undo remains available on an unedited scene without pending redo. Script transactions, animation keys and rig hierarchy changes do not have toolbar redo.

## Workspaces

Choose **All tools**, Modeling, Sculpt, UV, Paint, Rigging, Animation or Rendering above the viewport. Each workspace shows relevant panels. Enter the editing mode separately after selecting a compatible mesh. Collapse a panel using its title, or hide the entire tool stack. Use **Full** to fill the app with the viewport and **Exit** to return.

**Find** shows help and searches workspaces and tool buttons. Enter jumps to the first result without running the command. Keyboard shortcuts outside form fields include Ctrl K for Find, F for full view, Escape to return, Ctrl Z to undo and Ctrl Shift Z to redo.

In Scene hierarchy, select a mesh, enter a group name and tap **Assign group**. Use the same name on other meshes to collect them. Assign an empty name to remove one. Groups organize the list without reparenting geometry. **Lock** prevents direct mesh selection by touch and in the list. It does not freeze animation, parent transforms or history. Project files retain workspace, mesh groups and selection locks. Regular GLB exports omit these editor settings.

## Sculpt layers and brushes

Choose **Sculpt**, select an unrigged mesh in Object mode and tap **Enter Sculpt Mode**. Scrape lowers peaks above the stroke plane. Rotate twists the surface around the hit normal. Elastic drag moves nearby vertices with a distance-dependent falloff. Brush alphas shape the imprint. Choose Custom stamp to draw a 32 × 32 alpha with touch or pen. Stamps last for the session. Use a sufficiently dense mesh for fine patterns.

Spacing is a fraction of the brush radius from 0.05 to 1. A value of 0.25 places a dab every quarter radius. Long gaps skip interpolation. Soft, Linear and Firm pressure curves apply to pen input. Fingers and mice use full pressure.

**Add layer** records subsequent sculpt strokes separately. Select a layer at opacity 1 to sculpt. Set opacity between 0 and 1 to mix results, or hide and restore a layer. Remove discards that layer’s contribution. Bake keeps the visible result and clears the layer stack. Masks and face sets remain separate. A mask protects vertices from new strokes. Changing a layer’s opacity affects that layer’s earlier strokes.

Use up to four layers on a single-resolution indexed mesh of up to 40,000 vertices. Bake before changing topology, adding detail levels, unwrapping, rigging or applying modifiers. Save an editable project before baking. Ordinary GLB exports include the visible shape. Large layer stacks can reach the project size limit.

## Modifier stack

Select a static mesh in Object mode and open **Modeling → Modifier stack**. The stack evaluates from top to bottom on the original geometry. Toggle a modifier to compare, use the arrows to reorder, or remove it with ×. Save a project to retain editable parameters. Apply bakes the preview into the mesh and clears the stack. Undo restores it.

| Modifier | Behavior |
|---|---|
| Subdivision | Split each triangle into four with shared edge midpoints and interpolated UVs, for 1–3 levels. Add Smooth for rounding. |
| Solidify | Offset a second surface inward along averaged normals and close open borders. Large offsets can intersect. Inspect side-wall UVs before painting. |
| Array | Repeat the mesh 2–32 times along a local axis using signed spacing. Copies remain part of the mesh. |
| Boolean | Union, subtract or intersect two closed oriented solids. |
| Shrinkwrap | Move each vertex toward the closest target triangle. Strength 0.5 moves halfway. |
| Decimate | Request a retained triangle ratio from 0.01 to 1. Seams and topology can limit reduction. |
| Smooth | Blend toward neighboring positions for 1–20 passes. High strength can shrink a shape. |

For Boolean and Shrinkwrap, choose another static mesh in **Target mesh** before adding the modifier. Sculta captures its current geometry in the selected mesh’s local coordinates. Moving the original target later leaves the snapshot unchanged. Remove and re-add to resample. The original remains visible and is included in scene exports.

Use independent, indexed single-material geometry with positions, normals and optional UVs. Clear active masks before adding the new modifiers. Stack steps allow up to 100,000 triangles and 200,000 vertices. Targets allow 30,000 triangles and vertices. Boolean inputs allow 30,000 triangles each. Shrinkwrap allows four million vertex–triangle comparisons. These limits do not guarantee smooth playback on every phone.

## Advanced mesh editing

Open **Modeling → Mesh component editing**. Select a mesh and choose Vertex, Edge or Face. Enable **Multi-select** to toggle components with a tap. Undo restores the previous component selection.

| Tool | Selection and behavior |
|---|---|
| Loop cut | One edge. Slice the whole mesh with a local axis plane through the edge. Auto uses its largest coordinate change. Separate parts of the same mesh may also be cut. |
| Knife | Two edges sharing a triangle. Connect their cut points and split the adjacent triangles at the same points. Cut % runs from the lower vertex ID on each edge. |
| Bridge edges / Fill hole | Two separate open edges for a bridge, or one edge on a simple closed boundary for a triangulated patch. Inspect the result on curved surfaces. |
| Dissolve vertex | One interior vertex. Replace its fan with a triangulated patch. |
| Merge by distance | Select up to 2,000 vertices. Matching points within Distance merge into earlier vertices while distinct UV coordinates stay separate. |
| Snap to grid | Round selected component positions to local grid multiples of Distance. |
| Proportional move | Move selected components by XYZ and taper the effect over Distance. Nearby disconnected surfaces can also move. |
| Repair normals | Orient connected triangles consistently and closed shells outward. Open surfaces follow their first face. |

Use a static, independent, indexed single-material mesh with positions, normals and optional UVs. Finish active editing tools and clear modifiers, masks, levels, face sets and shape keys first. The input and output limit is 100,000 triangles. Save a copy before editing. Checks catch collapsed triangles, duplicates and non-manifold edges, but cannot rule out all self-intersections. New patches reuse rim UVs and can require unwrapping.

## Mobile Performance

Open **Settings · Mobile Performance** below the viewport. Balanced is the default. Battery Saver limits rendering to 30 FPS at 60% resolution and pauses Studio shadows. Quality keeps full resolution during navigation unless the scene exceeds a budget. Adjust any control to create a Custom profile. **Restore defaults** returns to Balanced. Preferences stay on this device.

The triangle and texture budgets lower preview resolution and suspend shadows. They do not cap allocations. The texture estimate counts four bytes per pixel for each unique visible texture and excludes mipmaps, paint layers and driver overhead. The FPS readout measures rendered frames. Project files, mesh exports and PNG capture retain their original quality.

## Project files

Select the project format and tap **Check current scene** to see the encoded file size and remaining bytes. Before replacing an edited scene, applying modifiers, remeshing, starting a UV map, unwrapping or unbinding, Sculta checks whether the current scene fits a local project checkpoint. If encoding fails, cancel to keep the scene. An MCP build stops automatically. The check does not write a backup or predict the size after your edit.

Use **Save local** after building or opening a scene. Wait for **Saved locally** before leaving the app. **Recover** lists the last three manual and automatic checkpoints across all projects on this device. If a copy is damaged, review the suggested alternative and confirm again. Some tools autosave, including sculpt level changes. Use manual saves for other edits. Clearing app storage removes checkpoints. Export project files for permanent backups.

Open versions 1–4 of JSON `.scultaproject` files and SCP5 binary packages. Projects can retain the script, scene, camera position and orbit target, exported object selection, editable modifier stacks and target snapshots, supported sculpt and texture data, animation and rigs. Undo history stays in memory. Save a separate copy before upgrading or changing topology.

Snapshots up to 12 MiB use the version 4 JSON format. Larger snapshots use SCP5 with checked lengths, a corruption checksum, version 4 metadata and raw GLB bytes. Older builds cannot open SCP5. The complete file must fit within 25 MiB. A large import can exceed that limit after edits. Keep the original and export GLB if necessary.

See the [master roadmap and device checklists](docs/SCULPTING_AND_CHARACTER_ROADMAP.md#7-master-progress-tracker) for outstanding acceptance work.

## Materials and textures

### UV layout and PBR painting

Select a static single-material mesh and open **Edit texture** in the UV workspace. Choose a resolution and unwrap or use current UVs. **Pack islands** fits charts at a common scale with two pixels of padding on each side. **Check overlaps** counts intersecting triangle pairs and ignores shared boundaries. A scan that exceeds two million candidate checks stops with a warning. Finish layout before painting. Repacking moves UVs without resampling the images.

Select a channel to initialize its editable texture. Use **Add layer** for separate strokes, then adjust visibility or opacity. Base color and emission use sRGB. Roughness, metalness and ambient occlusion use linear values from 0 to 255. Normals take tangent-space RGB with positive Y and flat color #8080ff. Only the primary UV set is supported. Save a copy before editing imported maps with custom transforms or material multipliers.

Save PNG exports the selected composite. GLB flattens each stack and packs roughness into green and metalness into blue. Save a Sculta project to keep the layers. Start at 256 or 512 pixels on mobile. Each channel allows six layers at these sizes or three at 1024. Large layered projects can exceed the 12 MB embedded scene limit.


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

### Guided quad cages

Select a static mesh in Object mode and open **Build cage → Guided quads**. Choose its long local axis. Select **Paint density** and tap the source to concentrate loops in one of eight bands. Amber bands show the affected range. Repeat up to three times or use **Erase density**. Clear bands to change axes.

Use **Preview quads** and **Simulate 60° bend** to compare peak edge length changes with the current cage. Red edges stretch or compress by more than 20%. Turn off the simulation and choose **Replace cage** or **Discard preview**. Replacement supports undo. Save a Sculta project to keep the applied cage and density settings, or use **Save cage OBJ** to export the quads.

Use a closed convex part of up to 30,000 triangles. The generator projects 160 quads from the bounding box center. Thin details, holes, branches and overlapping shells can be missed. The simulated hinge is a diagnostic and does not use rig weights or edit the source.

### Baking a sculpt onto a simpler mesh

1. Select the static detailed mesh in Object mode. In the UV workspace tap **Capture bake source**. This stores one world-space copy in memory until another capture or app reload. The limit is 100,000 source triangles.
2. Simplify the mesh or open an aligned target in the same session. Choose **Edit texture**, select 256 or 512 pixels, unwrap and check for overlaps. The target inherits the paint editor's 30,000 triangle limit.
3. Choose Normal, Ambient occlusion or Roughness as the paint channel. **Add layer** protects existing paint. Open **Bake surface detail**, choose the matching output and tap **Bake layer**. The result replaces the active layer. Cancel leaves its pixels intact. Undo and redo work like a stroke.
4. Save a Sculta project for editable layers, a GLB for the textured mesh or a PNG for the selected composite.

The baker finds the closest source surface within 10% of its bounding-box diagonal. At least 90% of sampled target pixels must match. Nearby parts can project onto each other, so isolate thin or overlapping pieces. Normals use the target tangent frame. AO uses eight short hemisphere rays. Curvature measures unsigned changes in surface normals and goes into roughness as a grayscale mask. Adjust opacity for a subtler effect.

### Material nodes

Open **Material nodes** on Base color or Emission. Build a chain of up to eight nodes using noise, stripes, checker, contrast and invert. Use the arrow to move a node up and the cross to remove one. Change the scale and two endpoint colors while watching the preview. **Apply to layer** replaces the selected layer. The project stores the last applied chain and the rendered pixels. Changing the chain requires another application to update the texture.

The library includes two starting materials. Save up to 32 custom names in local app storage. Saving under an existing custom name replaces that preset. Clearing app data removes local presets.

### Character bases

Open **Rigging → Character bases**. Scout and Pip start in a T-pose. Reef stands on four legs facing +Z. Rotate the preview with **View** and adjust head size, body width, arm reach or front elbow bend, and leg length. The proportion controls range from 75% to 125%. Reset sliders leaves the selected base unchanged.

**Create new scene** replaces the script and model after confirmation. Save your current project first. The generated script loads the starter GLB from local storage. Export a Sculta project to keep a portable scene with later edits. The preview controls configure a new base each time.

Select the new mesh and tap **Auto rig** with Humanoid for Scout and Pip or Quadruped for Reef. This uses joints and skin weights fitted to the original proportions. After geometry edits the rig can fall back to the generic skeleton. Choose the static mesh for sculpting, or save a copy before binding for animation.

Each character is one indexed mesh with separate overlapping parts and vertex colors. The eye and mouth rings are separate mesh islands. Hands move with the wrist and teeth with the jaw. Extreme bends can expose gaps or intersections. These bases need further topology work for continuous skin, detailed facial performance and individual finger articulation.

### Limb controls and joint volume

1. Auto rig a mesh. Open **Animation → Skeleton & weight painting → IK / FK limb controls**. Animation shows the time slider and rig controls together.
2. Choose an end bone with two parents, such as hand.L or foot.R. **Match IK** reads the current pose. Target sliders place the end relative to the chain root as a percentage of its reach, in the root parent's axes. The pole sliders set the bend direction. The solver preserves bone lengths and applies the joint rotation limits. It reports the remaining distance when it cannot reach a target.
3. **Return to FK** keeps the solved rotations. Select bones above the panel to adjust individual rotations. **Key chain** records all three bones at the current time. Move the playhead, pose again and key again. The control works on two segments with unit bone scales. Playback interpolates bone transforms. It does not pin a hand or foot to a world point.
4. **Blend hinge weights** redistributes nearby weights between the first two bones. Inspect the result and use **Undo weights** if needed. **Set bend corrective** adds a radial volume shape driven by the middle joint's rotation from rest. It reaches full strength at 90°. Set weights before creating the corrective and regenerate it after weight or pivot changes.
5. Save a project for editable control settings. GLB stores joint animation and corrective weights sampled at the hinge keys. Between keys the exported weight interpolates linearly. The current implementation supports one corrective per mesh and requires a mesh without facial or imported morph targets.


### Dope sheet, curves and poses

In **Animation**, open **Dope sheet & curves** after recording keys or opening an animated GLB. Pick a track or tap its row near a key. Tap the curve to select the nearest key. Choose a component, enter the time in seconds and the new value, then apply. Duplicate needs a different time. Delete keeps at least one key. **Undo last edit** reverses the most recent key edit in the current clip.

Rotation fields use normalized quaternion components. Linear playback interpolates rotations on the shortest arc. Step holds each value until the next key. A native transform track shares timing and interpolation across position, rotation and scale. Imported channels can be edited independently. Cubic spline channels retain their tangents and are preview-only. The curve is a sampled view with numeric key editing.

Use **Pose library & retargeting** on a Sculta rig to save up to 32 named rotation poses on the device. Reusing a name replaces that pose. Blend applies a fraction of the saved rotation to the current pose. Use **Key pose** before scrubbing to record the result. Clearing app storage removes the library.

For motion transfer, select a keyed Sculta rig or an imported skinned mesh with an active clip. Tap **Capture motion**, then open or create a target Sculta rig in the same session. **Retarget motion** replaces matching transform tracks with rotations relative to the bind pose. Blend adjusts the amount of rotation from rest. Save the target first. Use matching bone names and compatible local axes. Translation and scale stay at target rest values, so root travel and changes of bone length do not transfer. Inspect joint limits and foot contact before export.

Run `python tests/motion-touch.py` followed by `blender -b --python-exit-code 1 -P tests/motion-blender.py` to compare exported samples.

### Facial landmarks and voice guides

Open **Animation → Facial animation & shape keys → Landmarks & expressions**. Select Scout, Pip or Reef and tap **Fit expressions**, then **Frame face**. On a different mesh, use front view with a neutral expression. Tap **Place landmarks**, then tap the screen-left eye, screen-right eye and mouth center on the mesh. Fit after finishing topology edits. The ten shapes need ten free target slots and a combined budget of one million shape vertices. Imported morph sets and the limb volume corrective require a separate mesh.

Mix left and right blinks, brow lift, grin, frown and four speech shapes. AA opens the jaw, EE widens the lips, OH rounds them and MBP closes them. Grin and AA together drive a smile correction. Tap **Key expression** to record a mix. **Key blink** inserts three keys over 230 milliseconds in the current clip. Check eyelids and mouth corners in close-up, especially on meshes with sparse facial geometry.

**Load WAV guide** accepts local 16-bit PCM WAV files, mono or stereo, 8–48 kHz, up to 30 seconds and 6 MiB. **New clip from volume** copies non-speech expressions into a new linear clip and uses loudness at 20 samples per second to animate AA. Choose the other speech shapes manually for specific sounds. Playback starts the guide at the playhead. The recording stays in memory and is excluded from project and GLB files. Reattach it to the desired clip after reopening.

### Hair and cloth (Phase 34)

Select a character in Object mode at rest. Open **Animate → Hair & cloth**, choose ribbon cards or round curves and an optional cape, then tap **Fit & replace**. Refit after changing the settings or body proportions. Try **Preview motion** for wind alone or play the timeline for motion from the rig. **Reset drape** returns the outfit to its initial shape. The scene supports up to eight outfits.

Scout, Pip and Reef use their base measurements. Other meshes assume Y up and a character facing +Z. The hair follows a head bone and the cloth follows a chest bone when available. Approximate body collisions can miss limbs and extreme poses. Projects store the fit settings and restart the simulation on load. GLB, Roblox GLB and binary FBX skin the current drape to the skeleton, so it follows clips without swaying (on a mesh without a rig, or without those bones, it stays static). ASCII FBX omits it.

With prepared assets run `node --expose-gc tests/wardrobe-benchmark.mjs` for the isolated solver measurement. Run `python tests/wardrobe-touch.py` before `blender -b --python-exit-code 1 -P tests/wardrobe-blender.py` to check the exported sample.

### Camera and final renders (Phase 35)

In the Render workspace, open **Studio lighting & preview**. Frame the subject with orbit, zoom and field of view. Select **Rendered HDR** for procedural environment lighting on supported GPUs. **Area light** adjusts a rectangular panel above and to the left of the subject. Project files store these settings with the orbit camera.

Use **Render PNG** for a still with a 512, 1024 or 2048 pixel long edge. Transparent output hides the background and floor. Focus distance is a percentage of camera distance to the orbit target. Aperture zero keeps the frame sharp. Higher values use 17 lens samples per output frame. Final renders use scene materials and omit editor overlays. The general PNG export remains a viewport capture.

**Animated PNG** renders from time zero at 6, 12 or 24 fps, with a 512 pixel long edge and a maximum of 120 frames and 25 MiB. Use a browser or APNG-compatible viewer to see motion. The animation loops without sound. Outfit simulation starts at rest. Cancel between frames to return to editing.

After preparing engine assets, run `python tests/render-touch.py` with Playwright, Chromium and Pillow. It creates a custom character from Scout, saves and reloads the project, renders transparent stills, cancels an export and decodes the completed animation.

### Binary FBX (Phase 36)

Choose **Binary FBX · rigs** and open **Export checks**. Select all clips or one named clip. For one clip, enter an optional export name. The project keeps the original name. Choose Y or Z up and a size multiplier from 0.001 to 1000. A multiplier of 1 preserves the size in meters. Export creates a single binary FBX 7.4 file.

Use GLB for shape targets, transformed UVs and full PBR maps. See the [compatibility matrix](docs/EXPORT_AND_STUDIO.md) for limits and independent import tests.

### UV tools

Open the **UV** workspace. **Unwrap all parts** puts every visible part on one map and bakes its colors into a texture, including rigged monsters and R15 characters. Turn on the checker to look for stretching. Save the texture, paint it in any image app, then use **Load painted PNG**. **Add detail to selected** bakes wrinkles, scars or scales onto an unwrapped skin. Connected assistants can use `sculta_unwrap` and `sculta_surface_detail` after you approve it.

### Humans

Open **Original character** in the Animation workspace. Pick a body type, then adjust masculine to feminine, muscle, weight, proportions, face, skin, hair and the base layer color. Game detail is about 10,000 triangles and High about 18,000. **Fit expressions** adds ten face shapes. The body comes from MakeHuman's CC0 base mesh; see `app/src/main/assets/licenses/MakeHuman-assets-CC0-1.0.txt`. To rebuild its data file, run `python3 scripts/bake-human.py /path/to/makehuman`.

### Clothing

Select a rigged human or monster and open **Clothing** in the Animation workspace. Choose a shirt or trousers, a color, how damaged it is and a seed, then add it. The cloth follows the rig. Adding the same type again replaces it. If you reshape the body, add the clothes again. Connected assistants can use `sculta_clothing`.

### Monsters

Open **Rig → Monsters & ghosts** and pick a preset under **Start from** or a plain kind: Crawler, Hound, Demon, Faceless, Spectre or Spider. Set size, bulk, skin color and detail. **Body parts & proportions** adds wings, tentacles, horns, tails, extra arms, eyes, hair and asymmetry. Then create. The result is a posable rig with a closed skin, teeth, claws and eyes. Use **UV tools** afterwards to give it a texture. Connected assistants can use `sculta_monster` after you approve it on the phone.

### R15 starters (Phase 37)

Open **Rig → Roblox R15 starters & checks**. Choose Harbor or Summit, adjust scale and save the current project before replacing the scene. The starters are original robots in an I-pose with 15 rigidly weighted parts. **Select rig** selects LowerTorso_Geo for bone posing and animation. Save a Sculta project to retain the editable rig and keys.

The **Blocky** group in the same list adds Classic, Slim, Brute and Toon characters built from sharp boxes. Pick skin, shirt, trousers and hair colors before creating. Connected assistants can do the same with `sculta_blocky_character` after you approve it on the phone.

Use **Select marker** and the Model workspace to move an attachment. Movement is relative to the parent bone. **Realign marker** restores its default position on the rest mesh. Run **Check current R15 scene** to inspect names, body bounds, triangle budgets, the hierarchy, skin weights, marker locations and missing facial targets.

These starters have no cages or facial poses. Roblox Studio import and conversion of markers into attachments remain unverified. See the [R15 test procedure](docs/EXPORT_AND_STUDIO.md#r15-starters).

### Phase 39 — Make a vessel from a silhouette

Save your current scene first. Open **Model → Vessel from a silhouette**. Choose Urn, Bottle or Bowl, or tap **Trace image** and pick a side view you have permission to use. Use a single filled, symmetric shape with clear margins on a plain contrasting or transparent background. Android accepts PNG, JPEG and WebP up to 12 MiB and 16 megapixels.

Drag the outline or adjust **Sample** and **Radius**. The dotted line shows the starting contour. Set height in centimeters, radial wall thickness in millimeters, flutes and glaze. Review warnings and use **Apply suggestions** or edit by hand. **Undo profile** reverses a repair. **Create new scene** revolves the 33 samples around a vertical axis and replaces the current scene after confirmation.

Save a Sculta project to preserve the recipe. Reopen it, select the vessel and tap **Read selected mesh recipe** to make a variation. The recipe stores the generation settings and contour. Source pixels and subsequent mesh edits are excluded. Export GLB for interchange. The generated mesh uses vertex colors. Unwrap before texture painting. Handles, holes, asymmetric details and arbitrary photo reconstruction are outside this workflow.

Run `python tests/vessel-touch.py` with the browser test dependencies to generate an original reference, project, recipe, render and GLB in /tmp. Then run `blender -b --python-exit-code 1 -P tests/vessel-blender.py` to check scale, vertex colors, closed edges, winding and face area.

### Phases 41–50 — Editing a quad cage and baking a material

1. Save a project copy. Select a convex static mesh in Object mode. In the cage editor, choose the long axis and a budget of 40, 160 or 360 quads. Paint density bands, preview, inspect the bend and apply the cage. **New scene from quads** replaces the scene after confirmation and uses the cage in local coordinates. Save the original if you need its transforms or materials.
2. In Edge mode, pick a panel boundary and set Cut %. **Quad loop cut** follows opposite edges. **Slide edge** moves toward the first adjacent panel. **Knife** uses the sequence of edges selected with Multi-select. Each consecutive pair must share a triangle. **Preview counts only** calculates the result without applying it. Uncheck it before editing. Undo restores the original buffers. Finish loop work before tools that change triangle order or split seams.
3. In Face mode, select triangles, enter a minimum edge length in mesh units and tap **Refine faces**. Zero splits all selected edges. Shared edges are split on both sides. Midpoints interpolate UVs and masks. Bake sculpt layers first. In Sculpt, draw an alpha, set pressure and spacing and save a local brush slot.
4. Mark seams and unwrap before painting. **Inspect density** colors islands by pixels per local unit. **Balance density + pack** rescales islands and replaces the UV layout. Existing paint stays in image space. Save before repacking. **Atlas view** magnifies one quadrant of a single map. **Save tile PNG** exports that quadrant. This does not create UDIMs.
5. Combine procedural nodes using Rings and Mix. Mix uses the previous output and a numbered earlier node, with scale 1–32 controlling the second input's weight in thirty-seconds. Generate into a layer and choose its blend mode.
6. Capture the detailed source, then open a spatially aligned low-poly mesh with non-overlapping UVs. Select the indicated channel, add a layer and bake. Use four samples per pixel up to 512 px or one at 1024 px. Export GLB. Run `python tests/bake-touch.py` then `blender -b --python-exit-code 1 -P tests/bake-blender.py` to inspect the regression sample.
