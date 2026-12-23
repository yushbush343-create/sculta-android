"""Independent pixel and seam measurements on the saved and reopened editor box."""
import os
from pathlib import Path
from mathutils import Vector
import bpy

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(folder/'uv.glb'))
obj,=[o for o in bpy.context.scene.objects if o.type=='MESH']
mesh=obj.data
assert len(mesh.polygons)==12
area=0
scales=[]
edges={}
border=1
for face in mesh.polygons:
    xyz=[tuple(mesh.vertices[v].co) for v in face.vertices]
    uv=[mesh.uv_layers.active.data[i].uv.copy() for i in face.loop_indices]
    area+=abs((uv[1]-uv[0]).cross(uv[2]-uv[0]))/2
    for i,point in enumerate(xyz):
        j=(i+1)%3
        scales.append(256*(uv[i]-uv[j]).length/(Vector(point)-Vector(xyz[j])).length)
        border=min(border,*(min(t,1-t) for t in uv[i]))
        edge=tuple(sorted((point,xyz[j])))
        edges.setdefault(edge,set()).add(tuple(sorted((tuple(uv[i]),tuple(uv[j])))))
assert sum(len(values)==2 for values in edges.values())==12
assert .798<area<.800 and abs(border*256-2)<.0001
assert max(scales)/min(scales)<1.00001
print('Verified 12 UV cuts, coverage',area,'min/max edge density',min(scales),max(scales),'border',border*256)
