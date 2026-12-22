"""Compare the live editor GLBs with their multi-part SurfaceAppearance ZIPs."""
from pathlib import Path
import json, os, struct, tempfile, zipfile
import bpy
import numpy as np

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))/'props'
counts={'wooden_crate_01':6576,'vintage_flashlight':10562,'security_camera_01':13571,'chinese_cabinet':15668}
# Two needle faces of about 3.5e-12 m2 come with the source camera. Blender
# recalculates no tangent there, so rely on the stored frames for those faces.
slivers={'security_camera_01':2}

def stored_frames(data):
    size,=struct.unpack_from('<I',data,12)
    doc,binary=json.loads(data[20:20+size]),data[28+size:]
    def floats(i,n):
        a=doc['accessors'][i]
        view=doc['bufferViews'][a['bufferView']]
        assert a['componentType']==5126 and a['type']=='VEC'+str(n) and view.get('byteStride',4*n)==4*n
        start=view.get('byteOffset',0)+a.get('byteOffset',0)
        return np.frombuffer(binary,'<f4',a['count']*n,start).reshape(-1,n)
    for mesh in doc['meshes']:
        for part in mesh['primitives']:
            normal=floats(part['attributes']['NORMAL'],3)
            tangent=floats(part['attributes']['TANGENT'],4)
            assert len(normal)==len(tangent)
            assert np.abs(np.linalg.norm(tangent[:,:3],axis=1)-1).max()<1e-5
            assert np.abs((normal*tangent[:,:3]).sum(axis=1)).max()<1e-5
            assert np.isin(tangent[:,3],[-1,1]).all()

def inspect(path,name):
    stored_frames(path.read_bytes())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    result={}
    skipped=0
    for obj in bpy.context.scene.objects:
        if obj.type!='MESH':continue
        m=obj.data
        assert obj.name not in result and m.uv_layers.active
        m.calc_tangents()
        pos=np.array([list(obj.matrix_world@v.co) for v in m.vertices])
        corners=np.array([v.vertex_index for v in m.loops])
        uv=np.array([list(c.uv) for c in m.uv_layers.active.data])
        assert len(uv)==len(corners)==len(m.polygons)*3
        for face in m.polygons:
            if face.area<1e-11:
                skipped+=1
                continue
            for v in (m.loops[i] for i in face.loop_indices):
                assert abs(v.tangent.length-1)<1e-4 and abs(v.normal.dot(v.tangent))<1e-4,(obj.name,face.index)
        result[obj.name]=np.column_stack((pos[corners],uv))
    assert skipped==slivers.get(name,0),(name,skipped)
    return result

def verify(name):
    fixture=folder/name
    authored=inspect(fixture/(name+'.glb'),name)
    with zipfile.ZipFile(fixture/'Studio.zip') as package,tempfile.TemporaryDirectory() as tmp:
        scene=Path(tmp)/'Mesh.glb'
        scene.write_bytes(package.read('Mesh.glb'))
        geometry=inspect(scene,name)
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
