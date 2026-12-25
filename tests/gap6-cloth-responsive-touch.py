"""Gap6 cloth first Play and post-edit responsiveness, mobile Chromium (not physical Android).

Run CHROMIUM_EXECUTABLE_PATH=/tmp/chromium python tests/gap6-cloth-responsive-touch.py.
This exercises the real Play/Stop UI and scene, not playCloth's synchronous export helper.
The opened page is instrumented with a microtask-boundary pose-call counter: it detects a
whole clip evaluated in a single event-loop turn independently of software GPU cost.
Long tasks, RAF gaps and elapsed wait are observational diagnostics; they vary by host.
"""
import functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),
            args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(viewport={'width':390, 'height':844}, is_mobile=True, has_touch=True, device_scale_factor=1)
        page.set_default_timeout(300000)
        errors=[]
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('#run-button:enabled')
        page.evaluate('''async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'), original=ScultaViewport.prototype.setSelection;
          ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}''')
        page.select_option('#workspace', 'animate')
        page.tap('#original-character summary')
        page.evaluate('''()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='Student'));
          s.value='Student';s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));}''')
        page.once('dialog', lambda d:d.accept())
        page.tap('#original-create')
        page.wait_for_function('()=>window.testView?.riggedMeshes.size>0')
        page.wait_for_timeout(2500)
        page.tap('#procedural-panel > summary')
        page.select_option('#procedural-panel [name=preset]', 'walk')
        page.tap('#procedural-panel [data-do=bake]')
        page.wait_for_function("()=>document.querySelector('#procedural-panel output').textContent.includes('Baked')")
        page.evaluate('''()=>{const d=document.querySelector('#wardrobe');d.open=true;
          for(let a=d;a;a=a.parentElement) if(a.tagName==='DETAILS') a.open=true;window.testView.seekAnimation(0)}''')
        page.check('#wear-cape')
        page.select_option('#wear-hair','none')
        page.select_option('#wear-fabric','cotton')
        page.tap('[data-wear=fit]')
        page.wait_for_function('()=>{let found=false;window.testView.modelRoot.traverse(m=>{if(m.name==="Cape")found=true});return found}')
        page.evaluate('()=>window.testView.seekAnimation(0)')
        page.wait_for_timeout(1200)
        page.evaluate('''async()=>{
          const v=window.testView,T=await import('./vendor/three/build/three.module.js');
          window.capeNow=()=>{v.modelRoot.updateMatrixWorld(true);const a=[],q=new T.Vector3();v.modelRoot.traverse(m=>{
            if(m.name==='Cape'){const p=m.geometry.attributes.position;for(let i=0;i<p.count;i++)a.push(...q.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld).toArray())}});return a;};
          window.far=(a,b)=>a.length===b.length?Math.max(0,...Array.from({length:a.length/3},(_,i)=>Math.hypot(a[3*i]-b[3*i],a[3*i+1]-b[3*i+1],a[3*i+2]-b[3*i+2]))):Infinity;
          const original=v.applyAnimationPose;
          v.applyAnimationPose=function(...args){
            const probe=window.probe;
            if(probe?.active){if(probe.batch===0)queueMicrotask(()=>{probe.maxBatch=Math.max(probe.maxBatch,probe.batch);probe.batch=0;});probe.batch++;probe.calls++;}
            return original.apply(this,args);
          };
          window.armProbe=(cancel=false)=>{
            const probe=window.probe={active:false,cancel,start:null,ready:null,done:false,previous:null,maxBatch:0,batch:0,calls:0,
              gaps:[],longTasks:[],prepTimes:[],progress:[],labels:[],playingTimes:[],cancelled:false};
            const obs=new PerformanceObserver(list=>{for(const entry of list.getEntries())if(probe.active&&entry.startTime>=probe.start)probe.longTasks.push(entry.duration)});
            obs.observe({entryTypes:['longtask']});probe.finish=()=>{probe.active=false;probe.done=true;obs.disconnect();};
            document.querySelector('#animation-play').addEventListener('click',()=>{
              probe.start=performance.now();probe.previous=probe.start;probe.active=true;
              const tick=()=>{const now=performance.now(),state=v.describeAnimation(),label=document.querySelector('#animation-status').textContent;
                probe.gaps.push(now-probe.previous);probe.previous=now;
                if(state.clothPreparing){probe.prepTimes.push(v.animationCurrentTime);probe.progress.push(state.clothProgress);probe.labels.push(label);}
                if(probe.cancel&&state.clothPreparing&&!probe.cancelled){
                  // Real Stop UI click, scheduled on first observed preparation frame to avoid host-dependent driver latency.
                  document.querySelector('#animation-stop').click();probe.cancelled=true;
                }
                if(v.animationPlaying&&!state.clothPreparing&&v.clothPlayed){if(probe.ready===null)probe.ready=now-probe.start;probe.playingTimes.push(v.animationCurrentTime);}
                if(probe.cancelled&&!v.animationPlaying&&!state.clothPreparing||!probe.cancel&&probe.ready!==null&&probe.playingTimes.length>=3||now-probe.start>120000){
                  // flush PerformanceObserver/microtask callbacks before stopping probe
                  setTimeout(probe.finish,0);
                }else requestAnimationFrame(tick);
              };requestAnimationFrame(tick);
            },{capture:true,once:true});
          };
          window.probeResult=()=>{const p=window.probe;return {readyMs:p.ready,maxBatch:p.maxBatch,poseCalls:p.calls,rafGaps:p.gaps,
             longTasks:p.longTasks,progress:p.progress,prepTimes:p.prepTimes,labels:p.labels,playingTimes:p.playingTimes,cancelled:p.cancelled,
             playing:v.animationPlaying,preparing:!!v.describeAnimation().clothPreparing,head:v.animationCurrentTime}};
        }''')
        def play(label,cancel=False):
            page.evaluate('(cancel)=>window.armProbe(cancel)',cancel)
            page.tap('#animation-play')
            page.wait_for_function('()=>window.probe.done', timeout=180000)
            result=page.evaluate('()=>window.probeResult()')
            print(label,json.dumps(result),flush=True)
            return result
        first=play('first-play')
        assert first['maxBatch']<=32, f"whole clip blocked one event-loop turn ({first['maxBatch']} pose calls)"
        assert first['progress'] and len(first['progress'])>1, 'no visible preparing frames'
        assert any('PREPARING' in t for t in first['labels']), first
        assert first['progress'][-1]>first['progress'][0] and all(a<=b for a,b in zip(first['progress'],first['progress'][1:])), first
        assert max(first['prepTimes'])-min(first['prepTimes'])<1e-6, 'timeline advanced before cloth was ready'
        assert first['readyMs'] is not None and first['playingTimes'][-1]>first['playingTimes'][0], first
        page.tap('#animation-stop')
        page.evaluate('()=>window.testView.seekAnimation(1.5)')
        drape=page.evaluate('()=>capeNow()')
        page.evaluate('()=>window.testView.seekAnimation(0)')
        page.evaluate('''()=>{const v=window.testView;v.seekAnimation(1.5)}''')
        assert page.evaluate('(before)=>far(before,capeNow())',drape)<1e-6
        page.evaluate('()=>window.testView.seekAnimation(0)')
        warm=play('cached-play')
        assert warm['maxBatch']<=32 and not warm['progress'] and warm['readyMs'] is not None, warm
        page.tap('#animation-stop')
        page.evaluate('()=>window.testView.seekAnimation(0)')
        # Change the actual procedural gait and rebake via the panel, not internal cache manipulation.
        page.locator('#procedural-panel [name=s-speed]').first.fill('0.9')
        page.locator('#procedural-panel [name=s-speed]').first.press('Tab')
        page.tap('#procedural-panel [data-do=bake]')
        page.wait_for_function("()=>document.querySelector('#procedural-panel output').textContent.includes('Baked')")
        page.evaluate('()=>window.testView.seekAnimation(0)')
        cancelled=play('edited-play-cancel',True)
        assert cancelled['maxBatch']<=32 and cancelled['cancelled'] and not cancelled['playing'] and not cancelled['preparing'],cancelled
        assert abs(cancelled['head'])<1e-6, cancelled
        page.wait_for_timeout(500)
        assert page.evaluate('()=>!window.testView.animationPlaying&&!window.testView.describeAnimation().clothPreparing')
        retry=play('edited-play-retry')
        assert retry['progress'] and retry['maxBatch']<=32 and retry['readyMs'] is not None, retry
        page.tap('#animation-stop')
        page.evaluate('()=>window.testView.seekAnimation(1.5)')
        assert page.evaluate('(before)=>far(before,capeNow())',drape)>0.04, 'edited animation incorrectly reused stale bake'
        # Reuse actual exported GLB independently decoded by Three loader, compare the editor timeline's cape.
        page.evaluate('()=>{window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}}')
        page.evaluate('()=>{const v=window.testView;v.selectImportedClip(v.importedClips.length);v.seekAnimation(0)}')
        page.select_option('#export-format','glb');page.tap('#export-button');page.wait_for_function('()=>!!window.bytes')
        again=page.evaluate('''async()=>{const T=await import('./vendor/three/build/three.module.js'),{GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js'),v=window.testView;
          (await import('./js/cloth-bake.mjs')).playCloth(v,true);
          const gltf=await new GLTFLoader().parseAsync(Uint8Array.from(atob(window.bytes),c=>c.charCodeAt(0)).buffer,'');
          const capes=[];gltf.scene.traverse(m=>{if(m.name.startsWith('Cape')&&m.isMesh)capes.push(m)});
          const clip=gltf.animations.find(c=>c.name==='Timeline'),mixer=new T.AnimationMixer(gltf.scene);mixer.clipAction(clip).setLoop(T.LoopOnce).play().clampWhenFinished=true;
          const worst=[];for(const k of [0,17,45,90,clip.duration*30|0]){const t=Math.fround(clip.duration*k/Math.round(clip.duration*30));mixer.setTime(t);gltf.scene.updateMatrixWorld(true);
            const got=[],q=new T.Vector3();for(const m of capes){const p=m.geometry.attributes.position,d=m.geometry.morphAttributes.position;for(let i=0;i<p.count;i++){q.fromBufferAttribute(p,i);m.morphTargetInfluences.forEach((w,n)=>{if(w)q.addScaledVector(new T.Vector3().fromBufferAttribute(d[n],i),w)});got.push(...q.applyMatrix4(m.matrixWorld).toArray())}};
            v.seekAnimation(t);worst.push(far(got,capeNow()))}return {worst,duration:clip.duration,targets:capes[0].geometry.morphAttributes.position.length,live:capeNow().length/3};}''')
        print('GLB',json.dumps(again),flush=True)
        assert max(again['worst'])<=1e-4, again
        assert not errors,errors
        browser.close()
        print('PASS responsive first/repeated Play, cancellation, edited rebake and GLB',flush=True)
finally:
    server.shutdown()
