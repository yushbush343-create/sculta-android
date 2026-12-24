"""Independent Blender actual FBX reopens transformed texture mapping and positional morph."""
import bpy,sys,json,math
from pathlib import Path
from mathutils import Vector,Euler
path=Path(sys.argv[-1]);want=json.loads((path.parent/'mapping.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.fbx(filepath=str(path),use_image_search=False,anim_offset=0)
mesh=next(o for o in bpy.context.scene.objects if o.type=='MESH');mat=mesh.data.materials[0];image=next(n for n in mat.node_tree.nodes if n.type=='TEX_IMAGE');mapping=image.inputs['Vector'].links[0].from_node
assert mapping.type=='MAPPING' and mapping.vector_type=='TEXTURE' and image.extension=='REPEAT';assert tuple(image.image.size)==(2,2)
location=Vector(mapping.inputs['Location'].default_value);rotation=Euler(mapping.inputs['Rotation'].default_value);scale=Vector(mapping.inputs['Scale'].default_value)
worst=0
for coords,expected in want['points']:
 actual=rotation.to_matrix().inverted()@(Vector((*coords,0))-location);actual=Vector(tuple(a/b for a,b in zip(actual,scale)))
 worst=max(worst,(Vector(expected)-actual.xy).length)
assert worst<1e-5,(worst,location,rotation,scale)
shape=mesh.data.shape_keys.key_blocks;assert len(shape)==2 and 'Bend' in shape
scene=bpy.context.scene
for f in (0,15,30):
 scene.frame_set(f);assert abs(shape['Bend'].value-f/30)<1e-5
assert abs(max((a.co-b.co).length for a,b in zip(shape['Bend'].data,shape['Basis'].data))-.5)<1e-5
print('PASS Blender texture inverse mapping and positional morph action; UV max error',worst)
