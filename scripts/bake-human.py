"""Bake MakeHuman's CC0 base mesh, shape targets and rig into app/src/main/assets/human/base.bin.

Usage: python3 scripts/bake-human.py /path/to/makehuman-checkout
Needs numpy, scipy, bpy (ray casts) and node. Only the CC0 data files are read; no MakeHuman (AGPL) code is used.
"""
import json, os, re, struct, subprocess, sys, tempfile
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = sys.argv[1] + '/makehuman/data/'

# ---- read the source ----
V, VT, F, FT, G, group = [], [], [], [], [], None
for line in open(DATA + '3dobjs/base.obj'):
    t = line.split()
    if not t: continue
    if t[0] == 'v': V.append([float(x) for x in t[1:4]])
    elif t[0] == 'vt': VT.append([float(x) for x in t[1:3]])
    elif t[0] == 'g': group = t[1]
    elif t[0] == 'f':
        F.append([int(x.split('/')[0]) - 1 for x in t[1:]]); FT.append([int(x.split('/')[1]) - 1 for x in t[1:]]); G.append(group)
V, VT, F, FT, G = np.array(V), np.array(VT), np.array(F), np.array(FT), np.array(G)
def target(name):
    d = np.zeros_like(V)
    for line in open(DATA + 'targets/' + name + '.target'):
        if line[0] == '#' or not line.strip(): continue
        t = line.split(); d[int(t[0])] = [float(x) for x in t[1:4]]
    return d
skeleton = json.load(open(DATA + 'rigs/default.mhskel'))
B = list(skeleton['bones']); parent = {b: skeleton['bones'][b]['parent'] for b in B}
W = np.zeros((len(V), len(B)))
for b, rows in json.load(open(DATA + 'rigs/default_weights.mhw'))['weights'].items():
    for i, w in rows: W[int(i), B.index(b)] = w
W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
order = []
while len(order) < len(B):
    order += [b for b in B if b not in order and (parent[b] is None or parent[b] in order)]
def head(P, b): return P[skeleton['joints'][skeleton['bones'][b]['head']]].mean(0)

# ---- pose: arms on the X axis, legs a little closer ----
def between(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b); v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]); return np.eye(3) + K + K @ K / (1 + c)
def tpose(P):
    M = {}
    for b in order:
        R0, t0 = M[parent[b]] if parent[b] else (np.eye(3), np.zeros(3))
        h, s, side, R = head(P, b), 1 if b.endswith('.L') else -1, b[-2:], None
        if b[:-2] == 'clavicle':
            c, n = np.cos(.21 * s), np.sin(.21 * s); R = np.array([[c, -n, 0], [n, c, 0], [0, 0, 1]])
        if b[:-2] == 'upperarm01': R = between(R0 @ (head(P, 'lowerarm01' + side) - h), np.array([s, 0, 0.])) @ R0
        if b[:-2] == 'lowerarm01': R = between(R0 @ (head(P, 'wrist' + side) - h), np.array([s, 0, 0.])) @ R0
        if b[:-2] == 'upperleg01':
            leg = head(P, 'foot' + side) - h; R = between(leg, leg * [.35, 1, 1])
        if b[:-2] == 'foot': R = np.eye(3)
        M[b] = (R0, t0) if R is None else (R, R0 @ h + t0 - R @ h)
    out = np.zeros_like(P)
    for k, b in enumerate(B):
        w = W[:, k]
        if w.any(): out += w[:, None] * (P @ M[b][0].T + M[b][1])
    joints = {b: M[b][0] @ head(P, b) + M[b][1] for b in B}
    return out, joints

body = np.unique(F[G == 'body']); quads = F[G == 'body']
tri = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
tcorner = np.concatenate([FT[G == 'body'][:, [0, 1, 2]], FT[G == 'body'][:, [0, 2, 3]]])
e = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(V),) * 2).tocsr(); A.data[:] = 1
degree = np.maximum(np.asarray(A.sum(1)).ravel(), 1)

