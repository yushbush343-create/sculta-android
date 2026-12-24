"""Generate original fixed- and changing-topology Alembic cache fixtures.

Run with an official Alembic-enabled Blender, not a distribution build:
  blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
      --python tests/gap15-alembic-fixture.py -- /tmp/sculta-abc-fixtures
"""
import json
import sys
from pathlib import Path
import bpy

out = Path(sys.argv[sys.argv.index("--") + 1])
out.mkdir(parents=True, exist_ok=True)
assert bpy.app.build_options.alembic, "Alembic-enabled Blender build required"

def create_fixture(changing=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end, scene.render.fps = 1, 5, 24
    scene.unit_settings.system = "METRIC"
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=4, y_subdivisions=4, size=2)
    obj = bpy.context.object
    obj.name = "DeformingGrid"
    material = bpy.data.materials.new("CacheCopper")
    material.diffuse_color = (0.6, 0.2, 0.08, 1.0)
    obj.data.materials.append(material)
    obj.shape_key_add(name="Basis")
    bend = obj.shape_key_add(name="Bent")
    for point in bend.data:
        point.co.z = (point.co.x + 1) * 0.2 + point.co.y ** 2 * 0.1
    bend.value = 0
    bend.keyframe_insert(data_path="value", frame=1)
    bend.value = 1
    bend.keyframe_insert(data_path="value", frame=5)
    for i in (1, 5):
        obj.location.x = (i - 1) * .125
        obj.rotation_euler.z = (i - 1) * .1
        obj.keyframe_insert(data_path="location", frame=i)
        obj.keyframe_insert(data_path="rotation_euler", frame=i)
    if changing:
        # Actual animated topology, not a malformed/truncated cache.
        mod = obj.modifiers.new("ChangingTopology", "SUBSURF")
        mod.subdivision_type = "SIMPLE"
        mod.levels = 0
        mod.render_levels = 0
        mod.keyframe_insert(data_path="levels", frame=1)
        mod.keyframe_insert(data_path="render_levels", frame=1)
        mod.levels = mod.render_levels = 1
        mod.keyframe_insert(data_path="levels", frame=3)
        mod.keyframe_insert(data_path="render_levels", frame=3)
    expected = {}
    for frame in range(1, 6):
        scene.frame_set(frame)
        deps = bpy.context.evaluated_depsgraph_get()
        evaluated = obj.evaluated_get(deps)
        expected[frame] = {
            "vertices": [list(evaluated.matrix_world @ v.co) for v in evaluated.data.vertices],
            "triangles": sum(len(p.vertices) - 2 for p in evaluated.data.polygons),
        }
    filename = "changing.abc" if changing else "fixed.abc"
    bpy.ops.wm.alembic_export(filepath=str(out / filename), start=1, end=5,
                             xsamples=1, gsamples=1, flatten=True)
    (out / (filename + ".json")).write_text(json.dumps(expected), encoding="utf-8")

create_fixture()
create_fixture(True)
print("GAP15_ABC_FIXTURES", out)
