"""Compare the live editor GLBs with their multi-part SurfaceAppearance ZIPs."""
from pathlib import Path
import json, os, tempfile, zipfile
import bpy
import numpy as np

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))/'props'
counts={'wooden_crate_01':6576,'vintage_flashlight':10562,'security_camera_01':13571,'chinese_cabinet':15668}

def inspect(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    result={}
    for obj in bpy.context.scene.objects:
        if obj.type!='MESH':continue
        m=obj.data
        assert obj.name not in result and m.uv_layers.active
        m.calc_tangents()
        pos=np.array([list(obj.matrix_world@v.co) for v in m.vertices])
        corners=np.array([v.vertex_index for v in m.loops])
        uv=np.array([list(c.uv) for c in m.uv_layers.active.data])
        assert len(uv)==len(corners)==len(m.polygons)*3
        assert all(abs(v.tangent.length-1)<1e-4 and abs(v.normal.dot(v.tangent))<1e-4 for v in m.loops)
        result[obj.name]=np.column_stack((pos[corners],uv))
    return result

def verify(name):
    fixture=folder/name
    authored=inspect(fixture/(name+'.glb'))
    with zipfile.ZipFile(fixture/'Studio.zip') as package,tempfile.TemporaryDirectory() as tmp:
        scene=Path(tmp)/'Mesh.glb'
        scene.write_bytes(package.read('Mesh.glb'))
        geometry=inspect(scene)
        slots=json.loads(package.read('SurfaceAppearance.json'))['parts']
        assert len(authored)==len(geometry)==len(slots)
        samples=0
        for i,row in enumerate(slots):
            result=geometry[row['node']]
            source=authored[row['source']]
            assert result.shape==source.shape
            assert np.allclose(result,source,atol=1e-5,rtol=1e-5),(name,i,np.abs(result-source).max(axis=0))
            assert result[:,3:].min()>=-1e-6 and result[:,3:].max()<=1.000001
            samples+=len(result)
            for key,f in row['maps'].items():
                assert f==row['node']+key+'.png'
                image=Path(tmp)/f
                image.write_bytes(package.read(f))
                tex=bpy.data.images.load(str(image))
                if key!='ColorMap':tex.colorspace_settings.name='Non-Color'
                assert tuple(tex.size)==(256,256)
                pixels=np.array(tex.pixels[:]).reshape((-1,4))
                assert np.isfinite(pixels).all()
                if key=='NormalMap':
                    assert abs(np.linalg.norm(pixels[:,:3]*2-1,axis=1)-1).max()<.008
                if key=='ColorMap':assert (pixels[:,3].min()<1)==(row['AlphaMode']=='Transparency')
        assert samples==counts[name]*3
        print('Verified',name,len(geometry),'parts',samples,'position/UV corners',4*len(geometry),'maps')

for name in os.environ.get('SCULTA_PROP_MODELS',' '.join(counts)).split():verify(name)
