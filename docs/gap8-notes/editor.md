# Gap 8 editor notes

## G8.05 node editor and effect inspector: every check that runs on this machine passed; sprite-sheet import needs the patch below
Checked in headless Chromium at 390x844 with synthetic touch and software WebGL. No phone and no screen reader was used, so if the
phase asks for either, it is not complete.

| Check | Command | Result |
|---|---|---|
| Logic and panel wiring | `node --test tests/gap8-editor.test.mjs tests/gap8-editor-dom.test.mjs` | 31 pass, 0 fail |
| Panel by touch, stub host | `PLAYWRIGHT=/tmp/br/node_modules/playwright-core CHROMIUM=/tmp/chromium node tests/gap8-editor-browser.mjs` | passed |
| Real app by touch, this branch | `KIT=/tmp/br/run.mjs ROOT=<assets> node tests/gap8-editor-app.mjs [shots]` | passed; subgraph and sheet steps skipped (not merged or wired) |
| Real app by touch, plus the graph agent's working copy and the patch below | the same with `SHEET=<4 by 2 sheet>` | passed, nothing skipped |

The app check creates, wires (tap and drag), pans, pinches, moves, multi-selects, copies, undoes, provokes a type error and follows it,
makes, edits and renames a subgraph, edits every page, imports a sheet, and saves and reloads it. It also checks that each page has 44 px targets and that
the effect keeps playing. Screenshots were looked at. New layout and state tests were written after the code, except the browser script, which existed first.

### Bugs found and fixed
- Sockets were smaller than 44 px below 100% zoom. A tap on a small socket now zooms in on it; the next tap acts. Dragging a wire still works at any zoom.
- Nodes with a chosen value type accepted wires that do not fit. `nodePorts` now gives the real sockets.
- New nodes covered each other. They now go to a free spot.
- Each accepted edit built the preview twice, and dropping a wire on nothing restarted the effect.
- Deleting an emitter or a force left timeline tracks and volume links pointing at it. Deleting a material left emitters using it.
- A collider, volume, material or timeline value that its own module refuses was accepted and then stopped the whole effect. It is now refused with the reason.

## For the lead
1. Add `node --check app/src/main/assets/js/vfx-editor-sheet.mjs` to `npm run check` (new file).
2. `collapseToSubgraph` and `nodePorts` are picked up from `vfx-graph.mjs` by themselves once merged. The `collapse` and `nodePorts` options override them.
3. Sprite sheets: apply the patch. Until then the import form is hidden.
4. `onPreview` no longer runs after an accepted edit, because `setAsset` already carries it. `vfx-host.mjs` needs no change for that.

### How the host stores sheet pixels
`addSheet(sheet, record)` runs after a good import. Keep `sheet` (decoded pixels) in memory under `sheet.id`, return them all from `getSheets()`, and pass them to
`createMaterialTextures(THREE, material, sheets)`. Save only `record` with the project: `{options, data}`, where `data` is the original file as a data URL, so nothing is
encoded twice. On load, `await restoreSheet(record)` checks and decodes it again and returns `{ok, sheet, diagnostics}`. Records count towards the 25 MiB project limit.
`library.exportPackage({textures})` takes PNG only: pass `record.data` when it starts with `data:image/png`. A package does not carry `record.options`.
MCP `sculta_vfx_set` cannot add sheets.

This patch was used for the passing run (`git apply` from the repository root):

