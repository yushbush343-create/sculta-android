"""Run in Blender after tests/bake-touch.py writes the high-to-low GLB."""
import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='/tmp/baked29.glb')
mesh, = [o.data for o in bpy.context.scene.objects if o.type == 'MESH']
assert len(mesh.polygons) == 12
assert mesh.uv_layers.active
assert all(0 <= c <= 1 for corner in mesh.uv_layers.active.data for c in corner.uv)
material = mesh.materials[0]
normal, = [node for node in material.node_tree.nodes if node.type == 'NORMAL_MAP']
assert normal.outputs['Normal'].is_linked
image = normal.inputs['Color'].links[0].from_node.image
assert tuple(image.size) == (256, 256)
assert image.colorspace_settings.is_data
pixels = image.pixels[:]
samples = [pixels[i:i+3] for i in range(0, len(pixels), 4) if pixels[i+3] > .99]
assert len(samples) > 20000
assert max(c[0] for c in samples) - min(c[0] for c in samples) > .05
print('Verified UVs, connected tangent normals and', len(samples), 'opaque samples')
# Sample both sides of UV borders on the box. Check coverage at the edge
# and one pixel outside, including padding that prevents filtering artifacts.
from mathutils import Vector
checked = 0
for face in mesh.polygons:
    coords = [mesh.uv_layers.active.data[i].uv.copy() for i in face.loop_indices]
    for a, b, opposite in zip(coords, coords[1:]+coords[:1], coords[2:]+coords[:2]):
        edge = b - a
        if abs(edge.x * edge.y) > 1e-6:
            continue
        outward = Vector((-edge.y, edge.x)).normalized()
        if outward.dot(opposite - a) > 0:
            outward.negate()
        for i in range(1, 16):
            for pad in (0, 1):
                p = a.lerp(b, i / 16) * 256 + outward * pad
                x, y = int(p.x), int(p.y)
                assert 0 <= x < 256 and 0 <= y < 256
                assert pixels[4*(y*256+x)+3] > .99
                checked += 1
assert checked >= 720, checked
print('Verified seam and padding samples', checked)
