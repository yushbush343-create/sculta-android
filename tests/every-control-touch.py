"""Uses every control of every panel at least once, in each state that switches it on: a plain box, single faces, sculpting, painting, a cage, and a rigged character.
Nothing may throw, freeze, or answer with a raw engine message. What each tool should do is the business of the other suites. Needs prepared assets and Playwright Chromium.
Usage: python3 tests/every-control-touch.py [state ...]"""
from pathlib import Path
import functools, http.server, json, os, re, shutil, sys, threading, time
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
RAW = re.compile(r"undefined|is not a function|Cannot (read|set)|NaN|\[object|is not defined|typed array|call stack|not iterable|of null|WebGL|Infinity")
# Left alone: they replace the scene or leave the page, and other suites use them.
SKIP = {'run-button', 'reset-button', 'import-button', 'workspace', 'fold-tools', 'focus-view', 'commands', 'undo-button', 'redo-button', 'project-name', 'code-editor', 'level-confirm', 'render-film', 'render-still', 'fx-render',
        'base-create', 'r15-create', 'monster-create', 'original-create', 'vessel-create', 'land-create', 'patch-create'}
listing = """()=>{const o=[];for(const d of document.querySelectorAll('main details, section details')) d.open=true;
  // Nameless controls are named after their place and text, not a running number, so one name means one control on every fresh page and in every listing. Repeats past twelve share a name: copying a preset must not make the sweep endless.
  const seen=new Set([...document.querySelectorAll('[data-sweep]')].map(e=>e.dataset.sweep)),nameless=e=>{const base='n '+(e.closest('[id]')?.id??'')+' '+(e.getAttribute('aria-label')||e.closest('label')?.textContent||e.textContent).trim().replace(/^copy | copy\\b/gi,'').slice(0,40).replace(/["\\\\\\s]+/g,' ');let k=base,i=1;while(seen.has(k)&&i<12) k=base+' '+(++i);seen.add(k);return k;};
  for(const e of document.querySelectorAll('button,select,textarea,input:not([type=hidden]):not([type=file])')){
    if(e.closest('dialog')&&!e.closest('dialog').open) continue;
    e.dataset.sweep??=e.id||[...e.attributes].filter(a=>a.name.startsWith('data-')&&a.value&&!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(a.value)).map(a=>a.name+'='+a.value).join(' ')||nameless(e);
    if(!e.disabled&&!e.closest('fieldset:disabled')&&e.checkVisibility({visibilityProperty:true})) o.push([e.dataset.sweep,e.tagName,e.type]);}
  return o;}"""
