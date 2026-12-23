"""Generate original rigged, textured and animation fixtures using Blender."""
import bpy
from pathlib import Path
import sys
from mathutils import Vector

out=Path(sys.argv[sys.argv.index("--")+1]); out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.unit_settings.system='METRIC';scene.unit_settings.scale_length=1.0
scene.frame_end=24;scene.render.fps=24
# Mesh with two materials, UV sets and simple armature skin.
bpy.ops.mesh.primitive_cube_add(size=1)
mesh=bpy.context.object;mesh.name='Rigged_Prop'
for name,color in [('Copper',(0.65,.19,.07,1)),('Paint',(0.03,.2,.6,1))]:
    m=bpy.data.materials.new(name);m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=color;p.inputs['Metallic'].default_value=.8 if name=='Copper' else 0
    mesh.data.materials.append(m)
# Original generated map pixels; no third-party asset.
copper=mesh.data.materials[0]
nodes=copper.node_tree.nodes
links=copper.node_tree.links
for name,colorspace,kind in [('Copper_Color','sRGB','color'),('Packed_RM','Non-Color','rm'),('Normal_Detail','Non-Color','normal')]:
    image=bpy.data.images.new(name,width=32,height=32)
    px=[]
    for y in range(32):
        for x in range(32):
            t=(x+y)%8/7
            px.extend((.35+.3*t,.1+.05*t,.04,1) if kind=='color' else (.2,.35+.15*t,.8,1) if kind=='rm' else (.5+.02*t,.5,1,1))
    image.pixels=px;image.colorspace_settings.name=colorspace;image.pack()
    tex=nodes.new('ShaderNodeTexImage');tex.image=image
    p=nodes.get('Principled BSDF')
    if kind=='color': links.new(tex.outputs['Color'],p.inputs['Base Color'])
    if kind=='rm':
        sep=nodes.new('ShaderNodeSeparateColor');links.new(tex.outputs['Color'],sep.inputs['Color']);links.new(sep.outputs['Green'],p.inputs['Roughness']);links.new(sep.outputs['Blue'],p.inputs['Metallic'])
    if kind=='normal':
        normal=nodes.new('ShaderNodeNormalMap');links.new(tex.outputs['Color'],normal.inputs['Color']);links.new(normal.outputs['Normal'],p.inputs['Normal'])
mesh.data.uv_layers.new(name='UV_Secondary')
for i,p in enumerate(mesh.data.polygons):p.material_index=i%2
mesh.shape_key_add(name='Basis');morph=mesh.shape_key_add(name='Taper')
for p in morph.data:
    if p.co.z>0:p.co.x*=.7
morph.value=0;morph.keyframe_insert(data_path='value',frame=1);morph.value=1;morph.keyframe_insert(data_path='value',frame=24)
a=bpy.data.armatures.new('Rig');rig=bpy.data.objects.new('Rig',a);scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active=rig;rig.select_set(True);mesh.select_set(False)
bpy.ops.object.mode_set(mode='EDIT');root=a.edit_bones.new('Root');root.head=(0,0,-.5);root.tail=(0,0,0)
tip=a.edit_bones.new('Tip');tip.head=(0,0,0);tip.tail=(0,0,.5);tip.parent=root
bpy.ops.object.mode_set(mode='OBJECT')
for name,c in [('Root',-1),('Tip',1)]:
    vg=mesh.vertex_groups.new(name=name);vg.add([v.index for v in mesh.data.vertices if v.co.z*c>0],1,'REPLACE')
mod=mesh.modifiers.new('Skin','ARMATURE');mod.object=rig;mesh.parent=rig
p=rig.pose.bones['Tip'];p.rotation_mode='XYZ';p.rotation_euler.y=0;p.keyframe_insert(data_path='rotation_euler',frame=1);p.rotation_euler.y=.7;p.keyframe_insert(data_path='rotation_euler',frame=24)
bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=8, radius=.35, location=(1.2,.2,.1))
prop=bpy.context.object;prop.name='Companion';prop.data.materials.append(mesh.data.materials[1])
prop.modifiers.new('Non_destructive_subdivision','SUBSURF').levels=1
bpy.ops.object.camera_add(location=(3,-4,3));cam=bpy.context.object;cam.name='Camera';cam.rotation_euler=(Vector((0,0,0))-cam.location).to_track_quat('-Z','Y').to_euler();scene.camera=cam
bpy.ops.object.light_add(type='POINT',location=(2,-2,3));bpy.context.object.name='Key_Light';bpy.context.object.data.energy=500
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=str(out/'fixture.blend'))
