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

if "--textured" in sys.argv[sys.argv.index("--") + 1:]:
    assert len(mesh.uv_layers) >= 2
    maps = []
    for material in mesh.materials:
        shader = material.node_tree.nodes.get("Principled BSDF")
        stack = [shader.inputs["Base Color"]]
        found = {}
        while stack:
            socket = stack.pop()
            for link in socket.links:
                node = link.from_node
                if node.type == "TEX_IMAGE":
                    found[node.name] = node
                else:
                    stack.extend(node.inputs)
        assert len(found) == 1, list(found)
        tex_node = next(iter(found.values()))
        assert tex_node.image.size[0] == 8, tuple(tex_node.image.size)
        maps.append(tex_node)
    assert maps[0].image != maps[1].image
    uv1 = maps[1].inputs["Vector"].links[0].from_node
    assert uv1.type == "UVMAP" and uv1.uv_map == mesh.uv_layers[1].name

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
