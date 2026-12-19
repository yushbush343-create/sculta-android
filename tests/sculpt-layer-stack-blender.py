"""Verify that the two sculpt targets from Sculta's browser animate independently."""
import bpy
import os
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
path = sys.argv[-1]
if path.endswith('.fbx'):
    bpy.ops.import_scene.fbx(filepath=path, use_image_search=False, anim_offset=0)
else:
    bpy.ops.import_scene.gltf(filepath=path)

scene = bpy.context.scene
(obj,) = (o for o in scene.objects if o.type == 'MESH')
keys = obj.data.shape_keys
assert keys and [key.name for key in keys.key_blocks][1:] == ['Layer 1', 'Layer 2']
data = keys.animation_data
assert data
actions = [strip.action for track in data.nla_tracks for strip in track.strips if strip.action]
if data.action:
    actions.insert(0, data.action)
action = next(a for a in actions if 'layers preview' in a.name)
for track in data.nla_tracks:
    track.mute = True
data.action = action

def sample(time):
    scene.frame_set(round(scene.render.fps * time))
    mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    geometry = mesh.to_mesh()
    points = [v.co.copy() for v in geometry.vertices]
    mesh.to_mesh_clear()
    return points, tuple(keys.key_blocks[name].value for name in ('Layer 1', 'Layer 2'))

def distance(a, b):
    return max((p - q).length for p, q in zip(a, b))

a, one, middle, two, final = [sample(t) for t in (0, .5, 1, 1.5, 2)]
for result, expected in zip((a, one, middle, two, final), ((0, 0), (1, 0), (0, 0), (0, 1), (0, 0))):
    assert all(abs(v - w) < 1e-5 for v, w in zip(result[1], expected)), (result[1], expected)
for result in (middle, final):
    assert distance(a[0], result[0]) < 1e-6
assert distance(a[0], one[0]) > .002
assert distance(a[0], two[0]) > .002
assert distance(one[0], two[0]) > .002
if os.environ.get('SCULTA_LAYER_STACK_MATERIALS') == '1':
    materials = {m.name: m for m in obj.data.materials}
    assert set(materials) == {'Pine cloth', 'Copper dye'}
    for name, material in materials.items():
        actual = sum(obj.data.materials[p.material_index] == material for p in obj.data.polygons)
        assert actual == 64, (name, actual)
    if os.environ.get('SCULTA_LAYER_STACK_TEXTURES') == '1':
        assert len(obj.data.uv_layers) == 2
        for name, material in materials.items():
            nodes = material.node_tree.nodes
            assert any(n.type == 'TEX_IMAGE' for n in nodes), name
            uv_names = {n.uv_map for n in nodes if n.type == 'UVMAP'}
            actual = obj.data.uv_layers[1 if name == 'Pine cloth' else 0].name
            assert uv_names == {actual} or name == 'Copper dye' and not uv_names, (name, uv_names)
print('PASS Blender: two independent sculpt peaks and exact neutral returns')
