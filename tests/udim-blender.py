"""Compare raw UV addresses, local split materials and packed atlas on the same surfaces."""
from pathlib import Path
import bpy, os
from mathutils import Vector

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.obj_import(filepath=str(folder/'UDIM.obj'))
src,=[o for o in bpy.context.scene.objects if o.type=='MESH']
def faces(obj):
    mesh=obj.data
    for face in mesh.polygons:
        key=tuple(sorted(tuple(round(x,5) for x in obj.matrix_world@mesh.vertices[j].co) for j in face.vertices))
        uv=[mesh.uv_layers.active.data[i].uv.copy() for i in face.loop_indices]
        yield key,uv

raw=dict(faces(src))
assert len(raw)==12
assert sum(uv[0].y>1 for uv in raw.values())==2
expect={1001:(33,120,155),1011:(201,66,24)}
for kind in ('atlas','split'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(folder/f'UDIM-{kind}.glb'))
    objects=[o for o in bpy.context.scene.objects if o.type=='MESH']
    packed=kind=='atlas'
    assert len(objects)==(1 if packed else 2)
    seen=set()
    hit={}
    for obj in objects:
        mat=obj.data.materials[0]
        bsdf,=[n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED']
        tex=bsdf.inputs['Base Color'].links[0].from_node.image
        assert list(tex.size)==([520,520] if packed else [256,256])
        for key,uv in faces(obj):
            assert key in raw and key not in seen
            seen.add(key)
            row=int(raw[key][0].y)
            tile=1001+10*row
            if not packed:assert mat.name==f'UDIM_{tile}'
            for v in raw[key]:
                local=Vector((v.x,v.y-row))
                point=(local*256+Vector((2+260*row,262)))/520 if packed else local
                assert min((p-point).length for p in uv)<1e-6,(kind,key,point,uv)
            center=sum(uv,Vector((0,0)))/3
            i=4*(int(center.x*tex.size[0])+int(center.y*tex.size[1])*tex.size[0])
            rgb=tuple(round(a*255) for a in tex.pixels[i:i+3])
            if rgb!= (255,255,255):
                assert max(abs(a-b) for a,b in zip(rgb,expect[tile]))<=1,(kind,rgb,tile)
                hit[tile]=hit.get(tile,0)+1
    assert len(seen)==12 and hit=={1001:2,1011:2},hit
    print('Verified',kind,'12 matched triangles and 36 UVs. Painted centers by tile',hit)
