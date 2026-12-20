"""Compare source-matched voxel edits by geometry and UV values, not just layer presence."""
import bpy, bmesh, json, sys
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform

source, result, *options = sys.argv[sys.argv.index('--')+1:]
mode = options[0] if options else ''
assert len(options)<=1 and mode in ('','--curved','--curved-coarse','--curved-mixed','--curved-budget','--curved-tight','--capsule','--capsule-tight','--capsule-hierarchical','--capsule-hierarchical-mixed','--sphere','--wrapped-shells')
curved=bool(mode)

def model(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    obj = next(obj for obj in bpy.context.scene.objects if obj.type=='MESH')
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False,rotation=True,scale=True)
    return obj

def capture(obj, reference):
    mesh=obj.data
    mesh.calc_loop_triangles()
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=1e-6)
    manifold=all(edge.is_manifold and edge.is_contiguous for edge in bm.edges)
    volume=abs(bm.calc_volume(signed=True))
    distances=[reference.find_nearest(obj.matrix_world@v.co)[3] for v in bm.verts]
    bvhtree=BVHTree.FromPolygons([obj.matrix_world @ v.co for v in mesh.vertices],[p.vertices for p in mesh.polygons])
    originals=[tuple(bvhtree.find_nearest(Vector(v))[0]) for v in samples]
    reverse=[(Vector(a)-Vector(b)).length for a,b in zip(originals,samples)]
    bm.free()
    uv_error=[]
    flattened_uv_faces=0
    texel=1/(32 if curved else 48)
    if mesh.uv_layers:
        for t in mesh.loop_triangles:
            point=sum((obj.matrix_world@mesh.vertices[i].co for i in t.vertices),Vector())/3
            near,_,tri_id,_=reference.find_nearest(point)
            a,b,c=reference_pos[tri_id]
            flattened=False
            for layer in mesh.uv_layers:
                if layer.name not in reference_uv[tri_id]:continue
                u,v,w=(layer.data[i].uv for i in t.loops)
                flattened|=abs((v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x))<1e-10
                expect=barycentric_transform(near,a,b,c,*reference_uv[tri_id][layer.name])
                actual=sum((Vector((layer.data[i].uv.x,layer.data[i].uv.y,0)) for i in t.loops),Vector())/3
                uv_error.append((actual-expect).length)
            flattened_uv_faces+=flattened
    slots=[node.image.size[:] for material in mesh.materials if material and material.use_nodes
      for node in material.node_tree.nodes if node.type=='TEX_IMAGE' and node.image]
    return {'verts':len(mesh.vertices),'triangles':len(mesh.loop_triangles),'closedWelded':manifold,'volume':volume,
        'flattenedUvFaces':flattened_uv_faces,'uvLayers':[layer.name for layer in mesh.uv_layers],'colorLayers':len(mesh.color_attributes),'images':slots,'maxOutToSource':max(distances),
        'maxSourceSampleToOut':max(reverse),'maxUvError':max(uv_error,default=None),'overOneTexel':sum(e>texel for e in uv_error),'samples':len(uv_error)}

obj=model(source)
samples=[]
if not curved:
    for axis in range(3):
        for side in [-1,1]:
            for i in range(17):
                for j in range(17):
                    p=[0.,0.,0.];p[axis]=side;p[(axis+1)%3]=i/8-1;p[(axis+2)%3]=j/8-1
                    samples.append(p)
mesh=obj.data
mesh.calc_loop_triangles()
pts=[obj.matrix_world @ v.co for v in mesh.vertices]
tris=[tuple(t.vertices) for t in mesh.loop_triangles]
reference_pos=[[pts[i] for i in vertices] for vertices in tris]
reference_uv=[{layer.name:[Vector((layer.data[i].uv.x,layer.data[i].uv.y,0)) for i in t.loops] for layer in mesh.uv_layers} for t in mesh.loop_triangles]
base=BVHTree.FromPolygons(pts,tris,all_triangles=True)
if curved:samples=pts+[sum((pts[i] for i in t),Vector())/3 for t in tris]
before=capture(obj,base)
def remesh(obj, spacing):
    bpy.context.view_layer.objects.active=obj
    obj.data.remesh_voxel_size=spacing
    obj.data.use_remesh_preserve_volume=True
    obj.data.use_remesh_preserve_attributes=True
    status=bpy.ops.object.voxel_remesh()
    assert 'FINISHED' in status,status

