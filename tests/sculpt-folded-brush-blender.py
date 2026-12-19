"""Verify the real Sculta Draw result using Blender's independent GLB reader."""
import json
import sys

import bpy

path = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
assert len(meshes) == 1
mesh = meshes[0].data
assert len(mesh.vertices) == 4225 and len(mesh.polygons) == 8192

# Blender import maps glTF (X,Y,Z) to (X,-Z,Y). The original ridge was
# y = -.62 * (1-abs(x)) here. An outward Draw moves toward negative Y
# and away from X=0 on both slopes.
residual = {'left': [], 'right': [], 'outside': []}
for vertex in mesh.vertices:
    x, y, z = vertex.co
    raised = -y - .62 * (1 - abs(x))
    if abs(z) < .08 and .12 < abs(x) < .24:
        residual['left' if x < 0 else 'right'].append(raised)
    if abs(z) > .6:
        residual['outside'].append(raised)

assert all(residual.values())
assert min(residual['left']) >= -1e-6 and max(residual['left']) > .003
assert min(residual['right']) >= -1e-6 and max(residual['right']) > .003
assert max(map(abs, residual['outside'])) < 1e-6
print('PASS folded Draw GLB', json.dumps({
    'blender': bpy.app.version_string,
    'vertices': len(mesh.vertices),
    'triangles': len(mesh.polygons),
    'left_max': max(residual['left']),
    'right_max': max(residual['right']),
    'outside_max': max(map(abs, residual['outside'])),
}))
