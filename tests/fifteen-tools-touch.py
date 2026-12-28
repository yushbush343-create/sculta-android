"""Six scene shapes, three modifiers and six quick motions by touch and MCP. Run with Python Playwright and Chromium after preparing Android assets. An optional folder gets pictures."""
import base64, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    def shot(name):
        data = call('render')['data']
        if folder: (folder / name).write_bytes(base64.b64decode(data))
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    count = lambda: len([x for x in call('ai_scene_query')['items'] if x['type'] == 'Mesh'])
    pose = lambda: page.evaluate("()=>{const o=window.__part();return [...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray()]}")
    near = lambda a, b: max(abs(x - y) for x, y in zip(a, b)) < 1e-6
    n = count()
    for kind in ('terrain', 'rope', 'chain', 'fence', 'bricks', 'grass'):
        r = call('add_shape', {'kind': kind, 'seed': 5, 'color': {'grass': '#5aa04a', 'terrain': '#7f9a6a', 'bricks': '#b5593f'}.get(kind, '#c9a56b')}); print(kind, r['triangles'])
        assert count() == n + 1; shot(kind + '.png'); call('undo'); assert count() == n
    # Modifiers by touch
    page.evaluate("()=>{const b=document.querySelector('#add-ripple-modifier');for(let e=b;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true}")
    for name in ('ripple', 'melt', 'explode'):
        call('add_shape', {'kind': 'gem'}); b = page.locator(f'#add-{name}-modifier'); b.scroll_into_view_if_needed(); box = b.bounding_box(); assert box['height'] >= 44, box
        b.tap(); page.wait_for_timeout(200); assert page.evaluate("name=>document.body.innerText.toLowerCase().includes(name)", name); shot(name + '.png'); call('undo'); call('undo'); assert count() == n
    # Motions by touch
    r = call('add_shape', {'kind': 'star'}); uuid = r['uuid']
    page.evaluate("id=>{const v=window.__gap14.view();window.__part=()=>v.modelRoot.getObjectByProperty('uuid',id)}", uuid)
    page.evaluate("()=>{const w=document.querySelector('#workspace');w.value='animate';w.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#quick-motion').open=true}")
    rest = pose(); status = page.locator('#quick-motion-status'); add = page.locator('#quick-motion-add')
    for motion in ('spin', 'bounce', 'float', 'swing', 'pulse', 'shake', 'nod', 'wobble', 'orbit', 'heartbeat'):
        page.locator('#quick-motion-kind').select_option(motion); add.scroll_into_view_if_needed(); add.tap(); assert 'Undo removes it' in status.inner_text(), status.inner_text()
        assert near(pose(), rest); call('ai_animation_seek', {'time': .3}); moved = pose(); assert not near(moved, rest), motion
        call('ai_animation_seek', {'time': 2}); assert max(abs(abs(a) - abs(b)) for a, b in zip(pose(), rest)) < 1e-6, motion
        call('ai_animation_seek', {'time': .3}); call('undo'); assert near(pose(), rest), motion; assert not call('ai_animation_summary')['canPlay']
        call('redo'); assert call('ai_animation_summary')['canPlay']; call('undo')
    # A second motion replaces the first from its rest pose, and one undo brings the first back
    call('quick_motion', {'motion': 'bounce', 'uuid': uuid}); call('ai_animation_seek', {'time': 1}); call('quick_motion', {'motion': 'spin', 'seconds': 4, 'strength': -1}); assert near(pose(), rest)
    call('undo'); assert call('ai_animation_summary')['duration'] == 2; call('redo'); assert call('ai_animation_summary')['duration'] == 4
    call('quick_motion', {'motion': 'spin', 'seconds': 0}, ok=False); call('quick_motion', {'motion': 'fly'}, ok=False); call('quick_motion', {'motion': 'spin', 'uuid': 'nope'}, ok=False)
    if folder: page.screenshot(path=str(folder / 'panel.png'))
    # Saved, reopened and exported
    call('add_shape', {'kind': 'rock'}); call('rollback'); page.wait_for_timeout(1500); assert call('ai_animation_summary')['duration'] == 4

    b = base64.b64decode(call('export', {'format': 'glb'})['data']); data = json.loads(b[20:20 + int.from_bytes(b[12:16], 'little')]); assert data['animations'], data.keys()
    call('ai_create_character', {'type': 'creature', 'seed': 1, 'replace': True}); print(call('quick_motion', {'motion': 'spin'}, ok=False))
    # One bone of a walking person: the walk stays, the bind pose stays, the body is never driven twice
    call('ai_create_character', {'type': 'human', 'seed': 1, 'motion': 'walk', 'replace': True})
    page.evaluate("""()=>{const v=window.__gap14.view(),mesh=[...v.riggedMeshes.keys()][0];v.selectObject(mesh);window.__rig=()=>{const s=v.riggedMeshes.get(mesh);return {bind:JSON.stringify(s.rig.bones.map(b=>b.restTransform))+mesh.skeleton.boneInverses.map(m=>m.elements.join()).join(),pose:Object.fromEntries(s.rig.bones.map(b=>[b.name||b.id,[...s.bones.get(b.id).position.toArray(),...s.bones.get(b.id).quaternion.toArray()]])),top:s.rig.bones.find(b=>!b.parentId).id,names:s.rig.bones.map(b=>b.name||b.id)}}}""")
    rig = lambda t: (call('ai_animation_seek', {'time': t}), page.evaluate('window.__rig()'))[1]
    before = [rig(t) for t in (0, .3, .7)]; head = next(n for n in before[0]['names'] if 'head' in n.lower()); assert page.locator('#quick-motion-bone-row').is_visible()
    page.select_option('#quick-motion-preset', label='Yes, yes'); assert page.locator('#quick-motion-kind').input_value() == 'nod'
    page.locator('#quick-motion-bone').select_option(label=head); add.tap(); assert 'nod' in status.inner_text(), status.inner_text()
    after = [rig(t) for t in (0, .3, .7)]; assert after[0]['bind'] == before[0]['bind']
    far = lambda a, b: min(max(abs(x - y) for x, y in zip(a, b)), max(abs(x - y) for x, y in zip(a, b[:3] + [-q for q in b[3:]])))
    for a, b in zip(before, after):
        for name in a['pose']: assert name == head or far(a['pose'][name], b['pose'][name]) < .02, (name, a['pose'][name], b['pose'][name])
    assert far(after[1]['pose'][head], after[0]['pose'][head]) > .05
    call('undo'); assert far(rig(.3)['pose'][head], before[1]['pose'][head]) < 1e-5; call('redo'); call('undo')
    call('quick_motion', {'motion': 'spin', 'bone': 'nobody'}, ok=False); call('quick_motion', {'motion': 'orbit', 'bone': before[0]['top']}); moved = rig(1); assert far(moved['pose'][next(iter(moved['pose']))], rig(0)['pose'][next(iter(moved['pose']))]) > .01
    call('undo'); page.evaluate("()=>{const v=window.__gap14.view(),m=[...v.riggedMeshes.keys()][0],id=v.animationObjectId(m,true);v.animationTracks.set(id,{objectId:id,keyframes:[0,1].map(time=>({time,transform:{position:m.position.toArray(),quaternion:m.quaternion.toArray(),scale:m.scale.toArray()}}))});window.__clear=()=>v.animationTracks.delete(id)}")
    said = str(call('quick_motion', {'motion': 'orbit', 'bone': before[0]['top']}, ok=False)); assert 'already moves' in said, said; page.evaluate('window.__clear()')
    # Preview leaves the model alone; saved presets survive a reload
    still = rig(0); page.locator('#quick-motion-preview').tap(); page.wait_for_timeout(300); one = page.evaluate("()=>document.querySelector('#quick-motion-look').toDataURL()"); page.wait_for_timeout(200)
    assert one != page.evaluate("()=>document.querySelector('#quick-motion-look').toDataURL()"); assert page.evaluate('window.__rig()')['pose'] == still['pose']; page.locator('#quick-motion-preview').tap()
    page.fill('#quick-motion-seconds', '3'); page.fill('#quick-motion-name', 'Mine'); page.locator('#quick-motion-save').tap(); assert 'is saved' in status.inner_text(), status.inner_text()
    page.reload(); page.wait_for_selector('#run-button:enabled'); page.evaluate("()=>{const w=document.querySelector('#workspace');w.value='animate';w.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#quick-motion').open=true}")
    page.select_option('#quick-motion-preset', label='Mine'); assert page.locator('#quick-motion-seconds').input_value() == '3'; page.locator('#quick-motion-forget').tap(); assert not page.locator("#quick-motion-preset option", has_text='Mine').count()
    assert not errors, errors
    browser.close()
print('fifteen tools: passed')
