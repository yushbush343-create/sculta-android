#!/usr/bin/env python3
"""Compiles the volume shader as GLSL ES 3.00 in Mesa (software) and checks pixels against exact absorption.
Not a browser or phone check. Needs an X display, Mesa GLX and a three.module.js r180 on disk:
  python3 tests/gap8-volume-gl.py [/path/to/three.module.js] [picture-folder]   (runs itself under xvfb-run when there is no display)"""
import ctypes as C, json, math, os, shutil, struct, subprocess, sys, zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if not os.environ.get('DISPLAY') and shutil.which('xvfb-run'): os.execvp('xvfb-run', ['xvfb-run', '-a', sys.executable, *sys.argv])
THREE = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else ROOT + '/app/src/main/assets/vendor/three/build/three.module.js'
NODE = r"""
const [three, root] = process.argv.slice(1);
const THREE = await import(three);
const { createVolume } = await import(root + '/app/src/main/assets/js/vfx-volume.mjs');
const { createVolumeRenderer, VOLUME_VERTEX, VOLUME_FRAGMENT } = await import(root + '/app/src/main/assets/js/vfx-volume-render.mjs');
const W = 128, scenes = [];
function shot(name, volume, eye, { ortho = false, depthAt = null, debug = 'off', exact = false, target } = {}) {
  const scene = new THREE.Scene(), r = createVolumeRenderer({ THREE, scene }), c = volume.def.position;
  const camera = ortho ? new THREE.OrthographicCamera(-2, 2, 2, -2, .1, 50) : new THREE.PerspectiveCamera(45, 1, .1, 200);
  camera.position.set(...eye); camera.lookAt(exact === 'inside' ? new THREE.Vector3(c[0], c[1], c[2] - 1) : new THREE.Vector3(...(target ?? c))); camera.updateMatrixWorld();
  if (depthAt !== null) r.setDepthTexture({});
  r.setSize(W, W); r.setDebug(debug); r.sync([volume], camera); scene.updateMatrixWorld(true);
  const mesh = scene.children[0], g = mesh.geometry, uniforms = {};
  if (exact) mesh.material.uniforms.uJitter.value = mesh.material.uniforms.uDetail.value = 0;
  for (const [k, { value: v }] of Object.entries(mesh.material.uniforms)) if (!/^t[A-Z]/.test(k)) uniforms[k] = v.elements ? [...v.elements] : Array.isArray(v) ? v : typeof v === 'object' ? ['x', 'y', 'z', 'w'].filter(a => a in v).map(a => v[a]) : v;
  const t = mesh.material.uniforms.tVolume.value.image, d = depthAt === null ? 1 : new THREE.Vector3(...depthAt).project(camera).z * .5 + .5;
  scenes.push({ name, W, uniforms, depth: d, back: mesh.material.side === THREE.BackSide, dims: [t.width, t.height, t.depth], volume: Buffer.from(t.data).toString('base64'),
    noise: Buffer.from(mesh.material.uniforms.tNoise.value.image.data).toString('base64'), ramp: Buffer.from(mesh.material.uniforms.tRamp.value.image.data).toString('base64'), positions: Array.from(g.index.array).flatMap(i => [0, 1, 2].map(a => g.attributes.position.array[i * 3 + a])),
    builtins: { modelMatrix: mesh.matrixWorld.elements, viewMatrix: camera.matrixWorldInverse.elements, projectionMatrix: camera.projectionMatrix.elements, cameraPosition: eye, isOrthographic: ortho } });
}
const slab = (extinction, more) => { const v = createVolume({ id: 'u', kind: 'fog', size: [2, 2, 2], position: [0, 1, 0], falloff: 0, patchiness: 0, fade: 0, extinction, density: 1, quality: 'low', ...more }); return v; };
shot('exact', slab(.5), [0, 1, 6], { exact: true });
shot('exact depth stop', slab(.5), [0, 1, 6], { exact: true, depthAt: [0, 1, 0] });
shot('exact in front', slab(.5), [0, 1, 6], { exact: true, depthAt: [0, 1, 3] });
shot('exact ortho', slab(.5), [0, 1, 6], { exact: true, ortho: true, depthAt: [0, 1, .5] });
shot('exact inside', slab(.5), [0, 1, 0], { exact: 'inside' });
shot('exact turned', slab(.5, { rotation: [0, 0, Math.PI / 4] }), [0, 1, 6], { exact: true });
shot('exact turned off centre', slab(.5, { rotation: [0, Math.PI / 4, 0] }), [1, 1, 6], { exact: true, ortho: true, target: [1, 1, 0] });
shot('steps thin', slab(.5), [0, 1, 6], { exact: true, debug: 'steps' });
shot('steps dense', slab(20), [0, 1, 6], { exact: true, debug: 'steps' });
const live = (name, def, t, eye) => { const v = createVolume({ id: 'l', quality: 'high', ...def }); v.seek(t); const [x, y, z] = v.def.position; shot(name, v, [x + eye[0], y + eye[1], z + eye[2]]); };
live('smoke', { kind: 'smoke' }, 3, [1, .3, 5]);
live('smoke flat', { kind: 'smoke', quality: 'flat' }, 3, [1, .3, 5]);
live('fire', { kind: 'fire' }, 2, [1, .3, 4]);
live('explosion', { kind: 'explosion' }, .3, [2, 1, 10]);
live('explosion late', { kind: 'explosion' }, 1.2, [2, 1, 10]);
live('cloud', { kind: 'cloud' }, 0, [3, -1, 17]);
live('fog', { kind: 'fog' }, 0, [3, 3, 22]);
process.stdout.write(JSON.stringify({ vertex: VOLUME_VERTEX, fragment: VOLUME_FRAGMENT, scenes }));
"""
data = json.loads(subprocess.run(['node', '--input-type=module', '-e', NODE, THREE, ROOT], check=True, capture_output=True, text=True).stdout)

