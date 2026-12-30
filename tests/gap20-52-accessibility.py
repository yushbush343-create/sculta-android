"""G20.52: every open tool at phone size: names, tap size, 200% text, keyboard focus. Not a TalkBack test."""
from pathlib import Path
import functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(assets)))
threading.Thread(target=s.serve_forever, daemon=True).start()
MEASURE = '''()=>{
  const name=e=>(e.id||e.className||e.tagName)+' "'+(e.getAttribute('aria-label')||e.textContent||'').trim().slice(0,30)+'"',box=e=>e.getBoundingClientRect();
  const all=[...document.querySelectorAll('button,select,input,textarea,summary,a[href]')].filter(e=>e.checkVisibility({visibilityProperty:true})&&box(e).width);
  // A label is part of the tap area of its control.
  const small=all.filter(e=>['width','height'].some(k=>Math.max(box(e)[k],box(e.closest('label')||e)[k])<24));
  const clipped=all.filter(e=>e.matches('button,summary')&&!e.matches('.pg-port,.pg-card-head,#inspect-button')&&e.clientWidth&&(e.scrollWidth>e.clientWidth+2||e.scrollHeight>e.clientHeight+3));
  const sheet=document.querySelector('#sheet-scroll');
  const edge=box(sheet).left+sheet.clientWidth-sheet.scrollLeft;
  const pushing=[...sheet.querySelectorAll('*')].filter(e=>{if(!e.checkVisibility()||!box(e).width||box(e).right<=edge+1)return false;for(let q=e.parentElement;q!==sheet;q=q.parentElement)if(getComputedStyle(q).overflowX!=='visible')return false;return true;});
  return {count:all.length,small:small.map(name),clipped:clipped.map(name),pushing:pushing.map(name),group:[...document.querySelectorAll('div[aria-label]:not([role])')].map(name)};
}'''
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True).new_page()
    page.set_default_timeout(20000)
    page.goto(f'http://127.0.0.1:{s.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled')
    # Keyboard: every stop is new, visible and shows where it is.
    seen, bad = [], []
    for _ in range(60):
        page.keyboard.press('Tab')
        at = page.evaluate('''()=>{const e=document.activeElement,c=getComputedStyle(e),r=e.getBoundingClientRect();window.stops??=new Map();if(!stops.has(e))stops.set(e,stops.size);
          return {i:stops.get(e),what:(e.id||e.className||e.tagName)+' '+(e.getAttribute('aria-label')||e.textContent||'').trim().slice(0,25),shown:r.width>0&&r.height>0,ring:c.outlineStyle!=='none'&&parseFloat(c.outlineWidth)>0||c.boxShadow!=='none'}}''')
        seen.append(at['i'])
        if not at['shown'] or not at['ring']: bad.append(at['what'])
    print('focus stops', len(set(seen)), 'without a visible ring', bad)
    # Open every section, so nothing passes by being hidden.
    page.evaluate("()=>{for(let i=0;i<4;i++)document.querySelectorAll('details').forEach(d=>d.open=true)}")
    page.wait_for_timeout(1200)
    unnamed = [n for n in page.context.new_cdp_session(page).send('Accessibility.getFullAXTree')['nodes'] if not n['ignored']
        and n.get('role', {}).get('value') in ('button', 'checkbox', 'combobox', 'spinbutton', 'slider', 'textbox', 'searchbox', 'radio', 'link') and not n.get('name', {}).get('value', '').strip()]
    normal = page.evaluate(MEASURE)
    page.evaluate("()=>{const l=[...document.querySelectorAll('body *')].map(e=>[e,parseFloat(getComputedStyle(e).fontSize)]);for(const [e,f] of l)e.style.setProperty('font-size',f*2+'px','important')}")
    page.wait_for_timeout(600)
    large = page.evaluate(MEASURE)
    print(json.dumps({'unnamed': len(unnamed), '100%': normal, '200%': large})[:3000])
    assert normal['count'] > 1500 and not unnamed
    for state in (normal, large):
        assert not (state['small'] or state['clipped'] or state['pushing'] or state['group']), state
    assert len(set(seen)) == 60 and not bad
    print('PASS names, tap size, 200% text and keyboard focus')
    b.close()
