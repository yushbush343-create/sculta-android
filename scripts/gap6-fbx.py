"""Offline single-take skeletal FBX conversion. See docs/gap6-fbx.md."""
import math
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import bpy


def convert(source, target):
    source, target = Path(source).resolve(), Path(target).resolve()
    if source.suffix.lower() != '.fbx' or target.suffix.lower() != '.glb' or target.exists():
        raise ValueError('Expected an FBX input and a new GLB output path')
    if source.stat().st_size > 128 * 1024 * 1024:
        raise ValueError('FBX exceeds 128 MiB')
    with source.open('rb') as stream:
        if stream.read(23) != b'Kaydara FBX Binary  \0\x1a\0':
            raise ValueError('Expected binary FBX. ASCII FBX is unsupported')
        version = int.from_bytes(stream.read(4), 'little')
        if not 7100 <= version <= 7700:
            raise ValueError(f'Unsupported FBX version {version}')

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(source), anim_offset=0, use_image_search=False,
                             use_custom_props=False, use_anim=True)
    scene = bpy.context.scene
    rigs = [o for o in scene.objects if o.type == 'ARMATURE']
    if len(rigs) != 1 or not 1 <= len(rigs[0].data.bones) <= 512:
        raise ValueError('Expected one armature with 1–512 bones')
    rig = rigs[0]
    meshes = [o for o in scene.objects if o.type == 'MESH']
    if not any(m.find_armature() == rig and m.vertex_groups for m in meshes):
        raise ValueError('No skinned mesh. Bind the motion to a mesh before conversion')
    if any(m.data.shape_keys for m in meshes):
        raise ValueError('Shape keys are unsupported')
    action = rig.animation_data and rig.animation_data.action
    if not action or len(bpy.data.actions) != 1 or not any(
            curve.data_path.startswith('pose.bones[') for curve in action.fcurves):
        raise ValueError('Expected one skeletal action, without extra takes or object actions')
    first, last = action.frame_range
    fps = scene.render.fps / scene.render.fps_base
    if not (1 <= fps <= 240 and math.isclose(first, 0, abs_tol=1e-5)
            and 1 <= last <= 100000 and abs(last - round(last)) <= 1e-4
            and last / fps <= 3600 and (last + 1) * len(rig.data.bones) <= 750000):
        raise ValueError('Unsupported sample rate, frame range, or animation size')
    scene.frame_start, scene.frame_end = 0, round(last)
    scene.frame_set(0)
    with TemporaryDirectory(dir=target.parent) as folder:
        path = Path(folder) / 'motion.glb'
        result = bpy.ops.export_scene.gltf(
            filepath=str(path), export_format='GLB', export_materials='NONE',
            export_cameras=False, export_lights=False, export_animations=True,
            export_animation_mode='ACTIONS', export_force_sampling=True,
            export_frame_range=True, export_frame_step=1, export_skins=True)
        if 'FINISHED' not in result:
            raise RuntimeError('Blender GLB export failed')
        path.rename(target)
    print(f'{action.name}: {last / fps:g} seconds, {fps:g} fps -> {target}')


if __name__ == '__main__':
    convert(*sys.argv[sys.argv.index('--') + 1:])
