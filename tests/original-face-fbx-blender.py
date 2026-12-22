"""Validate the exact binary FBX exported by original-face-touch.py."""
import bpy
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=sys.argv[sys.argv.index('--') + 1], use_image_search=False, anim_offset=0)
scene = bpy.context.scene
parts = {
    'Sclera': ('Blink L', 1),
    'Iris': ('Blink L', 1),
    'Cornea': ('Blink L', 1),
    'Mouth': ('AA', .6),
}
if 'Lashes' in bpy.data.objects:  # the sculpted base
    parts = {'Lashes': ('Blink L', 1), 'Teeth': ('AA', .6)}
for name, (shape, maximum) in parts.items():
    keys = bpy.data.objects[name].data.shape_keys
    assert keys.animation_data.action and 'Expression' in keys.animation_data.action.name
    target = keys.key_blocks[shape]
    assert any((p.co - b.co).length > .0001 for p, b in zip(target.data, keys.key_blocks['Basis'].data)), name
    for frame in (0, 7, 15):
        scene.frame_set(frame)
        assert abs(target.value - maximum * frame / 15) < .002, (name, frame, target.value)
skinned = next(o for o in scene.objects if o.type == 'MESH' and o.vertex_groups and o.data.shape_keys)
assert len(skinned.vertex_groups) == 17
assert 'Blink L' in skinned.data.shape_keys.key_blocks
if 'Lips' not in bpy.data.objects:
    assert skinned.data.color_attributes
shape_keys = skinned.data.shape_keys
def use_take(take):
    # With bend correctives the body's shapes are animated by more than one
    # take, and Blender activates only one; select the take under test.
    action = bpy.data.actions.get(shape_keys.name + '|' + take)
    if action is None:
        return False
    shape_keys.animation_data.action = action
    if hasattr(shape_keys.animation_data, 'action_slot') and action.slots:
        shape_keys.animation_data.action_slot = action.slots[0]
    return True
use_take('Expression')
for frame in (0,7,15):
    scene.frame_set(frame)
    assert abs(skinned.data.shape_keys.key_blocks['AA'].value-.6*frame/15)<.002
corrective = [k.name for k in shape_keys.key_blocks if k.name.startswith(('Joint_volume_', 'Joint_bend_'))]
if corrective:
    assert use_take('wave'), 'the motion take animates the bend correctives'
    peak = {}
    for frame in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(frame)
        for joint in ('elbow.L', 'knee.L'):
            value = max(shape_keys.key_blocks[n].value for n in corrective if n.split('_')[2] == joint)
            peak[joint] = max(peak.get(joint, 0), value)
    # The wave swings the left forearm 0.5 radian about local z: Phase 3
    # bend shapes reach 28.6 / 60 = 0.477 (older radial shapes 0.318).
    assert peak['elbow.L'] > .05 and peak['knee.L'] == 0, peak
    print('PASS: the wave take drives the elbow bend correctives', round(peak['elbow.L'], 3))
assert any(o.type == 'ARMATURE' and len(o.data.bones) == 18 for o in scene.objects)
print('PASS: original face blend shapes and sampled expression weights on an 18-bone skin and its detail meshes')

if '--check-lids' in sys.argv:
    import bmesh
    # Discover the two openings from connectivity, independent of JS metadata.
    mesh = skinned.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    basis = mesh.shape_keys.key_blocks['Basis'].data
    boundary = {v for v in bm.verts if v.is_boundary}
    rims = []
    while boundary:
        component = {boundary.pop()}
        pending = list(component)
        while pending:
            v = pending.pop()
            for edge in v.link_edges:
                other = edge.other_vert(v)
                if edge.is_boundary and other in boundary:
                    component.add(other)
                    pending.append(other)
                    boundary.remove(other)
        if len(component) == 22:
            rims.append(component)
    assert len(rims) == 2
    sizes = []
    for rim in rims:
        key = 'Blink L' if sum(basis[v.index].co.x for v in rim) < 0 else 'Blink R'
        closed = mesh.shape_keys.key_blocks[key].data
        assert max(closed[v.index].co.y for v in rim) - min(closed[v.index].co.y for v in rim) < 1e-6
        for _ in range(3):
            patch = {f for v in rim for f in v.link_faces}
            rim.update(v for f in patch for v in f.verts)
        # Relaxed diagonals vary the three-ring size (127-132); every face in it
        # must still face outward, open and closed.
        assert 120 <= len(patch) <= 140, len(patch)
        sizes.append(len(patch))
        for shape in (basis, closed):
            for f in patch:
                a, b, c = [shape[v.index].co for v in f.verts]
                assert (b - a).cross(c - a).z > 0, (key, f.index)
    bm.free()
    print(f'PASS both FBX eyelids close with {sizes} outward triangles per side')
