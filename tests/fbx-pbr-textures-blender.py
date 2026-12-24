"""Independent FBX Texture/Video association and non-color grayscale pixel validation."""
import bpy,sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[-1],use_image_search=False)
expected_metal=[100,7,50,123]
expected_rough=[52,102,204,3]
expected_other=[26,51,102,2]
worst=0
unique=set()
for name,rough in [('PackedA',expected_rough),('PackedB',expected_rough),('PackedC',expected_other),('PackedCanvas',expected_rough)]:
    mat=bpy.data.materials[name];principled=next(n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    for socket,want in [('Metallic',expected_metal),('Roughness',rough)]:
        link=principled.inputs[socket].links[0];image=link.from_node.image
        assert image and tuple(image.size)==(2,2) and image.colorspace_settings.name=='Non-Color'
        assert image.packed_file is not None
        unique.add(image.name)
        # Compare decoded pixels in order, including source orientation and alpha.
        actual=[tuple(image.pixels[i:i+4]) for i in range(0,16,4)]
        for pixel,v in zip(actual,want):
            worst=max(worst,max(abs(x-v/255) for x in pixel[:3]),abs(pixel[3]-1))
        assert worst<1e-6,(name,socket,actual,want,worst)
assert len(unique)==5,unique
print('PASS Blender linked and unpacked five non-color scalar maps; max RGBA error',worst)
