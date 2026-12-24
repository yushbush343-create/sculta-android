# Gap 8 graph: G8.04, G8.06, G8.07

Files: `vfx-graph.mjs` (validate, flatten, schedule, compile, collapse, save), `vfx-graph-nodes.mjs` (39 node types), `vfx-graph-examples.mjs`
(two graph effects), `tests/gap8-graph.test.mjs`, `graph-wiring.patch`.
Run: `node --test tests/gap8-graph.test.mjs`: 19 pass, 0 fail. Failing runs first: round 1 `ERR_MODULE_NOT_FOUND vfx-graph.mjs`;
round 2 `ERR_MODULE_NOT_FOUND vfx-graph-examples.mjs` (0 pass, 1 fail). Full regression `npm run check` on this branch, without the patch: 1614 pass, 0 fail, 0 skipped.

| Phase | Status | Evidence |
|---|---|---|
| G8.04 compiler | COMPLETE | Node tests: typed ports, order, cycles, delay feedback, limits, 4000 damaged graphs, cache. In the app: a looping graph marks exactly the four nodes in loops, names each problem and playback says why; a colour wire into a number is refused in words |
| G8.06 core nodes | COMPLETE once `graph-wiring.patch` lists the examples | Noise node added. In the unchanged app at 390x844: noise node added, wired by touch, undone, redone, a value edited, both examples drawn. Raising each exposed value visibly changes the picture |
| G8.07 modules | Remaining: apply the wiring below | In a merged copy (this work, the patch and the editor area's files on 23 Dec): make subgraph, its sockets, open it, live values and save/reopen worked by touch; events between emitters pass in Node |

Browser = headless Chromium with software WebGL2. No phone run; the phase texts ask for none (phone checks are in 05, 28 and 30).
Scripts used: `/tmp/br-graph/ui.mjs`, `look.mjs`, `merged.mjs` (not in the repo).

## Wiring for the lead
1. `git apply docs/gap8-notes/graph-wiring.patch` (sim, host, one test file; applied cleanly to this branch, and its sim part to the sim worktree). It
   - delivers a graph's Send event to every emitter's Receive nodes on the next tick. **Without it Receive nodes never fire in the app.** Seek replays it;
   - adds `sim.emitters[i].plan` (read only) for live values;
   - lists `GRAPH_EXAMPLES` after the presets and passes `inspect(emitterId)` to the editor.
2. Collapse: `collapseToSubgraph(graph, ids, name = 'group')` returns `{graph, id, subgraph}`; `ids` is any iterable of main-graph node ids. It changes
   nothing it is given and throws `RangeError` or `GraphError` with a message for the user. The editor area already calls it ("Make subgraph").
3. Live values in `vfx-editor.mjs`: add `inspect` to the `mountVfxEditor` options, put `readValues, values` after `nodeFields.el` on the nodes page,
   add this before `const nodeFields`:
```js
  // What the first living particle carries on each output of the chosen node, and inside it for a subgraph.
  const values = h('output', { className: 'vfxe-note', 'aria-label': 'Live values' });
  const readValues = button('Read live values', () => {
    const id = [...selection][0], show = v => Array.isArray(v) ? v.map(x => +x.toFixed(3)).join(', ') : typeof v === 'number' ? String(+v.toFixed(3)) : String(v);
    const found = guard(() => inspect(emitterId));
    values.textContent = !found ? 'No living particle to read.' : Object.entries(found).filter(([path]) => path === id || path.startsWith(id + '/'))
      .flatMap(([path, ports]) => Object.entries(ports).map(([port, v]) => `${path} ${port}: ${show(v)}`)).join('; ') || 'This node has no outputs.';
  }, { className: 'vfxe-wide', hidden: true });
```
   and this in `drawNodes()` before `nodeFields.show(`:
```js
    readValues.hidden = !only || !!sub || !inspect;
    if (values.dataset.node !== (only?.id ?? '')) { values.dataset.node = only?.id ?? ''; values.textContent = ''; }
```
4. Editor gap seen: "Find a node" does not list subgraph calls that are already placed, because `placed` is filtered through `found`.
5. `npm run check`: add `vfx-graph-examples.mjs` to the `node --check` list.

## API notes
- `compileGraph(graph, params, {seed})` returns a new plan per emitter; only `plan.program` is shared by the cache. The `rand` argument of `init` is not used.
- The sim must set `pool.id[i]` (unique) and base attributes before `plan.init`. Random and feedback follow the id, not the slot.
- `plan.events` stops at 4096 and counts the rest in `plan.droppedEvents`. `plan.spawn(time, dt)` gives `{rate, count}` or is `null`.
- Also `trigger(name, time)`, `setParameter`, `inspect`, `snapshot/restore/reset`. Diagnostics carry `graph`: the subgraph id, or `''`.
- Reads see the particle as it was at the start of the step; writes run after all reads.
- Noise: `value` mode is -1..1 per channel; `curl` mode is a flow that does not bunch particles. Same functions as the noise and turbulence forces.

## Limits
- Collapsing gives random and noise nodes inside new numbers (they follow the node's path): same look, other dice. Collapse works on the main graph only.
- An event carries its name, not its position, to Receive nodes; emitter links remain the way to spawn at a particle.
- Graphs run on the CPU only and there is no texture sampling node.
- Cost of the wisps example, Node 22 on the build machine while tests were running, median / p95 ms per step: 1k 0.8 / 13.7, 5k 7.9 / 14.0,
  10k 13.6 / 19.7, 25k 33.2 / 42.7. Not a phone figure; expect a few thousand graph particles at most there.

## Reuse
Curves, gradients and value checks come from `vfx-contract.mjs`, noise from `vfx-sim-forces.mjs`. The registry-as-whitelist idea follows
`surface-graph.mjs`. Ordering is Kahn's algorithm, independently implemented. No third-party code was copied.
