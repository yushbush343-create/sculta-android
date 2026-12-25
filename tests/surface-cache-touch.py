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
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json, base64, sys
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    def export(fmt):
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        return page.evaluate('window.snapshot')
    def glb():
        return base64.b64decode(export('glb'))
    def restore(snapshot):
        page.evaluate("b=>window.onNativeImport('stack.scultaproject','',b)",snapshot)
    import os
    folder=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
    folder.mkdir(parents=True,exist_ok=True)
    page.select_option('#workspace','uv')
    page.tap('#uv-open')
    page.select_option('#uv-size','256')
    page.tap('[data-uv=unwrap]')
    page.wait_for_selector('#uv-channel:enabled')
    def image():
        return page.eval_on_selector('#uv-map','c=>c.toDataURL()')
    def ready():
        page.wait_for_selector('#sg-apply:enabled')
    def edit():
        page.tap('#uv-graph',timeout=3000)
        ready()
    import subprocess,tempfile,time
    from PIL import Image
    import numpy as np
    durations=[]
    def encode(width,raw):
        src=base64.b64decode(raw)
        start=time.perf_counter()
        dst=bytearray()
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)
            cursor=0
            while width:
                length=width*width*3
                Image.frombytes('RGB',(width,width),src[cursor:cursor+length]).save(path/'level.png')
                cursor+=length
                subprocess.run([str(Path(os.environ['ANDROID_HOME'])/'platform-tools/etc1tool'),str(path/'level.png'),'--encodeNoHeader','-o',str(path/'level.etc')],check=True,capture_output=True)
                block=(path/'level.etc').read_bytes()
                assert len(block)==8*((width+3)//4)**2
                dst.extend(block)
                width//=2
        assert cursor==len(src)
        durations.append((time.perf_counter()-start)*1000)
        return base64.b64encode(dst).decode()
    page.expose_function('encodeSDK',encode)
    page.evaluate("""()=>{
      window.NativeBridge.compressSurface=(id,n,b)=>{
        window.encodeSDK(n,b).then(result=>window.onScultaSurfaceETC(id,result));
        return true;
      };
    }""")
    edit()
    page.tap('#sg-library')
    page.tap('#sg-quality-panel summary')
    for tier,expected in [('low',64),('medium',128),('maximum',256),('custom',128),('high',128)]:
        page.select_option('#sg-quality',tier)
        page.wait_for_function('n=>document.querySelector("#sg-preview").width===n',arg=expected)
    page.tap('#sg-dismiss')
    def show(compressed):
        page.tap('#sg-light')
        page.wait_for_selector('#sg-lit canvas',timeout=20000)
        status=page.inner_text('#sg-loading')
        print('Live preview',status,flush=True)
        assert ('ETC2 · 9 levels' in status)==compressed
        frame=page.eval_on_selector('#sg-lit canvas','c=>c.toDataURL().split(",")[1]')
        name='etc' if compressed else 'raw'
        path=folder/('preview-'+name+'.png')
        path.write_bytes(base64.b64decode(frame))
        page.check('#sg-on-mesh',timeout=2000)
        def subject():
            return page.eval_on_selector('#sg-lit canvas','c=>c.toDataURL().split(",")[1]')
        obj=subject()
        assert obj!=frame
        (folder/('mesh-'+name+'.png')).write_bytes(base64.b64decode(obj))
        page.fill('#sg-turn','-38')
        assert subject()!=obj
        page.fill('#sg-turn','35')
        assert subject()==obj
        page.uncheck('#sg-on-mesh')
        assert subject()==frame
        times=page.evaluate("""async()=>{
          const input=document.querySelector('#sg-angle'),gl=document.querySelector('#sg-lit canvas').getContext('webgl2');
          const times=[],rgba=new Uint8Array(4);
          for(let i=0;i<14;i++){
            await new Promise(requestAnimationFrame);
            const start=performance.now();
            input.value=i*7-45;
            input.dispatchEvent(new Event('input'));
            gl.readPixels(130,130,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
            if(gl.getError()!==0)throw Error('GPU upload or sampling failed');
            if(i>=2)times.push(performance.now()-start);
          }
          input.value=35;return times;
        }""")
        page.tap('#sg-light-close')
        assert page.locator('#sg-lit canvas').count()==0
        return np.asarray(Image.open(path).convert('RGB'),dtype=float),np.median(times)
    compressed,etc_time=show(True)
    page.tap('#sg-library')
    page.uncheck('#sg-etc')
    hits=page.inner_text('#sg-cache-status')
    assert int(hits.split()[-2])>0,hits
    page.tap('#sg-dismiss')
    raw,raw_time=show(False)
    def mesh(name):
        return np.asarray(Image.open(folder/('mesh-'+name+'.png')).convert('RGB'),dtype=float)
    assert abs(mesh('etc')-mesh('raw')).mean()<4
    diff=abs(compressed-raw)
    report={'sdk_ms':durations,'etc_med_ms':etc_time,'raw_med_ms':raw_time,'mean_abs':diff.mean(),'p99':np.percentile(diff,99),'cache':hits}
    print('Measured',report,flush=True)
    assert diff.mean()<4 and np.percentile(diff,99)<14
    (folder/'preview-metrics.json').write_text(json.dumps(report))
    page.tap('#sg-close')
    edit()
    page.tap('#sg-library')
    assert page.input_value('#sg-quality')=='high' and not page.is_checked('#sg-etc')
    fresh=page.text_content('#sg-cache-status')
    assert fresh.endswith('· 0 hits'),fresh
    page.tap('#sg-dismiss')
    page.tap('#sg-close')
    assert not errors,errors
    print('PASS compressed mip sampling, cache reset, quality tiers, and cleanup')
