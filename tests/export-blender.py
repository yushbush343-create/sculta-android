"""blender -b --python-exit-code 1 -P tests/export-blender.py -- <fixture directory>"""
from pathlib import Path
import sys
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
source = Path(sys.argv[-1]) / "StudioFixture.glb"
assert "FINISHED" in bpy.ops.import_scene.gltf(filepath=str(source))
mesh = next(obj for obj in bpy.context.scene.objects if obj.type == "MESH")
rig = next(obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE")
assert len(rig.data.bones) == 18
assert "Smile" in mesh.data.shape_keys.key_blocks
assert all(abs(sum(g.weight for g in v.groups) - 1) < 0.001 for v in mesh.data.vertices)
curves = [curve for action in bpy.data.actions for layer in action.layers for strip in layer.strips for bag in strip.channelbags for curve in bag.fcurves]
assert any(c.data_path.endswith(".value") for c in curves)
assert any("rotation_quaternion" in c.data_path for c in curves)
print("PASS", mesh.name, len(rig.data.bones), list(bpy.data.actions.keys()))
