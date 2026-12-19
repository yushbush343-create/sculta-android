"""Independently verify both 17-bone skins and their wave clips in the editor GLB."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
path=sys.argv[-1]
if path.endswith('.fbx'):
    bpy.ops.import_scene.fbx(filepath=path,use_image_search=False,anim_offset=0)
else:
    bpy.ops.import_scene.gltf(filepath=path)
scene=bpy.context.scene
args=sys.argv[sys.argv.index('--')+1:]
cage_triangles=4624 if '--high' in args else 1352 if '--legacy' in args else 1372
skins={('QuadCage-rig' if len(o.data.polygons)==cage_triangles else 'Body'):o
       for o in scene.objects if o.type=='MESH' and o.vertex_groups}
assert set(skins)=={'Body','QuadCage-rig'}
owners=set()
for name,clip in (('Body','wave'),('QuadCage-rig','wave · cage')):
    body=skins[name]
    if name=='QuadCage-rig':assert len(body.data.polygons)==cage_triangles
    rig=next(m.object for m in body.modifiers if m.type=='ARMATURE')
    owners.add(rig.name)
    assert len(rig.data.bones)==len(body.vertex_groups)==17
    for v in body.data.vertices:
        weights=[link.weight for link in v.groups if link.weight>0]
        assert 1<=len(weights)<=4 and abs(sum(weights)-1)<.001
    data=rig.animation_data
    assert data
    actions=[strip.action for track in data.nla_tracks for strip in track.strips if strip.action]
    if data.action:actions.insert(0,data.action)
    action=next(a for a in actions if 'wave' in a.name.lower() and ('cage' in a.name.lower())==(name!='Body'))
    for track in data.nla_tracks:track.mute=True
    data.action=action
    def points(frame):
        scene.frame_set(frame)
        evaluated=body.evaluated_get(bpy.context.evaluated_depsgraph_get())
        geometry=evaluated.to_mesh()
        result=[v.co.copy() for v in geometry.vertices]
        evaluated.to_mesh_clear()
        return result
    a=points(0);b=points(round(scene.render.fps*.6))
    assert sum((p-q).length>.003 for p,q in zip(a,b))>=24,(name,action.name)
assert len(owners)==2
print('PASS Blender: two independent 17-bone skins and actual deformation from each wave clip')
