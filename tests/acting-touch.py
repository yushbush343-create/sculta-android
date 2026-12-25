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
    import base64,json
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
    scene=page.locator('.scene-item')
    def export(fmt):
        page.evaluate('window.bytes=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        return page.evaluate('window.bytes')
    page.tap('#base-studio summary')
    page.once('dialog',lambda d:d.accept())
    page.tap('#base-create')
    page.wait_for_selector('#base-preview',state='hidden')
    scene.last.tap()
    import math,wave,io,struct
    from PIL import Image
    page.tap('#facial summary')
    page.tap('#acting summary')
    page.tap('#acting-fit')
    print(page.inner_text('#acting-status'),flush=True)
    assert page.locator('#face-target option').count()==10
    page.tap('#acting-focus')
    def screenshot(name):
        c=page.locator('#viewport-canvas')
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(400)
        c.screenshot(path='/tmp/face33'+name+'.png')
    screenshot('neutral')
    page.fill('#acting-weight-3','70')
    page.select_option('#acting-speech',label='AA')
    page.tap('[data-face=key]')
    screenshot('smile')
    page.tap('#acting-blink')
    page.fill('#animation-time','0.1')
    assert page.input_value('#acting-weight-0')=='100'
    screenshot('blink')
    buf=io.BytesIO()
    with wave.open(buf,'wb') as wav:
        wav.setparams((1,2,16000,0,'NONE','NONE'))
        wav.writeframes(b''.join(struct.pack('<h',int(14000*math.sin(i*.12)) if 4000<=i<12000 else 0) for i in range(16000)))
    page.evaluate("s=>window.NativeBridge.chooseVoice=()=>window.onNativeVoice(s)",base64.b64encode(buf.getvalue()).decode())
    page.tap('#acting-audio')
    page.tap('#acting-bake')
    print(page.inner_text('#acting-guide'),flush=True)
    assert 'Voice 1' in page.inner_text('#acting-guide')
    page.tap('#acting-clear'); print(page.inner_text('#acting-guide'),flush=True); assert 'Voice 1' not in page.inner_text('#acting-guide')
    page.fill('#animation-time','0.5')
    assert int(page.input_value('#acting-weight-5'))>80
    page.tap('#animation-play')
    page.wait_for_timeout(250)
    page.tap('#animation-stop')
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('face.scultaproject','',b)",saved)
    scene.last.tap()
    page.fill('#animation-time','0.1')
    assert page.input_value('#acting-weight-0')=='100'
    page.fill('#animation-time','0.5')
    assert int(page.input_value('#acting-weight-5'))>80
    glb=base64.b64decode(export('glb'))
    Path('/tmp/Face33.glb').write_bytes(glb)
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert len(doc['meshes'][0]['primitives'][0]['targets'])==10
    assert len(doc['animations'])==2
    assert not errors,errors
    print('PASS landmarks, blink, voice guide, project and GLB')
    page.fill('#animation-time','0')
    page.tap('#acting-focus')
    page.tap('#acting-pick')
    c=page.locator('#viewport-canvas')
    c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(300)
    box=c.bounding_box()
    for x,y in [(.425,.47),(.575,.47),(.5,.61)]:
        page.touchscreen.tap(box['x']+box['width']*x,box['y']+box['height']*y)
    print(page.inner_text('#acting-status'),flush=True)
    assert 'Three landmarks' in page.inner_text('#acting-status')
    page.tap('#acting-fit')
    assert 'Fitted ten' in page.inner_text('#acting-status'),page.inner_text('#acting-status')
    assert page.locator('#face-target option').count()==10 and not errors
    page.get_by_text('Import Rhubarb mouth cues',exact=True).tap()
    page.fill('#acting-cue-text',json.dumps({'mouthCues':[
      {'start':0,'end':.2,'value':'A'},{'start':.2,'end':.5,'value':'D'},
      {'start':.5,'end':.8,'value':'X'}]}))
    page.tap('#acting-paste')
    assert 'Cues 1' in page.inner_text('#acting-guide'),page.inner_text('#acting-guide')
    def check_cues():
        for time,aa,mbp in [(.1,0,100),(.35,100,0),(.65,0,0)]:
            page.fill('#animation-time',str(time))
            assert int(page.input_value('#acting-weight-5'))==aa
            assert int(page.input_value('#acting-weight-8'))==mbp
    check_cues()
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('speech.scultaproject','',b)",saved)
    scene.last.tap()
    check_cues()
    assert not errors,errors
    print('PASS mouth closure, open vowel, silence and project restore')
