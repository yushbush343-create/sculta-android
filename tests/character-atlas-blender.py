"""Compare the actual editor GLB and binary FBX by UV corner coordinates."""
import bpy
import sys
import os
import numpy as np

files = sys.argv[sys.argv.index('--') + 1:]
assert len(files) == 2
samples = []
bends = []
for path in files:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.endswith('.glb'):
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        bpy.ops.import_scene.fbx(filepath=path, use_image_search=False)
    skin = next(o for o in bpy.data.objects if o.type == 'MESH' and o.vertex_groups and o.data.shape_keys)
    data = skin.data
    assert len(skin.vertex_groups) == 17 and all(v.groups for v in data.vertices)
    assert 'Blink L' in data.shape_keys.key_blocks
    keys = data.shape_keys.key_blocks
    rest = np.empty(len(data.vertices) * 3)
    data.shape_keys.reference_key.data.foreach_get('co', rest)
    peak = {}
    for key in keys:
        if key.name.startswith('Joint_bend_'):
            co = np.empty_like(rest)
            key.data.foreach_get('co', co)
            peak[key.name] = np.linalg.norm((co - rest).reshape(-1, 3), axis=1).max()
    if peak:
        bends.append(peak)
    if os.getenv('SCULTA_SKIN_TINTS'):
        rgb = data.color_attributes.active_color.data
        for k in range(3):
            assert any(c.color[k]<1e-5 and c.color[(k+1)%3]>.1 for c in rgb), (path,k)
    layer = data.uv_layers.active
    assert layer and len(layer.data) == len(data.loops)
    area = 0
    samples.append(sorted(tuple(v.uv) for v in layer.data))
    for f in data.polygons:
        a, b, c = [layer.data[i].uv for i in f.loop_indices]
        t = (b - a).cross(c - a) / 2
        assert t > 0, (path, f.index, t)
        area += t
    assert area > .25, area
    print(path, len(data.vertices), len(data.polygons), area)
assert len(samples[0]) == len(samples[1])
assert max(abs(a-b) for x,y in zip(*samples) for a,b in zip(x,y)) < 1e-6
if bends:
    # GLB bend targets are sparse and FBX ones are written by Sculta's own
    # writer: every shape's largest offset must agree up to the unit scale.
    assert len(bends) == 2 and set(bends[0]) == set(bends[1]) and len(bends[0]) == 96, [len(b) for b in bends]
    ratio = [bends[0][k] / bends[1][k] for k in bends[0]]
    assert min(bends[0].values()) > 0 and max(ratio) / min(ratio) - 1 < 1e-4, (min(ratio), max(ratio))
    print('96 bend shapes match between GLB and FBX, unit ratio', round(ratio[0], 6))
print('PASS matched UV corners, skin weights present and blink shapes on both imports')
