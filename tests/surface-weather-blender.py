"""Inspect the editor's weathered cube on top and underside in Blender."""
import os
from pathlib import Path
import bpy
from mathutils import Vector
from statistics import mean

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(folder/'weather.glb'))
obj,=[o for o in bpy.context.scene.objects if o.type=='MESH']
mesh=obj.data
assert len(mesh.polygons)==12
bsdf,=[n for n in mesh.materials[0].node_tree.nodes if n.type=='BSDF_PRINCIPLED']
assert all(bsdf.inputs[name].is_linked for name in ('Metallic','Roughness','Normal','Base Color'))
image=bsdf.inputs['Base Color'].links[0].from_node.image
pixels=image.pixels[:]
width,height=image.size[:]
assert width==height==256
def color(face):
    u,v=sum((mesh.uv_layers.active.data[i].uv for i in face.loop_indices),Vector((0,0)))/3
    i=(int(v*height)*width+int(u*width))*4
    return pixels[i:i+3]
top,bottom=[],[]
for face in mesh.polygons:
    up=(obj.matrix_world.to_3x3()@face.normal).z
    if abs(up)>.99:
        (top if up>0 else bottom).append(mean(color(face)))
assert len(top)==len(bottom)==2
print('World top and bottom center samples',top,bottom)
assert min(top)>max(bottom)