X, G = C.CDLL('libX11.so.6'), C.CDLL('libGL.so.1')
P, I, U, F = C.c_void_p, C.c_int, C.c_uint, C.c_float
def fn(lib, name, res, *args):
    f = getattr(lib, name); f.restype = res; f.argtypes = args; return f
dpy = fn(X, 'XOpenDisplay', P, C.c_char_p)(None)
if not dpy: sys.exit('No X display; use xvfb-run.')
n = I()
configs = fn(G, 'glXChooseFBConfig', C.POINTER(P), P, I, C.POINTER(I), C.POINTER(I))(dpy, 0, (I * 3)(0x8010, 4, 0), C.byref(n))
if not n.value: sys.exit('No GLX pbuffer config.')
pb = fn(G, 'glXCreatePbuffer', C.c_ulong, P, P, C.POINTER(I))(dpy, configs[0], (I * 5)(0x8041, 16, 0x8040, 16, 0))
make = fn(G, 'glXGetProcAddress', P, C.c_char_p)
create = C.CFUNCTYPE(P, P, P, P, I, C.POINTER(I))(make(b'glXCreateContextAttribsARB'))
ctx = create(dpy, configs[0], None, 1, (I * 7)(0x2091, 4, 0x2092, 5, 0x9126, 1, 0))
assert ctx and fn(G, 'glXMakeContextCurrent', I, P, C.c_ulong, C.c_ulong, P)(dpy, pb, pb, ctx), 'no GL 4.5 context'
def gl(name, *args, res=None):
    ts = [C.c_float if isinstance(a, float) else C.c_int if isinstance(a, int) else None for a in args]
    return C.CFUNCTYPE(res, *[t or P for t in ts])(make(name.encode()))(*[a if t else C.cast(a, P) if a is not None else None for a, t in zip(args, ts)])
