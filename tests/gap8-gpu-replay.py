"""Replays GL calls recorded by gap8-gpu-fake-gl.mjs on a real OpenGL ES 3 driver (Mesa through Xvfb) and returns every buffer read.
Usage: python3 gap8-gpu-replay.py calls.json > result.json. This checks GLSL and numbers, not WebGL's own validation rules."""
import base64, ctypes as C, json, os, subprocess, sys

GL = dict(VERTEX_SHADER=0x8B31, FRAGMENT_SHADER=0x8B30, INTERLEAVED_ATTRIBS=0x8C8C, ARRAY_BUFFER=0x8892, COPY_READ_BUFFER=0x8F36,
          DYNAMIC_DRAW=0x88E8, DYNAMIC_COPY=0x88EA, STREAM_READ=0x88E1, FLOAT=0x1406, UNSIGNED_INT=0x1405, POINTS=0, RASTERIZER_DISCARD=0x8C89,
          TRANSFORM_FEEDBACK=0x8E22, TRANSFORM_FEEDBACK_BUFFER=0x8C8E)
u, i, f, p, z = C.c_uint, C.c_int, C.c_float, C.c_void_p, C.c_ssize_t
SIGNATURES = dict(ShaderSource=[u, i, p, p], CompileShader=[u], AttachShader=[u, u], TransformFeedbackVaryings=[u, i, p, u], LinkProgram=[u], UseProgram=[u],
    BindBuffer=[u, u], BufferData=[u, z, p, u], BufferSubData=[u, z, z, p], BindBufferBase=[u, u, u], BindVertexArray=[u], BindTransformFeedback=[u, u],
    EnableVertexAttribArray=[u], VertexAttribPointer=[u, i, u, C.c_ubyte, i, p], VertexAttribIPointer=[u, i, u, i, p], Enable=[u], Disable=[u],
    BeginTransformFeedback=[u], EndTransformFeedback=[], DrawArrays=[u, i, i], Uniform1i=[i, i], Uniform1ui=[i, u], Uniform1f=[i, f], Uniform3f=[i, f, f, f],
    Uniform2fv=[i, i, p], Uniform3fv=[i, i, p], Uniform4fv=[i, i, p], UniformMatrix3fv=[i, i, C.c_ubyte, p], GetShaderiv=[u, u, p], GetProgramiv=[u, u, p],
    GetShaderInfoLog=[u, i, p, p], GetProgramInfoLog=[u, i, p, p], GenBuffers=[i, p], GenVertexArrays=[i, p], GenTransformFeedbacks=[i, p],
    CreateShader=[u], CreateProgram=[], GetUniformLocation=[u, C.c_char_p], MapBufferRange=[u, z, z, u], UnmapBuffer=[u], GetError=[], GetString=[u])
RESULTS = dict(CreateShader=u, CreateProgram=u, GetUniformLocation=i, MapBufferRange=p, GetError=u, GetString=C.c_char_p)


def context():
    x, lib = C.CDLL('libX11.so.6'), C.CDLL('libGL.so.1')
    x.XOpenDisplay.restype = p
    d = p(x.XOpenDisplay(None))
    lib.glXChooseFBConfig.restype, lib.glXCreatePbuffer.restype = C.POINTER(p), C.c_ulong
    n = i()
    configs = lib.glXChooseFBConfig(d, 0, (i * 3)(0x8010, 4, 0), C.byref(n))  # DRAWABLE_TYPE pbuffer
    lib.glXGetProcAddressARB.restype = p
    get = lambda name: lib.glXGetProcAddressARB(name.encode())
    make = C.CFUNCTYPE(p, p, p, p, i, p)(get('glXCreateContextAttribsARB'))
    # ES profile, version 3.0
    ctx = make(d, configs[0], None, 1, (i * 7)(0x2091, 3, 0x2092, 0, 0x9126, 4, 0))
    if not ctx:
        sys.exit('No OpenGL ES 3 context.')
    surface = lib.glXCreatePbuffer(d, p(configs[0]), (i * 5)(0x8041, 8, 0x8040, 8, 0))
    lib.glXMakeContextCurrent.argtypes = [p, C.c_ulong, C.c_ulong, p]
    assert lib.glXMakeContextCurrent(d, surface, surface, ctx)
    return {name: C.CFUNCTYPE(RESULTS.get(name), *args)(get('gl' + name)) for name, args in SIGNATURES.items()}


