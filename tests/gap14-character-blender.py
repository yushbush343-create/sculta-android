import bpy, json, os
out=os.environ.get('GAP14_QA_DIR','/tmp/g14/character-qa')
stats=[]
for name in ['investigator','night-nurse','hound','spider']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f'{out}/{name}.glb')
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
    rigs=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    result={'asset':name,'meshes':len(meshes),'triangles':sum(len(o.data.polygons) for o in meshes),'bones':sum(len(o.data.bones) for o in rigs),'actions':len(bpy.data.actions)}
    assert meshes and rigs and result['actions']
    stats.append(result);print('G14BLENDER',result,flush=True)
with open(f'{out}/blender.json','w') as f:json.dump(stats,f,indent=2)
