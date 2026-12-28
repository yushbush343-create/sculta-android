"""G20.01 live control sweep: presses every button and changes every field of the 390 x 844 editor, and records what that did.
A control that is locked at the start is reached through the control that unlocks it, up to DEPTH steps deep. Nothing visible is listed as silent.
Usage: python tests/gap20-buttons.py [report.json]   (about twenty minutes on four cores)"""
import functools, http.server, io, json, multiprocessing, os, shutil, sys, threading, time, wave
from pathlib import Path
from playwright.sync_api import sync_playwright

WORKERS, DEPTH = min(6, (os.cpu_count() or 4) + 1), 5
def call(page, name, args=None):
    page.evaluate("([n,a])=>{window.reply=null;const s=document.querySelector('#mcp-access');if(s.value!=='always'){s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}window.__scultaMcpDispatch('sculta_'+n,a,'sweep')}", [name, args or {}])
    page.wait_for_function('()=>window.reply'); reply = page.evaluate('JSON.parse(window.reply)'); assert reply['ok'], (name, reply); return reply['result']
def press(page, *selectors):
    for s in selectors: page.evaluate("s=>{const b=document.querySelector(s);for(let e=b.parentElement;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;b.click()}", s); page.wait_for_timeout(300)
def pick(page, selector, value=None): page.evaluate("([s,v])=>{const e=document.querySelector(s);if(v===null)e.selectedIndex=e.options.length-1;else e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))}", [selector, value]); page.wait_for_timeout(300)
def mesh(page): page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}"); page.wait_for_timeout(200)
def taps(page, *spots):
    canvas = page.locator('#viewport-canvas'); canvas.evaluate("c=>c.scrollIntoView({block:'center',behavior:'instant'})"); page.wait_for_timeout(400); b = canvas.bounding_box()
    for x, y in spots: page.touchscreen.tap(b['x'] + b['width'] / 2 + x, b['y'] + b['height'] / 2 + y); page.wait_for_timeout(80)
def component(mode, *spots):
    def step(page): call(page, 'build', {'script': 'result = box(2,2,2)'}); mesh(page); press(page, '[data-view=front]', f'[data-component-mode={mode}]'); taps(page, *spots); assert page.evaluate('()=>__gap14.view().selectedComponentCount()'), mode + ' not selected'
    return step
def uv(page): mesh(page); press(page, '#uv-open'); page.wait_for_selector('#uv-panel', state='visible'); press(page, '[data-uv=unwrap]'); page.wait_for_selector('#uv-layer option', state='attached'); page.wait_for_timeout(300)
def cage(page):
    press(page, '#reset-button'); page.fill('#code-editor', 'block = box(2,2,2)'); press(page, '#run-button'); page.wait_for_selector('#run-button:enabled'); page.locator('.scene-item').last.evaluate('b=>b.click()'); page.wait_for_timeout(300); press(page, '[data-view=front]', '#cage-toggle'); taps(page, (-30, 30), (30, 30), (30, -30), (-30, -30)); press(page, '[data-cage=face]')
    assert '1/1 quads' in page.inner_text('#cage-report'), page.inner_text('#cage-report'); taps(page, (-30, 30), (30, 30))
def human(page): call(page, 'ai_create_character', {'type': 'human', 'replace': True}); mesh(page); press(page, '#acting-fit')
def perform(page):
    human(page); page.evaluate("t=>{document.querySelector('#face-perf-cues').value=t}", json.dumps({'mouthCues': [{'start': 0, 'end': .5, 'value': 'A'}, {'start': .5, 'end': 1, 'value': 'D'}]})); press(page, '#face-perf-build', '#face-perf-add', '#face-perf-point')
def land(page): page.evaluate("()=>{for(const n of ['One','Two']){document.querySelector('#land-name').value=n;document.querySelector('#land-save').click()}}")
def brush(page): mesh(page); press(page, '#sculpt-mode-toggle'); page.evaluate("()=>{document.querySelector('#custom-brush-name').value='Mine'}"); press(page, '#custom-brush-save'); pick(page, '#custom-brush-pick')
def tone():
    f = io.BytesIO(); w = wave.open(f, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000); w.writeframes(bytes(16000)); w.close(); return {'name': 'tone.wav', 'mimeType': 'audio/wav', 'buffer': f.getvalue()}
def flip(page): press(page, '#flipbook-open'); page.set_input_files('#flip-music', tone()); page.wait_for_function("()=>document.querySelector('#flip-track').options.length"); press(page, '#flipbook [data-do=add]', '#flipbook [data-do=add]', '#flipbook [data-do=left]')
def keys(page):
    mesh(page); press(page, '#animation-keyframe'); page.evaluate("()=>{const v=__gap14.view();v.seekAnimation(1);v.selectedObject.position.x+=1}"); press(page, '#animation-keyframe'); page.evaluate("()=>{const d=document.querySelector('#motion-panel');d.open=false;d.firstElementChild.click()}"); page.wait_for_timeout(300); pick(page, '#motion-track'); pick(page, '#motion-key', '0'); page.wait_for_selector('#motion-value:enabled', state='attached')
