"""G20.01 live button sweep: presses every enabled button in the 390 x 844 editor and records what it did. A button that does nothing visible is listed as silent.
Usage: python tests/gap20-buttons.py report.json"""
import functools, http.server, json, os, shutil, subprocess, sys, tempfile, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

PARTS = 4
# Panels that only open in some state: how to open them, and where their buttons are.
STATES = {'texture': ('#uv-open', '#uv-panel'), 'cage': ('#cage-toggle', '#cage-panel'), 'flipbook': ('#flipbook-open', '#flipbook'), 'rig': ('#rig-auto', '#character')}
if len(sys.argv) < 3:
    with tempfile.TemporaryDirectory() as tmp:
        jobs = [(Path(tmp) / str(k), subprocess.Popen([sys.executable, __file__, str(Path(tmp) / str(k)), str(k)])) for k in [*range(PARTS), *STATES]]
        assert not any([j.wait() for _, j in jobs]), 'a sweep part failed'
        rows = {}
        for f, _ in jobs:
            for r in json.loads(f.read_text()):
                if r['key'] not in rows or rows[r['key']]['outcome'] in ('not shown', 'disabled', 'gone'): rows[r['key']] = r
        rows = sorted(rows.values(), key=lambda r: r['n'])
    tally = {}
    for r in rows: tally[r['outcome']] = tally.get(r['outcome'], 0) + 1
    if len(sys.argv) > 1: Path(sys.argv[1]).write_text(json.dumps({'viewport': [390, 844], 'buttons': len(rows), 'tally': tally, 'rows': rows}, indent=1))
    print(len(rows), 'buttons', tally)
    for r in rows:
        if r['outcome'] in ('silent', 'page error'): print(' ', r['outcome'], '|', r['key'], '|', r['label'], '|', r.get('note', ''))
    assert not tally.get('page error'), 'a button threw an error'
    raise SystemExit
part = int(sys.argv[2]) if sys.argv[2].isdigit() else None; opener, place = STATES.get(sys.argv[2], (None, None))
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
SETUP = """async place=>{
  const {sceneState,sceneToken}=await import('./js/scene-changes.mjs'),calls=[];
  // Record native requests instead of running them.
  window.NativeBridge=new Proxy(window.NativeBridge??{},{get:(o,k)=>typeof k==='string'?(...a)=>{calls.push(k);return typeof o[k]==='function'?undefined:undefined}:o[k],has:()=>true});
  const downloads=[],click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)downloads.push(this.download);else click.call(this)};
  const picks=[],press=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==='file')picks.push(this.id);else press.call(this)};
  const label=b=>(b.getAttribute('aria-label')||b.textContent||b.title||'').trim().replace(/\\s+/g,' ').slice(0,80),seen=new Map();
  window.__buttons=[...document.querySelectorAll('button')].map((b,n)=>{const base=b.id||(b.closest('[id]')?.id??'page')+' > '+label(b),i=seen.get(base)??0;seen.set(base,i+1);return {b,n,key:i?base+' #'+i:base,label:label(b)}});
  const values=()=>[...document.querySelectorAll('input,select,textarea')].map(e=>e.type==='checkbox'||e.type==='radio'?e.checked:e.value).join('\\u0001');
  const view=()=>{const v=__gap14.view();return v?JSON.stringify([v.camera.position.toArray(),v.controls.target.toArray(),v.selectedObject?.uuid,v.animationCurrentTime,v.editHistory.length,v.studio.options,v.performanceProfile]):''};
  const store=()=>JSON.stringify({...localStorage});
  window.__press=async key=>{
    const row=__buttons.find(r=>r.key===key);if(!row||!row.b.isConnected)return {outcome:'gone'};
    const b=row.b;if(b.disabled||b.closest('fieldset:disabled'))return {outcome:'disabled'};
    for(let e=b.parentElement;e;e=e.parentElement)if(e.tagName==='DETAILS')e.open=true;
    await new Promise(r=>setTimeout(r,30));if(!b.getClientRects().length||getComputedStyle(b).visibility==='hidden')return {outcome:'not shown'}; // its panel needs another state first
    calls.length=downloads.length=picks.length=0;const words=new Set();let marks=0;
    const watch=new MutationObserver(list=>{for(const m of list){if(m.type==='attributes'&&m.target===b&&m.attributeName==='disabled')continue;marks++;const t=(m.target.nodeType===3?m.target.parentElement:m.target)?.closest?.('[role=status],[role=alert],output,#toast,.toast');if(t)words.add(t.textContent.trim().slice(0,120))}});
    const before=sceneToken(sceneState(__gap14.view())),v0=values(),w0=view(),s0=store(),focus=document.activeElement;
    watch.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});
    b.click();for(let i=0;i<12;i++){await new Promise(r=>setTimeout(r,25));if(i>3&&!b.disabled&&(marks||calls.length))break}
    for(let i=0;i<80&&b.isConnected&&b.disabled&&!words.size;i++)await new Promise(r=>setTimeout(r,50));
    watch.disconnect();
    const scene=sceneToken(sceneState(__gap14.view()))!==before,note=[...words].at(-1)??'';
    const outcome=scene?'project changed':calls.length||downloads.length||picks.length?'asked the device':words.size?'message':view()!==w0||values()!==v0||store()!==s0?'setting or view changed':marks||document.activeElement!==focus&&document.activeElement!==b?'interface changed':'silent';
    return {outcome,note,...(calls.length&&{calls:[...new Set(calls)]})};
  };
  return __buttons.map(r=>[r.n,r.key,r.label,place?!!r.b.closest(place):true]);
}"""
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    def start():
        context = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True); page = context.new_page(); page.set_default_timeout(60000)
        page.said = []; page.faults = []
        page.on('dialog', lambda d: (page.said.append(d.message[:120]), d.accept())); page.on('pageerror', lambda e: page.faults.append(str(e)[:160]))
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
        if opener:
            page.evaluate("s=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id);document.querySelector(s).click()}", opener)
            page.wait_for_function("s=>{const e=document.querySelector(s);return e.tagName==='DIALOG'?e.open:!e.hidden}", arg=place); page.wait_for_timeout(300)
        return page, page.evaluate(SETUP, place)
    page, found = start(); rows = []; mine = [f for f in found if (f[3] if opener else f[0] % PARTS == part)]
    for n, key, label, _ in mine:
        page.said.clear(); page.faults.clear(); page.evaluate('()=>document.activeElement?.blur?.()')
        try: r = page.evaluate('k=>__press(k)', key)
        except Exception as e: r = {'outcome': 'left the page', 'note': str(e)[:120]}
        if page.faults: r.update(outcome='page error', note=page.faults[0])
        elif page.said and r['outcome'] in ('silent', 'interface changed'): r.update(outcome='asked the person', note=page.said[0])
        rows.append({'n': n, 'key': key, 'label': label, **r, **({'state': sys.argv[2]} if opener else {})})
        # Start clean after anything that could affect the next button, such as a dialog that blocks the page behind it.
        if r['outcome'] not in ('disabled', 'gone', 'not shown', 'message', 'silent', 'interface changed', 'asked the device') or page.evaluate('s=>[...document.querySelectorAll("dialog[open]")].some(d=>!s||!d.matches(s))', place): page.context.close(); page, _ = start()
    browser.close()
Path(sys.argv[1]).write_text(json.dumps(rows))
