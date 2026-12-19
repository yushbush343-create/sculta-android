"""Verify the actual two-slot GLB from SCULTA_SPARSE_MATERIALS=1."""
import sys
from collections import Counter

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
path = sys.argv[sys.argv.index("--") + 1]
bpy.ops.import_scene.gltf(filepath=path)
meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
assert len(meshes) == 1, len(meshes)
mesh = meshes[0].data
assert len(mesh.materials) == 2, len(mesh.materials)
counts = Counter(p.material_index for p in mesh.polygons)
assert set(counts) == {0, 1} and 2 < counts[0] < counts[1], counts
roughness = [m.node_tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value for m in mesh.materials]
assert all(abs(a - b) < 1e-5 for a, b in zip(roughness, (.67, .26))), roughness

# Weld only exact render splits on the material boundary to test solid topology.
def point(i):
    return tuple(mesh.vertices[i].co)


edges = Counter()
for poly in mesh.polygons:
    loop = list(poly.vertices)
    assert len(loop) == 3
    for i, a in enumerate(loop):
        edges[tuple(sorted((point(a), point(loop[(i + 1) % 3]))))] += 1
assert edges and set(edges.values()) == {2}, Counter(edges.values())
print(f"PASS Blender imported two material slots and a closed {sum(counts.values())}-triangle surface: {dict(counts)}")
