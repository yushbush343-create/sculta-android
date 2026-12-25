"""Every control of every workspace at 390 x 844: on screen, not squeezed, not covered, and big enough for a thumb. Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
scan = """async()=>{
  const out=[],seen=[];
  for(const d of document.querySelectorAll('details')) d.open=true;
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const name=e=>e.id||[...e.attributes].filter(a=>a.name.startsWith('data-')).map(a=>a.name+'='+a.value).join(' ')||e.textContent.trim().slice(0,30);
  for(const e of document.querySelectorAll('button,select,textarea,summary,input:not([type=hidden]):not([type=file])')){
    if(!e.checkVisibility({visibilityProperty:true,opacityProperty:true})||e.closest('[inert]')) continue;
    e.scrollIntoView({block:'center',behavior:'instant'});
    const target=['checkbox','radio','color'].includes(e.type)?e.closest('label')??e:e,r=target.getBoundingClientRect(),own=e.getBoundingClientRect(),label=e.closest('label')??e,x=own.x+own.width/2,y=own.y+own.height/2,top=document.elementFromPoint(x,y);
    seen.push(name(e));
    if(own.width<1||own.height<1) out.push([name(e),'has no size']);
    else if(own.x<-1||own.right>391) out.push([name(e),'reaches '+Math.round(own.right)+' px']);
    else if(e.type==='range'&&own.width<100) out.push([name(e),'slider only '+Math.round(own.width)+' px wide']);
    else if(Math.max(r.height,label===e?0:label.getBoundingClientRect().height)<32||r.width<32) out.push([name(e),'target '+Math.round(r.width)+' x '+Math.round(r.height)]);
    else if(top&&!e.contains(top)&&!top.contains(e)&&!label.contains(top)) out.push([name(e),'covered by '+(top.id||top.className||top.tagName)]);
  }
  return {out,seen,wide:document.documentElement.scrollWidth};
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, is_mobile=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(60000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    found, seen = {}, set()
    for space in page.locator('#workspace option').evaluate_all('l=>l.map(o=>o.value)'):
        page.select_option('#workspace', space); page.wait_for_timeout(300); r = page.evaluate(scan); seen |= set(r['seen'])
        for who, why in r['out']: found.setdefault(who, f'{space}: {why}')
        assert r['wide'] <= 391, (space, 'scrolls sideways', r['wide'])
    print(len(seen), 'controls seen'); print(json.dumps(found, indent=0)); assert not found and not errors, errors
    print('PASS every visible control is within reach'); browser.close()
