"""Check a live projected material cage exported after reopening the project."""
import bpy
import sys
from collections import Counter

bpy.ops.wm.read_factory_settings(use_empty=True)
args=sys.argv[sys.argv.index('--')+1:]
textured='--textured' in args
bpy.ops.import_scene.gltf(filepath=next(s for s in args if not s.startswith('--')))
mesh=bpy.data.objects['UVAtlasBox-textured-quads' if textured else 'UVAtlasBox-painted-quads'].data
assert len(mesh.polygons)==3072
assert len(mesh.materials)==2
counts=Counter(p.material_index for p in mesh.polygons)
assert counts=={0:1536,1:1536},counts
if textured:
    assert len(mesh.uv_layers)==2
    for material,channel in zip(mesh.materials,[1,0]):
        pending=[material.node_tree.nodes.get('Principled BSDF').inputs['Base Color']]
        images={}
        while pending:
            socket=pending.pop()
            for link in socket.links:
                node=link.from_node
                if node.type=='TEX_IMAGE':
                    images[node.name]=node
                else:
                    pending.extend(node.inputs)
        assert len(images)==1
        node=next(iter(images.values()))
        assert tuple(node.image.size)==(48,8)
        uv=node.inputs['Vector'].links
        if channel:assert uv[0].from_node.uv_map==mesh.uv_layers[1].name
        else:assert not uv or uv[0].from_node.uv_map==mesh.uv_layers[0].name
edges=Counter()
for p in mesh.polygons:
    for a,b in p.edge_keys:
        ends=(tuple(mesh.vertices[a].co),tuple(mesh.vertices[b].co))
        edges[tuple(sorted(ends))]+=1
assert set(edges.values())=={2}
print('PASS Blender: 3,072 watertight triangles with two intact material assignments')
