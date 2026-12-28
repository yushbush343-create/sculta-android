"""Kept simulations at 60 pictures a second: real clock, project size, draw cost and reload. Run like the other touch tests."""
import functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=1)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null'); reply = page.evaluate('window.result'); assert reply['ok'], (name, reply)
        return reply.get('result')
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    assert page.locator('#gap7-physics-sim-fps option').count() == 4
    call('phys_sim_start', {'kind': 'cloth', 'fps': 60})
    for _ in range(2): call('phys_sim_step', {'seconds': 2})
    kept = call('phys_sim_end', {'keep': True, 'animate': True})['value']; print(kept); assert kept['frames'] == 241 and kept['fps'] == 60, kept
    info = page.evaluate("""()=>{const v=window.__gap14.view(),r=v.renderer,film=[];v.modelRoot.traverse(o=>{if(/cloth_/.test(o.name))film.push(o)});
      const cost=()=>{r.info.autoReset=false;r.info.reset();v.studio.render();r.getContext().finish();return r.info.render.triangles};
      v.seekAnimation(1.5);const t=performance.now();for(let i=0;i<20;i++)v.applyAnimationPose(i/10);const pose=(performance.now()-t)/20;v.seekAnimation(1.5);const drawn=cost();const list=v.unseen;v.unseen=[];const all=cost();v.unseen=list;r.info.autoReset=true;
      const shown=film.filter(o=>o.scale.x>.5).length;return {count:film.length,index:new Set(film.map(o=>o.geometry.index)).size,uv:new Set(film.map(o=>o.geometry.getAttribute('uv'))).size,drawn,all,shown,pose,visible:film.every(o=>o.visible)}}""")
    print(info); assert info['count'] == 241 and info['shown'] == 1 and info['visible']; assert info['index'] == info['uv'] == 1, info; assert info['drawn'] < info['all'] / 20, info
    size = page.evaluate("async()=>(await window.__gap14.view().exportEditedGlb({project:true})).length"); print('project scene MB', round(size / 1e6, 1)); assert size < 12e6, size
    call('add_shape', {'kind': 'rock'}); call('rollback'); page.wait_for_timeout(1500)
    again = page.evaluate("()=>{const v=window.__gap14.view();const at=t=>{v.seekAnimation(t);const s=[];v.modelRoot.traverse(o=>{if(/cloth_/.test(o.name)&&o.scale.x>.5)s.push(o.name)});return s};return [at(0),at(1),at(3.99)]}"); print(again); assert all(len(x) == 1 for x in again) and len({x[0] for x in again}) == 3
    # Preview keeps to the clock, or runs in slow motion, but never too fast
    call('phys_sim_start', {'kind': 'soft'}); ran = page.evaluate("async()=>{const s=window.__gap7Physics.host.sim,t=performance.now();s.play();await new Promise(g=>setTimeout(g,2000));const real=(performance.now()-t)/1000;return [s.pause().seconds,real]}"); print('ran', ran); assert 0 < ran[0] <= ran[1] + .1
    call('phys_sim_end', {'keep': False}); assert not errors, errors
    print('film: passed'); browser.close()
