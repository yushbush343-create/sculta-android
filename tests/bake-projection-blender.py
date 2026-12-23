"""Run after bake-projection-touch.py and bake-relief-touch.py."""
import bpy, os
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from math import sqrt
folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
bpy.ops.wm.read_factory_settings(use_empty=True)
def load(name):
    before=set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(folder/(name+'.glb')))
    obj,=[o for o in bpy.context.scene.objects if o.type=='MESH' and o not in before]
    return obj

def weights(a,b,c,p):
    u,v,d=b-a,c-a,p-a
    s=u.cross(v)
    y=d.cross(v)/s
    z=u.cross(d)/s
    return (1-y-z,y,z)
def blend(points,w):
    return sum((p*t for p,t in zip(points,w)),Vector())
def corners(obj,tri):
    return [obj.matrix_world@obj.data.vertices[i].co for i in tri.vertices]
def normals(obj,tri):
    return [(obj.matrix_world.to_3x3()@obj.data.corner_normals[i].vector).normalized() for i in tri.loop_indices]
def samples(obj):
    for tri in obj.data.polygons:
        uv=[obj.data.uv_layers.active.data[i].uv.copy() for i in tri.loop_indices]
        ps=corners(obj,tri)
        ns=normals(obj,tri)
        e,f=ps[1]-ps[0],ps[2]-ps[0]
        a,b=uv[1]-uv[0],uv[2]-uv[0]
        du=(e*b.y-f*a.y)/a.cross(b)
        # Blender V is up. Sculta's geometry coordinates are glTF V down.
        dv=(e*b.x-f*a.x)/a.cross(b)
        for y in range(2,256,4):
            for x in range(2,256,4):
                w=weights(*uv,Vector(((x+.5)/256,(y+.5)/256)))
                if min(w)<.02:continue
                n=blend(ns,w).normalized()
                t=(du-n*du.dot(n)).normalized()
                bit=n.cross(t)
                if bit.dot(dv)<0:bit=-bit
                yield 4*(y*256+x),blend(ps,w),n,t,bit

def pixels(name):
    im=bpy.data.images.load(str(folder/(name+'.png')))
    im.colorspace_settings.name='Non-Color'
    assert tuple(im.size)==(256,256)
    return im.pixels[:]
obj=load('projection')
assert len(obj.data.polygons)==12
pos,thick,height=map(pixels,('position','thickness','height'))
errors=[]
for i,p,n,t,b in samples(obj):
    assert min(pos[i+3],thick[i+3],height[i+3])>.99
    expected=(p.x/3+.5,p.z+.5,.5-p.y/2)
    errors.append(max(abs(pos[i+k]-expected[k])*255 for k in range(3)))
    distance=3*abs(n.x)+2*abs(n.y)+abs(n.z)
    assert abs(thick[i]-distance/sqrt(14))*255<.51,(i,p,n,thick[i]*255,distance,pos[i:i+3],expected)
    assert abs(height[i]*255-128)<.01
assert len(errors)>1500 and max(errors)<.51,(len(errors),max(errors))
print('Verified analytic thickness, position, zero displacement',len(errors),'samples. Peak position byte error',max(errors))
high=load('relief-high')
low=load('relief-low')
assert len(high.data.polygons)==768 and len(low.data.polygons)==12
tree=BVHTree.FromPolygons([high.matrix_world@v.co for v in high.data.vertices],[p.vertices[:] for p in high.data.polygons],all_triangles=True)
normal,=[n for n in low.data.materials[0].node_tree.nodes if n.type=='NORMAL_MAP']
image=normal.inputs['Color'].links[0].from_node.image
assert image.colorspace_settings.is_data
data=image.pixels[:]
points=[high.matrix_world@v.co for v in high.data.vertices]
span=Vector([max(v[k] for v in points)-min(v[k] for v in points) for k in range(3)]).length
errors=[]
for i,p,n,t,b in samples(low):
    q,_,idx,_=tree.ray_cast(p+n*(.2*span),-n,.3*span)
    assert idx is not None
    face=high.data.polygons[idx]
    a,d,e=corners(high,face)
    # 3D barycentric interpolation from independently intersected high mesh.
    u,v,w=d-a,e-a,q-a
    cross=u.cross(v)
    y=w.cross(v).dot(cross)/cross.length_squared
    z=u.cross(w).dot(cross)/cross.length_squared
    m=blend(normals(high,face),(1-y-z,y,z)).normalized()
    assert data[i+3]>.99
    errors.append(max(abs(data[i+k]-(.5+.5*m.dot(axis)))*255 for k,axis in enumerate((t,b,n))))
assert max(data[::4])-min(data[::4])>.05
print('Verified high→low',len(errors),'samples. Peak normal byte error',max(errors),'mean',sum(errors)/len(errors))
assert len(errors)>1500 and max(errors)<.55
