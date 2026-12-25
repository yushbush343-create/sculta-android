"""Generated speech audio -> Rhubarb -> the performance panel on a generated person -> GLB, by touch at phone size.
Needs espeak-ng, ffmpeg and RHUBARB=<path to a built rhubarb>. Alignment accuracy is not checked: there is no labelled reference."""
import base64, json, os, shutil, subprocess
from pathlib import Path
from threading import Thread
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import expect, sync_playwright
root = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
class Quiet(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(root), **k)
    def log_message(self, *a): pass
server = ThreadingHTTPServer(('127.0.0.1', 0), Quiet); Thread(target=server.serve_forever, daemon=True).start()

def glb(data):
    size = int.from_bytes(data[12:16], 'little'); return json.loads(data[20:20 + size])
def slide(page, target, value):
    page.locator(target).evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}", str(value))
PLACES = """async times=>{const {Vector3}=await import('./vendor/three/build/three.module.js');const v=window.testView,out={},wave=v.importedMixer;
  // The file holds the Expression clip alone, so leave the wave out here too.
  v.importedMixer=null;v.modelRoot.getObjectByName('Body').skeleton.bones.forEach(b=>b.quaternion.identity());
  for(const t of times){v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
    for(const n of ['Body','Teeth','Lashes','Eyes','Beard']){const m=v.modelRoot.getObjectByName(n);m.skeleton.update();const used=[...new Set(m.geometry.index.array)],q=new Vector3(),step=Math.ceil(used.length/400);
      (out[n]??={})[t]=used.filter((_,i)=>i%step===0).map(i=>{m.getVertexPosition(i,q);return q.applyMatrix4(m.matrixWorld).toArray().map(x=>+x.toFixed(6));});}}
  v.importedMixer=wave;return out;}"""

TEXT = 'Five very happy puppies play ball by the little yellow boat.'
raw, wav = out / 'face-e2e-raw.wav', out / 'face-e2e.wav'
subprocess.run(['espeak-ng', '-s', '150', '-w', str(raw), TEXT], check=True)
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(raw), '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', str(wav)], check=True)
cue_text = subprocess.run([os.environ['RHUBARB'], '-q', '-f', 'json', str(wav)], check=True, capture_output=True, text=True).stdout
cues = json.loads(cue_text)['mouthCues']; duration = json.loads(cue_text)['metadata']['duration']

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(60000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b}}")
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    def export(kind, before=None):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', kind)
        if before: before()
        page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes||document.querySelector("#toast").className.includes("error")')
        assert page.evaluate('!!window.bytes'), page.inner_text('#toast')
        return base64.b64decode(page.evaluate('window.bytes'))
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary')
    for k in ('beard', 'moustache'): page.locator('#original-' + k).evaluate("e=>{e.value=80;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}")
    page.tap('#original-create')
    page.wait_for_function("()=>window.testView?.modelRoot.getObjectByName('Lashes')"); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    page.locator('#original-character').evaluate('e=>e.open=false')

    page.tap('#facial > summary'); page.tap('#acting > summary'); page.tap('#acting-fit')
    expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
    page.tap('#acting-more > summary'); page.tap('#acting-widen'); expect(page.locator('#acting-status')).to_contain_text('Fitted 43 shapes')
    page.tap('#face-perf > summary')
    page.fill('#face-perf-cues', cue_text); page.tap('#face-perf-build')
    status = lambda: page.inner_text('#face-perf-status')
    assert 'Performance 1' in status(), status()
    page.select_option('#face-perf-preset', 'Skeptical'); page.fill('#face-perf-end', str(round(duration, 2))); page.tap('#face-perf-add')
    assert 'layer added' in status(), status()
    page.evaluate("s=>{window.grains=[];const o=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...a){grains.push(a);return o.apply(this,a)};window.NativeBridge.chooseVoice=()=>window.onNativeVoice(s)}", base64.b64encode(wav.read_bytes()).decode())
    page.tap('#acting-audio')
    mids = {}
    for c in cues: mids.setdefault(c['value'], round((c['start'] + c['end']) / 2, 2))
    # The closing silence, past any anticipation of the next sound.
    rest = round((cues[-1]['start'] + cues[-1]['end']) / 2, 2)
    assert cues[-1]['value'] == 'X'
    times = sorted({0, rest, *mids.values()})
    weights = {}
    for time in times:
        page.fill('#animation-time', str(time))
        weights[time] = page.evaluate("()=>{const b=window.testView.modelRoot.getObjectByName('Body');return Object.fromEntries(Object.entries(b.morphTargetDictionary).map(([n,i])=>[n,b.morphTargetInfluences[i]]))}")
    assert page.evaluate('grains'), 'scrubbing played no audio'
    # A closed-lip cue closes, L raises the tongue, silence rests the mouth.
    if 'A' in mids: assert weights[mids['A']]['MBP'] >= .9 and weights[mids['A']]['AA'] <= .1, weights[mids['A']]
    if 'H' in mids: assert weights[mids['H']]['Tongue up'] >= .5, weights[mids['H']]
    assert weights[rest]['AA'] == weights[rest]['Tongue up'] == weights[rest]['Lip to teeth'] == 0, weights[rest]
    # Past the fade of the layer.
    inside = [t for t in times if .3 < t < duration - .5]
    assert inside and all(weights[t]['Brow up left'] > .6 and weights[t]['Brow up right'] == 0 for t in inside), inside
    played = page.evaluate(PLACES, times)
    page.evaluate("t=>{const v=window.testView,m=v.modelRoot.getObjectByName('Body').skeleton.bones.find(b=>b.userData.scultaBoneId==='head').matrixWorld.elements;v.seekAnimation(t);v.controls.target.set(m[12],m[13]+.05,m[14]);v.camera.position.set(m[12]+.12,m[13]+.06,m[14]+.42);v.controls.update();}", mids.get('H', times[1]))
    page.wait_for_timeout(800); page.locator('#viewport-canvas').screenshot(path=str(out / 'face-e2e-tongue.png'))
    (out / 'face-e2e.glb').write_bytes(export('glb'))
    (out / 'face-e2e.json').write_text(json.dumps({'clip': 'Performance 1', 'weights': weights, 'places': played}))
    assert not errors, errors
    print('PASS audio to GLB: cues', ''.join(c['value'] for c in cues), 'times', len(times))
    browser.close()
