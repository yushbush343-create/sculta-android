"""Outfit panel hair and cape must follow the clip in exported files.
Run with Python Playwright and Chromium after preparing Android assets. SCULTA_OUT=dir keeps the files for outfit-export-blender.py."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=s.serve_forever, daemon=True).start()
out = Path(os.environ['SCULTA_OUT']) if os.environ.get('SCULTA_OUT') else None
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = b.new_page(has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace', 'animate')
    page.tap('#base-studio summary'); page.tap('#base-create'); page.wait_for_selector('#base-preview', state='hidden')
    page.locator('.scene-item').last.tap()
    page.tap('#wardrobe summary'); page.select_option('#wear-fabric', 'cotton'); page.tap('[data-wear=fit]')
    assert 'Cape' in page.inner_text('#wear-status')
    # ASCII FBX takes unrigged figures only: hair and cape leave as still meshes beside the body.
    page.select_option('#export-format', 'fbx'); page.tap('#export-button')
    page.wait_for_function('()=>!!window.bytes||document.querySelector("#toast").className.includes("error")')
    data = page.evaluate('window.bytes')
    assert data, page.inner_text('#toast')
    text = base64.b64decode(data)
    assert b'Model::Cape' in text and b'Model::Hair cards' in text, page.inner_text('#export-report')
    assert 'omitted from static' not in page.inner_text('#export-report'), page.inner_text('#export-report')
    if os.environ.get('SCULTA_OUT'): (Path(os.environ['SCULTA_OUT']) / 'Outfit-ascii.fbx').write_bytes(text)
    page.tap('#rig-auto')
    for bone, axis, turn in [('chest', 'x', '35'), ('head', 'y', '40')]:
        page.select_option('#rig-bone', bone)
        if page.is_enabled('#animation-time'): page.fill('#animation-time', '0')
        page.tap('#rig-keyframe')
        page.fill('#animation-time', '1'); page.fill('#rig-rotate-' + axis, turn); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe')

    def export(fmt, name):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', fmt)
        if fmt != 'glb': page.select_option('#studio-clip', 'Timeline')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes||document.querySelector("#toast").className.includes("error")')
        data = page.evaluate('window.bytes')
        assert data, page.inner_text('#toast')
        if out: (out / name).write_bytes(base64.b64decode(data))
        return data

    # How far each part travels between the start and the end of the clip, read back with an independent load of the file.
    moved = """async data=>{
      const T=await import('./vendor/three/build/three.module.js');
      const {GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js');
      const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer,'');
      const mixer=new T.AnimationMixer(gltf.scene),result={};
      mixer.clipAction(gltf.animations[0]).setLoop(T.LoopOnce,1).play().clampWhenFinished=true;
      const at=time=>{
        mixer.setTime(time);gltf.scene.updateMatrixWorld(true);
        const all={};
        gltf.scene.traverse(m=>{
          if(!m.isMesh||!/Cape|Hair/.test(m.name)) return;
          m.skeleton?.update();
          all[m.name]={skinned:!!m.isSkinnedMesh,p:Array.from({length:m.geometry.attributes.position.count},(_,i)=>
            m.getVertexPosition(i,new T.Vector3()).applyMatrix4(m.matrixWorld))};
        });
        return all;
      };
      const a=at(0),z=at(1);
      for(const name in a) result[name]={skinned:a[name].skinned,far:Math.max(...a[name].p.map((v,i)=>v.distanceTo(z[name].p[i])))};
      return result;
    }"""
    for fmt, name in [('glb', 'Outfit.glb'), ('roblox', 'Outfit-roblox.glb'), ('glb', 'Outfit-again.glb')]:
        parts = page.evaluate(moved, export(fmt, name))
        print(fmt, parts)
        assert len(parts) == 2, parts
        for part in parts.values():
            # Plain GLB carries the baked cloth as morph targets; Roblox needs it skinned.
            assert part['skinned'] == (fmt == 'roblox') and part['far'] > .1, parts
    assert b'Kaydara FBX Binary' in base64.b64decode(export('binaryfbx', 'Outfit.fbx'))
    assert 'follow the skeleton' in page.inner_text('#export-report'), page.inner_text('#export-report')
    # The project keeps the fit settings only, never the export's skinned copies.
    page.evaluate('window.bytes=null'); page.select_option('#export-format', 'scultaproject'); page.tap('#export-button')
    page.wait_for_function('()=>!!window.bytes')
    saved = json.loads(base64.b64decode(page.evaluate('window.bytes')))
    scene = base64.b64decode(saved['sceneSnapshot']['data'])
    doc = json.loads(scene[20:20 + int.from_bytes(scene[12:16], 'little')])
    assert any('scultaWardrobe' in n.get('extras', {}) for n in doc['nodes'])
    assert not [n for n in doc['nodes'] if n.get('name') in ('Cape', 'Hair cards')]
    assert not errors, errors
    print('PASS')
