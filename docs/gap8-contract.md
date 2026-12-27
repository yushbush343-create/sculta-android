# Gap 8 module contract (read before writing code)

Base: `merged-gap1-5`. Data model: `app/src/main/assets/js/vfx-contract.mjs` (do not edit; ask the lead).
Code is plain ES modules in `app/src/main/assets/js/`, no new dependencies, no network, no CDN. Tests are
`tests/gap8-*.test.mjs` run with `node --test`. No npm install: three.js and the engine are NOT present, so modules that need
THREE take it as an argument and are tested with a small fake. Do not run repo setup scripts, npm install, cargo or gradle.
Write failing tests first and record the failing run in your note. Edit only your own files. Never commit or push.
Never claim a browser, GPU, phone or Roblox Studio check that you did not run.

Each agent writes `docs/gap8-notes/<area>.md`: per phase G8.NN its status (VERIFIED / IN PROGRESS / BLOCKED / UNVERIFIED),
files, test command and counts, what is missing, and the reuse decision (what existing code or open-source
technique was used; say if independently implemented; no third-party code copied without licence recorded).

## Interfaces
- graph  (`vfx-graph.mjs`): `NODE_TYPES`; `validateGraph(graph)->[{nodeId,code,message}]`; `compileGraph(graph, params)->plan`
  (cached); `plan.init(pool,i,rand)`, `plan.update(pool,i,dt,time)`, `plan.events`. graph = `{version:1,nodes:[{id,type,params,x,y}],
  edges:[{from:[nodeId,port],to:[nodeId,port]}], subgraphs:{}}`.
- sim    (`vfx-sim.mjs`): `createSimulation(asset,{collide,interact,compile,maxSubsteps})->{step(dt), seek(t), reset(), time,
  emitters:[{def,pool,setTransform(position,rotation)}], drainEvents(), trigger(emitterId,count,position), stats(), dispose()}`.
  Fixed step 1/60. Calls `collide(pool,def,dt,emit)`, `interact(pool,def,dt)` and graph plan hooks when given (defaults import the real modules once merged).
- collide (`vfx-collide.mjs`): `createColliders(asset.colliders)->{collide(pool,def,dt,emit)}`; emit({type:'collide',index,position}).
  Colliders: plane, sphere, box, mesh triangles. `interact(pool,def,dt)`: spatial hash, neighbour cap, never O(n^2).
- editor (`vfx-editor.mjs`, `vfx-editor.css`): `mountVfxEditor(root,{getAsset,setAsset(asset,label),NODE_TYPES,validate,onPreview})->{refresh(),dispose()}`.
  44 px touch targets, pan/zoom, search, wiring, multi-select, undo/redo, error highlight.
- gpu    (`vfx-gpu.mjs`): `detectCapabilities(gl)`; `createBackend(asset,{gl,createSimulation,preferred})` returning the sim interface
  plus `kind:'gpu'|'cpu'` and `reason`; handles context loss with CPU fallback. WebGL2 (transform feedback or float textures); never assume WebGPU.
- render (`vfx-render.mjs`): `createVfxRenderer({THREE,scene,materials,depthTexture})->{sync(sim,camera,time), setSize(w,h), stats(), dispose()}`.
  Instanced billboards and meshes, trails/ribbons/beam, blend modes, sorting, soft depth, emissive/lit.
- materials (`vfx-materials.mjs`, `vfx-assets.mjs`): `normalizeMaterial(def)`, `evaluateMaterial(def,age01,time)->{uvRect,tint,alpha,dissolve}`,
  GLSL chunk strings for the renderer, sprite-sheet/flipbook importer with diagnostics. Procedural textures only (no downloads).
- volume (`vfx-volume.mjs`, `vfx-volume-render.mjs`): `createVolume(def)->{step(dt),grid,dispose}` for smoke, fire, explosion, cloud,
  fog. Reuse `volume-solver.mjs` / `volume-render.mjs` (copied unchanged from gap7; do not edit). GPU ray march shader with depth stop, step budget.
- library (`vfx-library.mjs`, `vfx-presets.mjs`): search/tags/favourites/import/export/versions; 20 benchmark effects, plus 12 later ones, from the master
  prompt section 7 as real assets that pass `normalizeAsset`, each distinct.
- production (`vfx-timeline.mjs`, `vfx-quality.mjs`, `vfx-roblox.mjs`): keyframes, triggers, scrub via sim.seek, animation event sync;
  Low/Medium/High/Custom profiles and frame-time governor (see `budget-core.mjs`); Roblox ParticleEmitter/Beam/Trail mapping + Luau script and fidelity report.
- lead: `vfx-host.mjs`, app/index/MCP/project wiring, `docs/gap8.md`, `docs/gap8-sources.md`.

### Optional sound cues (SFX extension)
Canonical effect object `sfx` defaults to an empty array. Up to 32 unique IDs, each with a known procedural sound ID, `time` in [0, duration), `gain` in [0, 1], `pitch` in [.5, 2], and boolean `enabled`. The list round-trips with the effect; audio bytes are generated locally, never embedded in project JSON. Actual live timeline steps emit rounded 60Hz cue crossings (half-open absolute frame intervals); seeks/replays/thumbnail bakes are silent. Editor opts into sound through a gesture; pause, seek, reset, preview close, native pause and context loss stop current voices. Roblox packages contain original WAVs and blank upload-ID slots, not published audio resources. See docs/gap8.md for limitations and verification.
