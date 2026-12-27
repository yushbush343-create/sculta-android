"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import subprocess, functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else None
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    checked={}
    def inspect(panel,key):
        return page.evaluate("""([panel,key])=>{
            const v=__gap14.view();
            return panel==='studio'?v.studio.options[key]:v.performanceProfile[key]
        }""",[panel,key])
    for panel in ['perf','studio']:
        root='#performance' if panel=='perf' else '#studio'
        page.locator(root+' > summary').tap()
        keys=['name','scale','fps','texture','triangles','adaptive','shadows'] if panel=='perf' else [
            'preset','mode','key','fill','rim','skin','ground','shadows','exposure','area','fov','focus','blur','size','fps','alpha']
        for key in keys:
            name=panel+'-'+key
            control=page.locator('#'+name)
            before=inspect(panel,key)
            kind=control.evaluate('e=>e.type')
            if kind=='checkbox':
                control.tap()
                expected=not before
            elif kind=='range':
                control.press('ArrowRight' if float(control.input_value())<float(control.get_attribute('max')) else 'ArrowLeft')
                expected=float(control.input_value())
            else:
                value=control.evaluate("e=>Array.from(e.options).find(o=>!o.disabled&&o.value!==e.value&&o.value!=='custom').value")
                control.select_option(value)
                expected=int(value) if value.isdigit() else value
            after=inspect(panel,key)
            print(name,before,after,expected,flush=True)
            assert after==expected and before!=after,name
            checked[name]=after
        if panel=='perf':
            profile=page.evaluate('()=>__gap14.view().performanceProfile')
            page.reload()
            page.wait_for_selector('.scene-item')
            assert page.evaluate('()=>__gap14.view().performanceProfile')==profile
            if not page.locator(root).evaluate('e=>e.open'):
                page.locator(root+' > summary').tap()
            page.locator('#perf-scene-paging').tap()
            assert page.evaluate('()=>__gap14.view().scenePagingEnabled')
            page.locator('#perf-reset').tap()
            assert inspect('perf','name')=='balanced'
            assert not page.evaluate('()=>__gap14.view().scenePagingEnabled')
            checked.update({'perf-reset':'balanced','perf-scene-paging':True})
            page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}")
            def positions():
                return page.evaluate('()=>Array.from(__gap14.view().selectedObject.geometry.attributes.position.array)')
            def history(direction):
                page.evaluate("d=>__gap14.view().stepHistory(d)",direction)
            def edit(button,field,report):
                page.locator('#perf-'+button).tap()
                page.locator('#perf-'+field+':enabled').wait_for(state='attached')
                return page.locator('#perf-'+report).inner_text()
            before=positions()
            page.locator('#perf-paged-axis').select_option('Y')
            distance=page.locator('#perf-paged-distance')
            distance.fill('0')
            depth=page.evaluate('()=>__gap14.view().editHistory.length')
            assert 'nonzero' in edit('paged-edit','paged-distance','paged-report')
            assert positions()==before and page.evaluate('()=>__gap14.view().editHistory.length')==depth
            distance.fill('.005')
            report=edit('paged-edit','paged-distance','paged-report')
            after=positions()
            assert 'Translated' in report and len(after)==len(before),report
            assert all(abs(y-x-(.005 if i%3==1 else 0))<1e-7 for i,(x,y) in enumerate(zip(before,after)))
            history('undo')
            assert positions()==before
            history('redo')
            assert positions()==after
            history('undo')
            checked.update({'perf-paged-axis':'Y','perf-paged-distance':.005,'perf-paged-edit':report})
            fields={'cx':.001,'cy':.002,'cz':.003,'nx':0,'ny':1,'nz':0,
                    'radius':.02,'strength':.15,'pressure':.6}
            for k,value in fields.items():
                page.locator('#perf-gpu-'+k).fill(str(value))
            page.locator('#perf-gpu-brush').select_option('draw')
            page.locator('#perf-gpu-falloff').select_option('linear')
            report=edit('gpu-sculpt-apply','gpu-radius','gpu-sculpt-report')
            print(report,flush=True)
            after=positions()
            assert 'changed vertices' in report and after!=before,report
            reference=page.evaluate('''p=>{
                return import('./js/sculpt-core.mjs').then(({applySculptBrushSample,beginSculptStroke})=>{
                    const positions=new Float32Array(p);
                    applySculptBrushSample({positions,center:[.001,.002,.003],normal:[0,1,0],
                      radius:.02,strength:.15,pressure:.6,falloff:'linear',brush:'draw',
                      geometryRadius:null,stroke:beginSculptStroke('reference'),alpha:'round'});
                    return Array.from(positions);
                })
            }''',before)
            assert len(reference)==len(after)
            error=max(abs(x-y) for x,y in zip(reference,after))
            assert error<1e-7,error
            print('Maximum CPU difference',error,flush=True)
            checked.update({'perf-gpu-'+k:v for k,v in dict(fields,brush='draw',falloff='linear').items()})
            assert all(x==y for i,(x,y) in enumerate(zip(before,after)) if i%3!=1)
            history('undo')
            assert positions()==before
            history('redo')
            assert positions()==after
            history('undo')
            assert positions()==before and inspect('perf','name')=='balanced'
            checked['perf-gpu-sculpt-apply']=report
        page.locator(root+' > summary').tap()
    assert not errors,errors
    if folder:
        folder.mkdir(parents=True,exist_ok=True)
        (folder/'controls.json').write_text(json.dumps(dict(controls=checked,browser=browser.version,assets=subprocess.check_output(['git','rev-parse','HEAD:app/src/main/assets'],cwd=assets,text=True).strip(),maxError=error),indent=2))
    print(len(checked),'verified controls')
