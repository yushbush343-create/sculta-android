"""Run with Python Playwright and Chromium after preparing Android assets."""
from pathlib import Path
import functools, base64, sys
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
    page.on('console',lambda m: print(m.text[:200]) if m.type=='error' else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    page.tap('[data-view=front]')
    page.tap('[data-component-mode=edge]')
    page.tap('#multi-pick',timeout=2500)
    canvas=page.locator('#viewport-canvas')
    canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})")
    page.wait_for_timeout(500)
    rect=canvas.bounding_box()
    page.touchscreen.tap(rect['x']+rect['width']/2,rect['y']+rect['height']/2)
    page.check('#preview-mesh')
    page.tap('[data-mesh-tool=loop]')
    assert 'Preview' in page.inner_text('#tool-report')
    page.uncheck('#preview-mesh')
    page.tap('[data-mesh-tool=loop]')
    print(page.inner_text('#tool-report'))
    assert 'triangles' in page.inner_text('#tool-report')
    page.tap('#undo-edit-button')
    page.tap('#redo-button')
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.data=b}')
    page.select_option('#export-format','scultaproject')
    page.tap('#export-button')
    page.wait_for_function('()=>!!window.data')
    page.evaluate("()=>window.onNativeImport('cut.scultaproject','',window.data)")
    assert 'Opened project' in page.inner_text('#toast')
    if len(sys.argv)>1:
        page.evaluate('window.data=null')
        page.select_option('#export-format','glb')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.data')
        Path(sys.argv[1]).write_bytes(base64.b64decode(page.evaluate('window.data')))
    result=page.evaluate("""async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const container=document.createElement('div'),canvas=document.createElement('canvas');
      document.body.append(container); container.append(canvas);
      const v=new ScultaViewport({container,canvas});
      const mesh=new T.Mesh(new T.PlaneGeometry(),new T.MeshStandardMaterial());
      v.modelRoot=new T.Group();v.modelRoot.add(mesh);v.scene.add(v.modelRoot);
      v.prepareEditableMeshes();v.setSelection(mesh);v.setComponentMode('edge');
      v.componentSelections.edge.add(0);
      const snapshot=()=>JSON.stringify([mesh.geometry.index.array.join(),mesh.geometry.attributes.position.array.join(),mesh.geometry.attributes.uv.array.join()]);
      const before=snapshot();
      v.applyModelTool('ring',{fraction:.5});
      if(mesh.geometry.index.count!==12) throw Error('Ring failed');
      const panelBytes=await v.exportEditedGlb({project:true});
      v.stepHistory('undo');
      if(snapshot()!==before) throw Error('Undo ring failed');
      v.setComponentMode('face');
      v.componentSelections.face.add(0);
      mesh.userData.scultaMask=Float32Array.of(0,1,0,1);
      v.applyModelTool('refine',{});
      if(!mesh.userData.scultaMask.includes(.5)) throw Error('Midpoint mask missing');
      v.stepHistory('undo');
      if(mesh.userData.scultaMask.length!==4) throw Error('Undo mask failed');
      v.stepHistory('redo');
      if(mesh.userData.scultaMask.length!==7) throw Error('Redo mask failed');
      v.stepHistory('undo');
      delete mesh.userData.scultaMask;
      v.updateSculptMaskDisplay(mesh);
      v.setComponentMode('edge');
      v.componentSelections.edge.add(0);
      v.applyModelTool('loop',{axis:1,fraction:.5});
      const cut=snapshot();
      v.stepHistory('undo');
      const undo=snapshot()===before && v.componentSelections.edge.has(0);
      v.stepHistory('redo');
      const redo=snapshot()===cut;
      const bytes=await v.exportEditedGlb({project:true});
      await v.setModel(bytes,{project:true});
      const uvCount=v.selectedObject.geometry.attributes.uv.count;
      await v.setModel(panelBytes,{project:true});
      v.setComponentMode('edge');
      v.componentSelections.edge.add(0);
      if(v.applyModelTool('ring',{fraction:.5})<=4) throw Error('Reopened ring failed');
      v.dispose();container.remove();
      return {undo,redo,uvCount};
    }""")
    assert result==dict(undo=True,redo=True,uvCount=7),result
    assert not errors
    print('PASS loop cut, UV undo, redo and reopening')
