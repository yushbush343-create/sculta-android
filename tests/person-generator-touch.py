"""The person generator at phone size: presets, random people, preview, clothes, create, pose a finger, save, reopen, export. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, io, json, os, shutil, struct, threading, time
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright, expect

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp')); out.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

def glb(data):
    size = int.from_bytes(data[12:16], 'little')
    return json.loads(data[20:20 + size]), data[28 + size:]

def tangents(data):
    """Every normal-mapped part carries tangents, and they point a map's green up the picture, as glTF asks."""
    doc, blob = glb(data)
    def read(i):
        a = doc['accessors'][i]; view = doc['bufferViews'][a['bufferView']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]; kind = {5123: 'H', 5125: 'I', 5126: 'f'}[a['componentType']]
        start = view.get('byteOffset', 0) + a.get('byteOffset', 0); step = view.get('byteStride') or n * struct.calcsize(kind)
        return [struct.unpack_from(f'<{n}{kind}', blob, start + step * k) for k in range(a['count'])]
    checked = 0
    for mesh in doc['meshes']:
        for q in mesh['primitives']:
            if 'normalTexture' not in doc['materials'][q['material']]: continue
            at = q['attributes']; assert 'TANGENT' in at, ('no tangents', doc['materials'][q['material']].get('name'))
            pos, nor, uv, tan = (read(at[k]) for k in ('POSITION', 'NORMAL', 'TEXCOORD_0', 'TANGENT')); ids = [i for i, in read(q['indices'])]; good = total = 0
            for a, b, c in zip(ids[::3], ids[1::3], ids[2::3]):
                e1, e2 = ([pos[j][k] - pos[a][k] for k in range(3)] for j in (b, c)); (u1, v1), (u2, v2) = ((uv[j][0] - uv[a][0], uv[j][1] - uv[a][1]) for j in (b, c))
                det = u1 * v2 - u2 * v1
                if abs(det) < 1e-12: continue
                up = [-(e2[k] * u1 - e1[k] * u2) / det for k in range(3)]; (x, y, z), (tx, ty, tz, w) = nor[a], tan[a]
                side = w * sum(i * j for i, j in zip((y * tz - z * ty, z * tx - x * tz, x * ty - y * tx), up)); total += 1; good += side > 0
            assert total and good > .9 * total, ('green points down', doc['materials'][q['material']].get('name'), good, total); checked += 1
    assert checked >= 3, checked

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(90000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.saved=n;window.bytes=b}}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    value = lambda id: page.locator('#original-' + id).input_value()
    def export(kind):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', kind); page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes')
        return base64.b64decode(page.evaluate('window.bytes'))
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary')
    assert page.evaluate("document.querySelector('#original-character').scrollWidth<=document.querySelector('#original-character').clientWidth+1"), 'panel is wider than the phone'

    # Presets, random people, undo and redo.
    page.select_option('#original-preset', 'The drowned'); assert (value('dress'), value('top'), value('skin'), value('tired')) == ('shift-dress', '', 'frost', '100')
    page.tap('#original-random'); assert value('seed') == '2', value('seed')
    first = {k: value(k) for k in ('body', 'figure', 'hair', 'face-noseWidth', 'skin')}
    page.tap('#original-random'); assert {k: value(k) for k in first} != first
    page.tap('#original-undo'); assert {k: value(k) for k in first} == first
    page.tap('#original-undo'); assert value('dress') == 'shift-dress'
    page.tap('#original-redo'); assert {k: value(k) for k in first} == first

    # Preview follows the settings and turns.
    page.select_option('#original-preset', 'Survivor'); page.tap('#original-live > summary')
    expect(page.locator('#original-live-status')).to_have_text('Drag to turn.')
    view = page.locator('#original-live-view')
    def shot(name=None):
        data = view.screenshot(**({'path': str(out / name)} if name else {})); return Image.open(io.BytesIO(data)).convert('RGB')
    differs = lambda a, b: sum(ImageStat.Stat(__import__('PIL.ImageChops', fromlist=['x']).difference(a, b)).mean) / 3
    a = shot('person-preview.png'); assert max(ImageStat.Stat(a).stddev) > 12, 'preview is empty'
    page.tap('#original-live [data-look=face]'); b = shot('person-preview-face.png'); assert differs(a, b) > 3
    view.scroll_into_view_if_needed(); box = view.bounding_box(); page.mouse.move(box['x'] + 100, box['y'] + 100); page.mouse.down(); page.mouse.move(box['x'] + 260, box['y'] + 100, steps=4); page.mouse.up()
    c = shot(); assert differs(b, c) > 2
    page.tap('#original-hair-panel > summary'); page.fill('#original-hair-color', '#c03020'); page.wait_for_function("()=>document.querySelector('#original-live-status').textContent.startsWith('Making')"); expect(page.locator('#original-live-status')).to_have_text('Drag to turn.')
    page.tap('#original-live [data-look=face]'); assert differs(b, shot()) > 1, 'hair color did not reach the preview'
    page.tap('#original-live > summary')

    # Clothes: a dress replaces top and bottom, settings appear only for what is worn.
    page.tap('#original-clothes > summary'); page.select_option('#original-dress', 'overalls'); assert value('top') == value('bottom') == ''
    expect(page.locator('#original-top-damage')).to_be_hidden(); expect(page.locator('#original-dress-damage')).to_be_visible(); expect(page.locator('#original-dress-color')).to_be_hidden()
    page.select_option('#original-top', 'jacket'); page.select_option('#original-bottom', 'jeans'); assert value('dress') == ''
    page.locator('#original-bottom-damage').evaluate("e=>{e.value=40;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}")

    # Moving muscles are off until asked for.
    page.locator('#original-rig-preview > summary').tap(); assert value('muscles') == '0'
    page.locator('#original-muscles').evaluate("e=>{e.value=100;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}")
    start = time.time(); page.tap('#original-create'); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')"); made = time.time() - start
    names = page.evaluate("[...document.querySelectorAll('.scene-item')].map(e=>e.textContent)")
    for part in ('Body', 'Hair', 'Eyes', 'Teeth', 'Lashes', 'Field_jacket', 'Jeans', 'Worn_leather_trainers'): assert any(part in n for n in names), (part, names)
    info = page.evaluate("""()=>{const v=window.testView,m=[...v.riggedMeshes.keys()][0],s=v.riggedMeshes.get(m);let tris=0,maps=0;v.modelRoot.traverse(o=>{if(o.isMesh){tris+=o.geometry.index.count/3;maps+=!!o.material.map;}});
      return {rig:s.rig.bones.length,followers:s.followers.length,bones:m.skeleton.bones.length,tris,maps,clip:v.importedClips[0]?.duration};}""")
    assert (info['rig'], info['followers'], info['bones'], info['clip']) == (55, 47, 103, 2), info
    page.wait_for_timeout(400); page.locator('#viewport-canvas').screenshot(path=str(out / 'person-editor.png'))

    # The wave as the app plays it, for person-blender.py to compare with what Blender reads from the files.
    played = page.evaluate('''async()=>{const {Vector3}=await import('./vendor/three/build/three.module.js');const v=window.testView,out={};
      for(const t of [0,.5,1,1.5]){v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
        v.modelRoot.traverse(m=>{if(!m.isSkinnedMesh) return;m.skeleton.update();const p=m.geometry.attributes.position,used=[...new Set(m.geometry.index.array)],q=new Vector3(),step=Math.ceil(used.length/300);
          (out[m.name]??={})[t]=used.filter((_,i)=>i%step===0).map(i=>{q.fromBufferAttribute(p,i);m.applyBoneTransform(i,q);return q.applyMatrix4(m.matrixWorld).toArray().map(x=>+x.toFixed(6));});});}
      v.seekAnimation(0);return out;}''')
    (out / 'person-wave.json').write_text(json.dumps(played)); (out / 'person-wave.glb').write_bytes(export('glb')); (out / 'person-wave.fbx').write_bytes(export('binaryfbx'))

    # Pose an elbow by its bone: its half bone follows. Then a finger.
    pose = lambda id, r: page.evaluate("""([id,r])=>{const v=window.testView;v.setActiveRigBone(id);v.setActiveRigBoneRotation(r);const s=v.riggedMeshes.get(v.selectedObject);return s.followers.filter(f=>f.def.of===id).map(f=>[f.def.id,...f.bone.quaternion.toArray().map(x=>+x.toFixed(4))]);}""", [id, r])
    half = pose('elbow.L', [0, -90, 0]); assert half[0] == ['elbowHalf.L', 0, -0.3827, 0, 0.9239] and [h[0] for h in half[1:]] == ['biceps.L', 'triceps.L', 'forearm.L'], half
    slid = page.evaluate("()=>{const v=window.testView,s=v.riggedMeshes.get(v.selectedObject);return Object.fromEntries(s.followers.filter(f=>['biceps.L','triceps.L'].includes(f.def.id)).map(f=>[f.def.id,f.bone.position.toArray().reduce((n,x,i)=>n+(x-f.def.rest[i])*f.def.dir[i],0)]));}")
    assert slid['biceps.L'] > .008 and -.02 < slid['triceps.L'] < -.001, slid
    pose('index1.R', [0, 0, 40]); page.evaluate("()=>window.testView.setRigBoneKeyframe(0)")
    project = export('scultaproject'); (out / 'person.scultaproject').write_bytes(project)
    # A second save encodes no picture again; on a phone that would stall every autosave.
    page.evaluate("()=>{const p=HTMLCanvasElement.prototype,o=p.toBlob;window.encoded=0;p.toBlob=function(...a){window.encoded++;return o.apply(this,a);};}")
    export('scultaproject'); assert page.evaluate('window.encoded') == 0, page.evaluate('window.encoded')
    def pictures(data):
        doc, body = glb(data); views = [doc['bufferViews'][i['bufferView']] for i in doc['images']]
        return sorted(hash(body[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']]) for v in views)
    drawn = pictures(export('glb'))

    # Reopen: same bones, followers, materials and recipe.
    page.evaluate("b=>window.onNativeImport('Person.scultaproject','',b)", base64.b64encode(project).decode())
    page.wait_for_timeout(4000)
    again = page.evaluate("""()=>{const v=window.testView,m=[...v.riggedMeshes.keys()][0],s=v.riggedMeshes.get(m);let maps=0;v.modelRoot.traverse(o=>{if(o.isMesh) maps+=!!o.material.map;});
      return {rig:s.rig.bones.length,followers:s.followers.length,maps,skin:m.userData.scultaRecipe?.spec.skinTone,keys:[...s.tracks.keys()],covered:m.userData.scultaCovered?.length>0};}""")
    assert again['rig'] == 55 and again['followers'] == 47 and again['maps'] == info['maps'] and again['skin'] == 'medium' and again['covered'], again

    data = export('glb'); (out / 'person.glb').write_bytes(data); doc, _ = glb(data); tangents(data)
    assert pictures(data) == drawn, 'Reopening changed the stored pictures'
    assert len(doc['skins'][0]['joints']) == 103 and len(doc['images']) >= 8, (len(doc['skins'][0]['joints']), len(doc.get('images', [])))
    moving = {doc['nodes'][c['target']['node']]['name'] for a in doc['animations'] for c in a['channels']}
    slides = {doc['nodes'][c['target']['node']]['name'].replace('.', '').replace('_', '') for a in doc['animations'] for c in a['channels'] if c['target']['path'] == 'translation'}
    assert {'bicepsL', 'deltoidL'} <= slides, slides
    assert {'elbowHalf.L', 'clavicleLift.L'} <= {n.replace('_', '.') for n in moving} or {'elbowHalfL', 'clavicleLiftL'} <= moving, moving
    fbx = export('binaryfbx'); (out / 'person.fbx').write_bytes(fbx); assert fbx[:18] == b'Kaydara FBX Binary'
    assert not errors, errors
    print(f"PASS person generator: {info['tris']:.0f} triangles, {info['maps']} mapped parts, created in {made:.1f} s, project {len(project)/1e6:.1f} MB, GLB {len(data)/1e6:.1f} MB, FBX {len(fbx)/1e6:.1f} MB")
    browser.close()
