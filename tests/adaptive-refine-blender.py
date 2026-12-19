"""Check identical source GLB and Sculta-refined GLB in Blender. Toggle only; no Blender mesh-edit result claimed."""
import bpy, json, sys
from pathlib import Path

args = sys.argv[sys.argv.index('--')+1:]
source, refined = map(Path, args[:2])
uv_count = int(args[2]) if len(args) > 2 else 2

def model(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    objs = [obj for obj in bpy.context.scene.objects if obj.type=='MESH']
    assert len(objs)==1
    ob = objs[0]
    bpy.context.view_layer.objects.active=ob
    ob.select_set(True)
    return ob

def capture(ob):
    mesh=ob.data
    values={'vertices':len(mesh.vertices), 'faces':len(mesh.polygons),
      'uvs':[uv.name for uv in mesh.uv_layers], 'colors':[attr.name for attr in mesh.color_attributes],
      'attributes':[a.name for a in mesh.attributes]}
    if mesh.color_attributes:
        data=mesh.color_attributes[0].data
        alphas=[c.color[3] for c in data]
        values['alphaRange']=[min(alphas),max(alphas)]
    values['imageBindings']=[node.image.size[:] for material in mesh.materials if material and material.use_nodes
      for node in material.node_tree.nodes if node.type=='TEX_IMAGE' and node.image]
    return values

ob=model(source)
original=capture(ob)
bpy.ops.object.mode_set(mode='SCULPT')
bpy.ops.sculpt.dynamic_topology_toggle()
assert ob.use_dynamic_topology_sculpting
bpy.ops.sculpt.dynamic_topology_toggle()
bpy.ops.object.mode_set(mode='OBJECT')
blender=capture(ob)
sculta=capture(model(refined))
assert len(original['uvs'])==uv_count and sculta['uvs']==original['uvs']
assert sculta['colors']==original['colors'] and sculta['colors']
assert sculta['alphaRange']==original['alphaRange']
segments = int(args[3]) if len(args) > 3 else 40
assert original['faces']==2*segments**2 and sculta['faces']==original['faces']-8
assert original['vertices']==(segments+1)**2 and sculta['vertices']==original['vertices']-4
assert original['faces']==blender['faces'] # Toggling did not apply a mesh edit.
assert sculta['imageBindings']==original['imageBindings']
print('MATCHED_REFINE',json.dumps({'blenderVersion':bpy.app.version_string,'source':original,'blenderDyntopoToggled':blender,'scultaLocalRefine':sculta},sort_keys=True))