def review(page): call(page, 'add_shape', {'kind': 'rock'}); pick(page, '#mcp-access', 'review'); page.evaluate("()=>window.__scultaMcpDispatch('sculta_add_shape',{kind:'gem'},'waiting')"); page.wait_for_selector('#mcp-approve', state='attached'); page.wait_for_timeout(500)
def addon(page): press(page, '#gap19-review-example'); page.wait_for_timeout(500); page.evaluate("()=>document.querySelectorAll('#gap19-review input').forEach(e=>{if(!e.checked)e.click()})"); press(page, '#gap19-install'); page.wait_for_timeout(500); pick(page, '#gap19-installed')
def asset(page): mesh(page); page.evaluate("()=>{document.querySelector('#asset-name').value='Mine'}"); press(page, '#asset-save-mesh'); page.wait_for_function("()=>document.querySelector('#asset-list').value||document.querySelector('#asset-list').options.length>0"); pick(page, '#asset-list')
def sim(kind): return lambda page: (mesh(page), pick(page, '#gap7-physics-sim-kind', kind))
# Situations a control needs, made the way a person makes them.
STEPS = {'@mesh': mesh, '@face': component('face', (0, 0)), '@edge': component('edge', *[(x, 0) for x in range(10, 90, 3)]), '@uv': uv, '@cage': cage, '@human': human, '@perform': perform, '@land': land, '@brush': brush, '@flipbook': flip, '@keys': keys, '@review': review, '@addon': addon, '@asset': asset, '@cloth': sim('cloth'), '@liquid': sim('liquid'), '@tear': sim('tear'), '@fbx': lambda page: pick(page, '#export-format', 'binaryfbx'), '@strands': lambda page: pick(page, '#original-hair', 'strands'),
    '@blocky': lambda page: page.evaluate("()=>{const e=document.querySelector('#r15-kind');e.focus();for(const o of [...e.options]){e.value=o.value;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));if(!document.querySelector('#r15-colors').hidden)break}}"),
    '@quality': lambda page: page.evaluate("()=>{const e=[...document.querySelectorAll('#vfx-quality select')].find(s=>[...s.options].some(o=>o.value==='custom'));e.value='custom';e.dispatchEvent(new Event('change',{bubbles:true}))}")}
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
SETUP = """async()=>{
  const {sceneState,sceneToken}=await import('./js/scene-changes.mjs'),calls=[],downloads=[],picks=[];
  // Record native requests instead of running them.
  window.NativeBridge=new Proxy(window.NativeBridge??{},{get:(o,k)=>typeof k==='string'?(...a)=>{if(k==='completeMcpRequest')window.reply=a[1];else calls.push(k)}:o[k],has:()=>true});
  const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)downloads.push(this.download);else click.call(this)};
  const press=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file')picks.push(this.id);else press.call(this)};
  // Which fields does the app itself read? A field that nothing reads does nothing.
  let mine=0;const read=new Set(),raw=new Map();
  for(const C of [HTMLInputElement,HTMLSelectElement,HTMLTextAreaElement])for(const k of ['value','checked','valueAsNumber','selectedIndex','selectedOptions']){const d=Object.getOwnPropertyDescriptor(C.prototype,k);if(d?.get)Object.defineProperty(C.prototype,k,{...d,get(){if(!mine)read.add(this);return d.get.call(this)}})}
  const quiet=f=>{mine++;try{return f()}finally{mine--}};
  const text=s=>(s??'').trim().replace(/\\s+/g,' ').slice(0,80),label=b=>text(b.getAttribute('aria-label')||(b.matches('button')?b.textContent:b.labels?.[0]?.textContent)||b.title||b.name||b.placeholder);
  const list=()=>{const seen=new Map();return [...document.querySelectorAll('button,input:not([type=file]):not([type=hidden]),select,textarea')].map((b,n)=>{const base=b.id||(b.closest('[id]')?.id??'page')+' > '+label(b)+(b.matches('button')?'':' ('+(b.type||b.localName)+')'),i=seen.get(base)??0;seen.set(base,i+1);return {b,n,key:i?base+' #'+i:base,label:label(b)}})};
  const first=new Map(list().map(r=>[r.key,r.b])),find=key=>{const b=first.get(key);return b?.isConnected?b:list().find(r=>r.key===key)?.b};
  const locked=b=>!b?'gone':b.disabled||b.closest('fieldset:disabled')?'disabled':!b.getClientRects().length||getComputedStyle(b).visibility==='hidden'?'not shown':'';
  const fields=skip=>quiet(()=>[...document.querySelectorAll('input,select,textarea')].filter(e=>e!==skip).map(e=>e.type==='checkbox'||e.type==='radio'?e.checked:e.value).join('\\u0001'));
  const view=()=>{const v=__gap14.view();return v?JSON.stringify([v.camera.position.toArray(),v.controls.target.toArray(),v.selectedObject?.uuid,v.animationCurrentTime,v.editHistory.length,v.studio.options,v.performanceProfile]):''};
  const wait=t=>new Promise(r=>setTimeout(r,t)),reveal=b=>{for(let e=b?.parentElement;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true};
  function change(b){ // to another allowed value, as a person would
    const only=quiet(()=>set(b));if(b.type==='checkbox'||b.type==='radio')b.click();else if(!only){b.dispatchEvent(new Event('input',{bubbles:true}));b.dispatchEvent(new Event('change',{bubbles:true}))}return only}
  function set(b){
    if(b.type==='checkbox'||b.type==='radio')return '';
    if(b.localName==='select'){const o=[...b.options].findIndex((o,i)=>i!==b.selectedIndex&&!o.disabled);if(o<0)return 'one choice';b.selectedIndex=o}
    else if(b.type==='range'||b.type==='number'){const old=b.value;try{b.stepUp()}catch{b.value=+old+1}if(b.value===old)try{b.stepDown()}catch{}if(b.value===old)return 'one value'}
    else if(b.type==='color')b.value=b.value==='#336699'?'#993366':'#336699';
    else b.value+=b.readOnly?'':'1';
    return ''}
  window.__open=keys=>{for(const k of keys)reveal(find(k));return keys.filter(k=>{const b=find(k);return !locked(b)&&!(b.localName==='select'&&[...b.options].filter(o=>!o.disabled).length<2)&&!(b.type==='range'&&b.max!==''&&+b.max<=+b.min)})};
  window.__press=async key=>{
    const b=find(key);reveal(b);await wait(30);const why=locked(b);if(why)return {outcome:why};
    calls.length=downloads.length=picks.length=0;read.clear();const words=new Set();let marks=0;const field=!b.matches('button');
    const watch=new MutationObserver(l=>{for(const m of l){if(m.type==='attributes'&&m.target===b&&m.attributeName==='disabled')continue;marks++;const t=(m.target.nodeType===3?m.target.parentElement:m.target)?.closest?.('[role=status],[role=alert],output,#toast,.toast');if(t)words.add(text(t.textContent).slice(0,120))}});
    const token=()=>sceneToken(sceneState(__gap14.view())),store=()=>JSON.stringify({...localStorage}),before=token(),v0=fields(b),w0=view(),s0=store(),focus=document.activeElement;read.clear();
    watch.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
    const only=field?change(b):b.click();for(let i=0;i<12;i++){await wait(25);if(i>3&&!b.disabled&&(marks||calls.length))break}
    for(let i=0;i<80&&b.isConnected&&b.disabled&&!words.size;i++)await wait(50);
    watch.disconnect();const used=[...read].map(e=>[...first].find(([,x])=>x===e)?.[0]).filter(Boolean);
    const scene=token()!==before,note=words.size?[...words].at(-1):'';
    const outcome=only?only:scene?'project changed':calls.length||downloads.length||picks.length?'asked the device':words.size?'message':view()!==w0||fields(b)!==v0||store()!==s0?'setting or view changed':marks||document.activeElement!==focus&&document.activeElement!==b?'interface changed':field?'value kept':'silent';
    return {outcome,note,used,...(calls.length&&{calls:[...new Set(calls)]})};
  };
  return list().map(r=>({n:r.n,key:r.key,label:r.label,kind:r.b.matches('button')?'button':'field'}));
}"""
def work(port, todo, done):
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
        page = None; at = None; dirty = False
        def start(path):
            nonlocal page, at, dirty
            if page: page.context.close()
            page = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True).new_page(); page.set_default_timeout(60000); page.said = []; page.faults = []; mine = page
            page.on('dialog', lambda d: (mine.said.append(d.message[:120]), d.accept())); page.on('pageerror', lambda e: mine.faults.append(str(e)[:160]))
            page.goto(f'http://127.0.0.1:{port}/index.html?workspace=all'); page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item'); found = page.evaluate(SETUP)
            for step in path:
                if step in STEPS: STEPS[step](page)
                else: page.evaluate('k=>__press(k)', step); page.wait_for_timeout(400)
            at, dirty = path, False; return found
        while (task := todo.get()) is not None:
            path, key, closed = task; r = {}
            try:
                for again in (False, True):
                    if again or path != at or page is None: found = start(path)
                    if key is None: r = {'found': found, 'open': page.evaluate('k=>__open(k)', closed or [f['key'] for f in found])}; dirty = True; break
                    page.said.clear(); page.faults.clear(); page.evaluate('()=>document.activeElement?.blur?.()'); was = dirty
                    r = page.evaluate('k=>__press(k)', key)
                    if r['outcome'] in ('disabled', 'not shown', 'gone') and was: continue # an earlier control may have closed its panel
                    break
                if key is not None:
                    if page.faults: r.update(outcome='page error', note=page.faults[0])
                    elif page.said and r['outcome'] in ('silent', 'value kept', 'interface changed'): r.update(outcome='asked the person', note=page.said[0])
                    dirty = dirty or r['outcome'] not in ('disabled', 'not shown', 'gone')
                    if r['outcome'] not in ('disabled', 'not shown', 'gone', 'value kept'):
                        page.wait_for_function('()=>!document.querySelector("[aria-busy=true]")', timeout=8000) if page.evaluate('()=>!!document.querySelector("[aria-busy=true]")') else page.wait_for_timeout(300); r['open'] = page.evaluate('k=>__open(k)', closed)
                    if r['outcome'] in ('project changed', 'setting or view changed', 'asked the person', 'page error') or len(path) > 1 or path and path[0] not in STEPS or page.evaluate('()=>!![...document.querySelectorAll("dialog[open]")].some(d=>d.id!=="flipbook")'): at = None
            except Exception as e: r = {'outcome': 'left the page', 'note': str(e)[:160]}; at = None
            done.put((path, key, r))
        browser.close()
