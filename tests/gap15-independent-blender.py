"""Blender-side verification of actual bridge GLB outputs. No render inference."""
import bpy
import sys
import json
import math
from pathlib import Path
from mathutils import Vector
mode,path=sys.argv[sys.argv.index("--")+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
objs=list(bpy.context.scene.objects)
rigs=[x for x in objs if x.type=="ARMATURE"]
custom_shapes={b.custom_shape for rig in rigs for b in rig.pose.bones if b.custom_shape}
meshes=[x for x in objs if x.type=="MESH" and x not in custom_shapes]
points=[o.matrix_world@v.co for o in meshes for v in o.data.vertices]
bounds=[[min(p[i] for p in points),max(p[i] for p in points)] for i in range(3)]
report={"names":[o.name for o in objs],"meshes":len(meshes),"triangles":sum(len(p.vertices)-2 for o in meshes for p in o.data.polygons),
        "materials":sorted({m.name for o in meshes for m in o.data.materials if m}),"bones":[len(r.data.bones) for r in rigs],
        "actions":len(bpy.data.actions),"bounds":bounds,
        "morphs":[k.name for o in meshes if o.data.shape_keys for k in o.data.shape_keys.key_blocks],
        "uvSets":[len(o.data.uv_layers) for o in meshes],
        "maps":[{"name":m.name,"images":[{"name":n.image.name,"size":list(n.image.size),"colorSpace":n.image.colorspace_settings.name} for n in m.node_tree.nodes if n.type=="TEX_IMAGE" and n.image]} for m in bpy.data.materials if m.use_nodes],
        "scultaOpaque":[o.get("scultaOpaqueSource") for o in objs if o.get("scultaOpaqueSource")]}
if mode=="rig":
    assert len(meshes)==2 and report["bones"]==[2],report
    assert len([o for o in objs if o.type=="CAMERA"])==1 and len([o for o in objs if o.type=="LIGHT"])==1
    assert 'Taper' in report["morphs"] and len(bpy.data.actions)>=2
    assert max(report["uvSets"])==2
    assert all(abs(sum(g.weight for g in v.groups)-1)<1e-5 for o in meshes if o.parent in rigs or any(m.type=='ARMATURE' for m in o.modifiers) for v in o.data.vertices)
    assert len(report["scultaOpaque"])>=2
    # Actual evaluated motion changes skinned geometry, not just action presence.
    target=next(o for o in meshes if any(mod.type=='ARMATURE' for mod in o.modifiers))
    scene=bpy.context.scene
    def capture(frame):
        scene.frame_set(frame)
        dep=bpy.context.evaluated_depsgraph_get();eval_obj=target.evaluated_get(dep)
        return [eval_obj.matrix_world@p.co for p in eval_obj.data.vertices]
    # Blender GLB imports 24 fps source timing onto its own configured frame rate.
    a=capture(scene.frame_start);b=capture(scene.frame_start+20)
    changed=max((v-w).length for v,w in zip(a,b));assert changed>0.05,changed
    report["maxMotionMetres"]=changed
elif mode=="pbr":
    mats=[m for m in report["maps"] if m["name"]=="Copper"];assert len(mats)==1,report
    pics=mats[0]["images"]
    assert len(pics)>=3 and {"sRGB","Non-Color"}<={p["colorSpace"] for p in pics},pics
    assert all(p["size"]==[32,32] for p in pics)
elif mode in ("usd","usd-textured"):
    assert len(meshes)==2 and report["triangles"]==4,report
    # Compare authored USD cm world positions numerically, independently after GLB import.
    expected=((.09,.21),(-.11,.21),(0,.3))
    for a,b in zip(bounds,expected):
        assert max(abs(i-j) for i,j in zip(a,b))<1e-6,(bounds,expected)
    assert report["materials"]==["Copper","Copper.001"],report
    assert report["uvSets"]==[1,1]
    if mode=="usd-textured":
        pics=[im for m in report["maps"] for im in m["images"]]
        assert len(pics)==2 and all(p["size"]==[2,2] and p["colorSpace"]=="sRGB" for p in pics),pics
print("GAP15_INDEPENDENT "+json.dumps(report))