# A plain mannequin: relax small anatomical detail on the chest and between the legs.
def modest(P):
    P = P.copy(); tips = [skeleton['joints']['breast.%s____tail' % s][0] for s in 'LR']
    # The joint is shared by both sides, so mirror it.
    tip = P[tips[0]]; w = np.zeros(len(P))
    for s in (1, -1):
        near = np.argmin(np.linalg.norm(REF - REF[tips[0]] * [s, 1, 1], axis=1)); w = np.maximum(w, np.clip(1.6 - np.linalg.norm(REF - REF[near], axis=1) / .34, 0, 1))
    w = np.maximum(w, np.clip(1.5 - np.linalg.norm((REF - CROTCH) / [.45, .55, .9], axis=1), 0, 1))
    w[~np.isin(np.arange(len(P)), body)] = 0; w = w[:, None]
    for _ in range(60): P += w * (A @ P / degree[:, None] - P) * .6
    return P

def shape(gender, muscle='average', weight='average', age='young'):
    P = V + target(f'macrodetails/universal-{gender}-{age}-{muscle}muscle-{weight}weight')
    for r in ('african', 'asian', 'caucasian'): P = P + target(f'macrodetails/{r}-{gender}-{age}') / 3
    P = P + .7 * (target('mouth/mouth-upperlip-height-incr') + target('mouth/mouth-lowerlip-height-incr'))  # close the resting lips
    if age == 'young': P = P + .5 * target(f'macrodetails/proportions/{gender}-{age}-{muscle}muscle-{weight}weight-idealproportions')
    return P
MEAN = {'male': shape('male'), 'female': shape('female')}
REF = MEAN['female']; CROTCH = head(REF, 'root') * [0, 1, 0] + [0, -.9, .15]
def finish(P): return tpose(modest(P))

SHAPES, JOINTS, DENSE = {}, {}, []
base, J0 = finish(MEAN['male'])
def add(name, P, ref=None, gain=1):
    p, j = finish(P); q, i = ref or (base, J0)
    assert np.isfinite(p).all()
    SHAPES[name] = gain * (p - q); JOINTS[name] = {b: gain * (j[b] - i[b]) for b in B}
fem = finish(MEAN['female'])
add('feminine', MEAN['female'])
for g, ref in (('male', (base, J0)), ('female', fem)):
    # The gains keep the sliders useful: more visible muscle, and never an emaciated body.
    for n, m, w, gain in (('muscle+', 'max', 'average', 1.6), ('muscle-', 'min', 'average', .7), ('weight+', 'min', 'max', 1), ('weight-', 'min', 'min', .55)):
        add(f'{g[0]}:{n}', shape(g, m, w), ref, gain)
add('child', (shape('male', age='child') + shape('female', age='child')) / 2)
DENSE = list(SHAPES)
pair = lambda n: target(n.replace('*', 'l')) + target(n.replace('*', 'r'))
FACE = {
    'eyeSize': ('eyes/*-eye-scale-decr', 'eyes/*-eye-scale-incr'), 'eyeSpacing': ('eyes/*-eye-trans-in', 'eyes/*-eye-trans-out'),
    'browHeight': ('eyebrows/eyebrows-trans-down', 'eyebrows/eyebrows-trans-up'), 'noseWidth': ('nose/nose-scale-horiz-decr', 'nose/nose-scale-horiz-incr'),
    'noseLength': ('nose/nose-scale-depth-decr', 'nose/nose-scale-depth-incr'),
    'lipFullness': ('mouth/mouth-lowerlip-volume-decr+mouth/mouth-upperlip-volume-decr', 'mouth/mouth-lowerlip-volume-incr+mouth/mouth-upperlip-volume-incr'),
    'mouthWidth': ('mouth/mouth-scale-horiz-decr', 'mouth/mouth-scale-horiz-incr'), 'cheekFullness': ('cheek/*-cheek-volume-decr', 'cheek/*-cheek-volume-incr'),
    'jawWidth': ('chin/chin-width-decr', 'chin/chin-width-incr'), 'chinLength': ('chin/chin-height-decr', 'chin/chin-height-incr')}
for name, files in FACE.items():
    for sign, f in zip('-+', files): add(name + sign, MEAN['male'] + sum(pair(n) if '*' in n else target(n) for n in f.split('+')))

