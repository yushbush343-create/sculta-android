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
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    result=page.evaluate("""async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const canvas=document.createElement('canvas'),container=document.createElement('div');
      document.body.append(container);container.append(canvas);
      const v=new ScultaViewport({container,canvas});
      container.style.cssText='width:240px;height:180px';
      v.resize();
      const image=document.createElement('canvas');
      image.width=image.height=512;
      const texture=new T.CanvasTexture(image);
      const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:texture}));
      mesh.name='PreviewTest';
      v.modelRoot=new T.Group(); v.modelRoot.add(mesh);v.scene.add(v.modelRoot);
      v.prepareEditableMeshes();v.fit();
      const before=await v.exportEditedGlb({project:true});
      const full=canvas.width;
      v.setPerformance({name:'battery'});
      v.updatePerformance(performance.now(),false);
      const small=canvas.width;
      const png=await v.exportPngBytes();
      const after=await v.exportEditedGlb({project:true});
      const equal=before.length===after.length && before.every((n,i)=>after[i]===n);
      const restored=canvas.width===small;
      v.studio.update({shadows:true});
      v.setPerformance({name:'balanced'});
      v.updatePerformance(performance.now(),true);
      if(canvas.width>=full || v.renderer.shadowMap.enabled) throw Error('Navigation did not reduce detail');
      v.updatePerformance(performance.now(),false);
      if(canvas.width!==full || !v.renderer.shadowMap.enabled) throw Error('Stationary quality did not return');
      v.setPerformance({name:'quality'});
      v.updatePerformance(performance.now(),false);
      const reset=canvas.width;
      await v.setModel(after,{project:true});
      const loaded=v.modelRoot.getObjectByName('PreviewTest');
      const result={full,small,reset,restored,equal,png:new DataView(png.buffer).getUint32(16),
        width:loaded.material.map.image.width,vertices:loaded.geometry.attributes.position.count};
      v.dispose();container.remove();
      return result;
    }""")
    print(result)
    assert result['small']<result['full']==result['png']==result['reset']
    assert result['equal'] and result['restored'] and result['width']==512 and result['vertices']==24
    assert not errors
