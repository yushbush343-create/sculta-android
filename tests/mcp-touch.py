"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools
import shutil
from playwright.sync_api import sync_playwright
import http.server, threading
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets))
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name,args=None,review=None,ok=True):
        page.evaluate("""([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}""",[name,args or {}])
        if review:
            page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open")
            assert page.is_visible('#mcp-review'),page.evaluate('window.result')
            assert name in page.inner_text('#mcp-review-title')
            if review=='reject': page.screenshot(path='/tmp/modal38.png')
            if review=='disconnect':
                page.evaluate("onMcpStatus({state:'stopped'})")
            else:
                page.tap('#mcp-'+review)
        page.wait_for_function('()=>window.result!==null')
        reply=page.evaluate('window.result')
        print(name,reply['ok'],reply.get('error',''),flush=True)
        assert reply['ok']==ok,reply.get('error')
        return reply.get('result')
    assert call('capabilities')['access']=='read'
    mesh=call('scene')['items'][-1]['id']
    call('select',{'id':mesh},ok=False)
    page.select_option('#mcp-access','review')
    call('select',{'id':mesh},'approve')
    def glb():
        import base64,json
        raw=base64.b64decode(call('export',{'format':'glb'})['data'])
        return json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')])
    def locations():
        return [node.get('translation',[0,0,0]) for node in glb()['nodes'] if 'mesh' in node]
    original=locations()
    args={'operation':'move','x':1,'y':0,'z':0}
    assert call('transform',dict(args,previewOnly=True))['previewOnly']
    call('transform',args,'reject',False)
    assert locations()==original
    call('transform',args,'approve')
    assert locations()!=original
    assert call('rollback',{},'approve')['restored']
    assert locations()==original
    assert not call('capabilities')['rollback']
    import json
    assert call('landscape_plan',{'changes':'{"trees":0}'})['placed']==0
    mesh=call('scene')['items'][-1]['id']
    call('select',{'id':mesh},'approve')
    batch={'steps':json.dumps([args,dict(args,x=2)])}
    assert len(call('sequence',dict(batch,previewOnly=True))['args']['steps'])==2
    call('sequence',batch,'reject',False)
    assert locations()==original
    assert call('sequence',batch,'approve')['applied']==2
    assert locations()!=original
    assert call('rollback',{},'approve')['restored']
    assert locations()==original
    call('set_script',{'script':'Shape = box(2,2,2)'},'disconnect',False)
    assert call('capabilities')['access']=='read'
    page.select_option('#mcp-access','review')
    call('build',{'script':'Shape = box(2,2,2)'},'approve')
    mesh=call('scene')['items'][-1]['id']
    call('select',{'id':mesh},'approve')
    page.tap('#uv-open')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    assert call('scene')['paintReady']
    before=page.evaluate("document.querySelector('#uv-map').toDataURL()")
    call('paint',{'u':.4,'v':.5,'radius':25,'color':'#ff0000'},'approve')
    assert before!=page.evaluate("document.querySelector('#uv-map').toDataURL()")
    page.tap('#uv-open')
    call('rollback',{},'approve')
    page.tap('[data-view=front]')
    call('sculpt',{'brush':'draw','x':.5,'y':.5,'radius':2.5,'strength':.4},'approve')
    call('rig',{'kind':'chain'},'approve')
    bone=call('scene')['rig']['bones'][-1]['id']
    call('pose',{'bone':bone,'x':10,'y':0,'z':0},'approve')
    call('keyframe',{'target':'bone','time':1},'approve')
    assert call('project')['time']==1
    assert len(glb()['skins'][0]['joints'])==3
    assert call('export',{'format':'fbx'})['filename'].endswith('.fbx')
    assert call('export',{'format':'scultaproject'})['data']
    assert not errors,errors
    print('PASS')
