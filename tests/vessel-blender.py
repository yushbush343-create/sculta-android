"""Run in Blender after vessel-touch.py exports the sample."""
import bpy
import bmesh

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='/tmp/Tide39.glb')
obj, = [o for o in bpy.context.scene.objects if o.type == 'MESH']
assert abs(obj.dimensions.z - .32) < .0001, obj.dimensions
assert obj.data.color_attributes
bm = bmesh.new()
bm.from_mesh(obj.data)
assert all(e.is_manifold and e.is_contiguous for e in bm.edges)
assert bm.calc_volume(signed=True) > 0
assert min(f.calc_area() for f in bm.faces) > 0
print('Closed vessel', len(bm.faces), 'faces', obj.dimensions)
bm.free()
