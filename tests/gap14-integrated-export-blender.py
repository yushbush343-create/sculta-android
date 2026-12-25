"""Run independently: blender -b --python-exit-code 1 -P tests/gap14-integrated-export-blender.py -- QA_DIRECTORY."""
import bpy, sys, json, math
from pathlib import Path
root=Path(sys.argv[sys.argv.index('--')+1])
reports={}
for name in ['registered-rig-lod.glb','selected-roblox-preflight.glb','selected-rig-lod.fbx']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path=root/name
    if path.suffix=='.fbx': bpy.ops.import_scene.fbx(filepath=str(path))
    else: bpy.ops.import_scene.gltf(filepath=str(path))
    meshes=[]
    for obj in bpy.context.scene.objects:
        if obj.type!='MESH' or len(obj.vertex_groups)!=2: continue
        obj.data.calc_loop_triangles()
        sums=[sum(g.weight for g in v.groups) for v in obj.data.vertices]
        maximum=max(abs(x-1.) for x in sums)
        assert obj.data.uv_layers,obj.name
        uvs=[tuple(l.uv) for l in obj.data.uv_layers[0].data]
        assert min(min(u) for u in uvs)<1e-5 and max(max(u) for u in uvs)>1-1e-5,obj.name
        meshes.append({'name':obj.name,'triangles':len(obj.data.loop_triangles),'vertices':len(obj.data.vertices),'maxWeightError':maximum,'mixedVertices':sum(sum(g.weight>1e-6 for g in v.groups)>1 for v in obj.data.vertices)})
    rigs=[{'name':o.name,'bones':len(o.data.bones)} for o in bpy.context.scene.objects if o.type=='ARMATURE']
    actions=[{'name':a.name,'curves':len(a.fcurves),'frames':list(a.frame_range)} for a in bpy.data.actions]
    assert sorted(m['triangles'] for m in meshes)==[144,288],meshes
    assert all(m['mixedVertices']>0 and m['maxWeightError']<1e-5 for m in meshes),meshes
    assert len(rigs)==2 and all(r['bones']==2 for r in rigs),rigs
    assert actions,actions
    samples=[]
    if name.startswith('selected-'):
        rig=next(o for o in bpy.context.scene.objects if o.type=='ARMATURE' and o.name.replace('_',' ')=='Rig LOD grid')
        skinned=next(o for o in bpy.context.scene.objects if o.type=='MESH' and len(o.data.polygons)==288)
        action=next(a for a in bpy.data.actions if 'slide right' in a.name)
        rig.animation_data_create();rig.animation_data.action=action
        first,last=action.frame_range
        def coordinates(frame):
            bpy.context.scene.frame_set(int(frame),subframe=frame%1)
            dg=bpy.context.evaluated_depsgraph_get();obj=skinned.evaluated_get(dg);mesh=obj.to_mesh()
            try:return [tuple(obj.matrix_world @ v.co) for v in mesh.vertices]
            finally:obj.to_mesh_clear()
        rest=coordinates(first)
        for t in [0,.25,.5,.75,1]:
            posed=coordinates(first+(last-first)*t)
            deltas=[tuple(x-y for x,y in zip(p,r)) for p,r in zip(posed,rest)]
            mean=[sum(d[k] for d in deltas)/len(deltas) for k in range(3)]
            spread=max(math.dist(d,mean) for d in deltas)
            samples.append({'normalizedTime':t,'meanWorldDelta':mean,'maxVertexDeltaDeviation':spread})
    for s in samples:
        # Source clip "slide right" moves the root 0.2 units along +X over its duration.
        assert math.dist(s['meanWorldDelta'],(0.2*s['normalizedTime'],0,0))<1e-3 and s['maxVertexDeltaDeviation']<1e-3,(name,s)
    images=[(i.name,tuple(i.size)) for i in bpy.data.images if i.size[0]]
    assert any(size==(64,64) for _,size in images),(name,images)
    reports[name]={'images':images,'meshes':meshes,'rigs':rigs,'actions':actions,'samples':samples}
a=reports['selected-roblox-preflight.glb']['samples'];b=reports['selected-rig-lod.fbx']['samples']
max_delta_error=max(math.dist(x['meanWorldDelta'],y['meanWorldDelta']) for x,y in zip(a,b))
max_spread=max(x['maxVertexDeltaDeviation'] for x in a+b)
assert max_delta_error<1e-5,(max_delta_error,a,b)
assert max_spread<1e-5,max_spread
reports['comparison']={'maxMeanWorldDeltaError':max_delta_error,'maxVertexDeltaDeviation':max_spread}
print('INTEGRATED EXPORT PASS',json.dumps(reports))
(root/'blender-integrated-export.json').write_text(json.dumps(reports,indent=2))
