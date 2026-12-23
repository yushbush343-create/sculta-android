"""Reopen the monster-touch.py exports in Blender (blender -b -P, or python with bpy)."""
import json, os
import bpy, bmesh
from mathutils import Vector
from mathutils.kdtree import KDTree
out = os.environ.get('SCULTA_OUT', '/tmp')
print('Blender', bpy.app.version_string)
for kind, count, pieces in [('Crawler', 19, 3), ('Hound', 22, 3), ('Demon', 34, 3), ('Faceless', 16, 2), ('Spectre', 16, 3), ('Spider', 31, 3)]:
    for ext in ['glb', 'fbx']:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = f'{out}/monster-{kind}.{ext}'
        if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
        else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
        scene = bpy.context.scene
        rigs = [o for o in scene.objects if o.type == 'ARMATURE']
        parts = {o.name: o for o in scene.objects if o.name in ('Body', 'Bone', 'Eyes')}
        assert len(rigs) == 1 and len(rigs[0].data.bones) == count, (kind, ext, len(rigs[0].data.bones))
        assert len(parts) == pieces and all(o.find_armature() == rigs[0] for o in parts.values())
        for o in parts.values():
            b = bmesh.new(); b.from_mesh(o.data); bmesh.ops.remove_doubles(b, verts=b.verts, dist=1e-6)
            assert all(e.is_manifold for e in b.edges), (kind, ext, o.name); b.free()

        def points(name, seconds):
            scene = bpy.context.scene; scene.frame_set(round(scene.render.fps * seconds))
            o = scene.objects[name].evaluated_get(bpy.context.evaluated_depsgraph_get())
            return [o.matrix_world @ v.co for v in o.data.vertices]
        a, b = points('Body', 0), points('Body', 1)
        moved = [(p - q).length for p, q in zip(a, b)]
        # Only the keyed forearm side moves; Blender X is the creature's left.
        assert max(moved) > .1 and max(m for m, p in zip(moved, a) if p.x < -.05) < 1e-4, (kind, ext, max(moved))
        size = [round((max(p[i] for p in a) - min(p[i] for p in a)) / .28, 2) for i in range(3)]
        print(kind, ext, 'ok', size, 'studs', len(moved), 'vertices')

        # The walk, or the glide of a ghost, frame by frame as the app played it.
        bpy.ops.wm.read_factory_settings(use_empty=True)
        path = f'{out}/monster-{kind}-walk.{ext}'
        if ext == 'glb': bpy.ops.import_scene.gltf(filepath=path)
        else: bpy.ops.import_scene.fbx(filepath=path, anim_offset=0)
        scene = bpy.context.scene; worst = 0
        for name, times in json.load(open(f'{out}/monster-{kind}-walk.json')).items():
            for t, wanted in times.items():
                now = points(name, float(t)); tree = KDTree(len(now))
                for i, v in enumerate(now): tree.insert(v, i)
                tree.balance(); worst = max(worst, max(tree.find(Vector((x, -z, y)))[2] for x, y, z in wanted))
        assert worst < 5e-4, (kind, ext, worst)
        print(kind, ext, 'walk, farthest point from the app', round(worst * 1000, 3), 'mm')
