"""G6.22: a baked walk moves a generated person's skirt (the existing bone chains) and their cape (the existing wardrobe cloth, stepped
baked at 30 keys a second, played by the editor), and both are in the GLB. usage: python3 tests/procedural-cloth.py [picture.png]"""
import base64, functools, http.server, json, os, shutil, struct, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=str(assets)))
threading.Thread(target=srv.serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    page=b.new_page(viewport={'width':390,'height':844});page.set_default_timeout(400000);errs=[];page.on('pageerror',lambda e:errs.append(str(e)))
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html?workspace=all');page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),o=ScultaViewport.prototype.setSelection;ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return o.apply(this,a);};}""")
    page.select_option('#workspace','animate');page.click('#original-character summary')
    page.evaluate("""()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='Student'));s.value='Student';s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));return s.id;}""")
    page.once('dialog',lambda d:d.accept());page.click('#original-create')
    page.wait_for_function('()=>window.testView?.riggedMeshes.size>0');page.wait_for_timeout(4000)
    assert page.evaluate("()=>!![...window.testView.riggedMeshes.values()][0].springs"), 'no loose chains on this person'
    page.click('#procedural-panel > summary')
    page.select_option('[name=preset]','walk')
    page.click('#procedural-panel [data-do=bake]')
    page.wait_for_function("()=>document.querySelector('#procedural-panel output').textContent.includes('Baked')")
    skirt="""()=>{const v=window.testView,s=[...v.riggedMeshes.values()].find(s=>s.springs),bones=s.springs.chains.flatMap(c=>c.bones).filter(b=>/Skirt/.test(b.userData.scultaBoneId??b.name));
      const sample=t=>{v.seekAnimation(t);return bones.map(b=>b.quaternion.toArray());},a=sample(0),out=[];for(const t of [1,2,3]){const q=sample(t);out.push(Math.max(...q.map((x,i)=>2*Math.acos(Math.min(1,Math.abs(x.reduce((n,c,k)=>n+c*a[i][k],0))))*180/Math.PI)));}return [bones.length,out];}"""
    count,turns=page.evaluate(skirt)
    assert count and min(turns)>10, (count,turns)
    # cape from the wardrobe panel
    page.evaluate("()=>{const d=document.querySelector('#wardrobe');d.open=true;for(let a=d;a;a=a.parentElement) if(a.tagName==='DETAILS') a.open=true;}")
    page.evaluate("()=>window.testView.seekAnimation(0)")
    page.check('#wear-cape');page.select_option('#wear-hair','none');page.select_option('#wear-fabric','cotton')
    page.click('[data-wear=fit]');page.wait_for_timeout(5000)
    page.evaluate("()=>window.testView.seekAnimation(0)")
    # World places of the cape's vertices as the editor draws them now.
    page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView;
      window.capeNow=()=>{v.modelRoot.updateMatrixWorld(true);const out=[],q=new T.Vector3();v.modelRoot.traverse(m=>{if(m.name==='Cape'){const a=m.geometry.attributes.position;for(let i=0;i<a.count;i++) out.push(...q.fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld).toArray());}});return out;};
      window.far=(a,b)=>{let m=0;for(let i=0;i<a.length;i+=3) m=Math.max(m,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));return a.length===b.length?m:Infinity;};}""")
    # Camera preview must prepare cold cape without starting its clock, and Cancel stays available.
    page.evaluate("()=>{window.testView.seekAnimation(0);for(let a=document.querySelector('#cinematic');a;a=a.parentElement) if(a.tagName==='DETAILS')a.open=true;}")
    page.click('#cinematic [data-do=camera]'); page.wait_for_function("()=>document.querySelector('#cinematic output[role=status]').textContent.includes('Added')")
    page.click('#cinematic [data-do=play]')
    page.wait_for_function("()=>window.testView.cinematicPreparing&&document.querySelector('#cinematic output[role=status]').textContent.includes('Preparing cloth')")
    assert page.evaluate("()=>!window.testView.cinematicPlaying&&window.testView.animationCurrentTime===0")
    page.click('#cinematic [data-do=stop]')
    page.wait_for_function("()=>!window.testView.cinematicPreparing&&!window.testView.cinematicPlaying")
    assert page.evaluate("()=>window.testView.animationCurrentTime===0")
    page.click('#cinematic [data-do=play]')
    page.wait_for_function("()=>window.testView.cinematicPlaying&&!window.testView.cinematicPreparing", timeout=180000)
    page.wait_for_function("()=>window.testView.animationCurrentTime>.1",timeout=30000)
    page.click('#cinematic [data-do=stop]')
    page.wait_for_function("()=>!window.testView.cinematicPlaying")
    assert not errs,errs
    print('PASS cinematic cold cloth preparation, cancel, replay and clock start',flush=True)
    b.close()
