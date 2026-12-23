"""G6.22: a baked walk moves a generated person's skirt (the existing bone chains) and their cape (the existing wardrobe cloth, stepped
at 30 keys a second), and the skirt's motion is in the GLB. usage: python3 tests/procedural-cloth.py [picture.png]"""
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
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html');page.wait_for_selector('#run-button:enabled')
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
    png=page.evaluate("""async()=>{const T=await import('./vendor/three/build/three.module.js'),W=await import('./js/wardrobe.mjs'),v=window.testView;v.stopAnimation?.();v.pauseAnimation?.();
      v.seekAnimation(0);const [mesh,s]=[...v.riggedMeshes][0],state=W.outfit(mesh);W.reset(mesh,state);const lag=[];
      for(let k=0;k<=110;k++){v.seekAnimation(k/30);v.modelRoot.updateMatrixWorld(true);W.advance(mesh,state,1/60,true);W.advance(mesh,state,1/60,true);
        if(k%15===0){let z=0,n=0;v.modelRoot.traverse(m=>{if(m.name==='Cape'){const a=m.geometry.attributes.position,q=new T.Vector3();for(let i=0;i<a.count;i++){q.fromBufferAttribute(a,i).applyMatrix4(m.matrixWorld);z+=q.z;n++;}}});lag.push(+(s.bones.values().next().value.matrixWorld.elements[14]-z/n).toFixed(2));}}
      console.log(lag);window.lag=lag;
      const h=new T.Vector3().setFromMatrixPosition(s.bones.values().next().value.matrixWorld),c=new T.PerspectiveCamera(35,4/3,.01,100);c.position.set(h.x+3.2,h.y+.4,h.z-1.2);c.lookAt(h.x,h.y,h.z);v.renderer.setSize(640,480,false);v.renderer.render(v.scene,c);return v.renderer.domElement.toDataURL('image/png').split(',')[1];}""")
    lag=page.evaluate('window.lag')
    assert all(0<x<.25 for x in lag), lag   # the cape trails the hips and stays on the shoulders
    if len(sys.argv)>1: Path(sys.argv[1]).write_bytes(base64.b64decode(png))
    page.evaluate("()=>{window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}}")
    page.select_option('#export-format','glb');page.click('#export-button');page.wait_for_function('()=>!!window.bytes')
    raw=base64.b64decode(page.evaluate('window.bytes'));doc=json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
    skirted={doc['nodes'][c['target']['node']]['name'] for a in doc['animations'] for c in a['channels'] if 'Skirt' in doc['nodes'][c['target']['node']]['name']}
    assert skirted, [a.get('name') for a in doc['animations']]
    assert not errs, errs
    b.close()
    print('PASS skirt turns',[round(t) for t in turns],'cape lag',lag,'skirt bones in GLB',len(skirted))