teeth = np.unique(F[np.isin(G, ['helper-upper-teeth', 'helper-lower-teeth'])])
base[teeth] = (base[teeth] - [0, 0, .07]) * [.8, 1, 1]  # keep the simple teeth behind the lip corners

# ---- face rig: which bones turn for each expression ----
lines = open(DATA + 'poseunits/face-poseunits.bvh').read().split('MOTION')
names = [m[1] for m in re.finditer(r'(?:ROOT|JOINT) (\S+)', lines[0])]
frames = np.array([[float(x) for x in l.split()] for l in lines[1].strip().split('\n')[2:]])
units = json.load(open(DATA + 'poseunits/face-poseunits.json'))['framemapping']
C = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]])  # that file is Z-up
def rot(axis, a):
    c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
    return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis])
def pose(mix):
    out = {}
    for unit, amount in mix.items():
        f = frames[units.index(unit)]
        for k, b in enumerate(names):
            a = f[3 + 3 * k:6 + 3 * k] * amount
            if np.abs(a).max() > .02: out[b] = C @ rot('x', a[0]) @ rot('y', a[1]) @ rot('z', a[2]) @ C.T @ out.get(b, np.eye(3))
    return out
both = lambda n, v: {'Left' + n: v, 'Right' + n: v}
mouth = lambda n, v: {'MouthLeft' + n: v, 'MouthRight' + n: v}
# "L" is screen left, the character's right, as in performance-face.mjs.
EXPRESSIONS = [
    {'RightUpperLidClosed': 1, 'RightLowerLidUp': .35}, {'LeftUpperLidClosed': 1, 'LeftLowerLidUp': .35},
    {**both('InnerBrowUp', 1), **both('OuterBrowUp', 1)},
    {**mouth('PullUp', .75), **mouth('PullSide', .45), **both('CheekUp', .5)},
    {**mouth('PullDown', .9), **both('BrowDown', .35)},
    {'JawDrop': .8}, {**mouth('PullSide', .7), 'JawDrop': .12, 'lowerLipDown': .35, 'UpperLipUp': .3},
    {'LipsKiss': .9, 'JawDrop': .3}, {'lowerLipUp': .3, 'lowerLipBackward': .5, 'UpperLipBackward': .5}, {**mouth('PullDown', .25)}]
poses = [pose(m) for m in EXPRESSIONS]
used = set().union(*poses)
face_bones = [b for b in order if b in used]
def nearest(b):
    while b and b not in used: b = parent[b]
    return face_bones.index(b) if b else -1
FW = np.zeros((len(V), len(face_bones)))
for k, b in enumerate(B):
    n = nearest(b)
    if n >= 0: FW[:, n] += W[:, k]
def express(P, joints, p):
    M = []
    for b in face_bones:
        n = nearest(parent[b]); R0, t0 = M[n] if n >= 0 else (np.eye(3), np.zeros(3)); h = joints[b]; R = R0 @ p.get(b, np.eye(3))
        M.append((R, R0 @ h + t0 - R @ h))
    return P + sum(FW[:, k, None] * (P @ R.T + t - P) for k, (R, t) in enumerate(M))

