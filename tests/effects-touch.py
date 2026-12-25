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
    import io,wave,math,struct
    buf=io.BytesIO()
    with wave.open(buf,'wb') as f:
        f.setparams((1,2,24000,0,'NONE',''))
        f.writeframes(b''.join(struct.pack('<h',int(20000*math.sin(i*.1))) for i in range(12000)))
    page.evaluate("b=>NativeBridge.chooseEffectsAudio=()=>onNativeEffectsAudio(b)",base64.b64encode(buf.getvalue()).decode())
    page.select_option('#workspace','render')
    page.tap('#studio summary')
    page.check('#studio-shadows')
    page.tap('#studio summary')
    page.tap('#effects summary')
    page.select_option('#fx-quality','auto')
    page.select_option('#fx-collider','box')
    page.fill('#fx-lift','0.35')
    page.select_option('#fx-preset','sparks')
    page.select_option('#fx-smoke','low')
    page.fill('#fx-bloom','0.4')
    page.fill('#fx-first','3')
    page.fill('#fx-last','14')
    page.tap('#fx-add')
    page.fill('#fx-0-start','0.5')
    page.tap('#fx-add')
    page.select_option('#fx-1-source','inverse')
    page.fill('#fx-1-start','0.5')
    page.locator('#fx-1-start').blur()
    saved=export('scultaproject')
    page.select_option('#fx-collider','off')
    page.evaluate("b=>window.onNativeImport('film.scultaproject','',b)",saved)
    page.wait_for_function("()=>document.querySelector('#fx-collider')?.value==='box'")
    assert page.input_value('#fx-1-start')=='0.5'
    page.evaluate('window.bytes=null')
    page.tap('#fx-export')
    page.tap('#render-progress button')
    page.wait_for_function("()=>document.querySelector('#fx-status').textContent.includes('cancelled')")
    assert not page.evaluate('window.bytes')
    for button in ['preview','export']:
        page.tap('#fx-'+button)
        page.wait_for_selector("#render-progress[open]",state="attached")
        page.wait_for_selector('#render-progress[open]',state='detached',timeout=90000)
        page.wait_for_function("()=>document.querySelector('#fx-image').naturalWidth>0" if button=='preview' else '()=>!!window.bytes')
        print(page.inner_text('#fx-status'),flush=True)
        if button=='preview':
            assert page.locator('#fx-image').is_visible()
            page.tap('#fx-replay')
            page.tap('#fx-stop')
    Path('/tmp/sculta70.avi').write_bytes(base64.b64decode(page.evaluate('window.bytes')))
    assert not errors

# Validate both streams with a decoder independent of the app.
import subprocess,array
def decode(*args):
    return subprocess.check_output(['ffmpeg','-v','error','-i','/tmp/sculta70.avi',*args,'-'])
audio=array.array('h',decode('-f','s16le'))
assert len(audio)==2*24000
assert abs(next(i for i,x in enumerate(audio) if x)//2-6000)<=1
frames=decode('-vf','scale=64:64','-pix_fmt','gray','-f','rawvideo')
assert len(frames)==12*4096
assert len({frames[i:i+4096] for i in range(0,len(frames),4096)})>6
assert all(max(frames[i:i+4096])>100 for i in range(0,len(frames),4096))
