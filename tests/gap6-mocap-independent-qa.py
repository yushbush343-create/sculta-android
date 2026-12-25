"""G6.15/G6.17: render mocap retargeted onto the rigged body, without and with foot lock, for a person to watch.

Run: python3 tests/gap6-mocap-video.py OUTPUT_DIR (needs Chromium and ffmpeg). The source walk is generated
here (planted feet solved by two-bone IK, 1.3 m/s); no captured motion. Panes: source skeleton, side view, front view.
"""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import math
import os
from pathlib import Path
from shutil import which
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parents[1]
assets = Path(os.environ.get('SCULTA_ASSETS', root / 'app/src/main/assets')).resolve()
out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


SPEED, DUTY = 130, 0.56  # cm/s; share of each one-second cycle a foot is planted


def walk_bvh(seconds=3, fps=30):
    def joint(name, offset, children, depth=0):
        if name == 'End':
            return f'End Site {{ OFFSET {offset} }}'
        names.append(name)
        head = f'{"JOINT" if depth else "ROOT"} {name} {{ OFFSET {offset} CHANNELS '
        head += '3 ' if depth else '6 Xposition Yposition Zposition '
        return head + 'Zrotation Xrotation Yrotation ' + ' '.join(joint(*c, depth + 1) for c in children) + ' }'

    def arm(side, sign):
        return (f'{side}Shoulder', f'{sign * 5} 18 0', [(f'{side}Arm', f'{sign * 14} 0 0', [(f'{side}ForeArm', f'{sign * 28} 0 0', [
            (f'{side}Hand', f'{sign * 26} 0 0', [('End', f'{sign * 8} 0 0', [])])])])])

    def leg(side, sign):
        return (f'{side}UpLeg', f'{sign * 10} -4 0', [(f'{side}Leg', '0 -44 0', [
            (f'{side}Foot', '0 -44 0', [('End', '0 -6 12', [])])])])

    names = []
    spine = ('Spine', '0 12 0', [('Spine2', '0 20 0', [('Neck', '0 22 0', [('Head', '0 12 0', [('End', '0 18 0', [])])]),
                                                        arm('Left', 1), arm('Right', -1)])])
    hierarchy = joint('Hips', '0 100 0', [spine, leg('Left', 1), leg('Right', -1)])
    rows = []
    for i in range(seconds * fps + 1):
        t = i / fps
        angle = {}
        hip_joint = 88 - 1.8 * math.cos(4 * math.pi * t)
        for side, phase in (('Left', 0), ('Right', 0.5)):
            cycle, p = divmod(t + phase, 1)
            # Where the ankle is along the path: still while planted, a minimum-jerk step while it swings.
            u = max(0, (p - DUTY) / (1 - DUTY))
            z = SPEED * (cycle - phase) + SPEED * DUTY / 2 + SPEED * u ** 3 * (10 - 15 * u + 6 * u * u)
            y = 8 + 12 * math.sin(math.pi * u) ** 2
            forward, down = z - SPEED * t, hip_joint - y
            reach = min(math.hypot(forward, down), 87.99)
            knee = 2 * math.degrees(math.acos(reach / 88))
            thigh = -(math.degrees(math.atan2(forward, down)) + knee / 2)  # negative X swings the leg forward
            angle[side + 'UpLeg'], angle[side + 'Leg'], angle[side + 'Foot'] = thigh, knee, -thigh - knee
            # Each arm swings against its own leg. It goes on the shoulder: on the lowered arm itself X only twists.
            angle[side + 'Shoulder'] = 20 * math.cos(2 * math.pi * p)
        values = [0, hip_joint + 4, SPEED * t]
        for name in names:
            x, y, z = angle.get(name, 0), 0, 0
            if name in ('LeftArm', 'RightArm'):
                z = -75 if name == 'LeftArm' else 75  # hang at the sides
            values += [z, x, y]
        rows.append(' '.join(f'{v:.5f}' for v in values))
    return f'HIERARCHY\n{hierarchy}\nMOTION\nFrames: {len(rows)}\nFrame Time: {1 / fps}\n' + '\n'.join(rows) + '\n'


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def hooked(route):
    body = (assets / 'js/app.mjs').read_text() + '\nwindow.__viewport = () => viewport;\n'
    route.fulfill(body=body, content_type='text/javascript')