```diff
--- a/app/src/main/assets/js/vfx-store.mjs
+++ b/app/src/main/assets/js/vfx-store.mjs
@@ -4,5 +4,6 @@
 import { exportRoblox } from './vfx-roblox.mjs';
+import { restoreSheet } from './vfx-assets.mjs';
 
 export function createVfxStore() {
-  let asset = null, listener = () => {};
+  let asset = null, listener = () => {}, sheets = {}, records = {}, loading = 0;
   const change = (next, source) => { asset = next; listener(source); };
@@ -10,2 +11,16 @@
     get asset() { return asset; },
+    get sheets() { return sheets; },
+    addSheet(sheet, record) { sheets = { ...sheets, [sheet.id]: sheet }; records = { ...records, [sheet.id]: record }; },
+    // Only the sheets this effect uses are saved. Undo can bring others back until the project closes.
+    sheetRecords() { return (asset?.materials ?? []).flatMap(m => m.texture?.type === 'sheet' && records[m.texture.sheet] ? [records[m.texture.sheet]] : []).filter((r, i, all) => all.indexOf(r) === i); },
+    async loadSheets(list = []) {
+      const mine = ++loading;
+      sheets = {}; records = {};
+      for (const record of list) {
+        const { ok, sheet } = await restoreSheet(record);
+        if (mine !== loading) return; // another project was opened meanwhile
+        if (ok) store.addSheet(sheet, record);
+      }
+      if (list.length) listener('load');
+    },
     onChange(fn) { listener = fn; },
--- a/app/src/main/assets/js/vfx-runtime.mjs
+++ b/app/src/main/assets/js/vfx-runtime.mjs
@@ -39,3 +39,3 @@
 
-export function createRuntime({ THREE, scene, camera, renderer, asset: source, quality = 'medium' }) {
+export function createRuntime({ THREE, scene, camera, renderer, asset: source, quality = 'medium', sheets = {} }) {
   const { asset } = applyProfile(source, quality);
@@ -49,3 +49,3 @@
       // A material that cannot be built (for example a missing sprite sheet) draws as the renderer's soft dot.
-      try { made = def ? createMaterialTextures(THREE, def) : null; } catch { made = null; }
+      try { made = def ? createMaterialTextures(THREE, def, sheets) : null; } catch { made = null; }
       textures.set(id, made);
--- a/app/src/main/assets/js/vfx-host.mjs
+++ b/app/src/main/assets/js/vfx-host.mjs
@@ -13,3 +13,4 @@
 export const vfxAsset = () => store.asset;
-export const loadVfx = input => store.load(input);
+export const vfxSheets = () => store.sheetRecords();
+export const loadVfx = (input, sheets) => { store.load(input); return store.loadSheets(sheets); };
 export const runVfxMcpTool = (name, args) => store.run(name, args);
@@ -62,3 +63,3 @@
     try {
-      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: el('quality').value });
+      runtime = createRuntime({ THREE, scene: view.scene, camera: view.camera, renderer: view.renderer, asset, quality: el('quality').value, sheets: store.sheets });
       frameEffect(view, asset);
@@ -92,3 +93,3 @@
       listPresets: () => VFX_PRESETS.map(p => ({ id: p.id, name: p.name })),
-      getPreset
+      getPreset, getSheets: () => store.sheets, addSheet: (sheet, record) => store.addSheet(sheet, record)
     });
--- a/app/src/main/assets/js/app.mjs
+++ b/app/src/main/assets/js/app.mjs
@@ -27,3 +27,3 @@
 import { bindGap5RigPanel } from './gap5-rig-host.mjs';
-import { bindVfxPanel, loadVfx, vfxAsset } from './vfx-host.mjs';
+import { bindVfxPanel, loadVfx, vfxAsset, vfxSheets } from './vfx-host.mjs';
 
@@ -695,3 +695,3 @@
     workspace: scene ? {
-      effects:effectsFor(viewport.modelRoot), vfx:vfxAsset(), render:viewport.studio.options, mode:el('workspace').value, position: viewport.camera.position.toArray(), target: viewport.controls.target.toArray()
+      effects:effectsFor(viewport.modelRoot), vfx:vfxAsset(), vfxSheets:vfxSheets(), render:viewport.studio.options, mode:el('workspace').value, position: viewport.camera.position.toArray(), target: viewport.controls.target.toArray()
     } : undefined,
@@ -718,3 +718,3 @@
     loadEffects(activeViewport.modelRoot,project.workspace?.effects);
-    loadVfx(project.workspace?.vfx);
+    await loadVfx(project.workspace?.vfx, project.workspace?.vfxSheets);
     restoreStudio(activeViewport,project.workspace?.render);
--- a/app/src/main/assets/js/project-core.mjs
+++ b/app/src/main/assets/js/project-core.mjs
@@ -117,3 +117,3 @@
   const mode=['all','model','sculpt','uv','paint','rig','animate','render'].includes(value.mode)?{mode:value.mode}:{};
-  return { workspace: { ...mode, ...(value.effects ? {effects:recipe(value.effects)} : {}), ...(value.vfx ? {vfx:vfxAsset(value.vfx)} : {}), ...(value.render ? {render:settings(value.render)} : {}), position: [...position], target: [...target] } };
+  return { workspace: { ...mode, ...(value.effects ? {effects:recipe(value.effects)} : {}), ...(value.vfx ? {vfx:vfxAsset(value.vfx)} : {}), ...(Array.isArray(value.vfxSheets) && value.vfxSheets.length ? {vfxSheets:value.vfxSheets.slice(0,32).map(({options,data}) => ({options:{...options},data:String(data)}))} : {}), ...(value.render ? {render:settings(value.render)} : {}), position: [...position], target: [...target] } };
 }
```

## Missing
- Phone and screen-reader checks. On a phone: open Particles & VFX, wire two nodes by tap and by drag, pinch, drag a timeline key, import a sheet.
- No time cursor on the timeline page: the host exposes no seek. Tracks and triggers play in the preview.
- Mesh colliders, mesh or surface emit shapes and vector-field data can be kept, renamed or deleted, but not made here: that needs triangles or data from the scene.
- Subgraphs cannot be saved to or loaded from the library (`exportModule`, `importModule` exist in the graph module). Collapse works on the main graph only.
- Volume overrides for resolution, iterations and ray steps are not shown; the quality level sets them.
- Adding a preset keeps the open effect's timeline and same-named parameters.

## Reuse
Independently implemented; no third-party code. `surface-graph.css` was the visual reference.

## Capture loss and keyboard focus reliability (software verification)
Three new regression tests initially failed on the merged swarm base: losing graph pointer capture blocked subsequent strokes; losing curve capture left the live edit active and prevented future drags; keyboard focus could reach graph controls clipped outside the node board. Pointer-capture loss now cancels the current gesture, restores uncommitted geometry/preview and releases its state. Graph sockets expose the pending wire via aria-pressed, and keyboard focus pans/zooms to bring an offscreen control into view without editing the graph. A second finger cannot initiate a concurrent curve/timeline drag.

- `node --test tests/gap8-editor*.test.mjs`: 34/34 passed, including all three new regressions.
- `PLAYWRIGHT=/path/to/playwright CHROMIUM=/path/to/chromium node tests/gap8-editor-browser.mjs`: PASS at 390×844, real desktop Chromium, production panel with a stub host. Touch gesture/44px control checks and the newly added clipped-port keyboard focus check passed. This is not a physical phone or TalkBack test.
- Remaining: use an actual Android screen reader and physical input to confirm announcements, capture interruption and touch navigation; collect device-specific baseline timings for Phase 01. Neither phase is marked complete by these software checks.