# ---- reduce ----
moved = np.max([np.linalg.norm(express(base, J0, p) - base, axis=1) for p in poses[:2]], axis=0)
eyes = np.array([J0['eye.L'], J0['eye.R']])
near_eye = np.linalg.norm(base[:, None] - eyes, axis=2).min(1) < .42
mirror = cKDTree(V[body]).query(V[body] * [-1, 1, 1])[1]; M = np.arange(len(V)); M[body] = body[mirror]
half = tri[V[tri].mean(1)[:, 0] > 0]; half_uv = tcorner[V[tri].mean(1)[:, 0] > 0]
mid = (base + SHAPES['feminine'] * .5)
normals = np.zeros_like(V); n = np.cross(mid[tri[:, 1]] - mid[tri[:, 0]], mid[tri[:, 2]] - mid[tri[:, 0]])
for k in range(3): np.add.at(normals, tri[:, k], n)
normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
# One entry per (vertex, texture coordinate), so the reducer keeps the artist's texture seams.
pairs, inverse = np.unique(np.stack([half.ravel(), half_uv.ravel()], 1), axis=0, return_inverse=True); ids = pairs[:, 0]
lips = np.linalg.norm(target('mouth/mouth-lowerlip-volume-incr') + target('mouth/mouth-upperlip-volume-incr'), axis=1); lips = np.clip(lips / lips.max() * 2.2, 0, 1)
importance = 1 + 2.2 * (base[:, 1] > J0['head'][1] - .7) * np.clip(base[:, 2], 0, 1)
def manifold(t):
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); u, n = np.unique(e, axis=0, return_counts=True); return (n == 1).all() and set(map(tuple, u)) == set(map(tuple, u[:, ::-1]))
other = {}  # texture coordinate of the mirrored corner
by_face = {frozenset(q.tolist()): dict(zip(q.tolist(), c.tolist())) for q, c in zip(quads, FT[G == 'body'])}
for q, c in zip(quads, FT[G == 'body']):
    m = by_face[frozenset(M[q].tolist())]
    for v, u in zip(q.tolist(), c.tolist()): other[(v, u)] = m[int(M[v])]
def reduce(want):
    with tempfile.TemporaryDirectory() as tmp:
        a, b = tmp + '/in.json', tmp + '/out.json'
        json.dump({'indices': inverse.ravel().tolist(), 'positions': mid[ids].ravel().tolist(), 'lock': ((near_eye & (moved > .02)) | (lips > .8))[ids].astype(int).tolist(),
                   'attributes': (normals * importance[:, None])[ids].ravel().tolist(), 'weights': [.55] * 3, 'targets': want}, open(a, 'w'))
        subprocess.check_call(['node', ROOT + '/scripts/simplify-human.mjs', a, b]); return [np.array(x).reshape(-1, 3) for x in json.load(open(b))]
lods, uvlods = [], []
for want in (8600, 4550):  # 10,000 triangles is the most the editor can subdivide once
    for part in reduce([want - 12 * k for k in range(12)]):
        part = part[(M[pairs[part][..., 0]] != pairs[part][..., 0]).any(1)]  # a face lying in the mirror plane would double up
        h, u = pairs[part][..., 0], pairs[part][..., 1]; full = np.concatenate([h, M[h][:, [0, 2, 1]]])
        if manifold(full): break
    else: raise SystemExit('No clean reduction found.')
    mirrored = np.array([[other[(int(v), int(c))] for v, c in zip(t, w)] for t, w in zip(h, u)])[:, [0, 2, 1]]
    lods.append(full); uvlods.append(VT[np.concatenate([u, mirrored])])

# ---- shading masks ----
import bpy  # noqa: E402  (mathutils ships with it)
from mathutils import Vector
from mathutils.bvhtree import BVHTree
tree = BVHTree.FromPolygons(base.tolist(), tri.tolist()); rng = np.random.default_rng(1)
rays = rng.normal(size=(64, 3)); rays /= np.linalg.norm(rays, axis=1, keepdims=True)
keep = np.unique(np.concatenate(lods)); masks = np.zeros((len(V), 6))
for v in keep:
    n = normals[v]; o = Vector(base[v] + n * .012); hits = tot = 0
    for d in rays:
        c = d @ n
        if c <= .05: continue
        tot += c; h = tree.ray_cast(o, Vector(d), 1.6)
        if h[0] is not None: hits += c * (1 - h[3] / 1.6)
    masks[v, 0] = hits / tot
