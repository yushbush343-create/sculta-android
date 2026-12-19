"""Verify both independent rigs in the transferred-cage FBX from the editor."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1], use_image_search=False, anim_offset=0)
scene = bpy.context.scene
skins = [o for o in scene.objects if o.type == 'MESH' and o.vertex_groups]
assert len(skins) == 2
assert sorted(len(o.data.polygons) for o in skins) == [80, 320]
owners = set()
for skin in skins:
    assert len(skin.vertex_groups) == 3
    modifier = next(m for m in skin.modifiers if m.type == 'ARMATURE')
    rig = modifier.object
    assert len(rig.data.bones) == 3 and rig.animation_data.action
    owners.add(rig.name)
    def vertices(frame):
        scene.frame_set(frame)
        obj = skin.evaluated_get(bpy.context.evaluated_depsgraph_get())
        geometry = obj.to_mesh()
        result = [v.co.copy() for v in geometry.vertices]
        obj.to_mesh_clear()
        return result
    a = vertices(0)
    b = vertices(round(scene.render.fps * .75))
    assert len(a) == len(b) and sum((p - q).length > .002 for p, q in zip(a, b)) >= 12
assert len(owners) == 2
print('PASS Blender: original and transferred cage both deform on independent three-bone rigs')
