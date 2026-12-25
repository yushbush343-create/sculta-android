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
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.tap('#reset-button')
    page.fill('#code-editor','panel = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name,args=None,review=None,ok=True):
        page.evaluate("""([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}""",[name,args or {}])
        if review:
            page.wait_for_function("()=>window.result||document.querySelector('#mcp-review').open")
            assert page.is_visible('#mcp-review'),page.evaluate('window.result')
            assert name in page.inner_text('#mcp-review-title')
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
    import base64, json, os, zipfile, io
    import numpy as np
    from PIL import Image
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    def get():
        return call('surface_inspect')
    def patch(kind,args):
        return call('surface_'+kind,args,'approve')
    def shot(key,**options):
        result=call('surface_preview',options)
        data=base64.b64decode(result['data'])
        (folder/('MCP-'+key+'.png')).write_bytes(data)
        assert result['encoding']=='base64' and result['mimeType']=='image/png'
        return np.array(Image.open(io.BytesIO(data)))
    args={'mode':'unwrap','size':'256'}
    assert not get()['ready']
    call('surface_uv',args,ok=False)
    page.select_option('#mcp-access','review')
    call('surface_uv',args,'reject',False)
    assert not get()['ready']
    assert patch('uv',args)['size']==256
    assert get()['ready'] and get()['islands']==6 and page.is_visible('#uv-map')
    page.select_option('#mcp-access','read')
    initial=shot('initial',channel='committed')
    before=shot('old',preset='steel',size='256',angle=40)
    changes=json.dumps([{'add':{'type':'value','id':'dry','params':{'value':.8}}},
                        {'id':'out','port':'roughnessMap','from':'dry'},
                        {'id':'dry','param':'value','value':.42},
                        {'id':'color','param':'low','value':'#4c2520'}])
    candidate={'preset':'steel','changes':changes,'seed':71}
    after=shot('revised',**candidate,size='256',angle=40)
    assert np.mean(np.abs(before.astype(float)-after))>1
    # Keep the finish edit and reduce the brown cast we saw on the metal.
    edits=json.loads(changes)
    def mid(img):
        return img[80:180,60:180,:3].astype(float).mean(axis=(0,1))
    def cast(img):
        rgb=mid(img)
        return rgb[0]-rgb[2]
    trials=[]
    for tone in ['#626970','#6a614b','#696249','#656049']:
        edits[-1]['value']=tone
        candidate['changes']=json.dumps(edits)
        trial=shot('trial-'+tone[1:],**candidate,size='256',angle=40)
        trials.append((np.ptp(mid(trial)),tone,trial,dict(candidate)))
    spread,tone,neutral,candidate=min(trials,key=lambda row:row[0])
    print('Steel central RGB',mid(after),mid(neutral),tone,'spread',spread,flush=True)
    assert abs(cast(neutral))<abs(cast(after)) and spread<np.ptp(mid(after))
    (folder/'MCP-neutral.png').write_bytes((folder/('MCP-trial-'+tone[1:]+'.png')).read_bytes())
    lit=shot('mesh',**candidate,channel='mesh',size='256',turn=35)
    turned=shot('turned',**candidate,channel='mesh',size='256',turn=-38)
    assert np.mean(abs(lit.astype(float)-turned))>5
    expected=shot('color',**candidate,size='256',channel='map')
    assert np.array_equal(shot('unchanged',channel='committed'),initial)
    call('surface_preview',{'preset':'steel','changes':'[{"id":"out","port":"map","from":"field"}]'},ok=False)
    call('surface_apply',candidate,ok=False)
    page.select_option('#mcp-access','review')
    call('surface_apply',candidate,'reject',False)
    assert get()['graph'] is None
    patch('apply',candidate)
    assert np.array_equal(shot('applied',size='256',channel='committed'),expected)
    assert get()['graph']['nodes'][-1]['id']=='dry'
    full=call('render')
    (folder/'MCP-viewport.png').write_bytes(base64.b64decode(full['data']))
    page.tap('[data-uv=undo]')
    assert get()['graph'] is None
    page.tap('[data-uv=redo]')
    assert np.array_equal(shot('redo',size='256',channel='committed'),expected)
    # Multi-channel paint and mask use actual editor history, including rollback.
    patch('layer',{'action':'add'})
    dab={'u':.5,'v':.5,'radius':32}
    patch('layer',dict(dab,action='paint',color='#22bb77'))
    assert tuple(shot('paint',size='256',channel='committed')[128,128,:3])==(34,187,119)
    patch('layer',dict(dab,action='mask-hide'))
    assert get()['layers'][-1]['masked']
    assert np.array_equal(shot('mask',size='256',channel='committed')[128,128],expected[128,128])
    page.tap('[data-uv=undo]')
    assert not get()['layers'][-1]['masked']
    page.tap('[data-uv=redo]')
    patch('layer',{'action':'style','generator':'cells','seed':52,'cutoff':37,'opacity':.65,'blend':'overlay'})
    assert get()['layers'][-1]['style']['generator']=='cells'
    patch('layer',{'action':'select','channel':'roughnessMap'})
    assert shot('rough',channel='committed')[16,16,0]==107
    patch('layer',{'action':'select','channel':'map'})
    call('surface_layer',{'action':'paint','u':.5},'approve',False)
    weather=shot('weather',preset='weather',size='256',angle=35)
    assert np.any(weather!=after)
    patch('bake',{'mode':'position','source':'self'})
    assert 'position' in get()['baked']
    patch('bake',{'mode':'ao','source':'self'})
    assert get()['channel']=='aoMap'
    result=call('surface_roblox',{'limit':'256'})
    raw=base64.b64decode(result['data'])
    assert zipfile.ZipFile(io.BytesIO(raw)).testzip() is None
    (folder/'MCP-Studio.zip').write_bytes(raw)
    saved=call('export',{'format':'scultaproject'})['data']
    (folder/'MCP.scultaproject').write_bytes(base64.b64decode(saved))
    patch('apply',{'preset':'glass'})
    assert get()['graph']['nodes'][-1]['params']['transmission']>.9
    assert call('rollback',{},'approve')['restored']
    mesh=call('scene')['items'][-1]['id']
    call('select',{'id':mesh},'approve')
    call('surface_uv',args,'approve',False)
    patch('uv',{'mode':'existing'})
    assert get()['graph']['nodes'][-1]['id']=='dry'
    assert get()['layers'][-1]['masked'] and 'position' in get()['baked']
    patch('uv',{'mode':'close'})
    assert not get()['ready']
    assert not errors,errors
    print('PASS reviewed MCP UV, preview, graph, atomic history, layers, masks, baking, Studio ZIP, project rollback')
