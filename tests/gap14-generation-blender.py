"""Standalone GLB import interoperability, run with Blender -b --factory-startup -P."""
import bpy,os,json
from pathlib import Path
root=Path(os.environ.get("SCULTA_GENERATION_OUTPUT","/tmp/g14/generation-bench"))
expected={"house":(3548,5),"tree":(6972,3),"vase":(6720,1),"lantern":(816,2)}
data=[]
for family,(triangles,mats) in expected.items():
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=str(root/(family+".glb")))
    models=[o for o in bpy.context.scene.objects if o.type=="MESH"]
    actual=sum(len(p.vertices)-2 for o in models for p in o.data.polygons)
    material_count=len({m.name for o in models for m in o.data.materials if m is not None})
    assert actual==triangles,(family,actual,triangles)
    assert material_count==mats,(family,material_count,mats)
    data.append(dict(family=family,triangles=actual,materialCount=material_count,meshes=len(models)))
print("GAP14_GENERATION_BLENDER",json.dumps(data))
(root/"blender-results.json").write_text(json.dumps(data,indent=2))
