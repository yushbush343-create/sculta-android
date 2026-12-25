"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import base64,functools,io,json,math,shutil,struct,threading,wave,http.server
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=s.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(60000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
    page.select_option('#workspace','animate')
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
    scene=page.locator('.scene-item')
    scene.last.tap()
    page.tap('#facial summary')
    page.tap('#acting > summary')
    page.tap('#acting-fit')
    page.tap('#face-perf > summary')
    cues=[{'start':0,'end':.4,'value':'X'},{'start':.4,'end':.6,'value':'D'},{'start':.6,'end':.72,'value':'A'},
          {'start':.72,'end':.95,'value':'E'},{'start':.95,'end':1.2,'value':'F'},{'start':1.7,'end':2,'value':'C'}]
    page.fill('#face-perf-cues',json.dumps({'mouthCues':cues}))
    page.tap('#face-perf-build')
    status=lambda:page.inner_text('#face-perf-status')
    assert 'Performance 1' in status(),status()
    def weight(time,i):
        page.fill('#animation-time',str(time))
        return int(page.input_value(f'#acting-weight-{i}'))
    assert weight(.66,8)>=95 and weight(.66,5)<=5
    assert weight(1.5,5)==0 and weight(1.5,8)==0
    page.select_option('#face-perf-preset','Surprised')
    page.fill('#face-perf-end','2');page.fill('#face-perf-weight','1')
    page.tap('#face-perf-add')
    assert 'layer added' in status(),status()
    assert weight(1.5,2)==100 and weight(1.5,5)>20 and weight(.66,5)<=5
    page.fill('#face-perf-time','0.2');page.fill('#face-perf-value','0.6')
    page.select_option('#face-perf-channel','EE')
    page.tap('#face-perf-point')
    assert 'curve edited' in status(),status()
    assert abs(weight(.2,6)-60)<=1
    # Drag that point up with a finger.
    chart=page.locator('#face-perf-curve')
    chart.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    def spot():
        xy=[tuple(map(float,m.split()[:2])) for m in chart.locator('path').get_attribute('d').replace('h0','').split('M') if m]
        x,y=min(xy,key=lambda p:abs(p[1]-(76-.6*72)))
        box=chart.bounding_box()
        return box['x']+x/300*box['width'],box['y']+y/80*box['height'],box
    x,y,box=spot()
    cdp=page.context.new_cdp_session(page)
    touch=lambda kind,*at:cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[{'x':a,'y':b} for a,b in zip(at[::2],at[1::2])]})
    scrolled=page.evaluate('scrollY')
    touch('touchStart',x,y)
    for k in range(1,6): touch('touchMove',x,y-k/5*(.3*72/80*box['height']))
    touch('touchEnd')
    assert 'point moved' in status(),status()
    assert page.evaluate('scrollY')==scrolled
    dragged=weight(.2,6)
    assert 87<=dragged<=93,dragged
    page.select_option('#face-perf-preset','Skeptical')
    page.tap('#face-perf-add')
    assert 'needs the wider set' in status(),status()
    # Manual correction through the existing Key expression button survives a layer change.
    page.fill('#animation-time','1.5')
    page.fill('#acting-weight-3','90')
    page.tap('[data-face=key]')
    page.select_option('#face-perf-preset','Sad')
    page.tap('#face-perf-add')
    assert weight(1.5,3)==90,weight(1.5,3)
    assert page.locator('#face-perf-layers li').count()==2
    assert page.locator('#face-perf-curve polyline').count()==1
    # Scrubbing plays short slices of a loaded guide.
    buf=io.BytesIO()
    with wave.open(buf,'wb') as w:
        w.setparams((1,2,16000,0,'NONE','NONE'))
        w.writeframes(b''.join(struct.pack('<h',int(9000*math.sin(i*.2))) for i in range(32000)))
    page.evaluate("""s=>{window.grains=[];const o=AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start=function(...a){grains.push(a);return o.apply(this,a)};
      window.NativeBridge.chooseVoice=()=>window.onNativeVoice(s)}""",base64.b64encode(buf.getvalue()).decode())
    page.tap('#acting-audio')
    page.fill('#animation-time','0.66')
    grains=page.evaluate('grains')
    assert grains and abs(grains[-1][1]-.66)<1e-3 and grains[-1][2]==.08,grains
    page.tap('#acting-focus')
    def shot(time,name):
        page.fill('#animation-time',str(time))
        c=page.locator('#viewport-canvas')
        c.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(500)
        c.screenshot(path=f'/tmp/face-perf-{name}.png')
    shot(.66,'closure');shot(.5,'open');shot(1.5,'pause')
    saved=export('scultaproject')
    page.evaluate("b=>window.onNativeImport('perf.scultaproject','',b)",saved)
    scene.last.tap()
    assert weight(.66,8)>=95 and weight(1.5,3)==90 and weight(.2,6)==dragged
    assert page.locator('#face-perf-layers li').count()==2
    page.tap('#face-perf-layers button >> nth=1')
    assert 'removed' in status(),status()
    assert weight(1.5,3)==90
    glb=base64.b64decode(export('glb'))
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert len(doc['meshes'][0]['primitives'][0]['targets'])==10
    assert any(a['name']=='Performance 1' for a in doc['animations'])
    assert not errors,errors
    print('PASS coarticulated closure and silence, emotion layers, curve edit and point drag, hand correction, scrub audio, reopen, GLB')