if mode=='--wrapped-shells':
    # Split exact render seams before separating disconnected solids. The
    # baseline uses the same world-space spacing on each source component.
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-6)
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    parts=sorted((obj for obj in bpy.context.scene.objects if obj.type=='MESH'),key=lambda obj:-obj.dimensions.x)
    assert len(parts)==2
    for part,spacing in zip(parts,(.125,.03125)):
        bpy.ops.object.select_all(action='DESELECT')
        part.select_set(True)
        remesh(part,spacing)
    for part in parts:part.select_set(True)
    bpy.context.view_layer.objects.active=parts[0]
    bpy.ops.object.join()
    blender=capture(parts[0],base)
    sculta=capture(model(result),base)
    assert len(before['uvLayers'])==2 and before['triangles']==1344
    assert before['uvLayers']==sculta['uvLayers']==blender['uvLayers']
    assert sculta['triangles'] in (3200,6000) and blender['triangles']>0
    assert sculta['closedWelded'] and blender['closedWelded']
    assert sculta['samples']==2*sculta['triangles'] and blender['samples']==2*blender['triangles']
    assert abs(sculta['volume']-before['volume'])<1e-4
    assert before['images']==sculta['images']==blender['images']
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.008
    print('MATCHED_VOXEL',json.dumps({'version':bpy.app.version_string,'source':before,'Sculta':sculta,
          'Blender':blender,'spacing':[.125,.03125],'uvErrorThreshold':1/32},sort_keys=True))
    sys.exit(0)

remesh(obj, 2/24 if curved and mode not in ('--curved-coarse','--curved-budget','--curved-tight','--capsule','--capsule-tight','--capsule-hierarchical','--capsule-hierarchical-mixed','--sphere') else .125)
blender=capture(obj,base)
sculta=capture(model(result),base)
assert before['triangles']==(528 if mode=='--sphere' else 624 if mode.startswith('--capsule') else 672 if curved else 12) and len(before['uvLayers'])==2
assert before['overOneTexel']==0
expected_faces={'':3072,'--curved':9784,'--curved-coarse':4464,'--curved-mixed':3328,'--curved-budget':3000,'--curved-tight':1600,'--capsule':3028,'--capsule-tight':1600,'--capsule-hierarchical':3028,'--capsule-hierarchical-mixed':1164,'--sphere':1600}
assert blender['triangles']!=before['triangles'] and sculta['triangles']==expected_faces[mode]
assert blender['closedWelded'] and sculta['closedWelded']
assert abs(sculta['volume']-before['volume'])<1e-4
assert abs(blender['volume']-before['volume'])<(.08 if mode in ('--curved-coarse','--curved-budget','--curved-tight','--capsule','--capsule-tight','--capsule-hierarchical','--capsule-hierarchical-mixed','--sphere') else .02 if curved else 1e-4)
assert blender['maxOutToSource']<1e-5 and sculta['maxOutToSource']<(.02 if curved else 1e-5)
assert blender['maxSourceSampleToOut']<(.08 if mode in ('--curved-coarse','--curved-budget','--curved-tight','--capsule','--capsule-tight','--capsule-hierarchical','--capsule-hierarchical-mixed','--sphere') else .02 if curved else 1e-5)
assert sculta['maxSourceSampleToOut']<(.02 if curved else 1e-5)
assert before['uvLayers']==sculta['uvLayers']==blender['uvLayers']
assert before['images']==sculta['images']==blender['images']
assert sculta['samples']==2*sculta['triangles']
assert blender['samples']==2*blender['triangles']
if mode=='--capsule-hierarchical':
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.02 and sculta['flattenedUvFaces']==0
elif mode=='--capsule-hierarchical-mixed':
    assert sculta['flattenedUvFaces']==0 and sculta['overOneTexel']==0
    assert sculta['maxUvError']<.016
    assert sculta['maxOutToSource']<.007 and sculta['maxSourceSampleToOut']<.011
elif mode in ('--capsule-tight','--sphere'):
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.02
elif mode=='--capsule':
    assert sculta['overOneTexel']<=14 and sculta['maxUvError']<.16
elif mode=='--curved-tight':
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.008
elif mode=='--curved-budget':
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.008
elif mode=='--curved-coarse':
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.005
elif mode=='--curved-mixed':
    # Mixed cells can cross wrapped seams. Cap the outlier rate and report the worst error.
    assert sculta['overOneTexel']*200 < sculta['samples']
elif curved:
    assert sculta['overOneTexel']==0 and sculta['maxUvError']<.0080 # Regression against hundreds of seam outliers.
    assert sculta['overOneTexel']/sculta['samples'] < blender['overOneTexel']/blender['samples']
else:
    assert sculta['overOneTexel']==0
print('MATCHED_VOXEL',json.dumps({'version':bpy.app.version_string,'source':before,'Sculta':sculta,
      'Blender':blender},sort_keys=True))
