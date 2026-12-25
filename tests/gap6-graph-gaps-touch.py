"""Sockets, selection, state machine, blend space, mask and live preview by touch."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from shutil import which
import struct
from threading import Thread
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
with ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(16000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')

        data = base64.b64encode((Path(__file__).parent/'fixtures/gap6-hinge.bvh').read_bytes()).decode()
        def respond(d):
            if d.type=='prompt': d.accept(d.default_value)
            else: d.accept()
        page.on('dialog',respond)
        page.evaluate("b=>window.onNativeImport('hinge.bvh','',b)",data)
        page.tap('#run-button')
        expect(page.locator('#imported-clip')).to_contain_text('BVH')
        page.select_option('#workspace','animate')
        page.tap('#clip-graph > summary')
        page.locator('.graph-scroll').scroll_into_view_if_needed()
        status=page.locator('#clip-graph output')
        expect(status).to_contain_text('channels')
        page.tap('#clip-graph [data-box=clean] summary')
        page.select_option('[data-clean=root]',index=1)
        page.tap('[data-do=clean]')
        expect(status).to_contain_text('Created')

        def set_field(name,value):
            box=page.locator(f'#clip-graph [data-field="{name}"]')
            box.fill(value); box.blur()

        # Sockets: rewire input B through the output port, and refuse a cycle.
        page.tap('[data-do=blend]')
        page.tap('[data-port="m-▸"]'); page.tap('[data-port="n1-A"]')
        expect(page.locator('[data-field=a]')).to_have_count(1)
        page.tap('[data-port="n1-▸"]'); page.tap('[data-port="m-A"]')
        expect(status).to_contain_text('cycle')

        # Multi-selection drags and groups together.
        page.tap('[data-do=multi]')
        page.tap('[data-node=a]'); page.tap('[data-node=b]')
        page.tap('[data-do=group]')
        expect(page.locator('[data-node=a]')).to_contain_text('g1')
        expect(page.locator('[data-node=b]')).to_contain_text('g1')
        page.tap('[data-do=multi]')

        # Dragging one selected node by touch moves the other selected node too.
        page.tap('[data-do=multi]')
        page.tap('[data-node=a]'); page.tap('[data-node=b]')
        cdp=page.context.new_cdp_session(page)
        def left(n): return page.locator(f'[data-node={n}]').evaluate('e=>parseFloat(e.style.left)')
        was=(left('a'),left('b'))
        page.locator('[data-node=a]').scroll_into_view_if_needed()
        box=page.locator('[data-node=a]').bounding_box()
        sx,sy=box['x']+box['width']/2,box['y']+box['height']/2
        cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':sx,'y':sy}]})
        for step in range(1,5): cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':sx+step*6,'y':sy}]})
        cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
        page.wait_for_function("x=>parseFloat(document.querySelector('[data-node=a]').style.left)>x+10",arg=was[0])
        assert left('b')>was[1]+10,(was,left('a'),left('b'))
        page.tap('[data-do=multi]')

        # Background drag pans (CDP touch, so the pointer events are real touches).
        page.locator('.graph-scroll').scroll_into_view_if_needed()
        # The lowest point of the board that has no node or port under it.
        x,y=page.locator('.graph-scroll').evaluate('''n=>{const r=n.getBoundingClientRect();
          for(let y=r.bottom-8;y>r.top+110;y-=8)for(let x=r.left+8;x<r.right-8;x+=8){
            const e=document.elementFromPoint(x,y);if(e&&e.closest('.graph-stage')&&!e.closest('button'))return [x,y];}}''')
        def touch(kind,points): cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':points})
        touch('touchStart',[{'x':x,'y':y}])
        for step in range(1,6): touch('touchMove',[{'x':x,'y':y-step*20}])
        touch('touchEnd',[])
        assert page.locator('.graph-scroll').evaluate('n=>n.scrollTop')>40

        # State machine authored with conditions and parameter changes.
        page.wait_for_timeout(1000)  # a tap right after a touch drag is swallowed by the fling
        page.tap('[data-node=n1]')
        page.select_option('[data-field=type]','states')
        expect(status).to_contain_text('channels')
        expect(page.locator('[data-box=transition]')).to_have_count(1)
        page.tap('[data-act=add-event]')
        page.select_option('[data-field=t0-op]','>=')
        expect(status).to_contain_text('channels')

        # Blend space with a named parameter and phase sync.
        page.select_option('[data-field=type]','space')
        page.tap('[data-field=phase]')
        expect(status).to_contain_text('channels')
        set_field('xs','1, 0')
        expect(status).to_contain_text('Node n1: Invalid space knots')
        expect(page.locator('[data-node=n1]')).to_have_class('graph-node graph-error')
        page.tap('[data-do=undo]')
        expect(status).to_contain_text('channels')

        set_field('ys','0, 1')
        expect(page.locator('[data-field^=cell-]')).to_have_count(4)
        expect(status).to_contain_text('channels')

        # Mask by node name, additive layer.
        page.tap('[data-node=m]')
        page.select_option('[data-field=type]','additive')
        page.tap('[data-box=mask] summary')
        mask=page.locator('[data-mask$=".quaternion"]').first
        key=mask.get_attribute('data-mask')
        mask.tap()
        expect(page.locator('[data-box=mask] summary')).to_contain_text('1 selected')

        # Live preview poses the model and stopping restores it exactly.
        def pose():
            page.wait_for_timeout(300)
            return page.locator('#viewport canvas, canvas#viewport').first.screenshot()
        page.tap('[data-node=m]')
        page.select_option('[data-field=type]','blend')
        page.locator('[data-mask]:checked').count() and None
        page.locator('[data-do=live]').scroll_into_view_if_needed()
        before=pose()
        page.tap('[data-do=live]')
        expect(page.locator('[data-do=live]')).to_have_text('Stop preview')
        frames={pose() for _ in range(3)}
        page.tap('[data-do=live]')
        expect(page.locator('[data-do=live]')).to_have_text('Play on model')
        assert any(f!=before for f in frames),'preview did not move the model'
        assert pose()==before,'stopping the preview did not restore the pose'
        options=page.locator('[data-part=channel] option').all_inner_texts()
        assert any(o.endswith('.position') for o in options),options
        page.locator('[data-do=live]').scroll_into_view_if_needed()
        page.screenshot(path='/tmp/g6-graph-gaps.png')

        # Save and reopen: mask, group and clip references survive new UUIDs.
        page.tap('[data-node=m]')
        page.select_option('[data-field=type]','additive')
        page.tap('[data-box=mask] summary')
        page.locator(f'[data-mask="{key}"]').tap()
        page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>window.bytes=b}")
        page.select_option('#export-format','scultaproject')
        page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes')
        page.evaluate("b=>window.onNativeImport('Hinge.scultaproject','',b)",page.evaluate('window.bytes'))
        if page.locator('#clip-graph').evaluate('n=>n.open'): page.tap('#clip-graph > summary')
        page.tap('#clip-graph > summary')
        page.tap('[data-node=m]')
        expect(page.locator('[data-box=mask] summary')).to_contain_text('1 selected')
        expect(status).to_contain_text('channels')
        expect(page.locator('[data-node=a]')).to_contain_text('g1')
        assert page.evaluate('document.documentElement.scrollWidth<=390'),'page overflows sideways'
        assert not errors,errors
        page.locator('.graph-scroll').evaluate("n=>n.scrollIntoView({block:'center'})"); page.screenshot(path='/tmp/g6-board.png')
        print('PASS', key)
