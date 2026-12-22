"""Run after outfit-export-touch.py with the same SCULTA_OUT, using blender -b --python-exit-code 1 -P tests/outfit-export-blender.py."""
import bpy, os
out = os.environ['SCULTA_OUT']
for name in ['Outfit.glb', 'Outfit-roblox.glb', 'Outfit.fbx']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = os.path.join(out, name)
    if name.endswith('glb'): bpy.ops.import_scene.gltf(filepath=path)
    else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
    scene = bpy.context.scene
    parts = [o for o in scene.objects if o.type == 'MESH' and o.name.startswith(('Cape', 'Hair'))]
    assert len(parts) == 2 and all(o.find_armature() for o in parts), (name, parts)
    end = max(a.frame_range[1] for a in bpy.data.actions)
    def at(frame):
        scene.frame_set(int(frame))
        graph = bpy.context.evaluated_depsgraph_get()
        result = []
        for o in parts:
            e = o.evaluated_get(graph)
            result.append([e.matrix_world @ v.co for v in e.data.vertices])
        return result
    start, last = at(0), at(end)
    for o, a, z in zip(parts, start, last):
        far = max((u - v).length for u, v in zip(a, z))
        print(name, o.name, 'vertices', len(a), 'moves', round(far, 3))
        assert far > .1, (name, o.name, far)
        # The pinned top stays on the body and the drape is not torn apart.
        stretch = max(abs((z[e.vertices[0]] - z[e.vertices[1]]).length - (a[e.vertices[0]] - a[e.vertices[1]]).length) for e in o.data.edges)
        print(name, o.name, 'largest edge change', round(stretch, 3))
        assert stretch < .1, (name, o.name, stretch)
print('PASS')