gl_string = lambda e: gl('glGetString', e, res=C.c_char_p).decode()
print('GL:', gl_string(0x1F01), '|', gl_string(0x1F02))
def gen(name):
    v = U(); gl(name, 1, C.byref(v)); return v.value
def shader(kind, text):
    s = gl('glCreateShader', kind, res=U); src = C.c_char_p(text.encode()); gl('glShaderSource', s, 1, C.byref(src), None); gl('glCompileShader', s)
    ok, log = I(), C.create_string_buffer(4096); gl('glGetShaderiv', s, 0x8B81, C.byref(ok)); gl('glGetShaderInfoLog', s, 4096, None, log)
    if not ok.value: sys.exit('Shader failed:\n' + log.value.decode())
    return s
# The parts of three r180's ShaderMaterial prefix that this shader relies on.
head = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\n'
vertex = head + '#define varying out\nuniform mat4 modelMatrix, viewMatrix, projectionMatrix;\nin vec3 position;\n' + data['vertex']
fragment = head + '#define varying in\nlayout(location = 0) out highp vec4 pc_fragColor;\n#define gl_FragColor pc_fragColor\nuniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;\n' + '\n'.join(l for l in data['fragment'].split('\n') if '#include' not in l)
prog = gl('glCreateProgram', res=U)
for s in (shader(0x8B31, vertex), shader(0x8B30, fragment)): gl('glAttachShader', prog, s)
gl('glLinkProgram', prog); ok = I(); gl('glGetProgramiv', prog, 0x8B82, C.byref(ok)); assert ok.value, 'link failed'
print('ok - compiles and links as GLSL ES 3.00')
gl('glUseProgram', prog); gl('glBindVertexArray', gen('glGenVertexArrays'))
def tex(unit, target, wrap3, wrap=0x812F):
    gl('glActiveTexture', 0x84C0 + unit); gl('glBindTexture', target, gen('glGenTextures'))
    for p in (0x2800, 0x2801): gl('glTexParameteri', target, p, 0x2601)
    for p in (0x2802, 0x2803, 0x8072)[:3 if wrap3 else 2]: gl('glTexParameteri', target, p, wrap)
import base64
def loc(name): return gl('glGetUniformLocation', prog, C.c_char_p(name.encode()), res=I)
ints = {'uSteps', 'uShadowSteps', 'uDebug'}
def setu(name, v):
    l = loc(name)
    if isinstance(v, bool) or name in ints: gl('glUniform1i', l, int(v))
    elif isinstance(v, list):
        a = (F * len(v))(*v)
        if len(v) == 9: gl('glUniformMatrix3fv', l, 1, 0, a)
        elif len(v) == 16: gl('glUniformMatrix4fv', l, 1, 0, a)
        else: gl('glUniform%dfv' % len(v), l, 1, a)
    else: gl('glUniform1f', l, float(v))