masks[:, 1] = lips
hand = sum(W[:, k] for k, b in enumerate(B) if re.match('wrist|finger|metacarpal', b)); foot = sum(W[:, k] for k, b in enumerate(B) if re.match('foot|toe', b))
masks[:, 2] = hand * np.clip(-normals[:, 1] * 2, 0, 1)
masks[:, 3] = foot * np.clip(-normals[:, 1] * 2 - .6, 0, 1)
def blob(c, r): return np.exp(-(np.linalg.norm((base * [1, 1, 1] - c) / r, axis=1)) ** 2)
eye, jaw = J0['eye.L'], J0['jaw']; tip = base[body][np.argmax(np.where(np.abs(base[body][:, 0]) < .1, base[body][:, 2], -9))]
flush = blob(tip, .22) * .9
for s in (1, -1): flush = np.maximum(flush, np.maximum(blob([s * .47, (eye[1] + tip[1]) / 2 - .12, tip[2] - .55], [.24, .22, .4]), .8 * np.clip((np.abs(base[:, 0]) - .74) * 6, 0, 1) * (np.abs(base[:, 1] - eye[1] + .1) < .5) * (np.abs(base[:, 0]) < 1.3)))
masks[:, 4] = flush
# Painted base layer: a fitted tank top and shorts, so no generated body is ever bare. The hems are cut into the mesh.
x, y, z = np.abs(base[:, 0]), base[:, 1], base[:, 2]
hem, armpit, neckline = J0['upperleg01.L'][1] - 1.9, J0['upperarm01.L'][1] - .75, J0['neck01'][1] - .1
limit = 1.42 + np.clip((armpit - y) * 2.5, 0, 4)
scoop = np.where(z > 0, .95, .5)
field = np.minimum(np.minimum(y - hem, limit - x), (np.hypot(x / .92, np.minimum(y - neckline, 0) / scoop) - 1) * .8)
extended = {'base': base, 'normals': normals, 'masks': masks, 'W': W, 'FW': FW, **{'shape:' + n: d for n, d in SHAPES.items()}}
def cut(tris, uv, field, level, snap):
    """Split triangles along field == level; new points are blends of two old ones, so every shape still fits."""
    global extended
    field = field.copy(); s = field - level; edges = np.unique(np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    for a, b in edges:
        if snap and s[a] * s[b] < 0:  # Slide a vertex that almost lies on the hem onto it instead of cutting a sliver.
            t = s[a] / (s[a] - s[b])
            if t < .2: s[a] = 0
            elif t > .8: s[b] = 0
    made, rows = {}, []
    def point(a, b):
        k = (min(a, b), max(a, b))
        if k not in made: made[k] = len(field) + len(rows); rows.append((*k, s[k[0]] / (s[k[0]] - s[k[1]])))
        return made[k]
    T, U = [], []
    for t, u in zip(tris, uv):
        v = s[t]
        if not ((v > 0).any() and (v < 0).any()): T.append(list(t)); U.append(list(u)); continue
        for side in (1, -1):
            poly = []
            for i in range(3):
                j = (i + 1) % 3
                if v[i] * side >= 0: poly.append((int(t[i]), u[i]))
                if v[i] * v[j] < 0: k = v[i] / (v[i] - v[j]); poly.append((point(int(t[i]), int(t[j])), u[i] + (u[j] - u[i]) * k))
            for i in range(1, len(poly) - 1): T.append([poly[0][0], poly[i][0], poly[i + 1][0]]); U.append([poly[0][1], poly[i][1], poly[i + 1][1]])
    if rows:
        a, b, t = np.array([r[0] for r in rows]), np.array([r[1] for r in rows]), np.array([r[2] for r in rows])[:, None]
        for k, m in extended.items(): extended[k] = np.concatenate([m, m[a] + (m[b] - m[a]) * t])
        field = np.concatenate([field, np.full(len(rows), level)])
    field[:len(s)][s == 0] = level
    return np.array(T), np.array(U), field
layer = np.where(np.abs(field) < .06, 0, field)
for i in range(2):
    for level in (0, -.05): lods[i], uvlods[i], layer = cut(lods[i], uvlods[i], layer, level, level == 0)
base, normals, masks, W, FW = (extended[k] for k in ('base', 'normals', 'masks', 'W', 'FW')); SHAPES = {n: extended['shape:' + n] for n in SHAPES}
masks[:, 5] = np.clip(1 + layer / .05, 0, 1)
keep = np.unique(np.concatenate(lods))

# ---- eyebrows: a tapered strip pinned to the skin ----
up = np.linalg.norm(target('eyebrows/eyebrows-trans-up'), axis=1); front = lods[0][(normals[lods[0]].mean(1)[:, 2] > .15)]
def pin(x, y):
    a, b, c = (base[front[:, k]] for k in range(3)); d = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    u = ((x - a[:, 0]) * (c[:, 1] - a[:, 1]) - (y - a[:, 1]) * (c[:, 0] - a[:, 0])) / d; v = ((b[:, 0] - a[:, 0]) * (y - a[:, 1]) - (b[:, 1] - a[:, 1]) * (x - a[:, 0])) / d
    ok = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6); z = np.where(ok, a[:, 2] + u * (b[:, 2] - a[:, 2]) + v * (c[:, 2] - a[:, 2]), -9); i = int(np.argmax(z))
    assert ok[i]; return front[i], [1 - u[i] - v[i], u[i], v[i]]
