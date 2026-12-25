"""Every control of the person generator by touch at 390 x 844: reachable, big enough, changes the recipe, undo and redo, then create, save, reopen and load back.
Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, os, shutil, threading
from playwright.sync_api import sync_playwright, expect

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp')); out.mkdir(exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(60000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b}}")
    controls = page.evaluate("import('./js/person-controls.mjs').then(m=>m.CONTROLS.map(({id,type,section,min,max,step})=>({id,type,section,min,max,step})))")
    page.select_option('#workspace', 'animate'); page.tap('#original-character > summary')
    at = lambda id: page.locator('#original-' + id)
    small, seen = [], set()

    def reach(locator, name):
        """Open what is folded, bring it on screen, and check that a thumb can use it."""
        for _ in range(6):
            folded = locator.evaluate("e=>{const d=[];for(let p=e.parentElement;p;p=p.parentElement) if(p.tagName==='DETAILS'&&!p.open) d.push(p);const o=d.at(-1);if(!o) return false;document.querySelectorAll('[data-fold]').forEach(x=>x.removeAttribute('data-fold'));o.querySelector('summary').dataset.fold='1';return true;}")
            if not folded: break
            page.locator('[data-fold]').tap()
        locator.scroll_into_view_if_needed(); box = locator.bounding_box(); assert box, name + ' is not on screen'
        assert box['x'] >= 0 and box['x'] + box['width'] <= 390.5 and box['width'] >= (120 if locator.get_attribute('type') == 'range' else 20), (name, box)
        row = locator.evaluate("e=>{const l=e.closest('label')??e,r=l.getBoundingClientRect();return [r.width,r.height,l.scrollWidth-l.clientWidth];}")
        if max(box['height'], row[1]) < 32 or row[2] > 1: small.append((name, round(box['height']), row))
        return box

    def use(c):
        """Change one setting the way a thumb would, and take it back."""
        e = at(c['id']); box = reach(e, c['id']); before = e.input_value()
        if c['type'] == 'range':
            share = .8 if float(before) <= (c['min'] + c['max']) / 2 else .2
            page.touchscreen.tap(box['x'] + box['width'] * share, box['y'] + box['height'] / 2)
        elif c['type'] == 'select': e.select_option(index=(e.evaluate('e=>e.selectedIndex') + 1) % e.evaluate('e=>e.options.length'))
        elif c['type'] == 'color': e.evaluate("e=>{e.value='#3a6b52';for(const t of ['input','change']) e.dispatchEvent(new Event(t,{bubbles:true}));}")
        else: e.fill('%g' % round(min(c['max'], float(before) + c['step'] * 3), 2)); e.press('Tab')
        after = e.input_value(); assert after != before, (c['id'], before, 'did not change')
        page.tap('#original-undo'); assert e.input_value() == before, (c['id'], 'undo', e.input_value(), before)
        page.tap('#original-redo'); assert e.input_value() == after, (c['id'], 'redo', e.input_value(), after)
        page.tap('#original-undo'); seen.add(c['id'])

    def shown(c): return at(c['id']).evaluate("e=>{for(let p=e;p;p=p.parentElement) if(p.hidden||getComputedStyle(p).display==='none'&&!(p.parentElement?.tagName==='DETAILS'&&!p.parentElement.open)) return false;return !e.disabled;}")
    # Three looks bring every setting on screen: a dressed person with grown hair, one in a dress and hat, and one with sculpted locks.
    for look in ({'hair': 'strands', 'top': 'tee', 'bottom': 'wool-trousers', 'shoes': 'trainers', 'hat': 'fedora', 'beard': .8}, {'dress': 'shift-dress'}, {'hair': '', 'surface': '0'}):
        for k, v in look.items():
            box = reach(at(k), k)
            if isinstance(v, str): at(k).select_option(v)
            else: page.touchscreen.tap(box['x'] + box['width'] * v, box['y'] + box['height'] / 2)
        for c in controls:
            if c['id'] not in seen and shown(c): use(c)
    # Pieces that keep their own colours have no colour setting; no hat has one yet.
    plain = set(page.evaluate("import('./js/human-catalogue.mjs').then(m=>m.CATALOGUE.filter(i=>i.tint).map(i=>i.kind))"))
    left = [c['id'] for c in controls if c['id'] not in seen and not (c['id'].endswith('-color') and c['section'][:5] == 'wear:' and c['section'][5:] not in plain)]; assert not left, left
    assert not small, small

    # Buttons of the panel. Every preset loads; a random person comes back with its seed.
    for name in page.locator('#original-preset option').evaluate_all('l=>l.map(o=>o.value).filter(Boolean)'):
        page.select_option('#original-preset', name); expect(page.locator('#original-recipe-status')).to_contain_text(name)
    reach(page.locator('#original-random'), 'random'); page.tap('#original-random'); first = [at(c['id']).input_value() for c in controls]
    page.tap('#original-random'); assert [at(c['id']).input_value() for c in controls] != first; page.tap('#original-undo'); assert [at(c['id']).input_value() for c in controls] == first
    reach(page.locator('#original-reset'), 'reset'); page.tap('#original-reset'); page.tap('#original-undo'); assert [at(c['id']).input_value() for c in controls] == first

    # Guides of the sculpted locks: pick one, drag it, and take every guide edit back.
    page.select_option('#original-hair', ''); page.locator('#original-surface').select_option('0'); reach(page.locator('#original-groom-show'), 'guides'); page.tap('#original-groom-show'); page.wait_for_selector('#original-groom-guide:enabled')
    guide, drawing = page.locator('#original-groom-guide'), lambda: page.locator('#original-groom-preview').evaluate('c=>c.toDataURL()'); reach(guide, 'guide'); first = drawing(); guide.select_option(index=2); assert drawing() != first
    reach(page.locator('#original-groom-preview'), 'guide picture'); gold = page.locator('#original-groom-preview').evaluate("c=>{const d=c.getContext('2d').getImageData(0,0,420,220).data;let x=0,y=0,n=0;for(let i=0;i<d.length;i+=4) if(d[i]>240&&d[i+1]>180&&d[i+1]<205&&d[i+2]<130){const at=[i/4%420,Math.floor(i/4/420)];if(!n||at[1]>y) [x,y]=at;n++;}return [x/420,y/220,n];}")
    b = page.locator('#original-groom-preview').bounding_box(); assert gold[2] > 20, gold; at0 = (b['x'] + b['width'] * gold[0], b['y'] + b['height'] * gold[1] - 2); status = page.locator('#original-groom-status')
    page.mouse.move(*at0); page.mouse.down(); page.mouse.move(at0[0] + 12, at0[1] + 8, steps=4); page.mouse.up(); expect(status).to_contain_text('1 guide edit'); reach(page.locator('#original-groom-reset'), 'reset guides'); page.tap('#original-groom-reset'); expect(status).to_contain_text('fresh preview')

    # The preview turns by itself with settings and by finger, from three sides.
    page.locator('#original-live > summary').tap(); view = page.locator('#original-live-view'); status = page.locator('#original-live-status'); expect(status).to_have_text('Drag to turn.', timeout=90000)
    shots = []
    for side in ('body', 'face', 'back'):
        reach(page.locator(f'#original-live [data-look={side}]'), side); page.tap(f'#original-live [data-look={side}]'); page.wait_for_timeout(300); shots.append(view.screenshot())
    assert len(set(shots)) == 3, 'the three views look alike'
    page.locator('#original-live > summary').tap()

    # Joint correction, all three axes, mirrored and not.
    reach(page.locator('#original-show-rig'), 'joints'); page.tap('#original-show-rig'); page.wait_for_selector('#original-rig-fields:enabled'); page.select_option('#original-joint', 'elbow.L')
    old = {a: float(at('joint-' + a).input_value()) for a in 'xyz'}
    for a in 'xyz': reach(at('joint-' + a), a); at('joint-' + a).fill(f'{old[a] + .01:.4f}')
    page.tap('#original-apply-joint'); page.select_option('#original-joint', 'elbow.R'); assert abs(float(at('joint-x').input_value()) + old['x'] + .01) < 2e-3, 'the other elbow did not follow'
    reach(at('joint-mirror'), 'mirror'); at('joint-mirror').tap(); y = float(at('joint-y').input_value()); at('joint-y').fill(f'{y + .01:.4f}'); page.tap('#original-apply-joint'); page.select_option('#original-joint', 'elbow.L')
    assert abs(float(at('joint-y').input_value()) - old['y'] - .01) < 2e-3, 'the mirrored joint moved although mirroring was off'

    # What was set is what is made, what is saved, and what comes back.
    page.select_option('#original-preset', 'Survivor'); page.select_option('#original-motion', 'walk'); slides = ['figure', 'face-noseWidth', 'uneven-' + page.evaluate("import('./js/human.mjs').then(m=>m.UNEVEN[0])"), 'freckles', 'armMuscle']
    for k in slides: use(next(c for c in controls if c['id'] == k)); page.tap('#original-redo')
    wanted = {c['id']: at(c['id']).input_value() for c in controls}
    reach(page.locator('#original-create'), 'create'); page.tap('#original-create'); page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    page.evaluate('window.bytes=null'); page.select_option('#export-format', 'scultaproject'); page.tap('#export-button'); page.wait_for_function('()=>!!window.bytes'); project = page.evaluate('window.bytes')
    page.reload(); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("b=>window.onNativeImport('Tools.scultaproject','',b)", project); page.wait_for_function("()=>[...document.querySelectorAll('.scene-item')].some(e=>e.textContent.includes('Lashes'))")
    page.select_option('#workspace', 'animate'); page.locator('.scene-item', has_text='Body').first.tap()
    if not page.locator('#original-character').evaluate('e=>e.open'): page.tap('#original-character > summary')
    page.tap('#original-recall'); expect(page.locator('#original-recipe-status')).to_contain_text('Settings restored')
    back = {c['id']: at(c['id']).input_value() for c in controls}; assert back == wanted, {k: (wanted[k], back[k]) for k in wanted if wanted[k] != back[k]}
    assert at('motion').input_value() == 'walk'
    assert page.evaluate('document.documentElement.scrollWidth') <= 390, 'the page scrolls sideways'
    assert not errors, errors
    print(f'PASS {len(seen)} settings of the person generator by touch, with undo and redo, presets, random people, preview, joints and project')
    browser.close()