RENDER = '''async ([bvh, frames]) => {
  const T = await import('./vendor/three/build/three.module.js');
  const { loadMotion } = await import('./js/motion-import.mjs');
  const { poseSampler, worldOf } = await import('./js/motion-core.mjs');
  const view = window.__viewport();
  const source = await loadMotion('walk.bvh', Uint8Array.from(atob(bvh), c => c.charCodeAt(0)), { scale: 0.01 });
  const sample = poseSampler(source);
  let body;
  view.modelRoot.traverse(o => { if (o.isSkinnedMesh) body = o; });
  const scene = new T.Scene();
  scene.background = new T.Color(0x1b2024);
  scene.add(new T.HemisphereLight(0xffffff, 0x445055, 2.4));
  const sun = new T.DirectionalLight(0xffffff, 1.6); sun.position.set(-3, 4, 2); scene.add(sun);
  const parent = view.modelRoot.parent;
  scene.add(view.modelRoot);
  view.seekAnimation(0);
  scene.updateMatrixWorld(true);
  const bones = body.skeleton.bones, foot = bones.filter(b => /foot/i.test(b.name));
  const floor = new T.Box3().setFromObject(body, true).min.y;
  const grid = new T.GridHelper(12, 48, 0x6f8f85, 0x3d4f4a); grid.position.y = floor; scene.add(grid);
  // Posts every 0.25 along the path, so planted feet can be judged against something fixed in the side view.
  for (let z = -2; z <= 6; z += 0.25) {
    const post = new T.Mesh(new T.BoxGeometry(0.01, z % 1 ? 0.05 : 0.1, 0.01), new T.MeshBasicMaterial({ color: 0x6f8f85 }));
    post.position.set(0.6, floor - (z % 1 ? 0.025 : 0.05), z); scene.add(post);
  }
  const lines = (color, count) => {
    const g = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(count * 6), 3));
    const l = new T.LineSegments(g, new T.LineBasicMaterial({ color, depthTest: false }));
    l.renderOrder = 9; l.frustumCulled = false; scene.add(l); return l;
  };
  const set = (line, pairs) => {
    line.geometry.attributes.position.array.set(pairs.flat(2));
    line.geometry.attributes.position.needsUpdate = true;
  };
  const target = lines(0xffc040, bones.length), from = lines(0x60d0ff, source.rig.bones.length);
  const W = 1280, H = 480, canvas = new OffscreenCanvas(W, H), ctx = canvas.getContext('2d');
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  const panes = [[0, 512], [512, 512], [1024, 256]], out = [], feet = [], knees = [], lowest = [];
  const vertex = new T.Vector3(), knee = foot.map(b => b.parent);
  const sourceFloor = Math.min(...[...worldOf(source.rig, sample(0)).positions.values()].map(p => p[1]));
  for (let f = 0; f < frames; f++) {
    const time = f / 30;
    view.seekAnimation(time);
    scene.updateMatrixWorld(true);
    body.skeleton.update();
    const at = o => o.getWorldPosition(new T.Vector3()).toArray();
    set(target, bones.map(b => bones.includes(b.parent) ? [at(b.parent), at(b)] : [at(b), at(b)]));
    const world = worldOf(source.rig, sample(time)).positions;
    const lift = p => [p[0], p[1] - sourceFloor + floor, p[2]];
    set(from, source.rig.bones.map(b => [lift(world.get(b.parentId ?? b.id)), lift(world.get(b.id))]));
    feet.push(foot.map(at));
    knees.push(knee.map(at));
    let low = Infinity;
    for (let v = 0; v < body.geometry.attributes.position.count; v++)
      low = Math.min(low, body.getVertexPosition(v, vertex).applyMatrix4(body.matrixWorld).y);
    lowest.push(low);
    const hips = at(bones[0]);
    panes.forEach(([x, width], i) => {
      const half = 1.1, w = half * width / H, camera = new T.OrthographicCamera(-w, w, half, -half, 0.1, 100);
      // Side views follow the hips so the body stays large; the grid squares are 0.25 units.
      const eye = i < 2 ? [-10, floor + 0.95, hips[2]] : [hips[0], floor + 1.6, hips[2] + 10];
      camera.position.set(...eye);
      camera.lookAt(i < 2 ? 0 : hips[0], floor + 0.95, hips[2]);
      body.visible = i > 0; from.visible = i === 0; target.visible = i === 1;
      renderer.setSize(width, H);
      renderer.render(scene, camera);
      ctx.drawImage(renderer.domElement, x, 0);
    });
    ctx.fillStyle = '#fff'; ctx.font = '18px sans-serif';
    ['source', 'retargeted, side', 'front'].forEach((label, i) => ctx.fillText(label, panes[i][0] + 8, 22));
    ctx.fillText('frame ' + f, 8, H - 10);
    const blob = await canvas.convertToBlob();
    out.push(await new Promise(done => { const r = new FileReader(); r.onload = () => done(r.result.split(',')[1]); r.readAsDataURL(blob); }));
  }
  renderer.dispose();
  parent.add(view.modelRoot);
  return { images: out, feet, knees, lowest, floor };
}'''


