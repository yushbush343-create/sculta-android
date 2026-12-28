"""Gap 20 live 390 × 844 editor with touch input and SwiftShader."""
import functools, http.server, json, os, shutil, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Handler, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()
# Usage: python tests/gap20-outcomes.py [raw-operations.json annotated.json]
if not __debug__:
    raise RuntimeError("Assertions must be enabled")
if len(sys.argv) not in (1,3):
    raise SystemExit("Supply both report paths or neither")
observed=set()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-sandbox'])
    page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, device_scale_factor=2)
    page.set_default_timeout(30000); errors = []
    page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('#run-button:enabled'); page.wait_for_selector('.scene-item')
    page.evaluate('window.NativeBridge={completeMcpRequest:(id,data)=>window.result=JSON.parse(data)}')
    def call(name, args=None, ok=True):
        page.evaluate("([n,a])=>{window.result=null;window.__scultaMcpDispatch('sculta_'+n,a,'test')}", [name, args or {}])
        page.wait_for_function('()=>window.result!==null')
        reply = page.evaluate('window.result'); assert reply['ok'] == ok, (name, reply)
        return reply.get('result') if ok else reply['error']
    page.evaluate("()=>{const s=document.querySelector('#mcp-access');s.value='always';s.dispatchEvent(new Event('change',{bubbles:true}))}")
    def run(name, **args):
        r=call(name,args)
        observed.add(name)
        assert r.get('ok',True), (name,str(r)[:300])
        return r.get('value',r)
    def scene():
        result=run('phys_export')
        assert result['byteLength']>0 and result['schema']==result['scene']['schema']
        return result['scene']
    initial=scene()
    seed=initial['seed']+1
    run('phys_set_settings',seed=seed)
    assert run('phys_scene_inspect')['seed']==seed
    assert run('phys_undo')['undone'] and scene()['seed']==initial['seed']
    assert run('phys_redo')['redone'] and scene()['seed']==seed
    print('settings, export, undo and redo passed',flush=True)
    assert run('phys_play')['running']
    # Wait for an actual submitted step, including on loaded software renderers.
    page.evaluate('''()=>new Promise((resolve,reject)=>{
      const off=__gap7Physics.host.onStep(info=>{
        if(info.event==='step' && info.stepCount>0){off();clearTimeout(timer);resolve()}
      });
      const timer=setTimeout(()=>{off();reject(Error('no physics step'))},15000);
    })''')
    paused=run('phys_pause')
    assert not paused['running'] and paused['stepCount']>0,paused
    step=run('phys_step',steps=3)
    assert step['stepCount']==paused['stepCount']+3
    reset=run('phys_reset')
    assert reset['stepCount']==0
    print('play pause step reset passed',flush=True)
    before=scene()
    plan=run('ai_physics_step_plan',steps=5)
    assert scene()==before
    applied=run('ai_physics_step_apply',steps=5,token=plan['token'])
    assert scene()['bodies']!=before['bodies'],applied
    print('reviewed physics passed',flush=True)
    def select():
        target=page.evaluate("()=>{const v=__gap14.view();v.selectObject(null);return v.sceneItems.find(i=>i.type==='Mesh').id}")
        run('select',id=target)
        assert page.evaluate('()=>__gap14.view().selectedObject.uuid')==target
    select()
    sim=run('phys_sim_start',kind='soft')
    assert sim['points'] and sim['seconds']==0
    assert run('phys_sim_step',seconds=.25)['seconds']>0
    run('phys_sim_end',keep=False)
    print('selection and soft simulation passed',flush=True)
    select()
    joints=run('rig_autorig_humanoid',bind=False)
    assert 'hips' in joints['joints']
    run('rig',kind='chain')
    face=run('rig_face_pose',controls={'jawOpen':.4})
    assert abs(face['controls']['jawOpen']-.4)<.001,face
    print('joint inference and face controls passed',flush=True)
    bone=page.evaluate("()=>__gap14.view().selectedObject.skeleton.bones[0].userData.scultaBoneId")
    for locked in [True,False]:
        run('weight_lock_bone',boneId=bone,locked=locked)
        assert page.evaluate("async()=> (await import('./js/gap5-rig-host.mjs')).lockedSkinSlots(__gap14.view().selectedObject).includes(0)") == locked
    print('lock/unlock passed',flush=True)
    page.evaluate("""async()=>{
        const T=await import('./vendor/three/build/three.module.js');
        const g=new T.BoxGeometry(1,1,1);
        g.clearGroups();
        g.setIndex([...g.index.array,0,0,0]);
        const mesh=new T.Mesh(g,new T.MeshStandardMaterial());
        mesh.name='RepairFixture';
        __gap14.insertMesh(mesh);
    }""")
    state="""()=>{const v=__gap14.view(),m=v.selectedObject;return [v.modelRoot.children.length,v.editHistory.length,m.name,m.geometry.index.count,...m.geometry.attributes.position.array]}"""
    initial=page.evaluate(state)
    cleanup=run('ai_inspect_cleanup_apply',intent='Remove degenerate triangles')
    final=page.evaluate(state)
    assert cleanup['improved'] and final[0]==initial[0]+1 and final[3]==36
    clean=run('ai_inspect_cleanup_apply',intent='Remove degenerate triangles')
    assert not clean['improved'] and page.evaluate(state)==final
    print('cleanup copy and clean input passed',flush=True)
    page.evaluate('''()=>{const g=__gap14.view().selectedObject.geometry;g.setIndex([...g.index.array,0,0,0])}''')
    damaged=page.evaluate(state)
    assert run('ai_inspect_repair_plan')['changed'] and page.evaluate(state)==damaged
    assert run('ai_inspect_repair_apply')['applied']
    repaired=page.evaluate(state)
    assert repaired[0]==damaged[0] and repaired[1]==damaged[1]+1 and repaired[3]==36
    assert not run('ai_inspect_repair_apply')['applied'] and page.evaluate(state)==repaired
    presets=run('vfx_presets')
    first=presets.get('presets',presets)[0]
    run('vfx_add_preset',id=first['id'] if isinstance(first,dict) else first)
    asset=run('vfx_get')['effect']
    run('vfx_tune',size=1.37)
    assert run('vfx_get')['effect']!=asset
    print('vfx tuning passed',flush=True)
    assert not errors,errors

    version=browser.version
    browser.close()
