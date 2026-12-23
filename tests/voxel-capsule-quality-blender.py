"""Measure actual browser-exported capsule cage geometry against the source."""
import json
import math
import sys
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

source_path,cage_path,*options=sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source_path)
(src,)=tuple(o for o in bpy.context.scene.objects if o.type=='MESH')
bpy.ops.wm.obj_import(filepath=cage_path)
(cage,)=tuple(o for o in bpy.context.scene.objects if o.type=='MESH' and o!=src)

def surface(obj):
    mesh=obj.data
    mesh.calc_loop_triangles()
    points=[obj.matrix_world@v.co for v in mesh.vertices]
    faces=[]
    for t in mesh.loop_triangles:
        a,b,c=(points[i] for i in t.vertices)
        if (b-a).cross(c-a).length_squared>0:faces.append(tuple(t.vertices))
    return points,faces,BVHTree.FromPolygons(points,faces,all_triangles=True)

src_points,src_faces,src_tree=surface(src)
cage_points,cage_faces,cage_tree=surface(cage)
assert len(cage.data.polygons)==552
assert all(len(p.vertices)==4 for p in cage.data.polygons)
bm=bmesh.new()
bm.from_mesh(cage.data)
assert len(bm.verts)-len(bm.edges)+len(bm.faces)==2
assert all(e.is_manifold and e.is_contiguous for e in bm.edges)
bm.free()

def measure(points,faces,tree):
    sample=points+[sum((points[i] for i in face),Vector())/3 for face in faces]
    distances=[tree.find_nearest(p)[3] for p in sample]
    return {'count':len(sample),'max':max(distances),'rms':math.sqrt(sum(x*x for x in distances)/len(distances))}

a=measure(src_points,src_faces,cage_tree)
b=measure(cage_points,cage_faces,src_tree)
assert max(a['max'],b['max'])<.025,(a,b)
metrics={'Sculta':{'sourceToCage':a,'cageToSource':b,'quads':552},'blender':bpy.app.version_string}
if options==['--quadriflow']:
    bpy.ops.object.select_all(action='DESELECT')
    src.select_set(True)
    bpy.context.view_layer.objects.active=src
    bpy.ops.object.transform_apply(location=False,rotation=True,scale=True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-6)
    bpy.ops.object.mode_set(mode='OBJECT')
    status=bpy.ops.object.quadriflow_remesh(mode='FACES',target_faces=700,seed=0,
        use_mesh_symmetry=False,use_preserve_boundary=False,preserve_attributes=False)
    assert 'FINISHED' in status,status
    actual=len(src.data.polygons)
    assert abs(actual-552)<40 and all(len(face.vertices)==4 for face in src.data.polygons),actual
    bm=bmesh.new()
    try:
        bm.from_mesh(src.data)
        assert len(bm.verts)-len(bm.edges)+len(bm.faces)==2
        assert all(e.is_manifold and e.is_contiguous for e in bm.edges)
    finally:
        bm.free()
    points,faces,tree=surface(src)
    metrics['QuadriFlow']={'quads':actual,'sourceToCage':measure(src_points,src_faces,tree),
                           'cageToSource':measure(points,faces,src_tree)}
print('PASS capsule cage quality',json.dumps(metrics))
