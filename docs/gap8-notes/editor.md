# Gap 8 editor notes

## G8.05 node editor and effect inspector: IN PROGRESS (logic VERIFIED in Node, browser and touch UNVERIFIED)

Files: `vfx-editor.mjs` (panel), `vfx-editor-state.mjs` (pure edits, undo, graph, geometry), `vfx-editor-layout.mjs`
(what the inspector shows), `vfx-editor-fields.mjs` (controls), `vfx-editor-board.mjs` (node board), `vfx-editor.css`.

Test: `node --test tests/gap8-editor.test.mjs tests/gap8-editor-dom.test.mjs`: 23 tests, 23 pass (17 pure, 6 panel).
The panel tests use a small fake DOM. They prove wiring, not layout, CSS, CSP or touch feel.
First failing run of the pure tests: `ERR_MODULE_NOT_FOUND vfx-editor-state.mjs`, 1 test, 1 fail. The DOM tests were written after the panel.

`tests/gap8-editor-browser.mjs` is a 390x844 touch check with the app's CSP. **It has never run**: Playwright is on this
machine but no Chromium is, and nothing was installed. Expect to fix the script itself on its first run. Usage:
`PLAYWRIGHT=/path/to/playwright node tests/gap8-editor-browser.mjs [screenshot-folder]`.

## For the lead
- Link `./vfx-editor.css` in `index.html`; the panel does not load it. Add the five modules to `npm run check`.
- `mountVfxEditor(root, { getAsset, setAsset(asset, label), NODE_TYPES, validate, onPreview, listPresets, getPreset, onSave })`
  returns `{ refresh(), dispose() }`. The last three are optional and may be async.
- Every accepted edit calls `setAsset` with a normalized effect. If it throws, the editor takes the edit back.
- `onPreview(asset)` runs after each edit and at most once per frame during a drag. Treat assets as read-only.
- The editor has its own undo (60 steps). Its undo and redo also go through `setAsset`, labelled `Undo: ...`.
  `refresh()` after an outside change clears that history.
- Sockets of different types connect only if `validate` reports no new `{nodeId, code}` for the result. Loops are refused
  here unless a node with `delayed: true` is in them.
- Deleting the last node sets `graph` to null. Node cards are 184 wide with 44 px rows at 100% zoom; smaller zoom means smaller sockets.

## Missing
- Real browser, phone and screen-reader checks. The state and layout modules were run once in Node
  against the unmerged graph worktree (38 node types, defaults and written values accepted by `validateGraph`) and all 20 library
  presets; the panel itself was not mounted with them.
- No editors for colliders, volumes, materials, effect parameters, timeline, subgraphs, mesh triangles or vector-field data.
- Subgraph nodes show no sockets: their ports come from `nodePorts()` in the graph module, which is not injected. Their wires are kept.
- Adding a preset keeps the open effect's timeline and same-named parameters; ids inside its graph params are not renamed.

## Reuse
Independently implemented; no third-party code. `surface-graph.css` was the visual reference. `surface-editor.mjs` was not
reused because it is tied to its own graph format and preview. `history.mjs` only orders undo between viewport tools.