pins, offsets, brow = [], [], []
STEPS = 9
for s in (1, -1):
    first = len(pins)
    for i in range(STEPS):
        t = i / (STEPS - 1); x = .10 + .47 * t
        y0 = eye[1] + .265 + .06 * np.sin(min(1, t * 1.25) * np.pi * .62) - .10 * max(0, t - .62) / .38
        w = .036 * (1 - .82 * max(0, t - .35) / .65) * (.7 + .3 * min(1, t * 4))
        for k, (dy, lift) in enumerate(((-w, .002), (0, .022), (w, .002))): pins.append(pin(s * x, y0 + dy)); offsets.append([0, 0, lift])
    for i in range(STEPS - 1):
        for k in range(2):
            a = first + 3 * i + k; q = [a, a + 3, a + 4, a + 1]
            if s < 0: q = q[::-1]
            brow += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]

# ---- 17-bone game rig ----
RIG = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder.L', 'elbow.L', 'hand.L', 'shoulder.R', 'elbow.R', 'hand.R', 'hip.L', 'knee.L', 'foot.L', 'hip.R', 'knee.R', 'foot.R']
PIVOT = {'hips': 'root', 'spine': 'spine04', 'chest': 'spine01', 'neck': 'neck01', 'head': 'head', 'shoulder': 'upperarm01', 'elbow': 'lowerarm01', 'hand': 'wrist', 'hip': 'upperleg01', 'knee': 'lowerleg01', 'foot': 'foot'}
own = {'root': 'hips', 'pelvis': 'hips', 'spine05': 'hips', 'spine04': 'spine', 'spine03': 'spine', 'spine02': 'chest', 'spine01': 'chest', 'neck01': 'neck', 'head': 'head', 'upperarm01': 'shoulder', 'lowerarm01': 'elbow', 'wrist': 'hand', 'upperleg01': 'hip', 'lowerleg01': 'knee', 'foot': 'foot'}
def game(b):
    while re.sub(r'\.[LR]$', '', b) not in own: b = parent[b]
    n = own[re.sub(r'\.[LR]$', '', b)]; return n + b[-2:] if n in ('shoulder', 'elbow', 'hand', 'hip', 'knee', 'foot') else n
GW = np.zeros((len(W), 17))
for k, b in enumerate(B): GW[:, RIG.index(game(b))] += W[:, k]
def top4(M):
    i = np.argsort(-M, axis=1)[:, :4]; w = np.take_along_axis(M, i, 1); w = w / np.maximum(w.sum(1, keepdims=True), 1e-9); q = np.round(w * 255).astype(int); q[:, 0] += np.where(q.sum(1) > 0, 255 - q.sum(1), 0)
    return np.where(q > 0, i, 0).astype(np.uint8), q.astype(np.uint8)

# ---- write: one list of points = kept skin, helpers, brow pins resolved at run time, joints ----
helper = {k: F[np.isin(G, g)] for k, g in {'lashes': ['helper-l-eyelashes-2', 'helper-r-eyelashes-2'], 'teeth': ['helper-upper-teeth', 'helper-lower-teeth'], 'tongue': ['helper-tongue'], 'eyeball': ['helper-l-eye', 'helper-r-eye']}.items()}
extra = np.unique(np.concatenate([f.ravel() for f in helper.values()])); order_ids = np.concatenate([keep, extra]); at = {int(v): i for i, v in enumerate(order_ids)}
assert all(int(v) in at for f, _ in pins for v in f)
joint_names = sorted(set(face_bones) | {'eye.L', 'eye.R'}) + [f'game:{r}' for r in RIG]
def joint_row(j, r):
    if not r.startswith('game:'): return j[r]
    n = r[5:]; k = n.split('.')[0]; p = np.array(j[PIVOT[k] + (n[-2:] if '.' in n else '')])
    if '.' not in n and n != 'head' and n != 'neck': p[0] = 0
    return p
