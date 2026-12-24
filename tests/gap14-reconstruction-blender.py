"""Independent Blender verification of the measured sphere re-export.
blender -b -noaudio --python tests/gap14-reconstruction-blender.py -- PATH_TO_GLB
"""
import bpy,bmesh,json,sys
path=sys.argv[sys.argv.index("--")+1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
matches=[m for m in bpy.data.objects if m.type=="MESH" and len(m.data.vertices)==8018 and len(m.data.polygons)==16032]
assert len(matches)==1,"Expected one independently reopened measured sphere mesh."
m=matches[0];bm=bmesh.new();bm.from_mesh(m.data)
try:
    result={"name":m.name,"vertices":len(m.data.vertices),"triangles":len(m.data.polygons),"edges":len(m.data.edges),"colorAttributes":len(m.data.color_attributes),"boundaryEdges":sum(e.is_boundary for e in bm.edges),"nonManifoldEdges":sum(not e.is_manifold for e in bm.edges)}
    assert result["boundaryEdges"]==result["nonManifoldEdges"]==0
    assert result["colorAttributes"]>=1
    print("GAP14_RECONSTRUCTION_BLENDER_PASS "+json.dumps(result))
finally:bm.free()
