"""Inspect the two-part export with Blender, including world transforms."""
import bpy, json, os, tempfile, zipfile
import numpy as np
from pathlib import Path

folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
with zipfile.ZipFile(folder/'assembly.zip') as archive, tempfile.TemporaryDirectory() as tmp:
    manifest=json.loads(archive.read('SurfaceAppearance.json'))
    scene=Path(tmp)/'Mesh.glb'
    scene.write_bytes(archive.read(scene.name))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(scene))
    pieces={o.name:o for o in bpy.context.scene.objects if o.type=='MESH'}
    assert sorted(pieces)==['PartA','PartB']
    for part in manifest['parts']:
        obj=pieces[part['node']]
        mesh=obj.data
        assert len(mesh.polygons)==12 and len(mesh.uv_layers)==1
        assert all(0<=v<=1 for loop in mesh.uv_layers.active.data for v in loop.uv)
        mesh.calc_tangents()
        assert all(abs(loop.tangent.length-1)<1e-5 for loop in mesh.loops)
        xyz=np.asarray([list(obj.matrix_world@v.co) for v in mesh.vertices])
        metal=part['source']=='bracket'
        assert metal or part['source']=='lens'
        assert np.allclose(np.ptp(xyz,axis=0),2 if metal else 1)
        assert np.allclose((xyz.max(0)+xyz.min(0))/2,[-2 if metal else 2,0,0])
        for slot,name in part['maps'].items():
            path=Path(tmp)/name
            assert path.parent==Path(tmp)
            path.write_bytes(archive.read(name))
            image=bpy.data.images.load(str(path))
            if slot!='ColorMap':image.colorspace_settings.name='Non-Color'
            assert list(image.size)==[256,256]
            if slot=='MetalnessMap':assert all(v==int(metal) for v in image.pixels[:][::4])
            if slot=='ColorMap' and not metal:assert abs(image.pixels[3]-58/255)<1e-6
        print('Verified',part['node'],part['source'],'transform, UVs, tangent frames and four maps')