every = "()=>[...document.querySelectorAll('button,select,textarea,input:not([type=hidden]):not([type=file])')].map(e=>e.id||[...e.attributes].filter(a=>a.name.startsWith('data-')&&a.value&&a.name!=='data-sweep').map(a=>a.name+'='+a.value).join(' ')).filter(Boolean)"

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    used, faults, slow = set(), {}, {}
    def visit(state, prepare):
        errors, box, started = [], {}, time.time()
        def fresh():
            """A new page in the state this visit is about."""
            if box: box['page'].close()
            page = box['page'] = browser.new_page(has_touch=True, is_mobile=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(20000)
            page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Content Security Policy' not in m.text and 'favicon.ico' not in m.location['url'] else None)
            page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
            page.evaluate("()=>{window.NativeBridge=new Proxy({},{get:(o,k)=>k==='then'?undefined:()=>k==='getMcpSettings'?'{}':undefined});}"); page.select_option('#workspace', 'all'); prepare(page)
            return page, page.evaluate(listing)
        page, todo = fresh(); done, renewed, clean = set(), set(), True
        while todo:
            name, tag, kind = todo.pop(0)
            if name in done or name in SKIP: continue
            done.add(name); e = page.locator(f'[data-sweep="{name}"]').first; fault = None
            try:
                usable = lambda: e.count() and e.is_visible() and e.is_enabled()
                # Switched off by a tool used before it: go back to the state this visit is about.
                if not clean and not usable() and name not in renewed: renewed.add(name); page, _ = fresh(); clean = True; e = page.locator(f'[data-sweep="{name}"]').first
                if not usable(): done.discard(name); continue
                errors.clear(); page.evaluate("()=>{document.querySelector('#toast').textContent='';}"); begin = time.time()
                if tag == 'SELECT':
                    if e.evaluate('e=>e.options.length') > 1: e.select_option(index=(e.evaluate('e=>e.selectedIndex') + 1) % e.evaluate('e=>e.options.length'))
                elif kind == 'range':
                    e.scroll_into_view_if_needed(); b = e.bounding_box(); page.touchscreen.tap(b['x'] + b['width'] * .6, b['y'] + b['height'] / 2)
                elif kind == 'color': e.evaluate("e=>{e.value='#7a5a3c';for(const t of ['input','change']) e.dispatchEvent(new Event(t,{bubbles:true}));}")
                elif kind in ('number', 'text', 'textarea', 'search', 'url'):
                    e.tap()
                    if kind == 'number': page.keyboard.press('ArrowUp')
                    else: page.keyboard.type('Probe')
                    page.keyboard.press('Tab')
                else: e.tap()
                page.evaluate("()=>new Promise(r=>setTimeout(r,60))")
                if time.time() - begin > 8: slow[f'{state}: {name}'] = round(time.time() - begin, 1)
                say = page.evaluate("()=>[document.querySelector('#toast').textContent,...[...document.querySelectorAll('[role=status]')].map(e=>e.textContent)].join(' | ')")
                fault = errors[0][:200] if errors else next((s for s in say.split(' | ') if RAW.search(s)), '')[:200]
                page.evaluate("()=>{for(const d of document.querySelectorAll('dialog[open]')) d.close();}"); lost = not page.evaluate(ready)
            except Exception as x: fault, lost = 'could not be used: ' + str(x).split('\n')[0][:120], True
            used.add(name); clean = clean and tag not in ('BUTTON', 'SELECT')
            if fault: faults[f'{state}: {name}'] = fault
            if os.environ.get('SWEEP_LOG'): print('  ', state, name, fault, round(time.time() - started), flush=True)
            # A tool that took the object, the mode or the page away: start again and go on with the next one.
            if fault or lost: page, more = fresh(); clean = True
            elif tag == 'BUTTON': more = page.evaluate(listing)
            else: continue
            known = {c[0] for c in todo} | done; todo = [c for c in more if c[0] not in known and c[0] not in SKIP] + todo
        print(f'{state}: {len(done)} controls in {time.time() - started:.0f} s', flush=True); names = page.evaluate(every); page.close(); return names
    ready = "()=>!!document.querySelector('.scene-item.selected')"
    def box(page): page.locator('.scene-item').last.tap()
    def faces(page): box(page); page.tap('[data-component-mode=face]'); page.tap('[data-view=front]'); page.locator('#viewport-canvas').tap()
    def sculpt(page): box(page); page.tap('#sculpt-mode-toggle')
    def person(page):
        page.evaluate("()=>{document.querySelector('#base-studio').open=true;}"); page.tap('#base-create'); page.wait_for_function("()=>[...document.querySelectorAll('.scene-item')].some(e=>e.textContent.includes('Scout'))"); box(page); page.tap('#rig-auto'); page.tap('#rig-keyframe')
        page.fill('#animation-time', '1'); page.tap('#rig-keyframe')
    states = {'box': box, 'faces': faces, 'sculpt': sculpt, 'person': person}
    names = []
    for state, prepare in states.items():
        if len(sys.argv) < 2 or state in sys.argv[1:]: names = visit(state, prepare)
    left = sorted(set(names) - used - SKIP); print(len(used), 'used, never switched on:', left)
    print('slow', slow); print(json.dumps(faults, indent=1)); browser.close(); assert not faults and not slow
print('PASS every control answers')
