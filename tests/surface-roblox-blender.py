"""After udim-touch.py and surface-roblox-touch.py, run headless Blender."""
import json, os, tempfile, zipfile
from pathlib import Path
import bpy
from mathutils import Vector

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    obj,=[o for o in bpy.context.scene.objects if o.type=='MESH']
    mesh=obj.data
    assert len(mesh.polygons)==12 and len(mesh.uv_layers)==1
    mesh.calc_tangents()
    faces={}
    for face in mesh.polygons:
        points={}
        for i in face.loop_indices:
            loop=mesh.loops[i]
            assert abs(loop.tangent.length-1)<1e-5 and abs(loop.normal.dot(loop.tangent))<1e-5
            p=tuple(round(c,6) for c in obj.matrix_world@mesh.vertices[loop.vertex_index].co)
            points[p]=tuple(mesh.uv_layers.active.data[i].uv)
        faces[tuple(sorted(points))]=points
    assert len(faces)==12
    return faces

atlas=load(folder/'UDIM-atlas.glb')
for filename in ['Studio-steel','Studio-steel-full','Studio-glass','Sculta-Studio','Studio-skin','Studio-skinDeep','Studio-viper']:
    with zipfile.ZipFile(folder/(filename+'.zip')) as package, tempfile.TemporaryDirectory() as tmp:
        assert package.testzip() is None
        info=json.loads(package.read('SurfaceAppearance.json'))
        src=Path(tmp)/'Mesh.glb'
        src.write_bytes(package.read(src.name))
        actual=load(src)
        organic=filename in ('Studio-skin','Studio-skinDeep','Studio-viper')
        if organic:assert actual==load(folder/(filename[7:]+'.glb'))
        for key in ['ColorMap','NormalMap','MetalnessMap','RoughnessMap']:
            path=Path(tmp)/(key+'.png')
            path.write_bytes(package.read(path.name))
            tex=bpy.data.images.load(str(path))
            assert list(tex.size)==[info['size']]*2
            if key!='ColorMap':tex.colorspace_settings.name='Non-Color'
            if organic:
                pixels=tex.pixels[:]
                if key=='MetalnessMap':assert max(pixels[::4])==0.
                else:assert max(pixels[::4])-min(pixels[::4])>.01
            if key=='MetalnessMap' and 'steel' in filename:
                assert tex.pixels[0]==1
            if key=='ColorMap':
                if filename=='Studio-glass':assert abs(tex.pixels[3]-58/255)<1e-5
                if filename!='Sculta-Studio':continue
                assert actual==atlas
                counts=[0,0]
                for pts in actual.values():
                    p=sum((Vector(v) for v in pts.values()),Vector((0,0)))/3
                    i=4*(int(p.x*tex.size[0])+int(p.y*tex.size[1])*tex.size[0])
                    rgb=[round(c*255) for c in tex.pixels[i:i+3]]
                    if rgb!=[255]*3:
                        tile=int(p.x>=.5)
                        expected=[[33,120,155],[201,66,24]][tile]
                        assert max(abs(a-b) for a,b in zip(rgb,expected))<=1,rgb
                        counts[tile]+=1
                assert counts==[2,2]
                print('Verified all 36 UV corners against authored atlas, 4 painted centroids from two tiles')
        print('Verified',filename,info['size'],'12 triangles, recomputed orthonormal tangents and 4 decoded PNGs')