if __name__ == '__main__':
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets))); threading.Thread(target=server.serve_forever, daemon=True).start()
    fork = multiprocessing.get_context('spawn'); todo, done = fork.Queue(), fork.Queue(); began = time.time()
    crew = [fork.Process(target=work, args=(server.server_port, todo, done), daemon=True) for _ in range(WORKERS)]; [c.start() for c in crew]
    def run(tasks):
        for t in tasks: todo.put(t)
        out = []
        while len(out) < len(tasks):
            try: out.append(done.get(timeout=300))
            except Exception: raise SystemExit(f'no answer for 5 minutes, {len(tasks) - len(out)} left')
        return out
    [(_, _, base)] = run([((), None, [])]); rows = {f['key']: {**f, 'outcome': 'locked'} for f in base['found']}; closed = [k for k in rows if k not in set(base['open'])]
    ways = {k: [()] for k in base['open']}; tried = set(); used = set(); shut = ('one choice', 'one value', 'locked', 'disabled', 'not shown', 'gone'); print(len(rows), 'controls,', len(closed), 'locked at the start', flush=True)
    for path, _, r in run([((s,), None, closed) for s in STEPS]):
        for k in r['open']: ways.setdefault(k, []).append(path)
    for depth in range(DEPTH):
        turn = []
        for k, paths in ways.items():
            path = next((x for x in paths if (x, k) not in tried), None)
            if rows[k]['outcome'] in shut and path is not None and len([1 for x in tried if x[1] == k]) < 4: turn.append((path, k)); tried.add((path, k))
        if not turn: break
        results = run([(path, k, closed) for path, k in sorted(turn, key=lambda t: (t[0], rows[t[1]]['n']))])
        for path, key, r in sorted(results, key=lambda x: (len(x[0]), x[0], rows[x[1]]['n'])):
            opened = r.pop('open', []); used |= set(r.pop('used', [])); rows[key].update(r, **({'after': list(path)} if path else {}))
            for k in opened:
                if len(path) + 1 < DEPTH: ways.setdefault(k, []).append(path + (key,))
        closed = [k for k in closed if rows[k]['outcome'] in shut]
        print('round', depth + 1, 'tried', len(turn), 'still locked', len(closed), 'after', round(time.time() - began), 's', flush=True)
    for _ in crew: todo.put(None)
    for k, r in rows.items():
        if r['outcome'] == 'value kept': r['outcome'] = 'used by a command' if k in used else 'value never read'
    rows = sorted(rows.values(), key=lambda r: r['n']); tally = {}
    for r in rows: t = tally.setdefault(r['kind'], {}); t[r['outcome']] = t.get(r['outcome'], 0) + 1
    if len(sys.argv) > 1: Path(sys.argv[1]).write_text(json.dumps({'viewport': [390, 844], 'controls': len(rows), 'tally': tally, 'rows': rows}, indent=1))
    print(json.dumps(tally))
    for r in rows:
        if r['outcome'] in ('silent', 'page error', 'left the page', 'value never read'): print(' ', r['outcome'], '|', r['key'], '|', r['label'], '|', r.get('note', ''))
    assert not any(t.get('page error') or t.get('left the page') for t in tally.values()), 'a control threw an error'