points = np.concatenate([base[order_ids], [joint_row(J0, r) for r in joint_names]])
deltas = {n: np.concatenate([SHAPES[n][order_ids], [joint_row(JOINTS[n], r) for r in joint_names]]) for n in SHAPES}
blob_parts, meta = [], {}
def put(name, a):
    a = np.ascontiguousarray(a); pad = -sum(map(len, blob_parts)) % 4; blob_parts.append(b'\0' * pad); meta[name] = {'type': str(a.dtype), 'offset': sum(map(len, blob_parts)), 'length': int(a.size)}; blob_parts.append(a.astype(a.dtype.newbyteorder('<')).tobytes())
put('points', points.astype(np.float32))
scales = {}
for n, d in deltas.items():
    rows = np.arange(len(d)) if n in DENSE else np.nonzero(np.abs(d).max(1) > 2e-4)[0]; s = np.abs(d).max() / 32767; scales[n] = s
    if n not in DENSE: put('rows:' + n, rows.astype(np.uint16))
    put('shape:' + n, np.round(d[rows] / s).astype(np.int16))
remap = np.vectorize(at.get)
quad = lambda f: remap(np.concatenate([f[:, [0, 1, 2]], f[:, [0, 2, 3]]]))
for n, l, u in zip(('high', 'game'), lods, uvlods): put('index:' + n, remap(l).astype(np.uint16)); put('uv:' + n, u.reshape(-1, 2).astype(np.float32))
for n, f in helper.items():
    if n != 'eyeball': put('index:' + n, quad(f).astype(np.uint16))
put('lower', np.isin(order_ids, np.unique(F[G == 'helper-lower-teeth'])).astype(np.uint8))
gi, gw = top4(GW[order_ids]); fi, fw = top4(FW[order_ids]); fw = np.round(np.take_along_axis(FW[order_ids], fi.astype(int), 1) * 255 * (fw > 0)).astype(np.uint8)
put('joints', gi); put('weights', gw); put('faceJoints', fi); put('faceWeights', fw); put('masks', np.round(np.clip(masks[keep], 0, 1) * 255).astype(np.uint8))
put('browIndex', np.array(brow, np.uint16)); put('browPins', remap(np.array([p[0] for p in pins])).astype(np.uint16)); put('browWeights', np.array([p[1] for p in pins], np.float32)); put('browOffsets', np.array(offsets, np.float32))
def quat(R):
    from mathutils import Matrix; q = Matrix(R.tolist()).to_quaternion(); return [round(x, 6) for x in (q.x, q.y, q.z, q.w)]
eyeball = np.unique(helper['eyeball']); left = eyeball[base[eyeball][:, 0] > 0]
header = {'version': 1, 'skin': len(keep), 'points': len(points), 'joints': joint_names, 'dense': DENSE, 'scales': scales, 'arrays': meta,
          'face': {'bones': face_bones, 'parents': [nearest(parent[b]) for b in face_bones], 'poses': [{str(face_bones.index(b)): quat(R) for b, R in p.items()} for p in poses]},
          'eyeFront': [at[int(e[np.argmax(base[e][:, 2])])] for e in (left, np.setdiff1d(eyeball, left))]}
text = json.dumps(header, separators=(',', ':')).encode(); text += b' ' * (-(len(text) + 8) % 4)
out = ROOT + '/app/src/main/assets/human'; os.makedirs(out, exist_ok=True)
open(out + '/base.bin', 'wb').write(b'SHUM' + struct.pack('<I', len(text)) + text + b''.join(blob_parts))
print('kept', len(keep), 'triangles', [len(l) for l in lods], 'vertices', [len(np.unique(l)) for l in lods], 'bytes', os.path.getsize(out + '/base.bin'), 'bones', len(face_bones))
