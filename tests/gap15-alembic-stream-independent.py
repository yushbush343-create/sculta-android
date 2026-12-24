"""Independent Blender verifies indexed stream frame payloads against original ABC geometry."""
import bpy,sys,struct,json,hashlib,tempfile,math
from pathlib import Path
from mathutils import Vector
cache=Path(sys.argv[-2]);oracle=Path(sys.argv[-1]);expected=json.loads(oracle.read_text())
raw=cache.read_bytes();assert raw[:8]==b'SCACHE1\0';size=struct.unpack_from('<I',raw,8)[0];manifest=json.loads(raw[12:12+size]);start=12+size
original=oracle.with_suffix('');assert original.is_file();assert hashlib.sha256(original.read_bytes()).hexdigest()==manifest['source']['sha256']
worst=0;counts=[];offset=0
with tempfile.TemporaryDirectory() as tmp:
    for frame in manifest['frames']:
        assert frame['offset']==offset;data=raw[start+offset:start+offset+frame['length']];offset+=len(data)
        assert hashlib.sha256(data).hexdigest()==frame['sha256']
        path=Path(tmp)/'frame.glb';path.write_bytes(data)
        bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.gltf(filepath=str(path))
        meshes=[o for o in bpy.context.scene.objects if o.type=='MESH'];assert meshes
        actual=[o.matrix_world@v.co for o in meshes for v in o.data.vertices]
        original_points=[Vector(v) for v in expected[str(frame['frame'])]['vertices']]
        tris=sum(len(p.vertices)-2 for o in meshes for p in o.data.polygons)
        assert tris==expected[str(frame['frame'])]['triangles'],(frame['frame'],tris)
        err=max(max(min((a-b).length for b in original_points) for a in actual),max(min((a-b).length for a in actual) for b in original_points));worst=max(worst,err);counts.append(tris)
        assert err<1e-5,(frame['frame'],err)
assert start+offset==len(raw)
print('PASS original ABC vs independent Blender per-frame GLBs; triangles',counts,'worst position',worst)
