"""Inspect both meshes and UV1 materials in the editor-exported paired GLB."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
source=bpy.data.objects['TorusQA'].data
paired=bpy.data.objects['TorusQA-paired'].data

def faces(mesh):
    uv0,uv1=mesh.uv_layers
    def corner(loop):
        v=mesh.vertices[mesh.loops[loop].vertex_index].co
        return tuple(v)+tuple(uv0.data[loop].uv)+tuple(uv1.data[loop].uv)
    def oriented(face):
        corners=[corner(loop) for loop in face.loop_indices]
        assert len(corners)==3
        first=min(range(3),key=corners.__getitem__)
        return tuple(corners[first:]+corners[:first])
    return sorted(oriented(face) for face in mesh.polygons)

assert len(source.polygons)==len(paired.polygons)==384
assert faces(source)==faces(paired)
for mesh in (source,paired):
    links=mesh.materials[0].node_tree.links
    tex=next(link.from_node for link in links if link.to_socket.name=='Base Color'
             and link.from_node.type=='TEX_IMAGE')
    assert tuple(tex.image.size)==(8,8)
    uv=tex.inputs['Vector'].links[0].from_node
    assert uv.type=='UVMAP' and uv.uv_map==mesh.uv_layers[1].name
print('PASS Blender: original oriented triangles and both corner UVs match, with the base texture on UV1')
