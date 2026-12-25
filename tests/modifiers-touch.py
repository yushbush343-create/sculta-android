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
    page.on('dialog',lambda dialog:dialog.accept())
    page.set_default_timeout(18000)
    errors=[]
    page.on('pageerror',lambda e: (print('ERROR',e),errors.append(str(e))))
    page.on('console',lambda m: print(m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    import json, base64, sys
    page.evaluate('window.NativeBridge={saveExport:(n,m,b)=>window.snapshot=b}')
    page.tap('#reset-button')
    page.fill('#code-editor','block = box(2,2,2)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.select_option('#workspace','model')
    page.locator('.scene-item').last.tap()
    def add(name):
        page.tap('#add-'+name+'-modifier',timeout=4000)
    def export(fmt):
        page.evaluate('window.snapshot=null')
        page.select_option('#export-format',fmt)
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.snapshot')
        return page.evaluate('window.snapshot')
    def glb():
        return base64.b64decode(export('glb'))
    def restore(snapshot):
        page.evaluate("b=>window.onNativeImport('stack.scultaproject','',b)",snapshot)
    cards=page.locator('.modifier-card')
    add('subdivision')
    add('smooth')
    assert cards.count()==2,page.inner_text('#toast')
    before=glb()
    cards.last.locator('[data-modifier-action=up]').tap()
    after=glb()
    assert after!=before
    saved=export('scultaproject')
    page.tap('#undo-button')
    assert glb()==before
    page.tap('#redo-button')
    assert glb()==after
    restore(saved)
    assert cards.count()==2
    assert glb()==after
    page.tap('#apply-modifiers')
    page.wait_for_selector('.modifier-card',state='detached')
    assert glb()==after
    page.tap('#undo-button')
    assert cards.count()==2
    for name in ['array','decimate','solidify']:
        restore(saved)
        add(name)
        assert cards.count()==3,page.inner_text('#toast')
        data=glb()
        restore(export('scultaproject'))
        assert glb()==data
    page.tap('#reset-button')
    page.fill('#code-editor','part = box(2,2,2)\ncutter = box(2,2,2) | move(1,0,0)')
    page.tap('#run-button')
    page.wait_for_selector('#run-button:enabled')
    page.locator('.scene-item').filter(has_text='part').last.tap()
    assert page.locator('#mod-target option:checked').inner_text().endswith('cutter')
    add('boolean')
    cards.first.locator('[data-modifier-action=refresh]').tap()
    assert 'cutter' in cards.first.inner_text()
    assert cards.count()==1,page.inner_text('#toast')
    cards.first.locator('[data-modifier-prop=operation]').select_option('add')
    assert cards.first.locator('[data-modifier-prop=operation]').input_value()=='add'
    union=glb()
    restore(export('scultaproject'))
    assert glb()==union
    cards.first.locator('[data-modifier-action=remove]').tap()
    add('shrinkwrap')
    assert cards.count()==1,page.inner_text('#toast')
    assert 'SHRINKWRAP' in cards.first.inner_text()
    # Test closed solids with independent target transforms and failed evaluation.
    result=page.evaluate("""async()=>{
      const T=await import('/vendor/three/build/three.module.js');
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const container=document.createElement('div'),canvas=document.createElement('canvas');
      document.body.append(container); container.append(canvas);
      const v=new ScultaViewport({container,canvas});
      const a=new T.Mesh(new T.BoxGeometry(2,2,2),new T.MeshStandardMaterial());
      const b=a.clone();b.geometry=a.geometry.clone();b.position.x=1;
      v.modelRoot=new T.Group();v.modelRoot.add(a,b);v.scene.add(v.modelRoot);
      v.prepareEditableMeshes();v.setSelection(a);
      const mod=v.addModifier('boolean',b.uuid);
      const shape=()=>Array.from(v.selectedObject.geometry.attributes.position.array).join();
      const original=shape();
      v.changeModifier(mod.id,{live:true});
      v.setSelection(b);v.applyTransform({values:[.25,0,0]});v.setSelection(a);
      if(shape()===original) throw Error('Live target did not update');
      v.stepHistory('undo');
      if(shape()!==original) throw Error('Live undo failed');
      v.changeModifier(mod.id,{operation:'add'});
      v.stepHistory('undo');
      const count=v.editHistory.length;
      let rejected=false;
      try { v.addModifier('boolean',b.uuid,'intersect'); } catch { rejected=true; }
      const safe=rejected && v.editHistory.length===count && v.editRedoHistory.length===1 && original===shape();
      const bytes=await v.exportEditedGlb({project:true});
      await v.setModel(bytes,{project:true});
      const saved=v.selectedModifierStack()[0];
      v.changeModifier(saved.id,{operation:'subtract'});
      const restored=original===shape();
      v.addModifier('shrinkwrap',v.modelRoot.children.find(o=>o!==v.selectedObject && o.isMesh).uuid);
      const wrapped=shape()!==original;
      v.dispose();container.remove();
      return {safe,restored,wrapped};
    }""")
    assert all(result.values()),result
    if len(sys.argv)>1: Path(sys.argv[1]).write_bytes(after)
    assert not errors
    print('PASS all seven modifiers, reorder, undo/redo, restore and apply')
