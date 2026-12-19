"""Check scalar PBR values in the actual sparse remesh export."""
import sys

import bpy

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[-1])
material, = (m for m in bpy.data.materials if m.use_nodes)
shader = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
assert abs(shader.inputs['Roughness'].default_value - .38) < 1e-6
assert abs(shader.inputs['Metallic'].default_value - .55) < 1e-6
print('PASS Blender untextured PBR', shader.inputs['Roughness'].default_value,
      shader.inputs['Metallic'].default_value)
