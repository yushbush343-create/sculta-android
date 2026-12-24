"""Independent Blender import verification for Gap14 face + body animation exports."""
import bpy, os, pathlib
root=pathlib.Path(os.environ.get('GAP14_QA_DIR','/tmp/g14/character-qa'))
for ext in ('glb','fbx'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    file=str(root/f'face-animated.{ext}')
    if ext=='glb': bpy.ops.import_scene.gltf(filepath=file)
    else: bpy.ops.import_scene.fbx(filepath=file)
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH' and o.data.shape_keys]
    print('SHAPED',[(o.name,len(o.data.shape_keys.key_blocks)) for o in meshes],flush=True)
    body=next(o for o in meshes if {'Blink L','AA'}<={s.name for s in o.data.shape_keys.key_blocks} and o.name not in ('Teeth','Lashes') and len(o.data.vertices)>1000)
    names={s.name for s in body.data.shape_keys.key_blocks}
    assert {'Blink L','AA'}<=names
    assert any(o.type=='ARMATURE' and len(o.data.bones)>=17 for o in bpy.context.scene.objects)
    actions=[a.name for a in bpy.data.actions]
    assert actions
    print('G14FACE',ext,'shaped meshes',len(meshes),'body shapes',len(names),'actions',actions,flush=True)
