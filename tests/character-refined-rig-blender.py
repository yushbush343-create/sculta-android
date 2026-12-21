"""Validate the headless refined skin, not live editor subdivision."""
import math
import sys
import bpy

path=sys.argv[sys.argv.index('--')+1]
bpy.ops.wm.read_factory_settings(use_empty=True)
extra=path.endswith('.glb') or '--eight' in sys.argv
if path.endswith('.glb'):
    bpy.ops.import_scene.gltf(filepath=path)
else:
    bpy.ops.import_scene.fbx(filepath=path,use_image_search=False,anim_offset=0)
scene=bpy.context.scene
body=next(o for o in scene.objects if o.type=='MESH' and o.vertex_groups)
rig=body.find_armature()
assert len(body.data.polygons)==57792 and len(body.data.vertices)==29035
assert len(rig.data.bones)==18
max_influences=0
for v in body.data.vertices:
    weights=[w.weight for w in v.groups if w.weight>0]
    assert 1<=len(weights)<=(8 if extra else 4) and math.isclose(sum(weights),1,abs_tol=1e-5)
    max_influences=max(max_influences,len(weights))
assert not extra or max_influences>4
def sample(frame):
    scene.frame_set(frame)
    obj=body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh=obj.to_mesh()
    coords=[v.co.copy() for v in mesh.vertices]
    obj.to_mesh_clear()
    assert all(math.isfinite(axis) for p in coords for axis in p)
    return coords
a,b=sample(0),sample(round(scene.render.fps*.6))
moved=sum((p-q).length>.003 for p,q in zip(a,b))
assert moved>=24
print('PASS refined',('GLB' if path.endswith('.glb') else 'FBX'),'with 18 bones and',max_influences,'influences:',moved,'vertices moved')
