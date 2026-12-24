"""G6.18: timing and world motion of Sculta's binary FBX, read back by Blender.

Run with a Python that has bpy: `python3 tests/gap6-studio-interchange-blender.py`. It needs `node` on PATH.
A 60 bone, 60 s take, and 24 fps keys (off the FBX 30 fps frames) with stepped bone and shape tracks.
Limits fixed before the first run: joints 1e-4 units and 0.05 degrees, shape weights 1e-4.
"""
import json
import math
from pathlib import Path
import subprocess
from tempfile import mkdtemp

import bpy
from mathutils import Matrix, Quaternion

root = Path(__file__).resolve().parents[1]
out = Path(mkdtemp(prefix='studio-interchange-'))

WRITE = r'''
import {writeFileSync} from 'node:fs';
const js = process.argv[2] + '/app/src/main/assets/', out = process.argv[3];
const T = await import(js + 'vendor/three/build/three.module.js');
const {binaryFbx} = await import(js + 'js/binary-fbx.mjs');
const {motionToObject} = await import(js + 'js/motion-export.mjs');
const {createRig} = await import(js + 'js/rigging-core.mjs');
const {poseSampler, worldOf} = await import(js + 'js/motion-core.mjs');

function write(name, count, seconds, fps, at, step) {
  const rig = createRig(Array.from({length: count}, (_, i) => ({id: 'b' + i, name: 'b' + i, parentId: i ? 'b' + ((i - 1) >> 1) : null,
    restTransform: {position: i ? [i % 2 ? .08 : -.08, .12, 0] : [0, 1, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1]}})));
  const tracks = rig.bones.map((b, i) => ({objectId: b.id, step, keyframes: Array.from({length: Math.round(seconds * fps) + 1}, (_, f) => {
    const t = f / fps, a = Math.sin(t * 1.7 + i) * .6, c = Math.cos(t * .9 + i * .3) * .4;
    const q = [Math.sin(a / 2) * .8, Math.sin(c / 2) * .5, Math.sin(a * c / 2), Math.cos(a / 2)], l = Math.hypot(...q);
    return {time: t, transform: {position: i ? b.restTransform.position : [Math.sin(t) * 2, 1, t * .1], quaternion: q.map(v => v / l), scale: [1, 1, 1]}};
  })}));
  const motion = {rig, tracks, duration: seconds, fps}, {object, clip} = motionToObject(motion, name);
  if (step) for (const track of clip.tracks) track.setInterpolation(T.InterpolateDiscrete);
  const geometry = new T.BoxGeometry(), open = geometry.attributes.position.clone();
  for (let i = 0; i < open.count; i++) open.setY(i, open.getY(i) + .25);
  open.name = 'Open';
  geometry.morphAttributes.position = [open.clone()];
  geometry.morphAttributes.position[0].name = 'Open';
  geometry.morphTargetsRelative = false;
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial());
  mesh.name = 'Face';
  object.add(mesh);
  const times = tracks[0].keyframes.map(k => k.time), values = times.map((_, i) => i % 3 / 2);
  const shape = new T.NumberKeyframeTrack(mesh.uuid + '.morphTargetInfluences', times, values, step ? T.InterpolateDiscrete : T.InterpolateLinear);
  writeFileSync(`${out}/${name}.fbx`, binaryFbx(object, [new T.AnimationClip(name, seconds, [...clip.tracks, shape])]));
  const sample = poseSampler(motion), weight = shape.createInterpolant();
  writeFileSync(`${out}/${name}.json`, JSON.stringify({duration: seconds, samples: at.map(time => {
    const world = worldOf(rig, sample(time));
    return {time, weight: weight.evaluate(Math.fround(time))[0],
      joints: rig.bones.map(b => [b.id, world.positions.get(b.id), world.rotations.get(b.id)])};
  })}));
}
const grid = (n, f) => Array.from({length: n}, (_, i) => f(i));
write('long', 60, 60, 30, [0, 1 / 30, 29.5, 33 + 1 / 3, 59, 60], false);
write('off-grid', 5, 2, 24, grid(49, i => i / 24), false);
// Stepped: sample inside each step, where a linear reading would differ.
write('stepped', 5, 2, 24, grid(48, i => (i + .5) / 24), true);
'''
(out / 'write.mjs').write_text(WRITE)
subprocess.run(['node', str(out / 'write.mjs'), str(root), str(out)], check=True)

# Blender is Z up; glTF and Sculta are Y up.
up = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))

for name in ('long', 'off-grid', 'stepped'):
    expected = json.loads((out / f'{name}.json').read_text())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.fbx_import(filepath=str(out / f'{name}.fbx'), anim_offset=0)
    scene = bpy.context.scene
    rate = scene.render.fps / scene.render.fps_base
    rig = next(o for o in scene.objects if o.type == 'ARMATURE')
    face = next(o for o in scene.objects if o.type == 'MESH' and o.data.shape_keys)
    end = max(a.frame_range[1] for a in bpy.data.actions) / rate
    assert abs(end - expected['duration']) <= 1e-5, (name, 'duration', end)
    worst = [0, 0, 0]
    first = {}
    for sample in expected['samples']:
        frame = sample['time'] * rate
        whole = math.floor(frame + 1e-4)
        scene.frame_set(whole, subframe=max(0.0, frame - whole))
        bpy.context.view_layer.update()
        for bone, position, rotation in sample['joints']:
            matrix = rig.matrix_world @ rig.pose.bones[bone].matrix
            here = up @ matrix.translation
            worst[0] = max(worst[0], math.dist(here, position))
            turned = up @ matrix.to_3x3().normalized() @ up.inverted()
            want = Quaternion((rotation[3], *rotation[:3])).to_matrix()
            # Bone axes differ between programs, so compare the turn since the first sample.
            if bone not in first:
                first[bone] = (turned.inverted(), want.inverted())
            a = (turned @ first[bone][0]).to_quaternion()
            b = (want @ first[bone][1]).to_quaternion()
            # The chord, because an acos of a dot near 1 rounds small angles away.
            chord = min(math.dist(a, b), math.dist(a, -b))
            worst[1] = max(worst[1], math.degrees(4 * math.asin(min(1, chord / 2))))
        worst[2] = max(worst[2], abs(face.data.shape_keys.key_blocks[1].value - sample['weight']))
    print(f'{name}: joints {worst[0]:.2e} units, {worst[1]:.2e} degrees, shape {worst[2]:.2e}, duration {end}')
    assert worst[0] <= 1e-4 and worst[1] <= 0.05 and worst[2] <= 1e-4, (name, worst)
print('Blender interchange PASS')
