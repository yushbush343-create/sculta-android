"""Independent Blender import of generated PBR GLB; run blender -b -t 1 --python ... -- <glb>."""
import bpy, sys
from pathlib import Path
p=Path(sys.argv[-1])
assert p.is_file()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(p))
meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
assert meshes
mat=meshes[0].data.materials[0]
assert mat and mat.use_nodes
pbsdf=next(n for n in mat.node_tree.nodes if n.type=="BSDF_PRINCIPLED")
for key in ("Base Color","Metallic","Roughness","Normal"):
    assert pbsdf.inputs[key].is_linked,key
images=[n.image for n in mat.node_tree.nodes if n.type=="TEX_IMAGE"]
assert len(images)>=4 and all(tuple(im.size)==(256,256) for im in images),[(im.name,tuple(im.size)) for im in images]
print("PASS Blender",bpy.app.version_string,"import",len(meshes),"mesh(es),",[(i.name,tuple(i.size),i.colorspace_settings.name) for i in images],flush=True)