def render(s):
    W = s['W']; gl('glPixelStorei', 0x0CF5, 1)
    tex(0, 0x806F, True); gl('glTexImage3D', 0x806F, 0, 0x822B, *s['dims'], 0, 0x8227, 0x1401, C.c_char_p(base64.b64decode(s['volume'])))
    tex(1, 0x0DE1, False); gl('glTexImage2D', 0x0DE1, 0, 0x8058, 256, 1, 0, 0x1908, 0x1401, C.c_char_p(base64.b64decode(s['ramp'])))
    tex(2, 0x0DE1, False); gl('glTexImage2D', 0x0DE1, 0, 0x822E, 1, 1, 0, 0x1903, 0x1406, (F * 1)(s['depth']))
    tex(4, 0x806F, True, 0x2901); gl('glTexImage3D', 0x806F, 0, 0x8058, 32, 32, 32, 0, 0x1908, 0x1401, C.c_char_p(base64.b64decode(s['noise'])))
    tex(3, 0x0DE1, False); gl('glTexImage2D', 0x0DE1, 0, 0x8814, W, W, 0, 0x1908, 0x1406, None)
    target = U(); gl('glGetIntegerv', 0x8069, C.byref(target)); gl('glBindFramebuffer', 0x8D40, gen('glGenFramebuffers')); gl('glFramebufferTexture2D', 0x8D40, 0x8CE0, 0x0DE1, target.value, 0)
    assert gl('glCheckFramebufferStatus', 0x8D40, res=U) == 0x8CD5
    for i, k in ((0, 'tVolume'), (1, 'tRamp'), (2, 'tDepth'), (4, 'tNoise')): gl('glUniform1i', loc(k), i)
    for k, v in {**s['uniforms'], **s['builtins']}.items(): setu(k, v)
    gl('glBindBuffer', 0x8892, gen('glGenBuffers')); a = (F * len(s['positions']))(*s['positions'])
    buf = C.CFUNCTYPE(None, U, C.c_ssize_t, P, U)(make(b'glBufferData')); buf(0x8892, C.sizeof(a), C.cast(a, P), 0x88E4)
    l = gl('glGetAttribLocation', prog, C.c_char_p(b'position'), res=I); gl('glEnableVertexAttribArray', l); gl('glVertexAttribPointer', l, 3, 0x1406, 0, 0, None)
    gl('glViewport', 0, 0, W, W); gl('glClearColor', 0., 0., 0., 0.); gl('glClear', 0x4000); gl('glEnable', 0x0B44); gl('glCullFace', 0x0404 if s['back'] else 0x0405)
    # three draws BackSide by culling front faces
    gl('glDrawArrays', 4, 0, len(s['positions']) // 3)
    out = (F * (W * W * 4))(); gl('glReadPixels', 0, 0, W, W, 0x1908, 0x1406, out)
    err = gl('glGetError', res=U); assert err == 0, 'GL error %x' % err
    assert all(map(math.isfinite, out)), s['name'] + ': non-finite pixel'
    return out
def png(path, px, W):
    rows = b''
    for y in reversed(range(W)):
        rows += b'\0'
        for x in range(W):
            r, g, b, a = px[(y * W + x) * 4:(y * W + x) * 4 + 4]; back = (.16, .25, .38)
            rows += bytes(int(255 * min(1, max(0, (c + k * (1 - a)) / (1 + .3 * c))) ** (1 / 2.2)) for c, k in zip((r, g, b), back))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>2I5B', W, W, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))
density = (round(math.sqrt(1 / 4) * 255 + 1e-9) / 255) ** 2 * 4
exact = {'exact turned': 2, 'exact turned off centre': 2 * (math.sqrt(2) - 1 - 2 / 128), # the pixel centre is half a pixel off
     'exact': 2, 'exact depth stop': 1, 'exact in front': 0, 'exact ortho': .5, 'exact inside': 1}
got, failed = {}, 0
def check(name, ok, detail):
    global failed; failed += not ok; print('ok -' if ok else 'NOT OK -', name, detail)
for s in data['scenes']:
    px, W = render(s), s['W']; mid = px[(W // 2 * W + W // 2) * 4:(W // 2 * W + W // 2) * 4 + 4]; got[s['name']] = mid
    if s['name'] in exact:
        want = 1 - math.exp(-.5 * density * exact[s['name']]); check(s['name'], abs(mid[3] - want) < .004, 'alpha %.4f, expected %.4f' % (mid[3], want))
    elif not s['name'].startswith('steps'):
        cover = sum(px[i] > .05 for i in range(3, len(px), 4)) / W / W; check(s['name'], cover > .01 and max(px) < 100, 'covers %.0f%% of the frame, brightest %.2f' % (cover * 100, max(px)))
        if len(sys.argv) > 2: png(os.path.join(sys.argv[2], s['name'].replace(' ', '-') + '.png'), px, W)
check('early stop', got['steps dense'][0] < got['steps thin'][0] * .6, 'step share %.2f dense, %.2f thin' % (got['steps dense'][0], got['steps thin'][0]))
sys.exit(1 if failed else 0)
