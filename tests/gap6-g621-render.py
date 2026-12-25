"""Look-at, reach, aim, balance, and walking round a turned wall and a moving block, baked through the Procedural panel on
a generated person, measured on the posed scene and rendered to PNGs for review (SCULTA_OUT, default /tmp).
Tolerances fixed before the run: look and aim 2 degrees, reach 1 % of leg height, balance moves the skinned body's
mass at least 2 cm back over the feet, hips at least 0.15 m from the wall and 0.3 m from the moving block's side."""
import functools, http.server, json, os, shutil, threading
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
out = Path(os.environ.get('SCULTA_OUT', '/tmp')); out.mkdir(parents=True, exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

# Bone places on screen time t, in the scene's space.
SETUP = """async()=>{const T=await import('./vendor/three/build/three.module.js'),v=window.testView,s=[...v.riggedMeshes.values()][0],
  skin=[...v.riggedMeshes.keys()][0];window.T=T;
  const bone=n=>s.bones.get(s.rig.bones.find(b=>b.name===n||b.id===n).id);v.modelRoot.updateMatrixWorld(true);
  const rest=bone('head').getWorldQuaternion(new T.Quaternion());
  window.at=n=>bone(n).getWorldPosition(new T.Vector3()).toArray();
  window.facing=()=>new T.Vector3(0,0,1).applyQuaternion(bone('head').getWorldQuaternion(new T.Quaternion()).multiply(rest.clone().invert())).toArray();
  window.mass=()=>{const p=new T.Vector3(),sum=new T.Vector3(),n=skin.geometry.attributes.position.count;let used=0;
    for(let i=0;i<n;i+=7){skin.getVertexPosition(i,p);sum.add(skin.localToWorld(p));used++;}return sum.divideScalar(used).toArray();};
  window.mark=(places)=>{for(const m of window.marks??[]) m.removeFromParent();window.marks=places.map(q=>{
    const m=new T.Mesh(new T.SphereGeometry(.035,16,12),new T.MeshBasicMaterial({color:'#ff2bd6',depthTest:false}));m.renderOrder=9;m.position.fromArray(q);v.scene.add(m);return m;});};
  return s.rig.bones.map(b=>b.name);}"""

def angle(a, b):
    import math
    dot = sum(x * y for x, y in zip(a, b)) / (math.hypot(*a) * math.hypot(*b))
    return math.degrees(math.acos(max(-1, min(1, dot))))
minus = lambda a, b: [x - y for x, y in zip(a, b)]
dist = lambda a, b: sum(x * x for x in minus(a, b)) ** .5

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or shutil.which('chromium'),
        args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
    page.set_default_timeout(180000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
    page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{const {ScultaViewport}=await import('./js/viewport.mjs'),original=ScultaViewport.prototype.setSelection;
      ScultaViewport.prototype.setSelection=function(...a){window.testView=this;return original.apply(this,a);};}""")
    page.select_option('#workspace', 'animate')
    page.tap('#original-character > summary'); page.tap('#original-create')
    page.wait_for_function("()=>document.querySelector('#build-time').textContent.startsWith('Original character')")
    page.locator('#original-character').evaluate('e=>e.open=false')
    names = page.evaluate(SETUP)
    pick = lambda *options: next(n for o in options for n in names if n.lower() == o)
    hand = pick('hand.l', 'lefthand', 'hand_l'); other = pick('hand.r', 'righthand', 'hand_r')
    elbow = page.evaluate("n=>{const s=[...window.testView.riggedMeshes.values()][0],b=s.rig.bones.find(b=>b.name===n);return s.rig.bones.find(x=>x.id===b.parentId).name}", other)
    ids = page.evaluate("()=>Object.fromEntries([...window.testView.riggedMeshes.values()][0].rig.bones.map(b=>[b.name,b.id]))")
    hips = page.evaluate("()=>{const s=[...window.testView.riggedMeshes.values()][0];return s.rig.bones.find(b=>!b.parentId).name}")
    leg = page.evaluate("n=>window.at(n)[1]", hips)
    page.tap('#procedural-panel > summary')
    page.tap('#procedural-panel summary:has-text("Behaviour JSON")')
    status = page.locator('#procedural-panel output')

    def bake(settings):
        page.fill('#procedural-panel textarea', json.dumps(settings)); page.tap('#procedural-panel [data-do=bake-json]')
        expect(status).to_contain_text('Baked')

    def shot(name, t, side=(2.6, .4, .3), marks=(), ahead=0, up=0):
        page.evaluate("""([t,side,marks,hips,ahead,up])=>{const v=window.testView;v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);window.mark(marks);
          const a=window.at(hips);a[1]+=up;a[2]+=ahead;v.controls.target.set(a[0],a[1],a[2]);v.camera.position.set(a[0]+side[0],a[1]+side[1],a[2]+side[2]);v.controls.update();}""",
          [t, list(side), [list(m) for m in marks], hips, ahead, up])
        page.wait_for_timeout(1500)
        page.locator('#viewport-canvas').screenshot(path=str(out / f'g621-{name}.png'))

    still = {'segments': [{'duration': 3, 'speed': 0}]}
    report = {}
    def seek(t):
        page.evaluate("t=>{const v=window.testView;v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true)}", t)

    target = [1.1, leg * 1.9, 1.3]
    bake({**still, 'look': {'target': target}}); seek(2)
    head = page.evaluate("()=>window.at('head')") if 'head' in names else page.evaluate("n=>window.at(n)", pick('head'))
    report['lookDeg'] = angle(page.evaluate('window.facing()'), minus(target, head))
    assert report['lookDeg'] < 2, report
    shot('look', 2, side=(5, .3, 0), marks=[target], ahead=.7, up=.5)

    # The arm's own length decides where a hand can be put: 85 % of it, out, down and ahead of the shoulder.
    seek(0)
    arm = page.evaluate("""n=>{const s=[...window.testView.riggedMeshes.values()][0],b=id=>s.rig.bones.find(b=>b.id===id),
      hand=s.rig.bones.find(b=>b.name===n),mid=b(hand.parentId),top=b(mid.parentId);
      return [top.name,mid.name,window.at(top.name),window.at(mid.name),window.at(hand.name)]}""", hand)
    shoulder, length = arm[2], dist(arm[2], arm[3]) + dist(arm[3], arm[4])
    way = [.4 if shoulder[0] > 0 else -.4, -.45, .8]
    grip = [a + .85 * length * w / dist(way, [0, 0, 0]) for a, w in zip(shoulder, way)]
    print('arm', arm, grip)
    bake({**still, 'reach': [{'bone': ids[hand], 'target': grip}]}); seek(2)
    report['reachOverLeg'] = dist(page.evaluate('n=>window.at(n)', hand), grip) / leg
    assert report['reachOverLeg'] < .01, report
    shot('reach', 2, marks=[grip])

    point = [-.3, leg * 1.7, 2.5]
    bake({**still, 'aim': [{'bone': ids[other], 'target': point}]}); seek(2)
    e, h = page.evaluate('n=>window.at(n)', elbow), page.evaluate('n=>window.at(n)', other)
    report['aimDeg'] = angle(minus(h, e), minus(point, e))
    assert report['aimDeg'] < 2, report
    shot('aim', 2, side=(6.5, .3, 0), marks=[point], ahead=1.2, up=.4)

    forward = [{'bone': ids[hand], 'target': [.2, leg * 1.3, .55]}, {'bone': ids[other], 'target': [-.2, leg * 1.3, .55]}]
    mass = []
    for amount in (0, 1):
        bake({**still, 'reach': forward, 'balance': amount}); seek(2)
        mass.append(page.evaluate('window.mass()'))
        shot(f'balance{amount}', 2, side=(3, .1, 0), marks=[r['target'] for r in forward])
    report['balanceBackM'] = mass[0][2] - mass[1][2]
    assert report['balanceBackM'] > .02, (report, mass)

    # A turned wall ahead, and a block that slides across behind it (moved by the clock, like a sliding door).
    page.evaluate("""()=>{const v=window.testView,T=window.T;window.mark([]);
      const wall=new T.Mesh(new T.BoxGeometry(3,1.6,.2),new T.MeshStandardMaterial({color:'#866'}));wall.name='Wall';wall.position.set(0,.8,3);wall.rotation.y=.6;v.modelRoot.add(wall);
      const block=new T.Mesh(new T.BoxGeometry(.5,1.6,.5),new T.MeshStandardMaterial({color:'#668'}));block.name='Block';block.position.set(-6,.8,6);v.modelRoot.add(block);
      window.wall=wall;window.block=block;const seek=v.seekAnimation.bind(v);v.seekAnimation=t=>{block.position.x=-6+.9*t;return seek(t);};}""")
    bake({'segments': [{'duration': 10, 'speed': 1.2}], 'avoid': True})
    assert 'could not be avoided' not in status.inner_text(), status.inner_text()
    walk = page.evaluate("""hips=>{const v=window.testView,out=[];for(let i=0;i<=390;i++){const t=i/30;v.seekAnimation(t);v.modelRoot.updateMatrixWorld(true);
      const a=window.at(hips),w=window.wall.worldToLocal(new window.T.Vector3(a[0],.8,a[2]));
      out.push({x:a[0],z:a[2],wall:Math.hypot(Math.max(Math.abs(w.x)-1.5,0),Math.max(Math.abs(w.z)-.1,0)),
        block:Math.hypot(Math.max(Math.abs(a[0]-window.block.position.x)-.25,0),Math.max(Math.abs(a[2]-6)-.25,0))});}return out;}""", hips)
    report['wallM'] = min(f['wall'] for f in walk); report['blockM'] = min(f['block'] for f in walk); report['endZ'] = walk[-1]['z']
    assert report['wallM'] >= .15 and report['blockM'] >= .3 and report['endZ'] > 6.5, report
    for i, t in enumerate((2, 4, 6, 8)):
        page.evaluate("t=>window.testView.seekAnimation(t)", t)
        page.evaluate("""()=>{const v=window.testView;v.controls.target.set(0,0,6);v.camera.position.set(.01,17,5.9);v.controls.update();}""")
        page.wait_for_timeout(1500)
        page.locator('#viewport-canvas').screenshot(path=str(out / f'g621-walk{i}.png'))
    assert not errors, errors
    print(json.dumps(report))
    browser.close()
server.shutdown()
print('PASS')
