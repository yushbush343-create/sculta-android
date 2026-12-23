# Gap 8 graph: G8.04, G8.06, G8.07

Files: `vfx-graph.mjs` (validate, flatten, schedule, compile, save), `vfx-graph-nodes.mjs` (node registry), `tests/gap8-graph.test.mjs`.
Run: `node --test tests/gap8-*.test.mjs` gives 17 pass, 0 fail (14 graph, 3 contract).
First run, before the module existed: 0 pass, 1 fail, `ERR_MODULE_NOT_FOUND .../vfx-graph.mjs`.

| Phase | Status | Covered by tests |
|---|---|---|
| G8.04 compiler | VERIFIED (Node only) | typed ports, order, cycle reports, delay feedback, size limits, 4000 damaged graphs, cached programs |
| G8.06 core nodes | VERIFIED (Node only) | spawn, lifetime, position, velocity, acceleration, colour, alpha, size, rotation, spin, random, maths, curve, gradient |
| G8.07 modules | VERIFIED (Node only) | nested subgraphs, live parameters, send/receive events, compare/logic/select, debug values, save/reopen, module export/import |

## Wiring notes
- `compileGraph(graph, params, {seed})` returns a new plan per emitter; only `plan.program` is shared by the cache. Pass the
  emitter seed, or emitters with the same graph and particle ids get the same random numbers. The `rand` argument of `init` is not used.
- The sim must set `pool.id[i]` (unique) and base attributes before `plan.init`. Random and feedback follow the id, not the slot.
- `plan.events` is an array of `{type:'event',name,index,id,position,count}`. The sim empties it (`events.length = 0`); it stops at 4096 and
  counts the rest in `plan.droppedEvents`.
- Beyond the contract: `plan.spawn(time,dt)` gives `{rate,count}` or is `null`; the sim has to call it for Spawn nodes to do anything.
  Also `trigger(name,time)`, `setParameter`, `inspect`, and `snapshot/restore/reset`, which `seek` needs when a graph has feedback or events.
- Editor: use `nodePorts(graph,node)` for ports (type `any` and subgraph ports depend on the node). Input defaults are stored in `node.params[port]`.
- Diagnostics also carry `graph`: the subgraph id, or `''` for the main graph.
- Reads see the particle as it was at the start of the step; writes run after all reads.

## Missing
- No sim integration, browser or phone check. CPU only: graphs do not compile to the GPU backend.
- No "collapse selection into subgraph" helper, noise node or texture sampling node.
- Speed, 25,000 particles, small graph, Node 22 on the cloud machine: 4.6 ms a step, 7.0 ms with feedback. Not a phone figure.

## Reuse
Curves, gradients and value checks come from `vfx-contract.mjs`. The registry-as-whitelist idea follows `surface-graph.mjs`.
Ordering is Kahn's algorithm, independently implemented. No third-party code was copied.
