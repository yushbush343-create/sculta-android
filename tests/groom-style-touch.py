"""Three real groom presets, save/reopen, mobile-sized touch, and a Studio preview."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
from threading import Thread
from playwright.sync_api import expect, sync_playwright

assets=Path(__file__).resolve().parents[1]/'app/src/main/assets'
with ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=assets)) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                  args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=browser.new_page(is_mobile=True,has_touch=True,viewport={'width':390,'height':844})
        page.set_default_timeout(20000)
        errors=[]
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('dialog',lambda dialog: dialog.accept())
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.groomBytes=b}")
        def save(action):
            page.evaluate('window.groomBytes=null')
            action()
            page.wait_for_function('()=>!!window.groomBytes')
            return page.evaluate('window.groomBytes')
        def project():
            page.select_option('#export-format','scultaproject')
            return json.loads(base64.b64decode(save(lambda:page.tap('#export-button'))))
        def open_project(data):
            page.evaluate("b=>window.onNativeImport('Groom.scultaproject','',b)",base64.b64encode(json.dumps(data).encode()).decode())
            expect(page.locator('#toast')).to_contain_text('Opened project')
        # Change the style while the first (cold) groom module import is paused.
        page.select_option('#workspace','animate')
        page.tap('#original-character > summary')
        page.tap('#original-hair-panel > summary')
        page.select_option('#original-hair','')
        page.get_by_text('Brush hair guides',exact=True).tap()
        def change_during_load(route):
            page.select_option('#original-hair-style','back')
            route.continue_()
        page.route('**/js/character-workflow.mjs',change_during_load,times=1)
        page.tap('#original-groom-show')
        expect(page.locator('#original-groom-show')).to_be_enabled()
        expect(page.locator('#original-groom-preview')).to_be_hidden(timeout=1500)
        page.tap('#original-groom-show')
        expect(page.locator('#original-groom-preview')).to_be_visible()
        expect(page.locator('#original-groom-status')).to_contain_text('gray root stays pinned')
        pictures=[]
        hair_accessors=[]
        for style,label in [('sweep','Side sweep'),('back','Brushed back'),('fringe','Loose fringe')]:
            page.select_option('#workspace','animate')
            if not page.locator('#original-character').evaluate('e=>e.open'):
                page.tap('#original-character > summary')
            for panel in ('original-appearance','original-hair-panel'):
                if not page.locator('#'+panel).evaluate('e=>e.open'):
                    page.tap('#'+panel+' > summary')
            page.select_option('#original-hair','')
            page.select_option('#original-hair-style',style)
            page.select_option('#original-skin','light')
            page.fill('#original-hair-length','7')
            page.fill('#original-hair-density','144')
            page.fill('#original-hair-curl','20')
            page.tap('#original-create')
            # Software rendering draws about 120 slow close-up frames while the pictures load.
            expect(page.locator('#original-create')).to_be_enabled(timeout=20000)
            expect(page.locator('#rigging-status')).to_contain_text('55 BONES')
            page.select_option('#workspace','render')
            data=project()
            data['workspace']['position']=[.19,1.70,.43]
            data['workspace']['target']=[0,1.665,0]
            data['workspace']['render']['size']=512
            data['workspace']['render']['preset']='neutral'
            data['workspace']['render']['rim']=.7
            open_project(data)
            expect(page.locator('.scene-item').filter(has_text='Hair')).to_have_count(1)
            # The reopened project must preserve the actual hair geometry and UVs.
            raw=base64.b64decode(project()['sceneSnapshot']['data'])
            size=int.from_bytes(raw[12:16],'little')
            doc=json.loads(raw[20:20+size])
            mesh=doc['meshes'][next(n['mesh'] for n in doc['nodes'] if n.get('name')=='Hair')]
            primitive=mesh['primitives'][0]
            assert 'TEXCOORD_0' in primitive['attributes']
            assert doc['accessors'][primitive['indices']]['count']<=12000
            acc=doc['accessors'][primitive['attributes']['POSITION']]
            view=doc['bufferViews'][acc['bufferView']]
            start=28+size+view.get('byteOffset',0)+acc.get('byteOffset',0)
            hair_accessors.append(raw[start:start+acc['count']*12])
            if not page.locator('#studio').evaluate('e=>e.open'):
                page.tap('#studio > summary')
            pictures.append((label,save(lambda:page.tap('#render-still'))))
        assert len(set(hair_accessors))==3
        assert len(set(data for _,data in pictures))==3
        assert not errors,errors
        if screenshot:=os.getenv('SCULTA_GROOM_SCREENSHOT'):
            gallery=browser.new_page(viewport={'width':880,'height':460})
            panels=''.join(f'<figure><img src="data:image/png;base64,{img}"><figcaption>{name}</figcaption></figure>' for name,img in pictures)
            gallery.set_content('<style>*{box-sizing:border-box}body{margin:0;padding:24px;background:#111a21;color:#e7f4ef;font:15px system-ui}h1{margin:0;font-size:26px}p{margin:6px 0 18px;color:#b0c2bf}main{display:flex;gap:12px}figure{flex:1;margin:0;border:1px solid #365851;border-radius:10px;overflow:hidden}img{width:100%;height:278px;object-fit:cover;display:block}figcaption{padding:11px 12px;font-weight:650}small{display:block;margin-top:12px;color:#b0c2bf}</style>'
                                '<h1>Sculta · Scalp-fitted hair</h1><p>Same character, length, density, camera, and studio lights.</p><main>'+panels+
                                '</main><small>Actual Sculta renders after project reopen · 4,000-triangle hair budget</small>')
            gallery.screenshot(path=screenshot)
        print('PASS: distinct scalp-fitted grooms, persisted mesh and UVs, and Studio renders')
