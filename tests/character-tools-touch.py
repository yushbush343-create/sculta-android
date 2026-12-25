"""The character tools no other touch suite moves, by touch at 390 x 844: creature proportions, R15 colours, loose outfit and clothing settings, joint preview,
limb goal, skeleton edits, shape keys, clip and curve edits, and the pose library. Each one has to change what it says, and undo, redo or reopening has to keep it.
Needs prepared assets and Playwright Chromium."""
from pathlib import Path
import base64, functools, http.server, json, math, os, shutil, struct, threading
from playwright.sync_api import sync_playwright, expect

assets = Path(__file__).resolve().parents[1] / 'app/src/main/assets'
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(assets)))
threading.Thread(target=server.serve_forever, daemon=True).start()

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM') or shutil.which('chromium'), args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
    page = browser.new_page(has_touch=True, viewport={'width': 390, 'height': 844}); page.set_default_timeout(60000)
    errors = []; page.on('pageerror', lambda e: errors.append(str(e))); page.on('dialog', lambda d: d.accept())
    page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all'); page.wait_for_selector('.scene-item'); page.wait_for_selector('#run-button:enabled')
    page.evaluate("""async()=>{window.NativeBridge={saveExport:(n,m,b)=>{window.bytes=b}};
      const {ScultaViewport}=await import('./js/viewport.mjs'),old=ScultaViewport.prototype.fit;
      ScultaViewport.prototype.fit=function(...a){window.testView=this;return old.apply(this,a);};
      window.part=name=>{let found;window.testView.modelRoot.traverse(o=>{if(o.isMesh&&(!name||o.name===name)) found??=o;});return found;};
      window.box=()=>{const v=[1e9,1e9,1e9,-1e9,-1e9,-1e9];window.testView.modelRoot.traverse(m=>{const p=m.geometry?.attributes.position;if(p) for(let i=0;i<p.count;i++) for(let k=0;k<3;k++){const x=p.getComponent(i,k);v[k]=Math.min(v[k],x);v[k+3]=Math.max(v[k+3],x);}});return v;};}""")
    text = lambda s: page.locator(s).inner_text()
    def slide(name, share):
        """Tap a slider where a thumb would, share of the way along."""
        e = page.locator('#' + name); e.scroll_into_view_if_needed(); b = e.bounding_box(); before = e.input_value()
        assert b['width'] >= 120, (name, b); page.touchscreen.tap(b['x'] + b['width'] * share, b['y'] + b['height'] / 2)
        assert e.input_value() != before, (name, 'did not move from', before); return float(e.input_value())
    def color(name, value): page.locator('#' + name).evaluate("(e,v)=>{e.value=v;for(const t of ['input','change']) e.dispatchEvent(new Event(t,{bubbles:true}));}", value)
    def export(kind):
        page.evaluate('window.bytes=null'); page.select_option('#export-format', kind); page.tap('#export-button')
        page.wait_for_function('()=>!!window.bytes'); return page.evaluate('window.bytes')
    def reopen():
        page.evaluate("b=>{window.testView.modelRoot.before=true;window.onNativeImport('again.scultaproject','',b)}", export('scultaproject'))
        page.wait_for_function('()=>window.testView.modelRoot&&!window.testView.modelRoot.before')
    def undo(): page.tap('#undo-button')
    def redo(): page.tap('#redo-button')
    page.select_option('#workspace', 'animate')

    # Creature proportions, one at a time against the plain kind: size, bulk, the part that was asked for, and the colour.
    page.tap('#monster > summary'); page.tap('#monster-shape > summary')
    page.select_option('#monster-kind', 'Demon'); page.select_option('#monster-detail', 'mobile')
    def grow():
        page.evaluate("document.querySelector('#monster-report').textContent=''"); page.tap('#monster-create')
        page.wait_for_function("()=>/ ready|Cancelled|Set |need/.test(document.querySelector('#monster-report').textContent)", timeout=120000)
        assert ' ready' in text('#monster-report'), text('#monster-report')
        return page.evaluate("""()=>{const b=window.box(),r=window.testView.modelRoot,parts={};r.traverse(m=>{if(m.isMesh) parts[m.name]=m.geometry.index.count/3;});
          let sum=0;const q=window.part('Body').geometry.attributes.position.array;for(const x of q) sum=(sum*31+Math.round(x*1e4))|0;
          return {b,high:b[4]-b[1],wide:b[3]-b[0],parts,sum,bones:window.part('Body').skeleton.bones.length,skin:[0,1,2].map(k=>{const c=window.part('Body').geometry.attributes.color;let n=0;for(let i=0;i<c.count;i++) n+=c.getComponent(i,k);return n/c.count;})};}""")
    plain = grow(); print('Demon', plain)
    def without(name, value):
        """Put one setting back, so the next one is compared with the plain kind."""
        e = page.locator('#' + name)
        if e.evaluate("e=>e.tagName") == 'SELECT': e.select_option(value)
        else: e.fill(value)
    for name, share in (('monster-size', .9), ('monster-bulk', .9), ('monster-legs', .95), ('monster-arms', .95), ('monster-head', .95), ('monster-claws', .95), ('monster-tentacles', .5)):
        value = slide(name, share); made = grow(); print(name, value, round(made['high'], 3), round(made['wide'], 3), made['bones'], made['sum'] != plain['sum'])
        assert made['sum'] != plain['sum'] or made['parts'] != plain['parts'] or max(abs(a - b) for a, b in zip(made['b'], plain['b'])) > .002, name
        if name == 'monster-size': assert abs(made['high'] / plain['high'] - value / 100) < .01, (made['high'], plain['high'], value)
        if name == 'monster-legs': assert made['high'] > plain['high'] * 1.1
        if name == 'monster-arms': assert made['wide'] > plain['wide'] * 1.1
        if name == 'monster-tentacles': assert made['bones'] > plain['bones']
        without(name, page.locator('#' + name).evaluate('e=>e.defaultValue'))
    seen = {json.dumps(plain['parts'])}
    for name, choices in (('monster-horns', ('none', 'crown')), ('monster-tail', ('whip', 'club')), ('monster-eyes', ('0', '6')), ('monster-pupils', ('round', 'slit'))):
        for choice in choices:
            page.select_option('#' + name, choice); made = grow(); key = json.dumps([made['parts'], made['bones']]); assert key not in seen or choice == 'slit', (name, choice, made['parts']); seen.add(key)
        without(name, '')
    slide('monster-asymmetry', .9); one = grow(); page.fill('#monster-seed', '77'); two = grow(); assert one['sum'] != two['sum'] != plain['sum']
    color('monster-skin', '#7a2f5c'); made = grow(); r, g, b = made['skin']; print('skin', made['skin']); assert r > b > g * 2, made['skin']
    reopen(); assert page.evaluate('window.testView.modelRoot.userData.scultaMonster.seed') == 77
    again = page.evaluate("()=>{let sum=0;for(const x of window.part('Body').geometry.attributes.position.array) sum=(sum*31+Math.round(x*1e4))|0;return sum;}"); assert again == made['sum'], 'the creature came back different'

    # Every colour of a blocky R15 body arrives on the model.
    page.tap('#r15 > summary'); page.select_option('#r15-kind', 'Classic')
    want = {'skin': '#c98d63', 'shirt': '#31566b', 'trousers': '#5d4a2f', 'hair': '#612a1c'}
    for k, v in want.items(): color('r15-' + k, v)
    page.tap('#r15-create'); page.wait_for_function("()=>document.querySelector('#r15-report').textContent.includes('15/15 parts')")
    found = set(page.evaluate("()=>{const o=[];window.testView.modelRoot.traverse(m=>{if(m.isMesh) for(const x of [m.material].flat()) o.push('#'+x.color.getHexString());});return o;}"))
    vertex = page.evaluate("()=>{const o=new Set();window.testView.modelRoot.traverse(m=>{const c=m.geometry?.attributes.color;if(c) for(let i=0;i<c.count;i++) o.add([c.getX(i),c.getY(i),c.getZ(i)].map(x=>x.toFixed(3)).join());});return [...o];}")
    linear = lambda h: ','.join('%.3f' % (c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4) for c in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)))
    for k, v in want.items(): assert v in found or any(all(abs(float(a) - float(b)) < .012 for a, b in zip(linear(v).split(','), c.split(','))) for c in vertex), (k, v, sorted(found), vertex[:8])
    page.tap('#r15 > summary'); page.tap('#monster > summary')

    # The template base: its reset, then the loose outfit's five sliders on it.
    page.tap('#base-studio > summary')
    for k in ('head', 'width', 'arms', 'legs'): slide('base-' + k, .9)
    page.tap('#base-reset'); assert [page.input_value('#base-' + k) for k in ('head', 'width', 'arms', 'legs')] == ['100'] * 4 and text('#base-head + output') == '100%'
    page.tap('#base-create'); page.wait_for_function("()=>window.testView.modelRoot.getObjectByProperty('isMesh',true)?.userData.scultaBase")
    page.locator('.scene-item').last.tap(); page.tap('#wardrobe > summary')  # creating folds the panel
    drape = """()=>{const o={};window.testView.modelRoot.traverse(m=>{const p=m.geometry?.attributes.position;if(!p||m.userData.scultaBase) return;let low=1e9,wide=0,sum=0;for(let i=0;i<p.count;i++){low=Math.min(low,p.getY(i));wide=Math.max(wide,Math.abs(p.getX(i)));sum=(sum*31+Math.round((p.getX(i)+p.getY(i)*3+p.getZ(i)*7)*1e4))|0;}o[m.name]={low,wide,sum};});return o;}"""
    def fitted():
        page.tap('[data-wear=fit]'); expect(page.locator('#wear-status')).to_contain_text('particles'); return page.evaluate(drape)
    page.locator('#wear-cape').evaluate("e=>{if(!e.checked) e.click()}"); page.select_option('#wear-fabric', 'cotton'); base = fitted(); hair, cape = (next(k for k in base if w in k) for w in ('air', 'ape')); print(hair, cape)
    for name, share, part, more in (('length', .95, hair, 'low'), ('curl', .8, hair, 'sum'), ('fit', .95, cape, 'wide'), ('drop', .95, cape, 'low')):
        before = page.evaluate(drape); slide('wear-' + name, share); now = fitted(); print(name, before[part], now[part])
        assert now[part][more] != before[part][more] and (more != 'low' or now[part]['low'] < before[part]['low'] - .01) and (more != 'wide' or now[part]['wide'] > before[part]['wide'] + .01), name
    # Stiffness shows once it hangs: a soft and a stiff cape settle differently, and Reset brings the fitted drape back.
    rest = page.evaluate(drape)[cape]['sum']; hung = []
    for share in (.03, .97):
        slide('wear-stiffness', share); fitted(); page.tap('[data-wear=preview]'); page.wait_for_timeout(2500); page.tap('[data-wear=preview]'); hung.append(page.evaluate(drape)[cape]['sum'])
        page.tap('[data-wear=reset]'); assert page.evaluate(drape)[cape]['sum'] == rest, 'reset leaves the cape as it hung'
    assert hung[0] != hung[1] != rest
    kept = {k: page.input_value('#wear-' + k) for k in ('length', 'curl', 'fit', 'drop', 'stiffness')}
    reopen(); page.locator('.scene-item').last.tap(); page.wait_for_function("v=>document.querySelector('#wear-length').value===v", arg=kept['length'])
    assert {k: page.input_value('#wear-' + k) for k in kept} == kept
    page.tap('[data-wear=remove]'); page.tap('#wardrobe > summary')

    # Clothing: its colour and tear pattern, with undo and redo. It needs a rig.
    page.tap('#rig-auto'); page.tap('#garments > summary'); page.fill('#garment-damage', '70'); looks = "()=>{const m=window.part('Shirt');if(!m) return null;let sum=0;for(const x of m.geometry.attributes.position.array) sum=(sum*31+Math.round(x*1e4))|0;const c=m.geometry.attributes.color;return [[0,1,2].map(k=>{let n=0;for(let i=0;i<c.count;i++) n+=c.getComponent(i,k);return +(n/c.count).toFixed(4);}),m.geometry.index.count,sum];}"
    def wear(): page.evaluate("document.querySelector('#garment-report').textContent=''"); page.tap('#garment-add'); expect(page.locator('#garment-report')).to_contain_text('triangles'); return page.evaluate(looks)
    first = wear(); color('garment-color', '#8a3b2c'); second = wear(); page.fill('#garment-seed', '42'); third = wear(); print('shirt', first, second, third)
    assert second[0][0] > second[0][2] * 3 and first[0][0] < first[0][2] and second[1:] == first[1:] and third[1:] != second[1:]
    undo(); assert page.evaluate(looks) == second; undo(); assert page.evaluate(looks) == first; undo(); assert page.evaluate(looks) is None; redo(); redo(); redo(); assert page.evaluate(looks) == third
    page.tap('#garments > summary'); page.tap('#base-studio > summary'); page.tap('#base-create'); page.wait_for_function("()=>window.part('Scout')&&!window.part('Shirt')"); page.locator('.scene-item').last.tap()

    # Preview joints: each axis, one side and both, and the picture of them; then bind.
    page.tap('#custom-rig-preview > summary'); page.tap('#custom-rig-start'); page.wait_for_selector('#custom-rig-fields:enabled')
    drawing = lambda: page.locator('#custom-rig-diagram').evaluate('c=>c.toDataURL()')
    names = page.locator('#custom-rig-joint option').all_inner_texts(); left = next(n for n in names if 'L' in n and 'elbow' in n.lower()); right = left.replace('L', 'R') if left.replace('L', 'R') in names else next(n for n in names if 'elbow' in n.lower() and n != left)
    def at(joint): page.select_option('#custom-rig-joint', joint); return [float(page.input_value('#custom-rig-' + a)) for a in 'xyz']
    def move(axis, by):
        page.fill('#custom-rig-' + axis, str(float(page.input_value('#custom-rig-' + axis)) + by)); page.tap('#custom-rig-apply')
    l, r = at(left), at(right); at(left); old = drawing()
    move('x', .02); assert drawing() != old; assert abs(at(right)[0] - (r[0] - .02)) < 1e-4, (r, at(right))
    page.locator('#custom-rig-mirror').tap(); at(left); page.select_option('#custom-rig-view', '2'); old = drawing(); move('z', .01); assert drawing() != old
    assert abs(at(left)[2] - (l[2] + .01)) < 1e-4 and abs(at(right)[2] - r[2]) < 1e-6
    page.tap('#custom-rig-bind'); page.wait_for_function("()=>[...window.testView.riggedMeshes.keys()].length===1"); page.tap('#custom-rig-preview > summary')

    # Limb goal in depth and the way the elbow points.
    page.tap('#character > summary'); page.tap('#limb-panel > summary'); page.select_option('#limb-end', 'hand.L'); page.tap('[data-joint=ik]')
    pose = "()=>{const s=[...window.testView.riggedMeshes.values()][0];const o={};for(const [id,b] of s.bones){b.updateWorldMatrix(true,false);const e=b.matrixWorld.elements;o[id]=[e[12],e[13],e[14]];}return o;}"
    a = page.evaluate(pose); slide('limb-target-x', .7); a = page.evaluate(pose); slide('limb-target-z', .75); b = page.evaluate(pose); assert b['hand.L'][2] > a['hand.L'][2] + .02, (a['hand.L'], b['hand.L'])
    slide('limb-pole-x', .9); c = page.evaluate(pose); assert math.dist(c['hand.L'], b['hand.L']) < .002 and math.dist(c['elbow.L'], b['elbow.L']) > .005, (b['elbow.L'], c['elbow.L'])
    page.tap('[data-joint=fk]'); page.tap('#limb-panel > summary')
    # Rest pose, then a new joint with a depth of its own, hung on another parent and limited to one influence.
    page.tap('[data-joint=rest]'); assert 'Rest pose' in text('#joint-info'); rest = page.evaluate(pose); assert math.dist(rest['hand.L'], c['hand.L']) > .02
    page.select_option('#rig-bone', 'head'); page.fill('#joint-name', 'Antenna')
    for k, v in (('x', '0'), ('y', '0.1'), ('z', '0.12')): page.fill('#joint-' + k, v)
    page.tap('[data-joint=add]'); find = "()=>{const s=[...window.testView.riggedMeshes.values()][0];const b=[...s.bones.values()].find(b=>b.name==='Antenna');return b&&{at:b.position.toArray(),up:b.parent.name,n:s.bones.size};}"
    new = page.evaluate(find); assert abs(new['at'][2] - .12) < 1e-6 and new['up'].lower() == 'head', new
    page.select_option('#joint-parent', 'chest'); page.tap('[data-joint=edit]'); assert 'chest' in page.evaluate(find)['up'].lower(), page.evaluate(find)
    page.select_option('#joint-max', '1'); page.locator('#joint-radius').fill('60'); page.locator('#joint-strength').fill('95'); page.tap('[data-view=front]'); page.tap('[data-joint=paint]'); page.locator('#viewport-canvas').tap(); assert 'vertices in brush' in text('#joint-info'), text('#joint-info'); page.tap('[data-joint=paint]')
    many = page.evaluate("()=>{const g=[...window.testView.riggedMeshes.keys()][0].geometry,w=g.attributes.skinWeight,s=g.attributes.skinIndex,b=[...window.testView.riggedMeshes.values()][0],k=b.skeleton.bones.findIndex(x=>x.name==='Antenna');let most=0,hit=0;for(let i=0;i<w.count;i++){let n=0,mine=false;for(let j=0;j<4;j++) if(w.getComponent(i,j)>1e-4){n++;if(s.getComponent(i,j)===k) mine=true;}if(mine){hit++;most=Math.max(most,n);}}return [hit,most];}")
    assert many[0] > 0 and many[1] == 1, many
    page.tap('#character > summary')

    # Shape keys: where a shape sits, its own direction, a second clip, playing once, and taking a key away.
    page.tap('#facial > summary'); page.select_option('#face-preset', 'custom'); page.fill('#face-name', 'Low'); page.fill('#face-center', '20'); page.fill('#face-height', '15'); page.fill('#face-offset', '0,0,9'); page.tap('[data-face=add]')
    shapes = "()=>{const mesh=[...window.testView.riggedMeshes.keys()][0],g=mesh.geometry,p=g.attributes.position,o={};g.computeBoundingBox();const lo=g.boundingBox.min.y,h=g.boundingBox.max.y-lo;for(const [name,k] of Object.entries(mesh.morphTargetDictionary??{})){const m=g.morphAttributes.position[k];let a=1e9,b=-1e9,z=0,x=0;for(let i=0;i<m.count;i++) if(Math.hypot(m.getX(i),m.getY(i),m.getZ(i))>1e-6){const y=(p.getY(i)-lo)/h;a=Math.min(a,y);b=Math.max(b,y);z=Math.max(z,m.getZ(i));x=Math.max(x,Math.abs(m.getX(i)),Math.abs(m.getY(i)));}o[name]=[a,b,z,x];}return o;}"
    low = page.evaluate(shapes)['Low']; assert low[2] > .005 and low[3] < 1e-6 and low[1] < .45, low
    page.fill('#face-center', '85'); page.tap('[data-face=edit]'); high = page.evaluate(shapes)['Low']; assert high[0] > low[0] + .2, (low, high)
    page.locator('#face-weight').fill('0'); page.tap('[data-face=key]'); page.fill('#animation-time', '0.5'); page.locator('#face-weight').fill('100'); page.tap('[data-face=key]'); expect(page.locator('#face-status')).to_contain_text('2 facial keys')
    page.tap('[data-face=remove]'); expect(page.locator('#face-status')).to_contain_text('1 facial keys'); page.locator('#face-weight').fill('100'); page.tap('[data-face=key]')
    page.fill('#face-title', 'Second'); page.tap('[data-face=new]'); assert page.locator('#face-clip option').all_inner_texts() == ['Expression', 'Second']; expect(page.locator('#face-status')).to_contain_text('0 facial keys'); page.select_option('#face-clip', '0')
    page.locator('#face-loop').tap(); assert not page.locator('#face-loop').is_checked(); page.tap('#animation-play'); page.wait_for_function("()=>!window.testView.animationPlaying", timeout=20000)
    page.locator('#face-loop').tap(); page.tap('#animation-play'); page.wait_for_timeout(1500); assert page.evaluate('window.testView.animationPlaying'), 'loop stopped by itself'; page.tap('#animation-stop')
    page.tap('#facial > summary')

    # Curves: two bone keys, all four handles, back to linear, and undo.
    page.select_option('#rig-bone', 'elbow.L'); page.fill('#animation-time', '0'); page.fill('#rig-rotate-z', '0'); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe')
    page.fill('#animation-time', '1'); page.fill('#rig-rotate-z', '80'); page.tap('#rig-apply-rotation'); page.tap('#rig-keyframe'); page.tap('#motion-panel > summary')
    track = lambda: page.select_option('#motion-track', index=next(i for i, n in enumerate(page.locator('#motion-track option').all_inner_texts()) if n.endswith('.quaternion')))
    def mid(): page.fill('#animation-time', '0.5'); return float(page.input_value('#rig-rotate-z'))
    straight = mid(); track(); page.select_option('#motion-key', index=0)
    for i, v in enumerate(('0.9', '0', '1', '0.1')): page.fill(f'#motion-ease-{i}', v)
    page.tap('[data-motion=ease]'); late = mid(); assert late < straight - 15, (straight, late)
    track(); page.select_option('#motion-key', index=0); page.tap('[data-motion=clearEase]'); assert abs(mid() - straight) < .5; page.tap('[data-motion=undo]'); assert abs(mid() - late) < .5
    # Two saved poses: pick one, key it, take the other away.
    page.locator('#motion-panel details', has=page.locator('#motion-name')).locator('> summary').tap()
    for name, turn in (('Straight', 0), ('Folded', 100)):
        page.fill('#rig-rotate-z', str(turn)); page.tap('#rig-apply-rotation'); page.fill('#motion-name', name); page.tap('[data-motion=save]'); assert 'Library updated' in text('#motion-status')
    page.select_option('#motion-pose', label='Straight'); page.locator('#motion-blend').fill('100'); page.tap('[data-motion=blend]'); assert abs(float(page.input_value('#rig-rotate-z'))) < .5
    page.fill('#animation-time', '1.5'); page.select_option('#motion-pose', label='Folded'); page.tap('[data-motion=blend]'); page.tap('[data-motion=key]'); assert 'Keyed' in text('#motion-status')
    page.fill('#animation-time', '0'); page.fill('#animation-time', '1.5'); assert abs(float(page.input_value('#rig-rotate-z')) - 100) < .5
    page.select_option('#motion-pose', label='Folded'); page.tap('[data-motion=remove]'); assert page.locator('#motion-pose option').all_inner_texts() == ['Straight']

    # Everything above is still there after saving and opening.
    keep = page.evaluate(find); reopen(); page.locator('.scene-item').last.tap()
    assert page.evaluate(find) == keep; now = page.evaluate(shapes)['Low']; assert all(abs(x - y) < 1e-5 for x, y in zip(now, high)), (now, high)
    assert page.locator('#face-clip option').all_text_contents() == ['Expression', 'Second']; page.select_option('#rig-bone', 'elbow.L'); assert abs(mid() - late) < .5
    assert not errors, errors
    browser.close()
print('PASS character tools by touch, with their effect, undo and reopening')
