"""Offline package verification: blender -b --python-exit-code 1 -P tests/gap14-roblox-package-blender.py -- QA_DIRECTORY."""
import bpy,json,sys,zipfile,hashlib,math
from pathlib import Path
root=Path(sys.argv[sys.argv.index('--')+1])
results=[]
for path in sorted(root.glob('*.zip')):
 with zipfile.ZipFile(path) as z:
  assert z.testzip() is None
  names=z.namelist();assert len(names)==len(set(names))
  assert set(names)=={'Procedural.glb','Manifest.json','README.txt','PlaceImported.luau'}
  manifest=json.loads(z.read('Manifest.json'));assert 'not performed' in manifest['verification'];assert manifest['importUnit']=='Stud'
  glb=z.read('Procedural.glb');companion=path.with_suffix('.glb');assert glb==companion.read_bytes()
  assert b'rbxassetid' not in z.read('PlaceImported.luau')
 bpy.ops.wm.read_factory_settings(use_empty=True)
 bpy.ops.import_scene.gltf(filepath=str(companion))
 objects={o.name:o for o in bpy.context.scene.objects if o.type=='MESH'}
 assert set(objects)=={p['name'] for p in manifest['parts']},(list(objects),path)
 total=0;max_bounds_error=0
 for p in manifest['parts']:
  o=objects[p['name']];g=o.data;g.calc_loop_triangles()
  assert len(g.loop_triangles)==p['triangles']<=500
  assert len(g.vertices)==p['vertices']
  # Blender maps glTF Y-up to Z-up, so transform back to manifest basis.
  v=[o.matrix_world @ x.co for x in g.vertices]
  mapped=[(x[0],x[2],-x[1]) for x in v]
  for k in range(3):
   error=max(abs(min(x[k] for x in mapped)-p['bounds']['min'][k]),abs(max(x[k] for x in mapped)-p['bounds']['max'][k]))
   max_bounds_error=max(max_bounds_error,error)
  total+=p['triangles']
 assert max_bounds_error<1e-4,max_bounds_error
 results.append({'name':manifest['name'],'parts':len(objects),'triangles':total,'maxBoundsErrorStuds':max_bounds_error,'zipSha256':hashlib.sha256(path.read_bytes()).hexdigest(),'studioChecked':False})
assert len(results)==4
print('OFFLINE PACKAGE PASS',json.dumps(results))
(root/'blender-roblox-package-report.json').write_text(json.dumps(results,indent=2))