server.shutdown()
checks={
    'select':'Selected UUID after clearing selection',
    'rig_autorig_humanoid':'Unbound inference returned hips',
    'rig_face_pose':'Evaluated jaw control at 0.4',
    'weight_lock_bone':'Locked and unlocked slot zero in the live rig',
    'phys_sim_start':'Created preview points at time zero',
    'phys_sim_step':'Preview clock advanced',
    'phys_set_settings':'New seed read through scene inspector',
    'phys_play':'Running and nonzero step count at pause',
    'phys_pause':'Paused with positive step count',
    'phys_step':'Three additional steps',
    'phys_reset':'Step count returned to zero',
    'phys_undo':'Previous seed restored',
    'phys_redo':'New seed restored',
    'phys_export':'Nonempty snapshot with matching schema and expected seed',
    'vfx_tune':'Effect readback changed after explicit size setting',
    'ai_inspect_repair_apply':'13 triangles to 12 in place, clean repeat unchanged',
    'ai_inspect_cleanup_apply':'13 triangles to 12 on a copy, clean repeat unchanged',
    'ai_physics_step_apply':'Plan unchanged, approved snapshot changed exported bodies',
}
assert checks.keys() <= observed
if len(sys.argv)==3:
    source,target=map(Path,sys.argv[1:])
    assert source.resolve()!=target.resolve()
    report=json.loads(source.read_text())
    for name,row in report['rows'].items():
        if row.get('outcome')=='OK WITHOUT CHANGE' and name in checks:
            row['followUp']={'browser':version,'test':'tests/gap20-outcomes.py','verified':checks[name]}
    target.write_text(json.dumps(report,indent=2))
print(len(checks),'targeted outcomes passed')
