"""Validate the exact binary FBX exported by original-face-touch.py."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[sys.argv.index('--') + 1], use_image_search=False, anim_offset=0)
scene = bpy.context.scene
parts = {
    'Sclera': ('Blink L', 1),
    'Iris': ('Blink L', 1),
    'Cornea': ('Blink L', 1),
    'Mouth': ('AA', .6),
}
for name, (shape, maximum) in parts.items():
    keys = bpy.data.objects[name].data.shape_keys
    assert keys.animation_data.action and 'Expression' in keys.animation_data.action.name
    target = keys.key_blocks[shape]
    assert any((p.co - b.co).length > .0001 for p, b in zip(target.data, keys.key_blocks['Basis'].data)), name
    for frame in (0, 7, 15):
        scene.frame_set(frame)
        assert abs(target.value - maximum * frame / 15) < .002, (name, frame, target.value)
skinned = next(o for o in scene.objects if o.type == 'MESH' and o.vertex_groups and o.data.shape_keys)
assert len(skinned.vertex_groups) == 17
assert 'Blink L' in skinned.data.shape_keys.key_blocks
if 'Lips' not in bpy.data.objects:
    assert skinned.data.color_attributes
for frame in (0,7,15):
    scene.frame_set(frame)
    assert abs(skinned.data.shape_keys.key_blocks['AA'].value-.6*frame/15)<.002
assert any(o.type == 'ARMATURE' and len(o.data.bones) == 17 for o in scene.objects)
print('PASS: original face blend shapes and sampled expression weights on a 17-bone skin and its detail meshes')