def replay(gl, calls):
    names, reads, errors = {}, [], []

    def value(a):
        if isinstance(a, dict):
            return GL[a['c']] if 'c' in a else names.get(a['$'], 0) if '$' in a else base64.b64decode(a['b'])
        return 0 if a is None else a

    def check(kind, thing):
        ok = i()
        gl[f'Get{kind}iv'](thing, 0x8B81 if kind == 'Shader' else 0x8B82, C.addressof(ok))
        if not ok.value:
            log = C.create_string_buffer(4096)
            gl[f'Get{kind}InfoLog'](thing, 4096, None, C.addressof(log))
            errors.append(log.value.decode())

    for name, *raw in calls:
        a = [value(x) for x in raw]
        cap = name[0].upper() + name[1:]
        if name in ('createBuffer', 'createVertexArray', 'createTransformFeedback'):
            out = u()
            gl['Gen' + cap[6:] + 's'](1, C.addressof(out))
            names[raw[-1]['$']] = out.value
        elif name.startswith('create'):
            names[raw[-1]['$']] = gl[cap](*a[:-1])
        elif name == 'getUniformLocation':
            names[raw[-1]['$']] = gl[cap](a[0], a[1].encode())
        elif name.startswith('delete'):
            pass
        elif name == 'shaderSource':
            text = C.c_char_p(a[1].encode())
            gl[cap](a[0], 1, C.addressof(text), None)
        elif name == 'transformFeedbackVaryings':
            text = (C.c_char_p * len(raw[1]))(*[v.encode() for v in raw[1]])
            gl[cap](a[0], len(raw[1]), C.addressof(text), a[2])
        elif name == 'bufferData':
            gl[cap](a[0], a[1], bytes(a[1]), a[2])
        elif name == 'bufferSubData':
            gl[cap](a[0], a[1], a[4] * 4, a[2][a[3] * 4:(a[3] + a[4]) * 4])
        elif name == 'getBufferSubData':
            at = gl['MapBufferRange'](a[0], a[1], a[2], 1)
            reads.append(base64.b64encode(C.string_at(at, a[2])).decode())
            gl['UnmapBuffer'](a[0])
        elif name.startswith('uniformMatrix3fv'):
            data = (f * 9)(*raw[2])
            gl[cap](a[0], 1, a[1], C.addressof(data))
        elif name in ('uniform2fv', 'uniform3fv', 'uniform4fv'):
            data = (f * len(raw[1]))(*raw[1]) if isinstance(raw[1], list) else C.create_string_buffer(a[1])
            size = len(raw[1]) if isinstance(raw[1], list) else raw[1]['n']
            gl[cap](a[0], size // int(name[7]), C.addressof(data))
        else:
            gl[cap](*a)
            if name == 'compileShader':
                check('Shader', a[0])
            if name == 'linkProgram':
                check('Program', a[0])
        code = gl['GetError']()
        if code:
            errors.append(f'{name}: GL error {code:#x}')
    return dict(renderer=gl['GetString'](0x1F01).decode(), version=gl['GetString'](0x1F02).decode(), reads=reads, errors=errors[:10])


r, w = os.pipe()
server = subprocess.Popen(['Xvfb', '-displayfd', str(w), '-screen', '0', '64x64x24', '-nolisten', 'tcp'], pass_fds=[w], stderr=subprocess.DEVNULL)
os.close(w)
try:
    number = os.read(r, 16).decode().strip()
    if not number:
        sys.exit('Xvfb did not start.')
    os.environ['DISPLAY'] = ':' + number
    with open(sys.argv[1]) as file:
        print(json.dumps(replay(context(), json.load(file))))
finally:
    server.terminate()
