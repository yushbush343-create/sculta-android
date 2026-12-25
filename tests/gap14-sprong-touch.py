"""Real mobile Chromium reference-file review and rig keys; synthetic BVH only."""
import functools, http.server, os, shutil, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(__file__).resolve().parents[1] / "app/src/main/assets"
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass
rows = [
 ('pelvis', None, [0,0,0]), ('l_hip','pelvis',[10,0,0]), ('l_knee','l_hip',[0,-44,0]), ('l_ankle','l_knee',[0,-44,0]), ('l_foot','l_ankle',[0,-4,12]),
 ('r_hip','pelvis',[-10,0,0]), ('r_knee','r_hip',[0,-44,0]), ('r_ankle','r_knee',[0,-44,0]), ('r_foot','r_ankle',[0,-4,12]),
 ('spine1','pelvis',[0,18,0]), ('spine2','spine1',[0,15,0]), ('spine3','spine2',[0,16,0]), ('neck','spine3',[0,13,0]), ('head','neck',[0,14,0]),
 ('l_collar','spine3',[9,5,0]), ('l_shoulder','l_collar',[11,0,0]), ('l_elbow','l_shoulder',[30,0,0]), ('l_wrist','l_elbow',[26,0,0]),
 ('r_collar','spine3',[-9,5,0]), ('r_shoulder','r_collar',[-11,0,0]), ('r_elbow','r_shoulder',[-30,0,0]), ('r_wrist','r_elbow',[-26,0,0])
]
def joint(row):
    name,parent,p = row
    children=[r for r in rows if r[1]==name]
    subtrees='\n'.join(joint(c) for c in children) if children else 'End Site { OFFSET 0 0 0 }'
    pos='Xposition Yposition Zposition ' if parent is None else ''
    return ('ROOT' if parent is None else 'JOINT')+' '+name+'\n{\nOFFSET '+' '.join(map(str,p))+'\nCHANNELS '+str(6 if parent is None else 3)+' '+pos+'Zrotation Yrotation Xrotation\n'+subtrees+'\n}'
def fixture():
    frames=[]
    for f in range(10):
        values=[0]*69
        values[1], values[2], values[48] = 92, f*2, f*5
        frames.append(' '.join(map(str,values)))
    return ('HIERARCHY\n'+joint(rows[0])+'\nMOTION\nFrames: 10\nFrame Time: 0.05\n'+'\n'.join(frames)+'\n').encode()

server=http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(assets)))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium"),args=["--no-sandbox","--enable-unsafe-swiftshader","--use-angle=swiftshader"])
    page=browser.new_page(is_mobile=True,has_touch=True,viewport={"width":390,"height":844})
    page.on("dialog",lambda dialog:dialog.accept())
    errors=[]
    page.on("pageerror", lambda error:errors.append(str(error)))
    page.goto(f"http://127.0.0.1:{server.server_port}/index.html?workspace=all")
    page.wait_for_function("()=>window.__gap14 && document.querySelector('#preview-state')?.textContent.match(/LIVE VIEWPORT|BUILD SUCCESS/)",timeout=120000)
    page.locator('#workspace').select_option('all')
    panel=page.locator('#gap14-panel')
    if not panel.evaluate('(e)=>e.open'):panel.locator('summary').first.tap()
    characters=panel.locator('details').filter(has=page.locator('summary',has_text='Characters & cleanup')).first
    if not characters.evaluate('(e)=>e.open'):characters.locator('summary').first.tap()
    characters.get_by_label('Preset').select_option('Investigator')
    characters.get_by_label('Editable control values').fill('{"surface":"0","height":1.82,"rig":"light","detail":"light","hair":"","top":"","bottom":"","shoes":""}')
    characters.get_by_role('button',name='Create rigged character').tap()
    page.wait_for_function( " ()=>window.__gap14.view()?.modelRoot?.getObjectByName('Body')?.isSkinnedMesh&&window.__gap14.view().riggedMeshes.size>0&&!window.__gap14.busy()",timeout=120000)
    motion=panel.locator('details').filter(has=page.locator('summary',has_text='Rig & motion')).first
    if not motion.evaluate('(e)=>e.open'):motion.locator('summary').first.tap()
    page.evaluate("()=>{const v=window.__gap14.view();v.selectObject(v.modelRoot.getObjectByName('Body').uuid);}")
    motion.get_by_label('Review external SprongMotion-format BVH').check()
    motion.get_by_label('Reference BVH, GLB, FBX').set_input_files({"name":"synthetic.bvh","mimeType":"application/octet-stream","buffer":fixture()})
    motion.get_by_role('button',name='Retarget reference motion').tap()
    page.wait_for_function("()=>[...document.querySelectorAll('#gap14-root pre')].some(p=>p.textContent.includes('external-format-compatible-origin-unverified'))",timeout=60000)
    import json
    result=json.loads(motion.locator('pre').text_content())
    proof=result['sourceReview']
    assert proof['learnedInferenceVerified'] is False and proof['frames']==10, proof
    assert result['keys'] > 2 and 0.4<result['duration']<0.5,result
    motion_state=page.evaluate("""()=>{const v=window.__gap14.view(),s=v.riggedMeshes.get(v.selectedObject),n=s.tracks.size;
      v.stepHistory('undo');const undo=s.tracks.size;v.stepHistory('redo');return {n,undo,redo:s.tracks.size};}""")
    assert motion_state['n']==motion_state['redo'] and motion_state['undo']==0,motion_state
    print({"sourceReview":proof,"keys":result["keys"],"duration":result["duration"],"history":motion_state,"errors":errors},flush=True)
    assert not errors,errors
    browser.close()
finally:
 server.shutdown()
