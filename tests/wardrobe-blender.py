"""Run after wardrobe-touch.py using blender -b --python-exit-code 1 -P tests/wardrobe-blender.py."""
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='/tmp/Wear34.glb')
meshes = [m for m in bpy.context.scene.objects if m.type == 'MESH' and not any(m == bone.custom_shape for rig in bpy.context.scene.objects if rig.type == 'ARMATURE' for bone in rig.pose.bones)]
print([(m.name,len(m.data.polygons)) for m in meshes])
assert len(meshes) == 3
for obj in meshes:
    data = obj.data
    assert not data.validate()
    area = min(p.area for p in data.polygons)
    print(obj.name, len(data.polygons), area)
    assert area > 0
assert {576,6720} <= {len(m.data.polygons) for m in meshes}
