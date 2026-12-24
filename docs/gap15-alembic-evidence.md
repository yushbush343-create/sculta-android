# Gap 15-05 — supported Alembic desktop sample bake

The ordinary distro Blender 4.3.2 was built without Alembic or USD. An official
Blender 4.3.2 Linux x64 package (SHA256
`4da1c956673c0485e63054e563ee69198cc8f80d8157dd7592dffc8a6a5592e6`)
reports both capabilities available. Blender remains an external user-operated
tool; no Blender executable or source is shipped in Sculta.

`scripts/gap15-alembic-bridge.py` now samples a trusted local Alembic mesh
cache at bounded integer frames. It evaluates the real Alembic mesh/cache and
world-space transforms, refuses changing topology/material assignments/UVs,
and bakes fixed-topology snapshots into relative morph targets with linear
one-hot weights and zero-based clip time. Source SHA/name are kept in the
existing inert source reference, plus explicit sidecar loss reports. It retains
the first mesh's UV topology and imported material assignments; Alembic itself
does not reliably contain shader definitions. It rejects unsupported objects,
non-finite coordinates, over-budget input, output collisions and unsafe
implicit input. Bounds: 32 meshes, 2–60 frames, 250,000 total vertex samples,
200,000 triangles and a 25 MiB produced GLB; original ABC is retained. Output
and sidecar publication use exclusive hard links with cleanup on failure.

## Verified software evidence

Command sequence, from prepared app checkout:

```sh
BLENDER=/path/to/official/blender CHROMIUM=/path/to/chromium \
  bash tests/gap15-alembic-check.sh /tmp/new-sculta-abc-qa
```

Individual steps passed in official Blender and mobile-sized Chromium
158 (390×844 touch viewport). An actual source Alembic fixture includes
a deforming, translating, rotating grid: 25 vertices, 32 triangles, five
integer frames at 24 fps. Output GLB 6,968 bytes, four morph targets,
duration 0.16666667 s. Original deformation independently verified in
Blender with symmetric maximum nearest-vertex world-position error
`1.6858739404357614e-7` m and exactly 32 triangles at every frame.
Actual Sculta browser import, export, project save/reopen, reexport kept all
four targets, the exact source-reference JSON and the same evaluated sample
coordinates in an independent GLB-loader animation mixer, no page errors.
Independent Blender read of the reopened Sculta GLB again found the same
errors and triangles at all five samples. The initial duration check
reproduced an unwanted start offset of one frame; zero-based baking fixes
it without changing source geometry. Negative gates individually passed:
changing-topology fixture (25→81 vertices, 32→128 triangles) rejected at
frame 2 for the intended topology/UV change, no output or sidecar; explicit
trusted-input required; range >60 rejected; existing output+sidecar kept
byte-for-byte unchanged. A subsequent combined harness rerun was interrupted
by Chromium page crash during parallel host load; not represented as a fully
successful combined rerun.

15-05 remains **open**. This is a limited offline bake, not native Alembic
streaming on Android, arbitrary topology caches, general particle and volume
simulation playback, full per-frame material/UV/custom attribute caching,
or preserved editable simulation state. Integer samples interpolate linearly
between original frame times, and source clip range is explicitly user-selected.
Full Android/Roblox Studio tests remain unavailable.

Independent Godot 4.8 headless runtime also opened the **actual editor-reopened
GLB**. `godot --headless --path /tmp/empty-godot-project --script
tests/gap15-alembic-godot.gd -- /tmp/sculta-abc-qa/editor/editor-cache-reopened.glb`
(passing absolute script path when using another project). It found 32
triangles, 4 blend shapes, 1 clip of 0.16666667 s and evaluated the five
animation samples at 24 fps. All four weights matched expected one-hot
values, maximum weight deviation 1.1921e-7. This is an independent runtime
animation check, not an Android or Roblox Studio check.

**Integrated serial rerun `9e6bfed`: PASS, exit 0.** Full
`tests/gap15-alembic-check.sh` ran against the integrated editor after moving
large toolchain binaries off shared tmpfs and serializing Chromium. Fixture
generation, fixed-topology bake, independent original GLB geometry, changing
topology/no-trust/range/overwrite refusal, actual mobile-sized Sculta project
save/reopen/export and Blender verification of reopened output all passed.
The earlier parallel host renderer crash remains documented above; no tests
removed or assertions weakened. The five-frame maximum error remains
1.6858739404357614e-7 m with 32 triangles.
