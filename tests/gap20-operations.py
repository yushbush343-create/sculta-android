"""G20.01 live MCP audit: every operation is denied without access, rejects bad input, and either changes the project or says why not.
Usage: python tests/gap20-operations.py [report.json]"""
import functools, http.server, json, os, shutil, subprocess, sys, tempfile, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

SCENES = ['rigged', 'plain', 'effect', 'rig', 'script']  # an operation passes when it works in the scene it is meant for
RANK = ['changed', 'CHANGED WITHOUT A RECEIPT', 'REFUSED BUT CHANGED', 'OK WITHOUT CHANGE', 'refused', 'not run']
kind = lambda r: r.get('outcome', 'not run').split(':')[0]
if len(sys.argv) < 3:
    with tempfile.TemporaryDirectory() as tmp:
        jobs = [(Path(tmp) / s, subprocess.Popen([sys.executable, __file__, str(Path(tmp) / s), s])) for s in SCENES]
        assert not any([j.wait() for _, j in jobs]), 'an audit scene failed'
        parts = {f.name: json.loads(f.read_text()) for f, _ in jobs}
    rows = {}
    for n, row in parts['script'].items():
        best = min(SCENES, key=lambda s: RANK.index(kind(parts[s][n])))
        rows[n] = {**row, **parts[best][n], 'scene': best}
        for fault in ('REFUSED BUT CHANGED', 'CHANGED WITHOUT A RECEIPT'):
            if any(kind(parts[s][n]) == fault for s in SCENES): rows[n]['outcome'] = fault
    tally = {}
    for x in rows.values():
        if x['edits']: tally[kind(x)] = tally.get(kind(x), 0) + 1
    if len(sys.argv) > 1: Path(sys.argv[1]).write_text(json.dumps({'operations': len(rows) + 1, 'tally': tally, 'rows': rows}, indent=1))
    print(len(rows) + 1, 'operations', tally)
    for n, x in rows.items():
        if x['edits'] and kind(x) != 'changed': print(' ', n, '|', x.get('outcome'), '|', x.get('reply', '')[:90])
    assert not tally.get('REFUSED BUT CHANGED'), 'a refused operation changed the project'
    assert not tally.get('CHANGED WITHOUT A RECEIPT'), 'an edit was not reported in its receipt'
    raise SystemExit
SCENE = sys.argv[2]
assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
# Everything an operation may legitimately change, read from the editor rather than from the reply.
STATE = """()=>{const v=__gap14.view(),out=[v.selectedObject?.uuid,document.querySelector('#editor')?.value,v.editHistory.length,v.animationTracks];
 const num=a=>{let h=0;for(const x of a)h=(h*31+Math.round(x*1e5))|0;return h};
 v.modelRoot?.traverse(o=>{out.push(o.uuid,o.name,o.visible,...o.position.toArray(),...o.quaternion.toArray(),...o.scale.toArray());
  if(o.geometry){for(const [k,a] of Object.entries(o.geometry.attributes))out.push(k,a.array?num(a.array):0);out.push(o.geometry.index?num(o.geometry.index.array):0)}
  for(const m of [o.material].flat().filter(Boolean))out.push(m.color?.getHex(),m.roughness,m.metalness,m.opacity,m.map?.uuid,m.map?.version,m.emissive?.getHex())});
 return JSON.stringify(out)}"""
READS = ['status', 'get_script', 'flipbook_get', 'ai_animation_summary', 'ai_render_summary', 'surface_inspect', 'vfx_get', 'cinematic_inspect', 'phys_scene_inspect', 'vfx_audio_get', 'procedural_get_graph']
SAMPLE = {'script': 'result = box(2,2,2)', 'color': '#336699', 'name': 'Audit', 'x': 0.5, 'y': 0.5, 'z': 0.5, 'intent': 'remove duplicate triangles', 'text': 'Hi', 'prompt': 'a red box', 'target': 'mesh',
          'at': [0, 0, 0], 'center': [0, 0, 0], 'position': [0, 1, 0], 'pivot': [0, 0, 0], 'steps': '[{"operation":"move","x":1,"y":0,"z":0}]', 'graph': '{}', 'keep': True,
          'strokes': [[[0, 0, 0], [1, 1, 0]]]}
