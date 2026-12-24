"""Generate a original rigged multi-material GLB and inspect it independently.
blender -b -t 1 --python-exit-code 1 -P tests/gap1519-blender-fixture.py -- create output.glb
blender -b -t 1 --python-exit-code 1 -P tests/gap1519-blender-fixture.py -- inspect output.glb
"""
import bpy, sys, json
from pathlib import Path

mode, filename = sys.argv[sys.argv.index("--")+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
if mode == 'create':
    arm = bpy.data.armatures.new('Bench rig')
    rig = bpy.data.objects.new('Bench rig', arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name,z0,z1 in [('Root',0,1),('Tip',1,2)]:
        b=arm.edit_bones.new(name)
        b.head=(0,0,z0)
        b.tail=(0,0,z1)
        if name=='Tip':
            b.parent=arm.edit_bones['Root']
            b.use_connect=True
    bpy.ops.object.mode_set(mode='OBJECT')
    verts=[(x,y,z) for z in (0,1,2) for x,y in ((-.3,-.3),(.3,-.3),(.3,.3),(-.3,.3))]
    faces=[(3,2,1,0),(8,9,10,11)]
    for level in (0,1):
        for j in range(4):
            a=level*4+j;b=level*4+(j+1)%4
            faces.append((a,b,b+4,a+4))
    geom=bpy.data.meshes.new('Bench skin')
    geom.from_pydata(verts,[],faces);geom.update()
    obj=bpy.data.objects.new('Bench skin',geom);bpy.context.collection.objects.link(obj)
    for name,color in [('Ochre',(.83,.32,.04,1)),('Teal',(.04,.42,.65,1))]:
        mat=bpy.data.materials.new(name);mat.diffuse_color=color;mat.use_nodes=True
        mat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=color
        geom.materials.append(mat)
    for poly in geom.polygons: poly.material_index=poly.index%2
    for name,indices in [('Root',range(8)),('Tip',range(4,12))]:
        grp=obj.vertex_groups.new(name=name)
        for i in indices: grp.add([i],.5 if 4<=i<8 else 1,'REPLACE')
    mod=obj.modifiers.new('Rig','ARMATURE');mod.object=rig
    obj.parent=rig
    for frame,turn in [(1,0),(25,.6)]:
        pose=rig.pose.bones['Tip'];pose.rotation_mode='XYZ';pose.rotation_euler.y=turn
        pose.keyframe_insert(data_path='rotation_euler',frame=frame)
    bpy.context.scene.frame_start=1;bpy.context.scene.frame_end=25;bpy.context.scene.render.fps=24
    bpy.ops.mesh.primitive_cube_add(size=.3,location=(1,0,.5))
    bpy.context.object.name='Bench prop'
    bpy.context.object.data.materials.append(geom.materials[0])
    bpy.context.scene.frame_set(1)
    bpy.ops.export_scene.gltf(filepath=filename,export_format='GLB')
elif mode=='inspect':
    bpy.ops.import_scene.gltf(filepath=filename)
    meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
    rigs=[o for o in bpy.context.scene.objects if o.type=='ARMATURE']
    assert len(rigs)==1 and len(rigs[0].data.bones)==2
    assert len(meshes)>=2
    assert {'Ochre','Teal'}<= {m.name.split('.')[0] for o in meshes for m in o.data.materials if m}
    assert bpy.data.actions
    prop=next(o for o in meshes if 'Bench_prop' in o.name or 'Bench prop' in o.name)
    skin=[o for o in meshes if o.parent==rigs[0] or any(m.type=='ARMATURE' for m in o.modifiers)]
    assert skin
    assert all(abs(sum(g.weight for g in v.groups)-1)<1e-4 for o in skin for v in o.data.vertices)
    # Blender adds an 80-triangle Icosphere bone display widget (not authored geometry).
    authored=[o for o in meshes if o.name.replace('_',' ').startswith(('Bench skin','Bench prop'))]
    authored_triangles=sum(len(p.vertices)-2 for o in authored for p in o.data.polygons)
    assert authored_triangles==32
    report={'meshes':len(authored),'triangles':authored_triangles,'allMeshObjects':len(meshes),'bones':len(rigs[0].data.bones),'actions':len(bpy.data.actions),'propWorldPosition':list(prop.matrix_world.translation),'materials':sorted({m.name for o in meshes for m in o.data.materials if m})}
    print('GAP1519_REPORT '+json.dumps(report))
else: raise ValueError(mode)
