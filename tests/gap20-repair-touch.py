"""G20.02 and G20.03 by touch and MCP at 390 x 844. An optional folder gets pictures."""
import base64, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if folder: folder.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(60000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        r = page.evaluate('window.result'); assert r['ok'] == ok, (name, r)
        return r.get('result') if ok else r['error']
    mode = lambda m: page.evaluate("m=>{const s=document.querySelector('#mcp-access');s.value=m;s.dispatchEvent(new Event('change',{bubbles:true}))}", m)
    page.locator('#preflight > summary').tap(); page.locator('#quality > summary').tap()
    page.evaluate("()=>document.querySelectorAll('#quality details').forEach(d=>d.open=true)")
    def press(name):
        page.locator('#q-' + name).tap(); page.locator('#q-' + name + ':enabled').wait_for(state='attached')
        return page.locator('#q-output').inner_text()
    def picture(name):
        if folder: page.locator('#viewport canvas, canvas').first.scroll_into_view_if_needed(); page.wait_for_timeout(300); page.screenshot(path=str(folder / name))
    # Break the first mesh: turn every fifth face, repeat one, collapse one.
    page.evaluate("""()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id);const g=v.selectedObject.geometry,x=[...g.index.array];
      for(let i=0;i<x.length;i+=15)[x[i+1],x[i+2]]=[x[i+2],x[i+1]];x.push(...x.slice(3,6),x[0],x[0],x[1]);g.setIndex(x);g.clearGroups();window.broken=x}""")
    same = lambda: page.evaluate("()=>{const x=[...__gap14.view().selectedObject.geometry.index.array];return x.length===broken.length&&x.every((n,i)=>n===broken[i])}")
    r = json.loads(press('mend')); print(r['done'], r['kept'], r['needsYou'])
    assert r['done']['duplicatesRemoved'] == 1 and r['done']['collapsedRemoved'] == 1 and r['done']['facesFlipped'] > 0
    assert r['after']['windingEdges'] == 0 and r['after']['openEdges'] <= r['before']['openEdges']
    assert same() and page.locator('#q-images img').count() == 2
    if folder:
        page.locator('#q-images').scroll_into_view_if_needed(); page.screenshot(path=str(folder / 'repair-preview.png'))
    press('cancel'); assert same() and page.locator('#q-actions').is_hidden()
    press('mend'); press('apply'); assert not same()
    page.evaluate("()=>{window.fixed=[...__gap14.view().selectedObject.geometry.index.array]}")
    mode('always'); call('undo'); assert same(); call('redo'); assert not same()
    assert page.evaluate("()=>[...__gap14.view().selectedObject.geometry.index.array].join()===fixed.join()")
    call('undo'); mode('read'); assert call('ai_inspect_repair_plan')['done']['facesFlipped'] > 0 and same()
    call('ai_inspect_repair_apply', ok=False); assert same()
    mode('always')
    page.evaluate('()=>__gap14.view().selectedObject.geometry.attributes.position.needsUpdate=true')
    assert 'stale' in str(call('ai_inspect_repair_apply', ok=False)).lower() and same()
    assert call('ai_inspect_repair_plan')['changed']
    mode('always'); done = call('ai_inspect_repair_apply'); assert done['applied'] and not same()
    assert call('ai_inspect_repair_apply')['applied'] is False
    # Save, reopen, still clean.
    page.evaluate('''async()=>{const {bytesToBase64}=await import('./js/core.mjs');const b=await __gap14.context.export('scultaproject');
      window.onNativeImport('repair.scultaproject','',bytesToBase64(b instanceof Uint8Array?b:new Uint8Array(b)))}''')
    page.wait_for_timeout(2500); page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}")
    again = call('ai_inspect_repair_plan'); print('reopened', again['changed'], again['after']); assert not again['changed'] and again['after']['windingEdges'] == 0
    page.locator('#q-uv-mode').select_option('mirrored')
    page.evaluate("""async()=>{const {Float32BufferAttribute}=await import('./vendor/three/build/three.module.js');const g=__gap14.view().selectedObject.geometry;g.setAttribute('uv2',new Float32BufferAttribute(new Float32Array(g.attributes.position.count*2),2))}""")
    page.locator('#q-channel').select_option('2')
    raw = press('uv')
    assert raw.startswith('{'), raw
    uv = json.loads(raw)
    assert uv['channel'] == 2 and uv['mode'] == 'mirrored' and uv['flatUV']['count'] == 672
    page.locator('#q-channel').select_option('3')
    assert 'Missing UV3' in press('uv')
    # Edge flow and bending on a real rigged character.
    call('ai_create_character', {'type': 'human', 'replace': True})
    page.evaluate("()=>{const v=__gap14.view();let m;v.modelRoot.traverse(o=>{if(o.isSkinnedMesh&&(!m||o.geometry.attributes.position.count>m.geometry.attributes.position.count))m=o});v.selectObject(m.id)}")
    print(page.evaluate("()=>__gap14.view().selectedObject.skeleton.bones.map(b=>b.name).join()"))
    t = json.loads(press('flow')); print('quads', round(t['quadShare'], 2), 'poles', t['poles']['count'], [(j['joint'], j['loops']) for j in t['joints']][:20])
    segments = sum(j['transition'] for j in t['joints'])
    print('weight segments', segments)
    assert t['basis'] == 'triangles' and segments > 0 and all(j['loops'] == 0 for j in t['joints'])
    assert page.evaluate('()=>__gap14.view().scene.children.find(o=>o.isLineSegments && o.renderOrder===9998).geometry.attributes.position.count') == 2 * segments
    picture('edge-flow.png')
    pose = lambda: page.evaluate("()=>JSON.stringify(__gap14.view().selectedObject.skeleton.bones.map(b=>b.quaternion.toArray()))")
    was = pose()
    page.locator('#q-bend-pose').select_option('Elbow bend'); b = json.loads(press('bend')); print({k: b[k] for k in b if k != 'bones'}); picture('bend.png')
    assert pose() == was and b['edges'] > 100
    lines = lambda: page.evaluate("()=>{let n=0;__gap14.view().scene.children.forEach(o=>{if(o.isLineSegments&&o.renderOrder===9998)n++});return n}")
    assert lines() == 1; press('clear'); assert lines() == 0
    m = call('ai_inspect_topology', {'pose': 'Squat'}); assert m['bend']['pose'] == 'Squat' and 'lines' not in m['bend'] and len(json.dumps(m)) < 60000
    assert page.locator('#q-mend').bounding_box()['height'] >= 44
    assert len(b['collapseSamples']) == min(16, b['collapsedFaces'])
    assert all(x['areaRatio'] < .2 and len(x['vertices']) == 3 for x in b['collapseSamples'])
    # Seed a crossed influence on the generated human, retaining its live skeleton.
    i, left, right = page.evaluate("""()=>{
      const m=__gap14.view().selectedObject, a=m.geometry.attributes,
        bone=name=>m.skeleton.bones.findIndex(b=>b.name===name),
        left=bone('elbowL'), right=bone('elbowR');
      let i=0;
      while(i<a.position.count && a.skinIndex.getX(i)!==left) i++;
      if(i===a.position.count || right<0) throw Error('elbow missing');
      a.skinIndex.setXYZW(i,left,right,0,0);
      a.skinWeight.setXYZW(i,.25,.75,0,0);
      a.skinIndex.needsUpdate=a.skinWeight.needsUpdate=true;
      return [i,left,right];
    }""")
    page.locator('#q-ids').fill(str(i))
    page.locator('#q-side').select_option('left')
    def row():
        return page.evaluate("""i=>{
          const m=__gap14.view().selectedObject, a=m.geometry.attributes;
          return [0,1].map(k=>[m.skeleton.bones[a.skinIndex.getComponent(i,k)].name,a.skinWeight.getComponent(i,k)]);
        }""",i)
    before = row()
    preview = json.loads(press('weight'))
    assert preview['examples'][0]['wrong'] == [1] and row() == before
    press('apply')
    fixed = row()
    assert fixed == [['elbowL',1],['elbowR',0]], fixed
    call('undo'); assert row() == before
    call('redo'); assert row() == fixed
    print('generated elbow repair', i, before, fixed)
    page.evaluate("""async()=>{const {bytesToBase64}=await import('./js/core.mjs');const b=await __gap14.context.export('scultaproject');
      window.oldRoot=__gap14.view().modelRoot;
      window.onNativeImport('elbow.scultaproject','',bytesToBase64(b instanceof Uint8Array?b:new Uint8Array(b)))}""")
    page.wait_for_function('()=>__gap14.view().modelRoot && __gap14.view().modelRoot!==oldRoot')
    page.evaluate("()=>{const v=__gap14.view();let m;v.modelRoot.traverse(o=>{if(o.isSkinnedMesh&&(!m||o.geometry.attributes.position.count>m.geometry.attributes.position.count))m=o});v.selectObject(m.id)}")
    assert row() == fixed, row()
    assert call('ai_inspect_topology', {'pose': 'Elbow bend'})['bend']['edges'] == b['edges']
    assert not errors, errors
    browser.close()
server.shutdown(); print('gap20 repair and edge flow: PASS')
