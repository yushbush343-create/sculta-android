"""Actual Chromium touch, editor workspace preferences and accessibility checks.
Run after preparing assets: python tests/gap17-mobile-touch.py.
Optional SCULTA_GAP17_EVIDENCE=/tmp/gap17-evidence records actual screenshots and JSON audit.
"""
from pathlib import Path
import functools, http.server, threading, shutil, os, json, base64
from playwright.sync_api import sync_playwright
assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
evidence=Path(os.getenv('SCULTA_GAP17_EVIDENCE','/tmp/gap17-evidence'))
evidence.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--enable-unsafe-swiftshader','--use-angle=swiftshader','--no-sandbox'])
    page=b.new_page(has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(45000)
    errors=[];page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGE ERROR',e,flush=True)));page.on('console',lambda m:print('CONSOLE',m.text[:300],flush=True) if m.type in ['error','warning'] else None)
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all');print('navigated',flush=True)
    page.wait_for_selector('#gap17-layout');print('mounted',flush=True)
    page.wait_for_selector('.scene-item')
    page.wait_for_selector('#run-button:enabled')
    assert page.evaluate("document.querySelector('.workspace').firstElementChild.matches('.preview-panel')")
    page.tap('#gap17-jump')
    assert page.evaluate("document.activeElement.id")=='viewport-canvas'
    page.locator('.preview-panel').evaluate("(x)=>x.scrollIntoView({block:'start'})")
    page.screenshot(path=str(evidence/'viewport-first.png'))
    original=page.input_value('#code-editor')
    page.tap('#commands')
    page.fill('#command-query','scene management')
    assert page.locator('.gap17-command-row').filter(has_text='Scene management').count()
    page.fill('#command-query','addons')
    assert page.locator('.gap17-command-row').filter(has_text='Addons').count()
    page.fill('#command-query','extrude face')
    row=page.locator('.gap17-command-row').filter(has_text='Extrude').first
    row.wait_for()
    row.locator('.gap17-star').tap()
    assert row.locator('.gap17-star').get_attribute('aria-pressed')=='true'
    page.screenshot(path=str(evidence/'command-palette.png'))
    page.locator('#command-box input[type=checkbox]').check()
    assert page.locator('.gap17-command-row').count()==1
    page.keyboard.press('Escape')
    assert page.locator('#gap17-favorites button').count()==1
    page.tap('#gap17-favorites button')
    assert page.input_value('#workspace')=='model'
    assert page.input_value('#code-editor')==original
    # Collapsed panel state and non-execution; state is local, geometry remains unchanged.
    panel=page.locator('.mesh-edit-panel > .fold-section')
    panel.tap(); assert panel.get_attribute('aria-expanded')=='false'
    page.select_option('#workspace','rig')
    page.select_option('#workspace','model')
    assert panel.get_attribute('aria-expanded')=='false'
    page.tap('#gap17-layout')
    page.select_option('#gap17-density','comfortable')
    # Reorder actual panel DOM positions; no geometry or listener replacement.
    initial_order=page.locator('.preview-panel > [data-gap17-panel]').evaluate_all("xs=>xs.map(x=>x.dataset.gap17Panel)")
    assert len(initial_order)>1
    page.select_option('#gap17-panel-order',initial_order[1])
    page.tap('#gap17-panel-earlier')
    after_order=page.locator('.preview-panel > [data-gap17-panel]').evaluate_all("xs=>xs.map(x=>x.dataset.gap17Panel)")
    assert after_order[:2]==initial_order[:2][::-1],(initial_order,after_order)
    page.select_option('#gap17-dock','right')
    page.select_option('#gap17-split','viewport')
    page.select_option('#gap17-one','pan')
    page.select_option('#gap17-two','zoom-orbit')
    page.select_option('#gap17-key-find','f')
    assert 'conflict' in page.locator('#gap17-setting-status').inner_text().lower()
    assert page.input_value('#gap17-key-find')=='ctrl+k'
    page.select_option('#gap17-key-find','h')
    # Persist actual named layout, alter one setting then restore it.
    page.fill('#gap17-preset-name','Artist')
    page.tap('#gap17-preset-save')
    page.select_option('#gap17-density','standard')
    page.select_option('#gap17-preset-select','Artist')
    page.tap('#gap17-preset-apply')
    assert page.input_value('#gap17-density')=='comfortable'
    page.select_option('#gap17-navigation-scope','model')
    page.select_option('#gap17-one','orbit')
    page.select_option('#gap17-navigation-scope','all')
    assert page.input_value('#gap17-one')=='pan'
    page.select_option('#gap17-navigation-scope','model')
    assert page.input_value('#gap17-one')=='orbit'
    page.tap('#gap17-navigation-inherit')
    assert page.input_value('#gap17-one')=='pan'
    page.select_option('#gap17-navigation-scope','all')
    page.screenshot(path=str(evidence/'workspace-preferences.png'))
    page.tap('#gap17-settings button[aria-label^="Close"]')
    assert page.locator('#gap17-layout').bounding_box()['height']>=52
    page.locator('#viewport-canvas').focus()
    page.keyboard.press('h')
    assert page.locator('#command-box').is_visible()
    page.keyboard.press('Escape')
    page.locator('#code-editor').focus()
    page.keyboard.press('h')
    assert not page.locator('#command-box').is_visible()
    page.fill('#code-editor',original)
    page.tap('#gap17-learn')
    assert page.locator('#gap17-walkthrough').is_visible()
    assert page.locator('#gap17-guide-prev').is_disabled()
    page.tap('#gap17-guide-next')
    page.screenshot(path=str(evidence/'walkthrough.png'))
    page.tap('#gap17-guide-go')
    assert not page.locator('#gap17-walkthrough').is_visible()
    assert page.evaluate('document.activeElement.id')=='commands'
    assert page.input_value('#code-editor')==original
    page.tap('#gap17-quick')
    assert page.locator('.gap17-radial-choice').count()==6
    radial_boxes=[b.bounding_box() for b in page.locator('.gap17-radial-choice').all()]
    for a in radial_boxes:
        assert a['width']>=44 and a['height']>=44
        assert all(a is b or a['x']+a['width']<=b['x'] or b['x']+b['width']<=a['x'] or a['y']+a['height']<=b['y'] or b['y']+b['height']<=a['y'] for b in radial_boxes)
    page.screenshot(path=str(evidence/'radial-menu.png'))
    page.locator('#gap17-quick-dialog button[aria-label="Top camera view"]').tap()
    assert not page.locator('#gap17-quick-dialog').is_visible()
    # Read the actual viewport camera instance via a test-only wrapper on its resize method.
    # The previous editor export regression also verified the persisted camera target.
    page.evaluate("""async()=>{
      const {ScultaViewport}=await import('/js/viewport.mjs');
      const resize=ScultaViewport.prototype.resize;
      ScultaViewport.prototype.resize=function(...args){window.gap17TestViewport=this;return resize.apply(this,args);};
    }""")
    page.tap('#focus-view')
    page.tap('#focus-view')
    page.wait_for_function('()=>!!window.gap17TestViewport')
    def camera():
        return page.evaluate("()=>[gap17TestViewport.controls.target.toArray(),gap17TestViewport.camera.position.toArray()]")
    before=camera()
    canvas=page.locator('#viewport-canvas')
    canvas.evaluate("x=>x.scrollIntoView({block:'center'})")
    rect=canvas.bounding_box();x=rect['x']+rect['width']*.35;y=rect['y']+rect['height']*.6
    cdp=page.context.new_cdp_session(page)
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    for dx in [12,24,36,48]:
        cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+dx,'y':y}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
    page.wait_for_timeout(600)
    after=camera()
    assert sum(abs(a-b) for a,b in zip(before[0],after[0]))>.0001,(before,after)
    page.set_viewport_size({'width':844,'height':390})
    page.wait_for_function("()=>document.body.dataset.gap17Wide==='true'")
    assert page.evaluate("document.querySelector('.workspace').firstElementChild.matches('.preview-panel')")
    assert page.evaluate("document.querySelector('.workspace').getBoundingClientRect().width<=innerWidth")
    page.locator('main.workspace').evaluate("(x)=>x.scrollIntoView({block:'start'})")
    page.screenshot(path=str(evidence/'landscape-split.png'))
    page.reload()
    page.wait_for_selector('#gap17-layout');print('mounted',flush=True)
    page.wait_for_selector('.scene-item')
    assert page.evaluate("document.body.dataset.gap17Density")=='comfortable'
    assert page.evaluate("document.body.dataset.gap17Dock")=='right'
    assert page.locator('#gap17-favorites button').count()==1
    assert page.locator('.preview-panel > [data-gap17-panel]').evaluate_all("xs=>xs.map(x=>x.dataset.gap17Panel)")[:2]==after_order[:2]
    page.select_option('#workspace','model')
    assert panel.get_attribute('aria-expanded')=='false'
    # All workspaces audited in the real app, not a substitute for complete editing tests.
    audit=[]
    for width,height in [(320,640),(390,844),(768,1024),(844,390)]:
        page.set_viewport_size({'width':width,'height':height})
        for mode in ['all','model','sculpt','uv','paint','rig','animate','render']:
            page.select_option('#workspace',mode)
            detail=page.evaluate("""()=>{
              const visible=e=>!!e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
              const buttons=[...document.querySelectorAll('.preview-panel button:not(:disabled)')].filter(visible);
              const undersized=buttons.filter(e=>{const r=e.getBoundingClientRect();return r.height<44||r.width<32}).map(e=>e.id||e.textContent.trim().slice(0,60));
              return {width:innerWidth,height:innerHeight,mode:document.querySelector('#workspace').value,scrollWidth:document.documentElement.scrollWidth,visibleButtons:buttons.length,undersized};
            }""")
            audit.append(detail)
    (evidence/'workspace-audit.json').write_text(json.dumps(audit,indent=2))
    page.set_viewport_size({'width':320,'height':640})
    page.tap('#gap17-layout')
    page.evaluate("document.documentElement.style.fontSize='200%'")
    assert page.evaluate("document.querySelector('#gap17-settings').scrollWidth<=document.querySelector('#gap17-settings').clientWidth+1")
    page.evaluate("document.documentElement.style.fontSize=''")
    page.tap('#gap17-reset-layout')
    page.tap('#gap17-settings button[aria-label^="Close"]')
    assert page.evaluate("document.body.dataset.gap17Density")=='standard'
    assert page.locator('#gap17-favorites button').count()==0
    page.tap('#gap17-layout')
    assert page.locator('#gap17-preset-select option[value=Artist]').count()==1
    page.select_option('#gap17-preset-select','Artist')
    page.tap('#gap17-preset-remove')
    assert page.locator('#gap17-preset-select option[value=Artist]').count()==0
    page.tap('#gap17-settings button[aria-label^="Close"]')
    assert not errors,errors
    print("PASS: persisted layout, scoped preferences, command favorites, shortcut conflict and keyboard safety, context actions, landscape and 32 workspace audits")
    print(f"Audit: {sum(a['scrollWidth']>a['width'] for a in audit)} overflow states, {sum(len(a['undersized']) for a in audit)} undersized button observations")
    b.close()
