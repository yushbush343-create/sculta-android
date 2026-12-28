"""Long flipbook: seek time, layers and sound tracks by touch, drift after a seek and in the exported video. Needs FFmpeg (FFMPEG or on the path)."""
import array, functools, http.server, os, shutil, subprocess, tempfile, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
ffmpeg = os.getenv('FFMPEG') or shutil.which('ffmpeg'); folder = Path(tempfile.mkdtemp())
def run(*args): return subprocess.run([ffmpeg, '-v', 'error', '-y', *map(str, args)], check=True, capture_output=True).stdout
RATE, SECONDS, EVERY = 48000, 120, 20
# A short beep every 20 seconds: 1 kHz left, 12 kHz right. The right one only survives above the old 16 kHz.
beep = f'if(lt(mod(t,{EVERY}),0.25),0.6*sin(2*PI*%d*t),0)'
run('-f', 'lavfi', '-i', f"aevalsrc=exprs='{beep % 1000}|{beep % 12000}':s={RATE}:d={SECONDS}", folder / 'voice.flac')
run('-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=150', '-ac', '2', folder / 'big.wav')
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=1)
    page.set_default_timeout(60000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.add_init_script("window.sent=[];const s=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(when=0){if(this.context instanceof AudioContext){window.speaker=this.context;const d=this.buffer.getChannelData(0);sent.push({when,n:d.length,loud:d.findIndex(x=>Math.abs(x)>.05)})}return s.apply(this,arguments)}")
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null'); reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    # 3,600 frames of 24 shared drawings. The page turns red for a quarter second whenever the voice beeps.
    load = """async([frames,fps,every])=>{const m=await import('./js/flipbook.mjs'),c=await import('./js/flipbook-core.mjs');const ground={points:Array.from({length:60},(_,i)=>[i/60-.5,-.4]),layer:'back'};
      const art=Array.from({length:24},(_,k)=>c.frameOf({strokes:[ground,{points:[[0,0],[k/40-.3,.3]]}]}).strokes),red=c.frameOf({strokes:[{points:[[-1,-1],[1,-1],[1,1],[-1,1]],fill:true,color:'#ff0000',layer:'front'}]}).strokes;
      m.loadFlipbook({...c.newFlipbook(),fps,frames:Array.from({length:frames},(_,i)=>({hold:1,strokes:i%(every*fps)<fps/4?red:art[i%24]}))})}"""
    page.evaluate(load, [3600, 12, EVERY])
    page.evaluate("()=>{const b=document.querySelector('#flipbook-open');for(let e=b;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;b.click()}")
    seek = """async list=>{const s=document.querySelector('#flip-seek'),out=[];for(const n of list){const t=performance.now();s.value=n;s.dispatchEvent(new Event('input'));document.querySelector('#flip-page').getContext('2d').getImageData(0,0,1,1);out.push(performance.now()-t);await new Promise(requestAnimationFrame);
      const b=document.querySelector('#flip-frames [aria-pressed=true]'),r=b.getBoundingClientRect();if(b.getAttribute('aria-label')!=='Frame '+n||r.left<-1||r.right>innerWidth+1)throw Error('Frame '+n+' is not in view '+r.left);}
      return {median:out.sort((a,b)=>a-b)[out.length>>1],worst:out.at(-1),buttons:document.querySelectorAll('#flip-frames button').length}}"""
    spots = [1, 3600, 1800, 7, 2999, 301, 1200, 3333, 60, 2400, 900, 3599]
    page.evaluate(load, [300, 12, EVERY]); short = page.evaluate(seek, [1 + (n - 1) * 299 // 3599 for n in spots]); page.evaluate(load, [3600, 12, EVERY]); long = page.evaluate(seek, spots); print('seek 300:', short, '3600:', long)
    assert long['buttons'] <= 50 and long['median'] < 200, long
    page.evaluate("()=>document.querySelector('#flip-frames').scrollLeft=1e9"); page.wait_for_function("()=>document.querySelector('#flip-frames [aria-label=\"Frame 3600\"]')"); page.locator('#flip-frames [aria-label="Frame 3595"]').tap(); assert '3595 / 3600' in page.locator('#flip-count').inner_text()
    assert call('flipbook_get')['frameCount'] == 3600 and call('flipbook_get', {'from': 3500})['frames'][-1]['frame'] == 3600; call('flipbook_edit', {'action': 'copy', 'frame': 3000}); assert call('flipbook_get')['frameCount'] == 3601; call('flipbook_edit', {'action': 'undo'})
    # Layers by touch, and what covers what.
    page.evaluate("async()=>{const m=await import('./js/flipbook.mjs'),c=await import('./js/flipbook-core.mjs');const box=(layer,color)=>({points:[[-.2,-.2],[.2,-.2],[.2,.2],[-.2,.2]],fill:true,color,layer});m.loadFlipbook({version:1,fps:12,page:'wide',paper:'#ffffff',frames:[{strokes:[box('front','#0000ff'),box('back','#ff0000'),box('middle','#00ff00')]}]})}")
    page.evaluate("()=>document.querySelectorAll('#flipbook details').forEach(d=>d.open=true)")
    middle = lambda: page.evaluate("()=>{const c=document.querySelector('#flip-page');return [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data].slice(0,3)}"); do = lambda name: page.locator(f'#flipbook [data-do={name}]').tap()
    small = page.evaluate("()=>[...document.querySelectorAll('#flipbook button,#flipbook input:not([type=checkbox]),#flipbook select')].filter(b=>b.offsetParent&&b.offsetHeight<44&&b.type!=='file').map(b=>b.id||b.textContent)"); assert not small, small
    assert page.evaluate("()=>document.querySelector('#flipbook').scrollWidth<=innerWidth"), 'the panel is wider than the phone'
    assert middle() == [0, 0, 255]; page.select_option('#flip-layer', 'front'); do('layerBack'); assert middle() == [0, 255, 0]; do('layerBack'); page.select_option('#flip-layer', 'middle'); page.locator('#flip-layer-shown').uncheck(); assert middle() == [255, 0, 0]
    do('undo'); do('undo'); do('undo'); assert middle() == [0, 0, 255]; do('layerAdd'); page.fill('#flip-layer-name', 'Hair'); page.locator('#flip-layer-name').blur(); assert call('flipbook_get')['layers'][-1]['name'] == 'Hair'
    call('flipbook_edit', {'action': 'draw', 'frame': 1, 'strokes': [{'points': [[-.3, -.3], [.3, -.3], [.3, .3], [-.3, .3]], 'fill': True, 'color': '#ffff00', 'layer': 'layer-4'}]}); assert middle() == [255, 255, 0]; do('layerRemove'); assert middle() == [0, 0, 255]
    # Sounds: a full-quality file, a second one that is trimmed, moved and muted, then the drift after a seek.
    page.evaluate(load, [SECONDS * 4, 4, EVERY]); said = lambda words: page.wait_for_function("w=>document.querySelector('#flip-status').textContent.includes(w)", arg=words)
    page.select_option('#flip-kind', 'dialogue'); page.set_input_files('#flip-music', str(folder / 'voice.flac')); said('voice.flac plays under the film')
    page.set_input_files('#flip-music', str(folder / 'big.wav')); said('too big for a project'); print(page.locator('#flip-status').inner_text())
    page.fill('#flip-to', '5'); page.locator('#flip-to').blur(); page.evaluate(seek, [41]); do('here'); wave = page.locator('#flip-wave'); wave.scroll_into_view_if_needed(); b = wave.bounding_box(); was = call('flipbook_get')['tracks'][1]; assert was['start'] == 10 and was['to'] == 5, was
    page.mouse.move(b['x'] + 100, b['y'] + 30); page.mouse.down(); page.mouse.move(b['x'] + 100 + b['width'] / 4, b['y'] + 30, steps=4); page.mouse.up(); moved = call('flipbook_get')['tracks'][1]['start']; assert abs(moved - 15) < .1, moved
    page.locator('#flip-mute').check(); tracks = call('flipbook_get')['tracks']; assert [t.get('mute', False) for t in tracks] == [False, True] and tracks[0]['kind'] == 'dialogue', tracks
    page.evaluate(seek, [79 * 4 + 1]); page.evaluate('sent.length=0'); do('play'); page.wait_for_function('()=>sent.length>6', timeout=20000)
    seen = page.evaluate("""async()=>{const out=[],first=sent[0].when;for(let i=0;i<12;i++){await new Promise(g=>setTimeout(g,200));await new Promise(requestAnimationFrame);out.push([parseInt(document.querySelector('#flip-count').textContent)-1,79+speaker.currentTime-first])}return {out,sent,first,rate:speaker.sampleRate}}"""); do('play')
    at = 0
    for x in seen['sent']: assert abs(x['when'] - seen['first'] - at / RATE) < 1e-6, x; x['film'] = 79 + at / RATE; at += x['n']
    heard = [x['film'] + x['loud'] / RATE for x in seen['sent'] if x['loud'] >= 0][0]; drift = max(abs(f / 4 + .125 - t) for f, t in seen['out']); print('after a seek to 79 s the beep of 80 s is at', heard, 'and pictures are within', round(drift, 3), 's of the sound (a frame lasts 0.25 s)'); assert abs(heard - 80) < .001 and drift < .2, seen['out']
    # The exported video, read by another program.
    with page.expect_download(timeout=100000) as got: do('video')
    video = folder / 'film.video'; shutil.copy(got.value.path(), video); print('video MB', round(video.stat().st_size / 1e6, 1))
    pictures = run('-i', video, '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'); red = [i / 4 for i in range(len(pictures) // 3) if pictures[3 * i] > 150 and pictures[3 * i + 1] < 90]
    sound = array.array('h', run('-i', video, '-map', '0:a', '-ac', '2', '-ar', RATE, '-f', 's16le', '-')); left, right = sound[::2], sound[1::2]; beeps = [next(i for i in range(int(max(0, t - .5) * RATE), len(left)) if abs(left[i]) > 3000) / RATE for t in range(0, SECONDS, EVERY)]
    print('red pictures at', red, 'beeps at', [round(x, 3) for x in beeps], 'length', len(left) / RATE); assert red == list(range(0, SECONDS, EVERY)) and all(abs(x - t) < .03 for x, t in zip(beeps, red)); assert abs(len(left) / RATE - SECONDS) < .1
    assert max(map(abs, right[20 * RATE:20 * RATE + 9000])) > 9000, 'the 12 kHz side is gone'
    # The project keeps all of it, the file as it was.
    call('flipbook_edit', {'action': 'track', 'track': tracks[1]['track'], 'remove': True}); page.evaluate("async()=>{const m=await import('./js/flipbook.mjs');window.kept=m.flipbookData()}"); call('add_shape', {'kind': 'rock'}); call('flipbook_edit', {'action': 'clear'}); call('rollback')
    same = page.evaluate("async()=>{const m=await import('./js/flipbook.mjs'),b=m.flipbookData();return [b.frames.length,b.tracks[0].data===kept.tracks[0].data,atob(b.tracks[0].data).length]}"); print('reopened', same); assert same == [1, True, (folder / 'voice.flac').stat().st_size] or same == [SECONDS * 4, True, (folder / 'voice.flac').stat().st_size], same
    assert not errors, errors
    print('long flipbook: passed'); browser.close()
shutil.rmtree(folder)
