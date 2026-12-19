"""Inspect both meshes and UV1 materials in the editor-exported paired GLB."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
args=sys.argv[sys.argv.index('--')+1:]
multi='--multi' in args
bpy.ops.import_scene.gltf(filepath=next(s for s in args if not s.startswith('--')))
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
        return face.material_index,tuple(corners[first:]+corners[:first])
    return sorted(oriented(face) for face in mesh.polygons)

assert len(source.polygons)==len(paired.polygons)==384
assert faces(source)==faces(paired)
for mesh in (source,paired):
    assert len(mesh.materials)==(2 if multi else 1)
    for material,channel in zip(mesh.materials,[1,0] if multi else [1]):
        stack=[material.node_tree.nodes.get('Principled BSDF').inputs['Base Color']]
        textures={}
        while stack:
            socket=stack.pop()
            for link in socket.links:
                owner=link.from_node
                if owner.type=='TEX_IMAGE':
                    textures[owner.name]=owner
                else:
                    stack.extend(owner.inputs)
        assert len(textures)==1
        tex=next(iter(textures.values()))
        assert tuple(tex.image.size)==(8,8)
        if channel:
            uv=tex.inputs['Vector'].links[0].from_node
            assert uv.type=='UVMAP' and uv.uv_map==mesh.uv_layers[1].name
        else:
            assert not tex.inputs['Vector'].links or tex.inputs['Vector'].links[0].from_node.uv_map==mesh.uv_layers[0].name
print('PASS Blender: original oriented triangles, face materials and both corner UVs match')
