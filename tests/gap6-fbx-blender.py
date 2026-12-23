"""Run in Blender with -- <generated Mira.fbx>."""
import runpy
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy

convert = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/gap6-fbx.py'))['convert']
source = Path(sys.argv[sys.argv.index('--') + 1])


def samples():
    scene = bpy.context.scene
    rig, = [obj for obj in scene.objects if obj.type == 'ARMATURE']
    action = rig.animation_data.action
    fps = scene.render.fps / scene.render.fps_base
    start, end = action.frame_range
    assert abs(start) < 1e-5 and abs((end - start) / fps - 2) < 1e-5
    result = {}
    for frame in (0, 7, 18, 30, 49, 60):
        scene.frame_set(round(frame * fps / 30))
        for bone in rig.pose.bones:
            result[frame, bone.name] = rig.matrix_world @ bone.matrix
    return result


with TemporaryDirectory() as tmp:
    target = Path(tmp) / 'wave.glb'
    for bad in (b'; FBX 7.4.0 project file', b'Kaydara FBX Binary  \0\x1a\0' + (6100).to_bytes(4, 'little')):
        fake = Path(tmp) / 'bad.fbx'
        fake.write_bytes(bad)
        try:
            convert(fake, target)
        except ValueError:
            assert not target.exists()
        else:
            raise AssertionError('Accepted unsupported FBX')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(source), anim_offset=0, use_image_search=False)
    before = samples()
    convert(source, target)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=str(target))
    after = samples()
    assert len(before) >= 17 * 6 and before.keys() <= after.keys()
    assert (before[18, 'shoulder.L'] - before[0, 'shoulder.L'])[0].length > 0.001
    distance = angle = 0
    for key, matrix in before.items():
        rest = (0, key[1])
        distance = max(distance, (matrix.translation - after[key].translation).length)
        # Bone axes may be reoriented on import. Compare change from the first sample.
        a = (matrix @ before[rest].inverted()).to_quaternion()
        b = (after[key] @ after[rest].inverted()).to_quaternion()
        angle = max(angle, a.rotation_difference(b).angle)
    print('Sample count, max position error, max angle error (rad):', len(before), distance, angle)
    assert distance < 1e-4 and angle < 0.002
