"""Verify actual generated Gap14 binary FBX against independent Blender import.
Run after tests/gap14-character-assets-browser.mjs. Compare animation endpoints,
normalized skin weights and finite evaluated geometry; no Roblox Studio claim.
"""
import bpy, json, os, math
from pathlib import Path
root=Path(os.environ.get('GAP14_QA_DIR','/tmp/g14/character-qa'))
stats=json.loads((root/'benchmarks.json').read_text())
results=[]
for item in stats:
    name=item['draft']['preset'].lower().replace(' ','-')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(root/(name+'.fbx')),use_image_search=False,anim_offset=0)
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
    rigs=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    assert meshes and rigs and bpy.data.actions, name
    bones=sum(len(o.data.bones) for o in rigs)
    assert bones>=item['bones'], (name,bones,item['bones'])
    weighted=[o for o in meshes if o.vertex_groups and any(v.groups for v in o.data.vertices)]
    assert weighted,name
    sums=[abs(sum(g.weight for g in v.groups)-1) for o in weighted for v in o.data.vertices if v.groups]
    max_error=max(sums)
    assert max_error<0.0001,(name,max_error)
    # Blender evaluates actual imported actions at sampled times.
    rig=rigs[0]
    actions=[a for a in bpy.data.actions if a.name.split('|')[-1].casefold()==item['clip'].casefold()]
    assert len(actions)==1,(name,item['clip'],[a.name for a in bpy.data.actions])
    active=actions[0]
    rig.animation_data_create().action=active
    fps=bpy.context.scene.render.fps/bpy.context.scene.render.fps_base
    duration=(active.frame_range[1]-active.frame_range[0])/fps
    assert abs(duration-item['duration'])<=1/fps+1e-5,(name,duration,item['duration'])
    frames=[float(x) for x in active.frame_range]
    frames.insert(1,sum(frames)/2)
    poses=[];invalid=0
    for f in frames:
        bpy.context.scene.frame_set(int(f),subframe=f-int(f))
        dg=bpy.context.evaluated_depsgraph_get()
        poses.append([list(p.matrix.translation) for p in rig.pose.bones])
        for ob in weighted:
            evaluated=ob.evaluated_get(dg);mesh=evaluated.to_mesh()
            try:invalid+=sum(not all(math.isfinite(x) for x in v.co) for v in mesh.vertices)
            finally:evaluated.to_mesh_clear()
    assert invalid==0,(name,invalid)
    # This records observed sample movement, does not require translation from
    # every animation (rotating a terminal bone may leave joint origins fixed).
    delta=max(math.dist(a,b) for pose in poses[1:] for a,b in zip(poses[0],pose))
    result=dict(asset=name,meshes=len(meshes),triangles=sum(len(p.vertices)-2 for o in meshes for p in o.data.polygons),bones=bones,actions=len(bpy.data.actions),maxWeightError=max_error,frameRange=frames,action=active.name,duration=duration,poseTranslationDelta=delta,invalidVertices=invalid)
    results.append(result);print('G14FBX',result,flush=True)
(root/'fbx-blender.json').write_text(json.dumps(results,indent=2))