# Need a worker, network, a finished job or a user's own file; never faked here.
OUTSIDE = {'ai_generate_local', 'ai_generate_apply', 'ai_reconstruct_submit', 'ai_stereo_submit', 'ai_reconstruct_apply', 'ai_motion_worker_apply', 'ai_job_cancel', 'ai_job_resume', 'ai_asset_package_import'}
rows = {}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True)
    page.set_default_timeout(60000); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def raw(name, args=None):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        return page.evaluate('window.result')
    def mode(value):
        page.evaluate("m=>{const s=document.querySelector('#mcp-access');s.value=m;s.dispatchEvent(new Event('change',{bubbles:true}))}", value)
        assert page.locator('#mcp-access').input_value() == value
    state = lambda: page.evaluate(STATE)
    page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}")
    tools = {t['name'][7:]: t for t in page.evaluate("async()=>(await import('./js/mcp-tools.mjs')).SCULTA_TOOLS")}
    edits = [n for n, t in tools.items() if not t['annotations'].get('readOnlyHint')]
    def value(k, s):
        if k in SAMPLE and not s.get('enum') and s['type'] == {str: 'string', bool: 'boolean', list: 'array', float: 'number'}.get(type(SAMPLE[k])): return SAMPLE[k]
        if s.get('enum'): return s['enum'][0]
        if s['type'] in ('number', 'integer'):
            n = max(s.get('minimum', 1), min(1, s.get('maximum', 1))); return int(n) if s['type'] == 'integer' else n
        return {'boolean': True, 'array': [], 'object': {}, 'string': 'audit'}[s['type']]
    ids = page.evaluate("()=>{const v=__gap14.view(),m=v.selectedObject;return {item:v.sceneItems.find(i=>i.type==='Mesh').id,uuid:m.uuid}}")
    def arguments(n):
        schema = tools[n]['inputSchema']; props = schema['properties']; need = schema.get('required', [])
        extra = [k for k in props if k not in need and k != 'previewOnly'][:1] if schema.get('minProperties') else []
        out = {k: value(k, props[k]) for k in [*need, *extra] if k != 'token'}
        if 'id' in out and props['id']['type'] in ('integer', 'number'): out['id'] = ids['item']
        if 'id' in out and n in ('select', 'ai_modifier_apply', 'ai_face_edit_apply', 'ai_physics_body_apply', 'ai_ik_apply'): out['id'] = ids['uuid'] if props['id']['type'] == 'string' else ids['item']
        if ids.get('bone'):
            for k in ('bone', 'boneId'):
                if k in out: out[k] = ids['bone']
            for k in ('parentId', 'newParentId'):
                if k in out: out[k] = ids['parent']
        return out
    mode('always')
    if SCENE != 'script':
        made = raw(*{'rig': ('ai_create_character', {'type': 'human', 'replace': True}), 'plain': ('add_shape', {'kind': 'gem'}), 'effect': ('add_shape', {'kind': 'gem'}), 'rigged': ('build', {'script': 'result = box(2,2,6)'})}[SCENE]); assert made['ok'], made
        if SCENE == 'rigged':
            page.evaluate("()=>{const v=__gap14.view();v.selectObject(v.sceneItems.find(i=>i.type==='Mesh').id)}"); made = raw('rig', {'kind': 'chain'}); assert made['ok'], made
        if SCENE == 'effect':
            preset = raw('vfx_presets')['result']; preset = preset.get('presets', preset) if isinstance(preset, dict) else preset
            made = raw('vfx_add_preset', {'id': preset[0]['id'] if isinstance(preset[0], dict) else preset[0]}); assert made['ok'], made
    choose = lambda: page.evaluate('''scene=>{const v=__gap14.view();let m=v.selectedObject;
      if(scene.startsWith('rig'))v.modelRoot.traverse(o=>{if(v.riggedMeshes.has(o))m=o});
      else if(scene!=='script')v.modelRoot.traverse(o=>{if(o.isMesh&&!o.isSkinnedMesh)m=o});
      const item=scene==='script'?v.sceneItems.find(i=>i.type==='Mesh'):v.sceneItems.find(i=>i.id===m.uuid||i.id===m.id);
      v.selectObject(item.id);m=v.selectedObject;
      const names=(v.riggedMeshes.get(m)?.rig.bones||[]).map(b=>b.id);
      return {item:item.id,uuid:m.uuid,bone:names.find(n=>/lower.?arm|forearm/i.test(n))||names.at(-1),parent:names[0]}}''', SCENE)
    ids = choose(); print(SCENE, ids, flush=True)
    rows = {n: {'edits': n in edits} for n in tools if n != 'capabilities'}
    if SCENE == 'script':
        before = state()
        mode('off')
        for n in tools:
            if n == 'capabilities': continue
            reply = raw(n, arguments(n)); rows[n]['offDenied'] = not reply['ok']
            assert not reply['ok'], ('answered while access is off', n)
        assert state() == before, 'a denied call changed the project'
        mode('read')
        for n in edits:
            reply = raw(n, arguments(n)); rows[n]['readOnlyDenied'] = not reply['ok']
            assert not reply['ok'], ('edited in read-only mode', n)
        assert state() == before, 'a read-only call changed the project'
        mode('always')
        for n, t in tools.items():
            if n == 'capabilities': continue
            bad = [raw(n, {**arguments(n), 'not_a_field': 1})]
            if t['inputSchema'].get('required'): bad.append(raw(n, {}))
            assert not any(b['ok'] for b in bad), ('accepted bad input', n)
            rows[n]['badInputRejected'] = True
        assert state() == before, 'rejected input changed the project'
        print('denial and bad input: all', len(tools) - 1, 'operations', flush=True)
    page.evaluate('''reads=>{window.__look=async()=>{const all=[];for(const n of reads){window.result=null;await window.__scultaMcpDispatch('sculta_'+n,{},'test');all.push(window.result)}return JSON.stringify(all)}}''', [r for r in READS if r in tools])
    look = lambda: state() + page.evaluate('__look()')
    was = look(); skip = {'rigged': ('phys_', 'vfx_', 'flipbook', 'add_', 'draw', 'ai_asset', 'ai_procedural', 'surface', 'cinematic', 'ai_generate', 'monster', 'blocky'), 'rig': ('phys_', 'vfx_', 'flipbook', 'add_', 'draw', 'ai_asset', 'ai_procedural', 'surface', 'cinematic'), 'effect': tuple(x for x in edits if not x.startswith(('vfx_', 'ai_vfx', 'ai_sfx'))), 'plain': ('skeleton', 'rig_', 'weight', 'vfx_')}.get(SCENE, ())
    for n in edits:
        if n.startswith(skip): continue
        if n in OUTSIDE: rows[n]['outcome'] = 'not run: needs a worker, a job or a file'; continue
        if n == 'rollback': continue
        args = arguments(n)
        if 'token' in tools[n]['inputSchema']['properties']:
            plan = raw(n.replace('_apply', '_plan'), args)
            if not plan['ok']: rows[n]['outcome'] = 'refused: ' + plan['error'][:140]; continue
            args['token'] = (plan['result'] or {}).get('token', 'none')
        reply = raw(n, args); result = reply.get('result'); now = look()
        if not reply['ok'] or (isinstance(result, dict) and result.get('ok') is False):
            note = reply.get('error') or json.dumps(result)
            rows[n]['outcome'] = 'refused: ' + note[:140]
            if now != was: rows[n]['outcome'] = 'REFUSED BUT CHANGED: ' + note[:140]
        elif now != was: rows[n]['outcome'] = 'changed'
        else: rows[n].update(outcome='OK WITHOUT CHANGE', reply=json.dumps(result)[:200])
        if reply['ok'] and isinstance(result, dict) and 'sceneChanges' in result:
            d = result['sceneChanges']; told = bool(any(d['counts'].values()) or d['projectData'] or d['affectedFrames'] != 'None')
            rows[n]['receipt'] = told
            if rows[n]['outcome'] == 'changed' and not told: rows[n]['outcome'] = 'CHANGED WITHOUT A RECEIPT'
        if now != was:
            back = raw('rollback')
            if not back['ok']: page.reload(); raise SystemExit(('rollback failed', n, back))
            ids = choose(); was = look()
    browser.close()
server.shutdown()
Path(sys.argv[1]).write_text(json.dumps(rows))