with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=assets)) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_EXECUTABLE_PATH') or which('chromium'),
                                    args=['--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        page = browser.new_page(is_mobile=True, has_touch=True, viewport={'width': 390, 'height': 844})
        page.set_default_timeout(120000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda d: d.accept(d.default_value) if d.type == 'prompt' else d.accept())
        page.route('**/js/app.mjs', hooked)
        page.goto(f'http://127.0.0.1:{server.server_port}/index.html?workspace=all')
        page.wait_for_selector('.scene-item')
        body = page.evaluate('''async () => {
          await (await import('./js/human.mjs')).loadHuman();
          const { createCharacter } = await import('./js/character-workflow.mjs');
          const { Mesh, MeshStandardMaterial, BufferGeometry, Float32BufferAttribute } = await import('./vendor/three/build/three.module.js');
          const { GLTFExporter } = await import('./vendor/three/examples/jsm/exporters/GLTFExporter.js');
          const { positions, indices } = createCharacter().meshes[0];
          const geometry = new BufferGeometry();
          geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
          geometry.setIndex(Array.from(indices));
          geometry.computeVertexNormals();
          const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: 0x9fb4c8 }));
          mesh.name = 'ImportedBody';
          const bytes = new Uint8Array(await new GLTFExporter().parseAsync(mesh, {binary: true}));
          return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        }''')
        page.evaluate("b=>window.onNativeImport('body.glb','',b)", body)
        page.tap('#run-button')
        page.select_option('#workspace', 'rig')
        page.locator('.scene-item').filter(has_text='ImportedBody').first.tap()
        page.tap('#custom-rig-preview > summary')
        page.tap('#custom-rig-start')
        page.tap('#custom-rig-bind')
        expect(page.locator('#rigging-status')).to_contain_text('17 BONES')

        bvh = base64.b64encode(walk_bvh().encode()).decode()
        (out / 'source-walk.bvh').write_text(walk_bvh())
        page.evaluate("b=>window.onNativeImport('walk.bvh','',b)", bvh)
        studio = page.locator('#motion-studio')
        status = studio.locator('[data-m=status]')
        expect(status).to_contain_text('3 s at 30 fps')
        studio.locator('[data-m=scale]').fill('0.01')
        studio.locator('[data-m=scale]').blur()
        studio.get_by_text('Cleanup').tap()
        for name, lock in (('retargeted', False), ('foot-locked', True)):
            studio.locator('[data-m=feet]').set_checked(lock)
            studio.locator('[data-m=apply]').tap()
            expect(status).to_contain_text('Applied to the character')
            print(name, status.inner_text())
            page.evaluate("()=>{const v=window.__viewport();v.renderingFilm=true;cancelAnimationFrame(v.frameId);}")
            result = page.evaluate(RENDER, [bvh, 91])
            trace={k:v for k,v in result.items() if k!='images'}
            import json
            (out / (name+'-trace.json')).write_text(json.dumps(trace,separators=(',',':')))
            page.evaluate("()=>{const v=window.__viewport();v.renderingFilm=false;v.animate();}")
            frames = Path(mkdtemp(prefix='mocap-video-'))
            for i, image in enumerate(result['images']):
                (frames / f'{i:03}.png').write_bytes(base64.b64decode(image))
            video = out / f'walk-{name}.mp4'
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', '30', '-i', str(frames / '%03d.png'),
                            '-pix_fmt', 'yuv420p', str(video)], check=True)
            # What stills cannot show: a pop is a large change of velocity from one frame to the next.
            for joint in ('knees', 'feet'):
                jerk = [(math.dist([2 * v for v in b[side]], [x + y for x, y in zip(a[side], c[side])]), f, side)
                        for f, (a, b, c) in enumerate(zip(result[joint], result[joint][1:], result[joint][2:]), 1) for side in (0, 1)]
                print('  %s: largest velocity change %.4f at frame %d' % ((joint,) + max(jerk)[:2]))
            low = [v - result['floor'] for v in result['lowest']]
            print(f'  mesh lowest point {min(low):.4f} (frame {low.index(min(low))}), highest lowest point {max(low):.4f}')
            # Measured only while the source has that foot planted, a frame in from each end of the stance.
            for side, phase in enumerate((0, 0.5)):
                stances = {}
                for f, feet in enumerate(result['feet']):
                    cycle, p = divmod(f / 30 + phase, 1)
                    if 0.04 < p < DUTY - 0.04:
                        stances.setdefault(cycle, []).append(feet[side])
                drift = max(math.dist(point[::2], stance[0][::2]) for stance in stances.values() for point in stance)
                heights = [point[1] - result['floor'] for stance in stances.values() for point in stance]
                print(f'  ankle {side}: planted drift {drift:.4f}, height {min(heights):.3f}..{max(heights):.3f} above floor')
            print(video, frames)
            studio.locator('[data-m=undo]').tap()
        assert not errors, errors
