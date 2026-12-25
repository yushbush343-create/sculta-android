"""G6.29 without Studio: the file the Studio export writes, and MCP validation, decline and rollback."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import struct
from shutil import which
from threading import Thread
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'

# A skinned two-bone post with two clips, written by the vendored exporter.
FIXTURE = """async()=>{
  const T=await import('/vendor/three/build/three.module.js');
  const {GLTFExporter}=await import('/vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const geometry=new T.CylinderGeometry(.2,.2,2,8,4);geometry.translate(0,1,0);
  const p=geometry.attributes.position,index=[],weight=[];
  for(let i=0;i<p.count;i++){const t=Math.min(1,Math.max(0,p.getY(i)-.5));index.push(0,1,0,0);weight.push(1-t,t,0,0);}
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(index,4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weight,4));
  const base=new T.Bone(),hinge=new T.Bone();base.name='Base';hinge.name='Hinge';hinge.position.y=1;base.add(hinge);
  const mesh=new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());mesh.name='Post';
  mesh.add(base);mesh.bind(new T.Skeleton([base,hinge]));
  const scene=new T.Scene();scene.add(mesh);
  const turn=a=>new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),a).toArray();
  const clip=(name,a)=>new T.AnimationClip(name,-1,[new T.QuaternionKeyframeTrack('Hinge.quaternion',[0,.5,1],[...turn(0),...turn(a),...turn(0)])]);
  const bytes=new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true,animations:[clip('Wiggle',.6),clip('Bow',-.9)]}));
  return btoa(String.fromCharCode(...bytes));
}"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def glb(data):
    assert data[:4] == b'glTF'
    size = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + size]), data[20 + size + 8:]


def floats(doc, binary, index):
    accessor = doc['accessors'][index]
    view = doc['bufferViews'][accessor['bufferView']]
    width = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[accessor['type']]
    assert accessor['componentType'] == 5126
    start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    stride = view.get('byteStride', 4 * width)
    return [list(struct.unpack_from('<%df' % width, binary, start + i * stride)) for i in range(accessor['count'])]


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(120000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.evaluate("b=>window.onNativeImport('post.glb','',b)", page.evaluate(FIXTURE))
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('Wiggle')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.saved={n,m,b}}}")

        def export(kind, clip):
            page.select_option('#export-format', kind)
            page.select_option('#studio-clip', clip)
            page.evaluate('window.saved=null')
            page.tap('#export-button')
            page.wait_for_function('()=>!!window.saved')
            return base64.b64decode(page.evaluate('window.saved.b'))

        # One animation per file, the chosen one, on the same joint names, with the authored values.
        for clip, angle in (('Wiggle', .6), ('Bow', -.9)):
            doc, binary = glb(export('roblox', clip))
            assert [a['name'] for a in doc['animations']] == [clip], doc['animations']
            joints = [doc['nodes'][i]['name'] for i in doc['skins'][0]['joints']]
            assert joints == ['Base', 'Hinge'], joints
            for mesh in doc['meshes']:
                for primitive in mesh['primitives']:
                    attributes = primitive['attributes']
                    assert 'JOINTS_0' in attributes and 'JOINTS_1' not in attributes, attributes
                    count = doc['accessors'][primitive['indices']]['count']
                    assert count // 3 <= 20000
            animation = doc['animations'][0]
            (channel,) = animation['channels']
            assert doc['nodes'][channel['target']['node']]['name'] == 'Hinge' and channel['target']['path'] == 'rotation'
            sampler = animation['samplers'][channel['sampler']]
            times = [t[0] for t in floats(doc, binary, sampler['input'])]
            values = floats(doc, binary, sampler['output'])
            assert times == [0, .5, 1], times
            import math
            want = [0, 0, math.sin(angle / 2), math.cos(angle / 2)]
            assert max(abs(a - b) for a, b in zip(values[1], want)) < 1e-6, (values[1], want)

        fbx = export('binaryfbx', 'Bow')
        assert fbx.startswith(b'Kaydara FBX Binary') and b'Bow' in fbx and b'Wiggle' not in fbx

        # "All clips" falls back to the clip on screen, so a Studio file still holds one animation.
        doc, _ = glb(export('roblox', ''))
        assert [a['name'] for a in doc['animations']] == ['Wiggle'], doc['animations']

        # MCP: bad arguments, a declined edit, an approved edit and its rollback.
        page.evaluate("""()=>{window.replies={};
            window.NativeBridge.completeMcpRequest=(id,json)=>{window.replies[id]=JSON.parse(json)};
            const mode=document.querySelector('#mcp-access');mode.value='review';mode.dispatchEvent(new Event('change'))}""")
        count = [0]

        def call(name, args, answer=None):
            count[0] += 1
            ident = str(count[0])
            page.evaluate('([n,a,i])=>{window.__scultaMcpDispatch(n,a,i)}', [name, args, ident])
            if answer:
                page.wait_for_selector('#mcp-review[open]')
                page.locator(answer).click()
            page.wait_for_function('i=>!!window.replies[i]', arg=ident)
            return page.evaluate('i=>window.replies[i]', ident)

        def sequence():
            return call('sculta_cinematic_inspect', {})['result']['sequence']

        key = {'time': 0, 'position': [0, 1, 4], 'target': [0, 1, 0], 'focal': 35, 'focus': None, 'ease': 'inout'}
        good = {'version': 1, 'duration': 2, 'fps': 24, 'path': 'smooth', 'audio': None,
                'cameras': [{'id': 'cam1', 'keys': [key]}], 'shots': [{'camera': 'cam1', 'start': 0}]}
        for args in ({}, {'sequence': 7}, {'sequence': 'null', 'extra': 1}):
            assert not call('sculta_cinematic_set', args)['ok'], args
        for bad in ('{nope', json.dumps({**good, 'duration': 0})):
            assert not call('sculta_cinematic_set', {'sequence': bad}, '#mcp-approve')['ok'], bad
        assert not call('sculta_cinematic_bake', {'fps': 25})['ok']
        assert not call('sculta_roblox_animation_preflight', {'kind': 'car'})['ok']
        assert sequence() is None
        assert not call('sculta_cinematic_set', {'sequence': json.dumps(good)}, '#mcp-reject')['ok']
        assert sequence() is None
        assert call('sculta_cinematic_set', {'sequence': json.dumps(good)}, '#mcp-approve')['ok']
        assert call('sculta_cinematic_set', {'sequence': json.dumps({**good, 'duration': 3})}, '#mcp-approve')['ok']
        assert sequence()['duration'] == 3
        assert call('sculta_rollback', {}, '#mcp-approve')['ok']
        assert sequence()['duration'] == 2
        report = call('sculta_roblox_animation_preflight', {'clip': 'Wiggle'})['result']
        assert report['errors'] == [] and any('unverified' in w for w in report['warnings']), report
        assert not errors, errors
        browser.close()
    server.shutdown()
print('Studio export and MCP approval test passed.')
