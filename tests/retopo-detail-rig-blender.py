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
cage_triangles=4148 if '--athletic' in args else 4396 if '--thumbs' in args else 4624 if '--high' in args else 1352 if '--legacy' in args else 1372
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
    if '--thumbs' in args:
        world=[body.matrix_world@p for p in a]
        low=[min(p[k] for p in world) for k in range(3)]
        high=[max(p[k] for p in world) for k in range(3)]
        width=high[0]-low[0]
        height=high[2]-low[2]
        middle=(high[0]+low[0])*.5
        regions=[[i for i,p in enumerate(world) if (p.x-middle)*side>.40*width and
                  p.z>low[2]+.55*height and p.y<-.029*height] for side in (-1,1)]
        assert all(len(ids)>=4 for ids in regions),(name,low,high,list(map(len,regions)))
        moved=[sum((a[i]-b[i]).length>.003 for i in ids) for ids in regions]
        assert max(moved)>=4,(name,list(map(len,regions)),moved)
        print('PASS Blender: modeled thumb moves during',action.name,'on',name,tuple(moved))
assert len(owners)==2
print('PASS Blender: two independent 17-bone skins and actual deformation from each wave clip')
