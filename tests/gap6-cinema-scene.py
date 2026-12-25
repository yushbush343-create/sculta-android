"""G6.30 fixture: one scripted scene (generated character, procedural walk, speech performance, two cameras with a cut
and an audio guide) built through the mobile interface, previewed, rendered and reopened, with frame times recorded.
usage: python3 tests/gap6-cinema-scene.py  (SCULTA_OUT=dir for the report and screenshots, default /tmp)
Desktop Chromium with software GL only: the times are not phone times. The cues and the tone are written by hand,
so this says nothing about lip sync accuracy."""
import base64
import io
import json
import math
import os
import wave
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp'))
out.mkdir(parents=True, exist_ok=True)
SECONDS, CUT = 4, 2
SHAPES = 'XBCDAEBFCDAX'
CUES = {'metadata': {'duration': SECONDS}, 'mouthCues': [
    {'start': round(i * SECONDS / len(SHAPES), 3), 'end': round((i + 1) * SECONDS / len(SHAPES), 3), 'value': v}
    for i, v in enumerate(SHAPES)]}


def tone():
    """A beep for every cue that opens the mouth, silence for the rest."""
    rate, frames = 16000, bytearray()
    for i in range(SECONDS * rate):
        shape = SHAPES[i * len(SHAPES) // (SECONDS * rate)]
        level = 0 if shape in 'XA' else int(6000 * math.sin(2 * math.pi * 220 * i / rate))
        frames += level.to_bytes(2, 'little', signed=True)
    data = io.BytesIO()
    with wave.open(data, 'wb') as file:
        file.setnchannels(1); file.setsampwidth(2); file.setframerate(rate); file.writeframes(bytes(frames))
    return data.getvalue()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


# Where the character, its mouth and the camera are at the time on screen.
STATE = """()=>{const v=window.testView,body=v.modelRoot.getObjectByName('Body'),state=[...v.riggedMeshes.values()][0];
  const [hips]=state.bones.values();v.modelRoot.updateMatrixWorld(true);
  const head=state.bones.get('head').matrixWorld.elements,at=hips.matrixWorld.elements;
  return {hips:[at[12],at[13],at[14]],head:[head[12],head[13],head[14]],mouth:[...body.morphTargetInfluences],
    camera:v.camera.position.toArray(),width:v.canvas.width};}"""
# Headless Chromium does not hold requestAnimationFrame back for the software GPU, so drawing queues up without
# bound and the next synchronous GPU call waits for all of it. Reading one pixel every frame keeps the queue empty.
SYNC = "()=>{const g=window.testView.renderer.getContext();g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,new Uint8Array(4))}"
# One entry per browser frame while the preview runs: time posing, submitting the draw, and waiting for the GPU.
RECORD = """()=>{const v=window.testView,time=document.querySelector('#cinematic [data-c=time]'),state=%s;
  const frames=window.frames_=[],spent={pose:0,draw:0};
  const timed=(object,name,key)=>{const real=object[name];object[name]=function(...a){const s=performance.now();try{return real.apply(this,a)}finally{spent[key]+=performance.now()-s}};return()=>{object[name]=real}};
  const undo=[timed(v,'seekAnimation','pose'),timed(v.studio,'render','draw')];
  let last=null;const sync=%s;
  const step=now=>{const t=Number(time.value),s=performance.now();sync();const gpu=performance.now()-s;
    if(last!==null) frames.push({ms:now-last,t,pose:spent.pose,draw:spent.draw,gpu,...state()});
    last=now;spent.pose=spent.draw=0;
    if(t<%d) requestAnimationFrame(step);else{undo.forEach(f=>f());window.recorded=true;}};
  window.recorded=false;time.value='0';sync();requestAnimationFrame(step);}""" % (STATE, SYNC, SECONDS)


def percentiles(values):
    ordered = sorted(values)
    pick = lambda q: round(ordered[min(len(ordered) - 1, int(q * len(ordered)))], 1)
    return {'p50': pick(.5), 'p95': pick(.95), 'max': round(ordered[-1], 1)}


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(120000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.saved={n,m,b}}}")
        page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
          ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")

        # Character with a fitted face, then the speech performance on it.
        page.select_option('#workspace', 'animate')
        page.tap('#original-character > summary'); page.tap('#original-create')
        page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
        page.locator('#original-character').evaluate('e=>e.open=false')
        page.tap('#facial > summary'); page.tap('#acting > summary'); page.tap('#acting-fit')
        expect(page.locator('#acting-status')).to_contain_text('Fitted ten shapes')
        page.tap('#face-perf > summary')
        page.fill('#face-perf-cues', json.dumps(CUES)); page.tap('#face-perf-build')
        expect(page.locator('#face-perf-status')).to_contain_text('Performance 1')

        # Gait: a walk baked onto the rig.
        page.tap('#procedural-panel > summary')
        page.tap('#procedural-panel summary:has-text("Behaviour JSON")')
        page.fill('#procedural-panel textarea', json.dumps({'segments': [{'duration': SECONDS, 'speed': .8}], 'seed': 1}))
        page.tap('#procedural-panel [data-do=bake-json]')
        expect(page.locator('#procedural-panel output')).to_contain_text('Baked 4.00 s')

        # Two cameras that follow the walk, and a cut between them.
        page.tap('#cinematic > summary')
        panel = page.locator('#cinematic')
        status = panel.locator('output')

        def put(name, value):
            field = panel.locator(f'[data-c={name}]')
            field.fill(str(value)); field.dispatch_event('change')

        def aim(t, part, offset):
            """Put the viewport camera at an offset from the hips or head as they are at time t."""
            put('time', t)
            page.evaluate("""([t,part,offset])=>{const v=window.testView;v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
              const state=[...v.riggedMeshes.values()][0],[hips]=state.bones.values();
              const m=(part==='head'?state.bones.get('head'):hips).matrixWorld.elements,at=[m[12],m[13],m[14]];
              v.controls.target.set(...at);v.camera.position.set(...at.map((n,i)=>n+offset[i]));v.controls.update();}""",
                          [t, part, offset])

        def do(name):
            panel.locator(f'[data-do={name}]').tap()

        put('duration', SECONDS)
        aim(0, 'hips', [3, .5, .8]); do('camera'); expect(status).to_have_text('Added cam1.')
        aim(CUT, 'hips', [3, .5, .8]); do('key'); expect(status).to_have_text('Keyed cam1.')
        aim(CUT, 'head', [.25, .05, .8]); do('camera'); expect(status).to_have_text('Added cam2.')
        aim(SECONDS, 'head', [.25, .05, .8]); do('key'); expect(status).to_have_text('Keyed cam2.')
        put('time', CUT); do('cut'); expect(panel.locator('[data-c=summary] li')).to_have_count(2)
        panel.locator('[data-c=audio]').set_input_files({'name': 'line.wav', 'mimeType': 'audio/wav', 'buffer': tone()})
        expect(status).to_contain_text('audio saved with the project')

        def project():
            page.evaluate('window.saved=null')
            page.select_option('#export-format', 'scultaproject'); page.tap('#export-button')
            page.wait_for_function('()=>!!window.saved')
            return page.evaluate('window.saved.b')

        def preview(label):
            put('time', 0)
            page.wait_for_timeout(1000)
            full = page.evaluate('window.testView.canvas.width')
            page.evaluate(RECORD)
            do('play')
            page.wait_for_function('()=>window.recorded', timeout=180000)
            frames = page.evaluate('window.frames_')
            page.wait_for_timeout(1500)
            # The first interval includes decoding the audio and building the sound source.
            body = frames[1:]
            report = {'run': label, 'frames': len(body), 'intervalMs': percentiles([f['ms'] for f in body]),
                      'poseMs': percentiles([f['pose'] for f in body]), 'drawMs': percentiles([f['draw'] for f in body]), 'gpuWaitMs': percentiles([f['gpu'] for f in body]),
                      'fullWidth': full, 'lowestWidth': min(f['width'] for f in body),
                      'widthAfter': page.evaluate('window.testView.canvas.width')}
            return frames, report

        frames, first = preview('built')

        def check(frames, report):
            early = [f for f in frames if .3 < f['t'] < CUT - .1]
            late = [f for f in frames if CUT + .1 < f['t'] < SECONDS - .05]
            assert early and late, (report, [(f['t'], round(f['ms'])) for f in frames])
            walked = math.dist(early[0]['hips'], late[-1]['hips'])
            assert walked > 1, ('character did not walk', walked)
            assert len({tuple(round(x, 2) for x in f['mouth']) for f in frames}) > 3, 'mouth did not move'
            # cam1 sits about 3 m from the hips; cam2 under 1 m from the head.
            assert all(math.dist(f['camera'], f['hips']) > 2 for f in early), 'first shot'
            assert all(math.dist(f['camera'], f['head']) < 1.5 for f in late), 'second shot'
            # A preview that runs well behind 60 FPS drops resolution, and gets it back afterwards.
            if report['intervalMs']['p50'] > 40 and report['frames'] > 20:
                assert report['lowestWidth'] < report['fullWidth'], report
            # Gap 18's governor may already hold the still preview below full size before Play on a slow GPU.
            assert report['widthAfter'] >= report['fullWidth'], report
            return round(walked, 2)

        walked = check(frames, first)

        for label, t in (('shot1', 1), ('shot2', 3)):
            put('time', t)
            page.evaluate("""async t=>{const C=await import('./js/cinematic.mjs'),v=window.testView;v.seekAnimation(t);
              const s=C.sample(v.cinematic,t);v.camera.position.fromArray(s.position);v.controls.target.fromArray(s.target);v.controls.update();}""", t)
            page.wait_for_timeout(1500)
            page.locator('#viewport-canvas').screenshot(path=str(out / f'gap6-scene-{label}.png'))

        saved = project()
        start = page.evaluate('performance.now()')
        do('render')
        expect(status).to_contain_text('AVI with sound', timeout=600000)
        render_ms = page.evaluate('performance.now()') - start
        avi = base64.b64decode(page.evaluate('window.saved.b'))
        assert avi[:4] == b'RIFF' and b'auds' in avi
        (out / 'gap6-scene.avi').write_bytes(avi)

        # The same scene again from the saved project.
        page.evaluate("b=>window.onNativeImport('Scene.scultaproject','',b)", saved)
        expect(panel.locator('[data-c=summary] li')).to_have_count(2)
        page.wait_for_timeout(3000)
        frames, again = preview('reopened')
        check(frames, again)

        rendered = int.from_bytes(avi[48:52], 'little')  # dwTotalFrames in the AVI main header
        report = {'scene': {'seconds': SECONDS, 'walkedM': walked, 'projectKiB': len(base64.b64decode(saved)) // 1024},
                  'preview': [first, again], 'render': {'frames': rendered, 'msPerFrame': round(render_ms / rendered, 1)},
                  'gl': 'SwiftShader', 'viewport': [390, 844]}
        (out / 'gap6-scene.json').write_text(json.dumps(report, indent=1))
        print(json.dumps(report, indent=1))
        assert not errors, errors
        browser.close()
    server.shutdown()
print('Scripted scene passed.')
