"""Run with blender -b --factory-startup --python-exit-code 1 -P tests/gap20-blender.py -- DIR"""
from pathlib import Path
import json
import sys
import bpy

folder = Path(sys.argv[-1])
rows = []
for suffix in ('glb', 'fbx'):
    for stage in ('baseline', 'before', 'after'):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        source = str(folder / f'{stage}-{suffix}.{suffix}')
        if suffix == 'glb':
            bpy.ops.import_scene.gltf(filepath=source)
        else:
            bpy.ops.import_scene.fbx(filepath=source)
        meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
        triangles = sum(len(p.vertices) - 2 for m in meshes for p in m.data.polygons)
        assert triangles == (672 if stage == 'baseline' else 674), (source, triangles)
        row = dict(source=Path(source).name, triangles=triangles, meshes=len(meshes))
        if stage != 'baseline':
            def vertices(name):
                obj = next(m for m in meshes if m.name == name)
                return [obj.matrix_world @ v.co for v in obj.data.vertices]
            lining = vertices('Lining')
            outer = vertices('Outer')
            assert len(lining)==len(outer)==3
            scale = max(v.length for v in lining)
            origin = min(lining, key=lambda v:v.length)
            normal = (lining[1]-lining[0]).cross(lining[2]-lining[0]).normalized()
            offsets = [(v-origin).dot(normal)/scale for v in outer]
            row.update(scale=scale, offsets=offsets)
            expected = -.04 if stage=='before' else .001
            assert max(abs(a-b) for a,b in zip(sorted(offsets),sorted([0,0,expected]))) < 1e-5, row
        rows.append(row)
        print(row)
(folder/'blender.json').write_text(json.dumps(dict(version=bpy.app.version_string, results=rows),indent=2))
