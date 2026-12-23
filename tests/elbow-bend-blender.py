"""Reimport the editor's child-elbow GLB and binary FBX (tests/elbow-bend-touch.py)
in Blender and compare them at the keyed deep bends.

    python3 tests/elbow-bend-blender.py -- child-elbow.glb child-elbow.fbx

The elbow turns 120, 135 and 150 degrees at 1, 2 and 3 s, and every skin vertex
lands in the same place in both files. Self-contact is printed, not judged: past
about 120 degrees the forearm of a real body presses on the upper arm.
"""
import math
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

glb, fbx = sys.argv[sys.argv.index('--') + 1:]
KEYS = {1.0: 120, 2.0: 135, 3.0: 150}


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.endswith('.glb'):
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        bpy.ops.import_scene.fbx(filepath=path, use_image_search=False)
    skin = next(o for o in bpy.data.objects if o.type == 'MESH' and len(o.vertex_groups) > 1)
    arm = skin.find_armature()
    # Both files also carry the stock wave take, which Blender activates:
    # select the keyed Timeline take everywhere and stop NLA mixing.
    for owner in list(bpy.data.objects) + list(bpy.data.shape_keys):
        ad = owner.animation_data
        if not ad or not ad.action:
            continue
        slot = ad.action_slot.identifier
        take = next(a for a in bpy.data.actions if a.name.endswith('Timeline') and slot in [x.identifier for x in a.slots])
        ad.use_nla = False
        ad.action = take
        ad.action_slot = take.slots[slot]
    # The wave left its pose on bones the Timeline does not key (shoulder).
    for pb in arm.pose.bones:
        pb.matrix_basis.identity()
    return skin, arm, bpy.context.scene


def bone_angle(arm, name='elbowL'):  # both importers drop the dot from elbow.L
    pb = arm.pose.bones[name]
    return math.degrees(pb.matrix_basis.to_quaternion().angle), pb


def evaluated(skin):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = skin.evaluated_get(dg)
    mesh = ev.to_mesh()
    co = np.array([skin.matrix_world @ v.co for v in mesh.vertices])
    tris = [tuple(p.vertices) for p in mesh.polygons]
    ev.to_mesh_clear()
    return co, tris


results = {}
for path in (glb, fbx):
    skin, arm, scene = load(path)
    fps = scene.render.fps / scene.render.fps_base
    poses = {}
    for t, degrees in KEYS.items():
        frame = t * fps
        # glTF frames start at 0; FBX takes may start at 1: pick the frame whose
        # elbow angle matches best within one frame of t * fps
        best = None
        for f in (frame, frame + 1, frame - 1):
            scene.frame_set(int(math.floor(f)), subframe=f - math.floor(f))
            angle, _ = bone_angle(arm)
            if best is None or abs(angle - degrees) < abs(best[1] - degrees):
                best = (f, angle)
        scene.frame_set(int(math.floor(best[0])), subframe=best[0] - math.floor(best[0]))
        assert abs(best[1] - degrees) < .05, (path, t, best)
        poses[t] = evaluated(skin)
    results[path] = poses
    print(f'{path}: elbow at', ', '.join(f'{d} deg' for d in KEYS.values()))

gposes, fposes = results[glb], results[fbx]
for t in KEYS:
    a, tris = gposes[t]
    b, _ = fposes[t]
    scale = np.linalg.norm(a.max(0) - a.min(0)) / np.linalg.norm(b.max(0) - b.min(0))
    # GLB splits vertices along texture seams, so match each one to the nearest FBX vertex.
    kd = KDTree(len(b))
    for i, v in enumerate(b * scale):
        kd.insert(v, i)
    kd.balance()
    diff = max(kd.find(v)[2] for v in a)
    assert diff < 5e-4, (t, diff)
    # Independent intersection check on the whole evaluated skin.
    tree = BVHTree.FromPolygons([Vector(v) for v in a], tris, all_triangles=True)
    sets = list(map(set, tris))
    pairs = [(i, j) for i, j in tree.overlap(tree) if i < j and sets[i].isdisjoint(sets[j])]
    print(f't={t}s ({KEYS[t]} deg): GLB and FBX evaluated skin differ by at most {diff * 1e6:.1f} um; '
          f'{len(pairs)} nonadjacent intersecting triangle pairs in the whole body')
print('PASS editor GLB and FBX agree on the bent skin')
