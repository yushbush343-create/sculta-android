"""Check the six mobile finish exports against the editor's original channels."""
from pathlib import Path
import json, os, struct, tempfile
import bpy
import numpy as np

folder = Path(os.environ.get('SCULTA_SURFACE_OUT', '/tmp/sculta-surface')) / 'finish'

def pixels(image, data):
    assert tuple(image.size) == (256, 256)
    assert image.colorspace_settings.is_data == data, image.colorspace_settings.name
    values = np.empty(256 * 256 * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    assert np.isfinite(values).all()
    return values.reshape((-1,4))

def read(path, data=True):
    image = bpy.data.images.load(str(path), check_existing=False)
    image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    return pixels(image, data)

for name in ('table', 'tread', 'cast', 'honey', 'absBlack', 'saddle'):
    path = folder / (name + '.glb')
    blob = path.read_bytes()
    end = 20 + struct.unpack_from('<I', blob, 12)[0]
    doc = json.loads(blob[20:end])
    assert 'TANGENT' in doc['meshes'][0]['primitives'][0]['attributes']
    mat, = doc['materials']
    pbr = mat['pbrMetallicRoughness']
    assert pbr['roughnessFactor'] == pbr['metallicFactor'] == 1
    assert pbr.get('baseColorFactor', [1]*4) == [1]*4
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    mesh, = [o.data for o in bpy.context.scene.objects if o.type == 'MESH']
    assert len(mesh.polygons)==12 and mesh.uv_layers.active
    assert all(0 <= v <= 1 for c in mesh.uv_layers.active.data for v in c.uv)
    bsdf, = [n for n in mesh.materials[0].node_tree.nodes if n.type == 'BSDF_PRINCIPLED']
    normal = bsdf.inputs['Normal'].links[0].from_node
    assert normal.type == 'NORMAL_MAP' and normal.space == 'TANGENT'
    color = bsdf.inputs['Base Color'].links[0].from_node.image
    bump = normal.inputs['Color'].links[0].from_node.image
    packed = bsdf.inputs['Roughness'].links[0].from_node.inputs[0].links[0].from_node.image
    assert bsdf.inputs['Metallic'].links[0].from_node.inputs[0].links[0].from_node.image == packed
    # Blender may leave occlusion unconnected. Decode the actual glTF payload.
    image = doc['textures'][mat['occlusionTexture']['index']]['source']
    view = doc['bufferViews'][doc['images'][image]['bufferView']]
    start = end + 8 + view.get('byteOffset', 0)
    with tempfile.TemporaryDirectory() as temp:
        png = Path(temp) / 'occlusion.png'
        png.write_bytes(blob[start:start + view['byteLength']])
        ao = read(png)
    for key, result, channels in [('map',pixels(color,False),slice(3)),
                                  ('normalMap',pixels(bump,True),slice(3)),
                                  ('roughnessMap',pixels(packed,True),1),
                                  ('metalnessMap',pixels(packed,True),2),
                                  ('aoMap',ao,0)]:
        raw = read(folder / f'{name}-{key}.png', key!='map')
        error = np.abs(raw[:,channels] - result[:,channels]).max()
        assert error < 1e-6, (name,key,error)
    print('PASS',name,'5 x 65536 pixels, sRGB color and linear surface maps')
