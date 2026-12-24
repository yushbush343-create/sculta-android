"""Verify numeric camera/light/animation round-trip from fbx-camera-light.test.mjs fixture."""
import bpy, json, math, sys
from mathutils import Vector
from pathlib import Path

path=Path(sys.argv[-1])
expected=json.loads((path.parent/'expected.json').read_text())
scale=1 if path.stem=='Y' else .5
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=str(path),use_image_search=False,anim_offset=0)
s=bpy.context.scene
assert len([o for o in s.objects if o.type=='CAMERA'])==2
assert len([o for o in s.objects if o.type=='LIGHT'])==3
assert 'Hidden' not in s.objects and s.objects['Ambient'].type=='EMPTY'
assert s.objects['CameraChild'].type=='EMPTY'
# Three.js Y-up -> Blender Z-up, independently derived axes.
convert=lambda values: Vector((values[0],-values[2],values[1]))
worst_pos=worst_orientation=0
for i,t in enumerate([0,.5,1]):
    s.frame_set(round(s.render.fps*t));bpy.context.view_layer.update()
    for name,entry in expected['samples'][i].items():
        obj=s.objects[name]
        error=(obj.matrix_world.translation-convert(entry['pos'])*scale).length
        worst_pos=max(error,worst_pos)
        for key,direction in [('direction',(0,0,-1)),('up',(0,1,0))]:
            if key in entry:
                actual=(obj.matrix_world.to_3x3()@Vector(direction)).normalized()
                error=(actual-convert(entry[key]).normalized()).length
                worst_orientation=max(error,worst_orientation)
assert worst_pos<1e-5 and worst_orientation<1e-5,(worst_pos,worst_orientation)
close=lambda actual,want: abs(actual-want)<1e-5
c=s.objects['Perspective'].data
assert c.type=='PERSP' and close(c.sensor_width/c.sensor_height,expected['aspect'])
assert close(math.degrees(2*math.atan(c.sensor_height/(2*c.lens))),expected['verticalFov'])
assert close(c.clip_start,.1*scale) and close(c.clip_end,40*scale)
c=s.objects['Ortho'].data
assert c.type=='ORTHO' and close(c.ortho_scale,6.4*scale)
assert close(c.clip_start,.2*scale) and close(c.clip_end,30*scale)
for name,kind,energy,color,shadow in [('Point','POINT',.65,(.4,.5,.7),True),('Spot','SPOT',2,(.6,.8,.9),False),('Sun','SUN',1.2,(1,1,1),False)]:
    light=s.objects[name].data
    assert light.type==kind and close(light.energy,energy) and light.use_shadow==shadow
    assert all(close(a,b) for a,b in zip(light.color,color))
spot=s.objects['Spot'].data
assert close(spot.spot_size,.8) and close(spot.spot_blend,.35)
print(f'PASS {path.stem}: two camera projections, three punctual light types; max position {worst_pos:.3g}m, direction/up {worst_orientation:.3g}; focal/clip/cone/color/intensity preserved as numeric data')
