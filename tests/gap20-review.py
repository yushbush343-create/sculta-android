"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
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
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='read';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    page.evaluate("""async()=>{
        const T=await import('./vendor/three/build/three.module.js');
        const g=new T.BoxGeometry(1,1,1);
        g.clearGroups();
        g.setIndex([...g.index.array,0,0,0]);
        const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
        mesh.name='RepairFixture';
        __gap14.insertMesh(mesh);
    }""")
    state="""()=>{const v=__gap14.view(),m=v.selectedObject;return [v.modelRoot.children.length,v.editHistory.length,m.name,m.geometry.index.count,...m.geometry.attributes.position.array]}"""
    initial=page.evaluate(state)
    move = dict(operation='move',x=1,y=0,z=0)
    impact = call('transform',dict(move,previewOnly=True))['impact']
    assert impact['changes'][0]['after'][0] == impact['changes'][0]['before'][0]+1
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='review';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    page.evaluate("a=>{window.result=null;window.__scultaMcpDispatch('sculta_transform',a,'move')}",move)
    page.locator('#mcp-reject').wait_for()
    assert json.loads(page.locator('#mcp-review-data').inner_text())['impact'] == impact
    page.locator('#mcp-reject').tap()
    page.wait_for_function('()=>window.result!==null')
    assert not page.evaluate('window.result.ok') and page.evaluate(state)==initial
    assert page.evaluate('()=>__gap14.view().selectedObject.position.toArray()') == impact['changes'][0]['before']
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='read';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    report=call('ai_inspect_quality')
    denied=call('ai_inspect_cleanup_apply',{'intent':'Remove degenerate triangles'},False)
    assert 'read-only' in denied
    print('Denied repair',denied,flush=True)
    assert page.evaluate(state)==initial
    assert report['surface']['degenerate']['count']==1,report
    assert page.evaluate(state)==initial
    page.locator('#preflight > summary').tap()
    page.locator('#quality > summary').tap()
    page.locator('#quality details summary').first.tap()
    def press(name):
        page.locator('#q-'+name).tap()
        page.locator('#q-'+name+':enabled').wait_for(state='attached')
        out=page.locator('#q-output').inner_text()
        print(name,out[:200],flush=True)
        return out
    # A single imported clip with one example of every timing/target finding.
    page.evaluate("""async()=>{
        const T=await import('./vendor/three/build/three.module.js'),v=__gap14.view();
        const hips=new T.Group(),foot=new T.Bone();hips.name='Hips';foot.name='LeftFoot';
        hips.add(foot);v.modelRoot.add(hips);
        const drift=new T.VectorKeyframeTrack('Hips.position',[0,.5,1],[0,0,0,0,0,0,.3,0,0]);
        v.importedClips=[new T.AnimationClip('BadWalk',1,[drift,drift.clone(),
          new T.VectorKeyframeTrack('Deleted.position',[0,1],[0,0,0,0,0,0]),
          new T.QuaternionKeyframeTrack('LeftFoot.quaternion',[0,1],[0,0,0,1,0,0,0,-1])])];
    }""")
    page.locator('#q-profile').select_option('layered')
    scan=json.loads(press('scan'))
    assert scan['blocked'] and scan['score'] is None
    roblox=next(row for row in scan['rows'] if row['name']=='roblox')
    assert all(any(field in msg for msg in roblox['errors']) for field in ['RepairFixture_InnerCage','RepairFixture_OuterCage','No named attachment']),roblox
    detail=next(row for row in scan['rows'] if row['name']=='RepairFixture')['detail']
    assert detail['overlaps'] and detail['degenerate']==[12],detail
    print('PASS layered blockers and UV overlap')
    page.locator('#q-profile').select_option('general')
    warnings=next(row for row in scan['rows'] if row['name']=='Animation')['warnings']
    fields={w['issue'] for w in warnings}
    assert {'target','loop','hold','duplicate root channel','flip','world contact drift'}<=fields,fields
    assert abs(next(w for w in warnings if w['issue']=='world contact drift')['distance']-.3)<1e-5
    page.evaluate("""()=>{const v=__gap14.view();v.importedClips=[];v.modelRoot.getObjectByName('Hips').removeFromParent()}""")
    assert page.evaluate(state)==initial
    print('PASS six animation findings',sorted(fields))
    assert json.loads(press('clean'))['improved']
    assert page.locator('#q-images img').count()==2
    press('cancel')
    assert page.evaluate(state)==initial
    press('clean')
    page.evaluate("()=>{__gap14.view().selectedObject.geometry.attributes.position.needsUpdate=true}")
    assert 'Applied' not in press('apply')
    assert page.evaluate(state)==initial
    press('clean')
    assert 'Applied' in press('apply')
    result=page.evaluate(state)
    assert result[0]==initial[0]+1 and result[1]==initial[1]+1 and result[3]==36,result[:4]
    page.evaluate("()=>__gap14.view().stepHistory('undo')")
    assert page.evaluate(state)==initial
    page.evaluate("()=>__gap14.view().stepHistory('redo')")
    assert page.evaluate(state)==result
    assert not errors,errors
    print('PASS mobile MCP report and cleanup copy')
