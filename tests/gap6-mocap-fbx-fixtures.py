"""Writes gap6-walk-default.fbx, gap6-walk-zup.fbx and their joint positions with Blender's default curve
simplification, so axes keep different key counts. Run: python -I tests/gap6-mocap-fbx-fixtures.py (needs bpy)."""
import json
from pathlib import Path
import re
from tempfile import mkdtemp

import bpy

fixtures = Path(__file__).resolve().parent / 'fixtures'
# Blender's BVH reader wants one statement per line.
hierarchy, motion = (fixtures / 'gap6-walk.bvh').read_text().split('MOTION', 1)
hierarchy = re.sub(r' (CHANNELS|JOINT|OFFSET|End Site)', r'\n\1', hierarchy.replace('{', '\n{\n').replace('}', '\n}\n'))
source = Path(mkdtemp()) / 'walk.bvh'
source.write_text('\n'.join(line.strip() for line in hierarchy.split('\n') if line.strip()) + '\nMOTION' + motion)

for name, forward, up in (('default', '-Z', 'Y'), ('zup', 'Y', 'Z')):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    bpy.ops.import_anim.bvh(filepath=str(source), global_scale=0.01, frame_start=1, axis_forward='-Z', axis_up='Y')
    scene.frame_start, scene.frame_end = 0, 60
    if name == 'default':
        armature = next(o for o in scene.objects if o.type == 'ARMATURE')
        truth = {}
        for frame in (0, 7, 30, 45, 60):
            scene.frame_set(frame)
            bpy.context.view_layer.update()
            heads = {b.name: armature.matrix_world @ b.head for b in armature.pose.bones}
            truth[frame] = {n: [round(x, 7), round(z, 7), round(-y, 7)] for n, (x, y, z) in heads.items()}
        (fixtures / 'gap6-walk-default.json').write_text(json.dumps(truth, separators=(',', ':')))
    bpy.ops.export_scene.fbx(filepath=str(fixtures / f'gap6-walk-{name}.fbx'), object_types={'ARMATURE'},
                             add_leaf_bones=False, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False,
                             axis_forward=forward, axis_up=up)
