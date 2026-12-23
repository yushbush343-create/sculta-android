"""Bake CC0 human data into app/src/main/assets/human: the body, its shapes, skeletons, wardrobe, hair and textures.

Usage: python3 scripts/bake-human.py MAKEHUMAN MPFB2 ASSETS
  MAKEHUMAN  checkout of makehumancommunity/makehuman, MPFB2 of makehumancommunity/mpfb2 (versions in docs/THIRD_PARTY.md)
  ASSETS     folder with sys/ (makehuman_system_assets_cc0) and more/ (community items listed in human/catalog.py)
Needs numpy, scipy, opencv, bpy (ray casts) and node. Only CC0 data is read, no MakeHuman or MPFB program code.
"""
import glob, json, os, re, shutil, struct, subprocess, sys, tempfile
import numpy as np
import cv2
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, ROOT + '/scripts')
from human import girths, rig, textures as tx, wear
from human.catalog import FACEWEAR, WEAR
from human.source import ASYM, BODY, FACE, PADDED, Source, files, level_deltoid, level_shoulders

src, ASSETS, OUT = Source(sys.argv[1]), sys.argv[3] + '/', ROOT + '/app/src/main/assets/human'
V, F, FT, VT, G, B, W, parent = src.V, src.F, src.FT, src.VT, src.G, src.B, src.W, src.parent
body, quads, tri, tcorner = src.body, src.quads, src.tri, src.corner

# ---- shapes ----
SHAPES, JOINTS = {}, {}
base, J0 = src.finish(src.MEAN['male'])
def add(name, P, ref=None, gain=1):
    p, j = src.finish(P); q, i = ref or (base, J0); assert np.isfinite(p).all()
    SHAPES[name] = gain * (p - q); JOINTS[name] = {b: gain * (j[b] - i[b]) for b in B}
fem = src.finish(src.MEAN['female']); add('feminine', src.MEAN['female'])
for g, ref in (('male', (base, J0)), ('female', fem)):
    # The gains keep the sliders useful: more visible muscle, and never an emaciated body.
    for n, m, w, gain in (('muscle+', 'max', 'average', 1.6), ('muscle-', 'min', 'average', .7), ('weight+', 'min', 'max', 1), ('weight-', 'min', 'min', .55)):
        add(f'{g[0]}:{n}', src.shape(g, m, w), ref, gain)
    add(f'{g[0]}:age', src.shape(g, age='old'), ref)
add('child', (src.shape('male', age='child') + src.shape('female', age='child')) / 2)
race = {r: sum(src.target(f'macrodetails/{r}-{g}-young') for g in ('male', 'female')) / 2 for r in ('african', 'asian', 'caucasian')}; mean = sum(race.values()) / 3
for r, name in (('african', 'african'), ('asian', 'asian'), ('caucasian', 'european')): add('ancestry:' + name, src.MEAN['male'] + race[r] - mean)
DENSE = list(SHAPES)
for table in (FACE, BODY):
    for name, ends in table.items():
        for sign, f in zip('-+', ends): add(name + sign, src.MEAN['male'] + files(src, f))
for name, f in ASYM.items():
    for sign, side in (('-', 'l'), ('+', 'r')): add('uneven:' + name + sign, src.MEAN['male'] + src.target(f'asym/{f}-{side}'))

raw = base; base, SHAPES, JOINTS = girths.settle(src, tri, raw, J0, SHAPES, JOINTS)
# Above the ears the sculpted skull is 141 mm wide where the survey's median is 152, and the eyes stand at its 18th percentile.
# The chin comes forward a little, so the lips rest behind the line from nose to chin.
above = np.clip((base[:, 1] - J0['eye.L'][1] + .2) / .55, 0, 1); above = (above * above * (3 - 2 * above))[:, None]
base = base + .42 * above * SHAPES['skullWidth+'] + .3 * SHAPES['eyeSpacing+'] + .3 * SHAPES['chinForward+']; J0 = {b: v + .3 * JOINTS['eyeSpacing+'][b] for b, v in J0.items()}

# ---- face rig: which bones turn for each action unit ----
lines = open(src.data + 'poseunits/face-poseunits.bvh').read().split('MOTION')
names = [m[1] for m in re.finditer(r'(?:ROOT|JOINT) (\S+)', lines[0])]
frames = np.array([[float(x) for x in l.split()] for l in lines[1].strip().split('\n')[2:]])
units = json.load(open(src.data + 'poseunits/face-poseunits.json'))['framemapping']
C = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]])  # that file is Z-up
def rot(axis, a):
    c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
    return np.array({'x': [[1, 0, 0], [0, c, -s], [0, s, c]], 'y': [[c, 0, s], [0, 1, 0], [-s, 0, c]], 'z': [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis])
UNITS = {}
for u, f in zip(units, frames):
    turns = {b: C @ rot('x', f[3 + 3 * k]) @ rot('y', f[4 + 3 * k]) @ rot('z', f[5 + 3 * k]) @ C.T for k, b in enumerate(names) if np.abs(f[3 + 3 * k:6 + 3 * k]).max() > .02}
    if turns: UNITS[u] = turns
used = set().union(*UNITS.values()); face_bones = [b for b in src.order if b in used]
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

# ---- levels of detail ----
blink = {**UNITS['LeftUpperLidClosed'], **UNITS['RightUpperLidClosed']}
moved = np.linalg.norm(express(base, J0, blink) - base, axis=1)
eyes = np.array([J0['eye.L'], J0['eye.R']]); near_eye = np.linalg.norm(base[:, None] - eyes, axis=2).min(1) < .42
mirror = cKDTree(V[body]).query(V[body] * [-1, 1, 1])[1]; M = np.arange(len(V)); M[body] = body[mirror]
right = V[tri].mean(1)[:, 0] > 0; half, half_uv = tri[right], tcorner[right]; mid = base + SHAPES['feminine'] * .5
def smooth(P, t):
    n = np.zeros((len(P), 3)); f = np.cross(P[t[:, 1]] - P[t[:, 0]], P[t[:, 2]] - P[t[:, 0]])
    for k in range(3): np.add.at(n, t[:, k], f)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
normals = smooth(mid, tri)
# One entry per (vertex, texture coordinate), so the reducer keeps the artist's texture seams.
pairs, inverse = np.unique(np.stack([half.ravel(), half_uv.ravel()], 1), axis=0, return_inverse=True); ids = pairs[:, 0]
lips = np.linalg.norm(src.target('mouth/mouth-lowerlip-volume-incr') + src.target('mouth/mouth-upperlip-volume-incr'), axis=1); lips = np.clip(lips / lips.max() * 2.2, 0, 1)
importance = 1 + 2.2 * (base[:, 1] > J0['head'][1] - .7) * np.clip(base[:, 2], 0, 1)
def manifold(t):
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); u, n = np.unique(e, axis=0, return_counts=True); return (n == 1).all() and set(map(tuple, u)) == set(map(tuple, u[:, ::-1]))
other, by_face = {}, {frozenset(q.tolist()): dict(zip(q.tolist(), c.tolist())) for q, c in zip(quads, FT[G == 'body'])}  # texture coordinate of the mirrored corner
for q, c in zip(quads, FT[G == 'body']):
    m = by_face[frozenset(M[q].tolist())]
    for v, u in zip(q.tolist(), c.tolist()): other[(v, u)] = m[int(M[v])]
# The skin that forms the corner of a bent elbow or knee stays at every size.
light = rig.light(src); bony = np.zeros(len(V), bool)
for bone, joint, end, axis, turn in (('elbow.L', 'lowerarm01.L', 'wrist.L', 'y', -1), ('knee.L', 'lowerleg01.L', 'foot.L', 'x', 1)):
    for shape in (base, base + SHAPES['m:muscle+'], base + SHAPES['f:weight+']):
        for angle in (100, 130):
            d = shape - J0[joint]; down = J0[end] - J0[joint]; long = np.linalg.norm(down); down = down / long; R = rot(axis, turn * angle); far = R @ down
            out = -(far - down); out /= np.linalg.norm(out); w = light[:, rig.LIGHT.index(bone)][:, None]; reach = (d * (1 - w) + (d @ R.T) * w) @ out
            reach[~np.isin(np.arange(len(V)), body) | (np.linalg.norm(d, axis=1) > .6 * long) | (V[:, 0] <= 0)] = -9; bony |= reach > reach.max() - .02
def reduce(want):
    with tempfile.TemporaryDirectory() as tmp:
        a, b = tmp + '/in.json', tmp + '/out.json'
        json.dump({'indices': inverse.ravel().tolist(), 'positions': mid[ids].ravel().tolist(), 'lock': ((near_eye & (moved > .02)) | (lips > .8) | bony)[ids].astype(int).tolist(),
                   'attributes': (normals * importance[:, None])[ids].ravel().tolist(), 'weights': [.55] * 3, 'targets': want}, open(a, 'w'))
        subprocess.check_call(['node', ROOT + '/scripts/simplify-human.mjs', a, b]); return [np.array(x).reshape(-1, 3) for x in json.load(open(b))]
LODS = {}
for name, want in (('high', 8600), ('game', 4550)):  # 10,000 triangles is the most the editor can subdivide once
    for part in reduce([want - 12 * k for k in range(12)]):
        part = part[(M[pairs[part][..., 0]] != pairs[part][..., 0]).any(1)]  # a face lying in the mirror plane would double up
        h, u = pairs[part][..., 0], pairs[part][..., 1]; full = np.concatenate([h, M[h][:, [0, 2, 1]]])
        if manifold(full): break
    else: raise SystemExit('No clean reduction found.')
    mirrored = np.array([[other[(int(v), int(c))] for v, c in zip(t, w)] for t, w in zip(h, u)])[:, [0, 2, 1]]
    LODS[name] = [full, VT[np.concatenate([u, mirrored])]]

# ---- shading masks and the painted base layer ----
import bpy  # noqa: E402,F401  (mathutils ships with it)
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
tree = BVHTree.FromPolygons(base.tolist(), tri.tolist()); rng = np.random.default_rng(1)
rays = rng.normal(size=(64, 3)); rays /= np.linalg.norm(rays, axis=1, keepdims=True); masks = np.zeros((len(V), 6))
for v in body:
    n = normals[v]; o = Vector(base[v] + n * .012); hits = tot = 0
    for d in rays:
        c = d @ n
        if c <= .05: continue
        tot += c; h = tree.ray_cast(o, Vector(d), 1.6)
        if h[0] is not None: hits += c * (1 - h[3] / 1.6)
    masks[v, 0] = hits / tot
masks[:, 1] = lips
part_of = lambda pattern: sum(W[:, k] for k, b in enumerate(B) if re.match(pattern, b))
masks[:, 2] = part_of('wrist|finger|metacarpal') * np.clip(-normals[:, 1] * 2, 0, 1); masks[:, 3] = part_of('foot|toe') * np.clip(-normals[:, 1] * 2 - .6, 0, 1)
def blob(c, r): return np.exp(-(np.linalg.norm((base - c) / r, axis=1)) ** 2)
eye, jaw = J0['eye.L'], J0['jaw']; tip = base[body][np.argmax(np.where(np.abs(base[body][:, 0]) < .1, base[body][:, 2], -9))]; flush = blob(tip, .22) * .9
for s in (1, -1): flush = np.maximum(flush, np.maximum(blob([s * .47, (eye[1] + tip[1]) / 2 - .12, tip[2] - .55], [.24, .22, .4]), .8 * np.clip((np.abs(base[:, 0]) - .74) * 6, 0, 1) * (np.abs(base[:, 1] - eye[1] + .1) < .5) * (np.abs(base[:, 0]) < 1.3)))
masks[:, 4] = flush
# The mouth cavity has an island of its own on the UV map. Rays leave it between the lips, so occlusion alone would paint it as lit skin.
join = coo_matrix((np.ones(2 * len(tcorner)), (np.r_[tcorner[:, 0], tcorner[:, 1]], np.r_[tcorner[:, 1], tcorner[:, 2]])), shape=(len(VT),) * 2); island = connected_components(join, directed=False)[1][tcorner[:, 0]]
deep = np.argmin(np.abs(VT[tcorner].mean(1) - [.875, .92]).sum(1)); cavity = island == island[deep]; rim = np.intersect1d(tri[cavity], tri[~cavity]); inner = np.setdiff1d(tri[cavity], tri[np.isin(tri, rim).any(1)])  # the ring at the lips stays skin
masks[inner, 0] = 1; masks[np.unique(tri[cavity]), 4] = 0; print('mouth cavity', cavity.sum(), 'triangles')
hem, armpit, neckline = J0['upperleg01.L'][1] - 1.9, J0['upperarm01.L'][1] - .75, J0['neck01'][1] - .1
def layer_field(P):
    """A fitted tank top and shorts, so no generated body is ever bare. Positive inside."""
    x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]; limit = 1.42 + np.clip((armpit - y) * 2.5, 0, 4); scoop = np.where(z > 0, .95, .5)
    return np.minimum(np.minimum(y - hem, limit - x), (np.hypot(x / .92, np.minimum(y - neckline, 0) / scoop) - 1) * .8)
rows = {'base': base, 'normals': normals, 'masks': masks, 'zones': src.zones(base, J0)[:, :2], 'W': W, 'FW': FW, 'full': (rig_names := rig.weights(src, sys.argv[2]))[1], 'light': rig.light(src), **{'shape:' + n: d for n, d in SHAPES.items()}}
rig_names = rig_names[0]
# The teeth hang from the head and the jaw alone, so nothing else may pull the skin around them.
for k, names in (('full', rig_names), ('light', rig.LIGHT)):
    v = np.unique(tri[cavity]); m = rows[k][v] * np.isin(names, ['head', 'jaw']); rows[k][v] = m / m.sum(1, keepdims=True)
layer = np.where(np.abs(layer_field(base)) < .06, 0, layer_field(base))

def cut(tris, uv, level, snap):
    """Split triangles along the hem; new points are blends of two old ones, so every shape still fits."""
    global layer
    layer = layer.copy(); s = layer - level; edges = np.unique(np.sort(np.concatenate([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]]), axis=1), axis=0)
    for a, b in edges:
        if snap and s[a] * s[b] < 0:  # Slide a vertex that almost lies on the hem onto it instead of cutting a sliver.
            t = s[a] / (s[a] - s[b])
            if t < .2: s[a] = 0
            elif t > .8: s[b] = 0
    made, new = {}, []
    def point(a, b):
        k = (min(a, b), max(a, b))
        if k not in made: made[k] = len(layer) + len(new); new.append((*k, s[k[0]] / (s[k[0]] - s[k[1]])))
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
    if new:
        a, b, t = np.array([r[0] for r in new]), np.array([r[1] for r in new]), np.array([r[2] for r in new])[:, None]
        for k, m in rows.items(): rows[k] = np.concatenate([m, m[a] + (m[b] - m[a]) * t])
    keep = s == 0; layer = np.where(keep, level, layer); layer = np.concatenate([layer, np.full(len(new), level)]); return np.array(T), np.array(U)
for name in ('high', 'game'):
    for level in (0, -.05): LODS[name] = list(cut(*LODS[name], level, level == 0))

# Two lighter bodies with their own edge loops, from the CC0 low-poly proxies. Their vertices are blends of ours.
near = cKDTree(base[body])
for name, proxy in (('light', 'female1605'), ('far', 'proxy741')):
    c = wear.Clo(f'{ASSETS}sys/proxymeshes/{proxy}/{proxy}.proxy'); P = src.tpose_blend(c.fit(src.MEAN['male']), c.i, c.w); start = len(rows['base']); blend = lambda m: (m[c.i] * c.w[:, :, None]).sum(1); P = P + blend(rows['base'][:len(raw)] - raw)
    t = c.t + start; uv = c.vt[c.u]; e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]).tolist(); have = set(map(tuple, e)); rim = {j: i for i, j in e if (j, i) not in have}  # walk each opening
    hood = body[near.query(P)[1]]
    for k, m in rows.items(): rows[k] = np.concatenate([m, P if k == 'base' else masks[hood] if k == 'masks' else blend(m) if k != 'normals' else np.zeros((len(P), 3))])
    while rim:  # close the eye and mouth openings behind the eyeballs and teeth
        a, b = rim.popitem(); loop = [a]
        while b != a: loop.append(b); b = rim.pop(b)
        n = len(rows['base']); wide = np.ptp(rows['base'][loop][:, 0])
        for k, m in rows.items(): rows[k] = np.concatenate([m, m[loop].mean(0, keepdims=True) - (np.array([0, 0, .42 if wide > .5 else .24]) if k == 'base' else 0)])
        t = np.concatenate([t, [[loop[i], loop[(i + 1) % len(loop)], n] for i in range(len(loop))]]); uv = np.concatenate([uv, np.full((len(loop), 3, 2), .5)]); rows['masks'][n, 0] = 1
    assert manifold(t), name
    for k in ('W', 'FW', 'full', 'light'): rows[k] = np.clip(rows[k], 0, None)
    for k in ('W', 'full', 'light'): rows[k] /= np.maximum(rows[k].sum(1, keepdims=True), 1e-9)
    rows['normals'][start:] = smooth(rows['base'], t)[start:]; f = layer_field(rows['base'][start:]); layer = np.concatenate([layer, np.where(np.abs(f) < .06, 0, f)]); LODS[name] = [t, uv]
    for level in (0, -.05): LODS[name] = list(cut(*LODS[name], level, level == 0))
rows['masks'][:, 5] = np.clip(1 + layer / .05, 0, 1); base, normals, masks = rows['base'], rows['normals'], rows['masks']
for name, (t, _) in LODS.items(): assert manifold(t), name
order = [np.unique(np.concatenate([LODS['high'][0], LODS['game'][0]])), np.unique(LODS['light'][0]), np.unique(LODS['far'][0])]; skin = np.concatenate(order)

# Simple teeth of the vertex-colour mode, kept behind the lip corners. Copies, because the modelled teeth hang on the originals.
strip = np.unique(F[np.isin(G, ['helper-upper-teeth', 'helper-lower-teeth'])]); copy = np.arange(len(rows['base'])); copy[strip] = np.arange(len(strip)) + len(copy)
for k, m in rows.items(): rows[k] = np.concatenate([m, (m[strip] - [0, 0, .07]) * [.8, 1, 1] if k == 'base' else m[strip]])
base, normals, masks = rows['base'], rows['normals'], rows['masks']

# ---- fallback eyebrows: a tapered strip pinned to the skin, used when textures are off ----
front = LODS['high'][0][(normals[LODS['high'][0]].mean(1)[:, 2] > .15)]
def pin(x, y):
    a, b, c = (base[front[:, k]] for k in range(3)); d = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    u = ((x - a[:, 0]) * (c[:, 1] - a[:, 1]) - (y - a[:, 1]) * (c[:, 0] - a[:, 0])) / d; v = ((b[:, 0] - a[:, 0]) * (y - a[:, 1]) - (b[:, 1] - a[:, 1]) * (x - a[:, 0])) / d
    ok = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6); z = np.where(ok, a[:, 2] + u * (b[:, 2] - a[:, 2]) + v * (c[:, 2] - a[:, 2]), -9); i = int(np.argmax(z)); assert ok[i]; return front[i], [1 - u[i] - v[i], u[i], v[i]]
pins, offsets, brow, STEPS = [], [], [], 9
for s in (1, -1):
    first = len(pins)
    for i in range(STEPS):
        t = i / (STEPS - 1); x = .10 + .47 * t; y0 = eye[1] + .265 + .06 * np.sin(min(1, t * 1.25) * np.pi * .62) - .10 * max(0, t - .62) / .38; w = .036 * (1 - .82 * max(0, t - .35) / .65) * (.7 + .3 * min(1, t * 4))
        for dy, lift in ((-w, .002), (0, .022), (w, .002)): pins.append(pin(s * x, y0 + dy)); offsets.append([0, 0, lift])
    for i in range(STEPS - 1):
        for k in range(2):
            a = first + 3 * i + k; q = [a, a + 3, a + 4, a + 1]; q = q[::-1] if s < 0 else q; brow += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]

# ---- wardrobe, hair, teeth, brows and lashes ----
fitter = wear.Fitter(src); pieces = {k: wear.prepare(fitter, ASSETS, k, *v) for k, v in {**FACEWEAR, **WEAR}.items()}
helper = {k: F[np.isin(G, g)] for k, g in {'lashes': ['helper-l-eyelashes-2', 'helper-r-eyelashes-2'], 'teeth': ['helper-upper-teeth', 'helper-lower-teeth'], 'tongue': ['helper-tongue'], 'eyeball': ['helper-l-eye', 'helper-r-eye']}.items()}; helper['teeth'] = copy[helper['teeth']]
extra = np.setdiff1d(np.unique(np.concatenate([f.ravel() for f in helper.values()] + [a['pin'].ravel() for a in pieces.values()])), skin)
row_of = np.concatenate([skin, extra]); at = np.full(len(base), -1); at[row_of] = np.arange(len(row_of)); assert all((at[f] >= 0).all() for f, _ in pins)

# ---- write ----
def quat(R): q = Matrix(R.tolist()).to_quaternion(); return [round(x, 6) for x in (q.x, q.y, q.z, q.w)]
class Pack:
    def __init__(self): self.parts, self.meta, self.size = [], {}, 0
    def put(self, name, a):
        a = np.ascontiguousarray(a); pad = -self.size % 4; self.meta[name] = {'type': str(a.dtype), 'offset': self.size + pad, 'length': int(a.size)}; raw = a.astype(a.dtype.newbyteorder('<')).tobytes(); self.parts += [b'\0' * pad, raw]; self.size += pad + len(raw)
    def save(self, path, header):
        text = json.dumps({**header, 'arrays': self.meta}, separators=(',', ':')).encode(); text += b' ' * (-(len(text) + 8) % 4); open(path, 'wb').write(b'SHUM' + struct.pack('<I', len(text)) + text + b''.join(self.parts)); return os.path.getsize(path)
joint_names = sorted(set(face_bones) | {'eye.L', 'eye.R'}) + ['game:' + r for r in rig.LIGHT] + ['rig:' + b[0] for b in rig.bones()]
pivot = {b[0]: b[2] for b in rig.bones()}
def joint_row(j, r):
    if ':' not in r: return j[r]
    kind, n = r.split(':'); k = rig.base(n); p = np.array(j[pivot[n] if kind == 'rig' else rig.LIGHT_PIVOT[k] + rig.side(n)])
    if not rig.side(n) and n not in ('head', 'neck'): p[0] = 0
    return p
near_full = body[near.query(rows['base'])[1]]
level = base[row_of].copy(); level[:, 1] += level_shoulders(level, J0['upperarm01.L'])  # last, so triangles, masks and garment offsets stay
pack = Pack(); points = np.concatenate([level, [joint_row(J0, r) for r in joint_names]]); pack.put('points', points.astype(np.float32)); scales = {}
for n in SHAPES:
    d = rows['shape:' + n][row_of]; d = level_deltoid(level, d, J0['upperarm01.L']) if n in PADDED else d
    d = np.concatenate([d, [joint_row(JOINTS[n], r) for r in joint_names]]); some = np.arange(len(d)) if n in DENSE else np.nonzero(np.abs(d).max(1) > 2e-4)[0]; s = np.abs(d).max() / 32767; scales[n] = s
    if n not in DENSE: pack.put('rows:' + n, some.astype(np.uint16))
    pack.put('shape:' + n, np.round(d[some] / s).astype(np.int16))
for name, (t, uv) in LODS.items():
    key, inverse = np.unique(np.concatenate([at[t].reshape(-1, 1), np.round(uv.reshape(-1, 2) * 65535)], 1), axis=0, return_inverse=True)
    pack.put('vertex:' + name, key[:, 0].astype(np.uint16)); pack.put('uv:' + name, np.clip(key[:, 1:], 0, 65535).astype(np.uint16)); pack.put('index:' + name, inverse.ravel().astype(np.uint16))
    # Shading of the full mesh, stored as the difference to this level's own normals.
    ours = smooth(rows['base'], t); full = rows['normals'] if name in ('high', 'game') else rows['normals'][near_full]; d = full - ours; d[~np.isin(np.arange(len(d)), np.unique(t)) | ((full * ours).sum(1) < .75) | ((rows['masks'][:, 1] > .05) & (name in ('light', 'far')))] = 0; pack.put('shade:' + name, np.round(np.clip(d[row_of[key[:, 0].astype(int)]] * 127, -127, 127)).astype(np.int8))
for n in ('lashes', 'teeth', 'tongue'): q = helper[n]; pack.put('index:' + n, at[np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])].astype(np.uint16))
for name, m in (('', rows['full']), ('light', rows['light'])):
    i, w = rig.top4(m[row_of]); pack.put(name + ('Joints' if name else 'joints'), i); pack.put(name + ('Weights' if name else 'weights'), w)
i, w = rig.top4(rows['FW'][row_of]); w = np.round(np.take_along_axis(rows['FW'][row_of], i.astype(int), 1) * 255 * (w > 0)).astype(np.uint8); pack.put('faceJoints', i); pack.put('faceWeights', w)
pack.put('masks', np.round(np.clip(masks[skin], 0, 1) * 255).astype(np.uint8)); pack.put('zones', np.round(np.clip(rows['zones'][skin], 0, 1) * 255).astype(np.uint8)); pack.put('browIndex', np.array(brow, np.uint16)); pack.put('browPins', at[np.array([p[0] for p in pins])].astype(np.uint16)); pack.put('browWeights', np.array([p[1] for p in pins], np.float32)); pack.put('browOffsets', np.array(offsets, np.float32))
eyeball = np.unique(helper['eyeball']); left = eyeball[base[eyeball][:, 0] > 0]
# Start clean, so a piece that left the catalogue leaves the app too.
for d in ('wear', 'tex'): shutil.rmtree(f'{OUT}/{d}', ignore_errors=True); os.makedirs(f'{OUT}/{d}')
size = pack.save(OUT + '/base.bin', {'version': 2, 'skin': len(skin), 'drawn': [len(o) for o in order], 'points': len(points), 'joints': joint_names, 'dense': DENSE, 'scales': scales,
    'rig': {'bones': [b[:2] + b[3:] for b in rig.bones()], 'followers': rig.followers(), 'light': rig.LIGHT},
    'face': {'bones': face_bones, 'parents': [nearest(parent[b]) for b in face_bones], 'units': {u: {str(face_bones.index(b)): quat(R) for b, R in p.items()} for u, p in UNITS.items()}},
    'eyeFront': [int(at[e[np.argmax(base[e][:, 2])]]) for e in (left, np.setdiff1d(eyeball, left))]})
print('body', {n: (len(t), len(np.unique(t))) for n, (t, _) in LODS.items()}, 'points', len(points), 'bytes', size)
def skin_of(P): return P[skin], sum(smooth(P, t) for t, _ in LODS.values())[skin]  # each point belongs to one or two levels
skins = {g: (p, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)) for g, (p, n) in {'male': skin_of(base), 'female': skin_of(base + rows['shape:feminine'])}.items()}
index = [wear.save(Pack(), OUT, k, a, at, skins, src) for k, a in pieces.items()]
open(ROOT + '/app/src/main/assets/js/human-catalogue.mjs', 'w').write('// Written by scripts/bake-human.py. Hair, clothes and face pieces for generated people, all CC0.\nexport const CATALOGUE=Object.freeze([\n' + ',\n'.join('  ' + json.dumps(i, separators=(',', ':')) for i in index) + '\n]);\n')

# ---- skin maps ----
corner_uv = VT[tcorner]; paint = lambda v, size: tx.raster(corner_uv, v[tri].reshape(len(tri), 3, -1), size)
spot, hit = paint(rows['base'][:len(V)], 2048); spot = tx.bleed(spot, hit, 40); field = layer_field(spot.reshape(-1, 3).astype(np.float64)).reshape(2048, 2048)  # per pixel, so hems curve
cover = np.clip(.5 + field / .02, 0, 1).astype(np.float32)
socket = np.maximum(*[np.exp(-(np.linalg.norm((base[:len(V)] - J0['eye' + s] - [0, -.05, .1]) / [.27, .19, .5], axis=1)) ** 2) for s in ('.L', '.R')])
P = rows['base'][:len(V)]; soft = lambda d: np.clip(.5 + d / .1, 0, 1)  # what stays painted under a top: a band and shorts
bust = J0['breast.L'][1]; under = np.maximum(soft(np.minimum(np.minimum(P[:, 1] - bust + .75, bust + .32 - P[:, 1]), 1.5 - np.abs(P[:, 0]))), soft(np.minimum(np.minimum(P[:, 1] - hem, J0['upperleg01.L'][1] + .75 - P[:, 1]), 2.4 - np.abs(P[:, 0]))))
zones, zhit = paint(np.concatenate([masks[:len(V), [0, 4, 2]], src.zones(base[:len(V)], J0), masks[:len(V), 3:4], socket[:, None], under[:, None]], 1), 512); zones = tx.bleed(zones, zhit)
S = lambda *n: [f'{ASSETS}sys/skins/{x}.png' for x in n]; seams = tx.Seams(VT, tcorner, tri)
for name, paths in {'skin-m': S('young_caucasian_male2/young_lightskinned_male_diffuse2', 'young_asian_male/young_lightskinned_male_diffuse3'), 'skin-f': S('young_caucasian_female2/young_lightskinned_female_diffuse2', 'young_asian_female/young_lightskinned_female_diffuse3'),
                    'skin-mo': S('old_caucasian_male/old_lightskinned_male_diffuse'), 'skin-fo': S('old_caucasian_female/old_lightskinned_female_diffuse')}.items():
    r, fine, broad = tx.skin(paths, hit, cover, seams); tx.write(f'{OUT}/tex/{name}.webp', tx.ratio(r), 80)
    tx.write(f'{OUT}/tex/{name}-h.webp', np.clip(128 + fine * 220 + broad * (110 if name.endswith('o') else 25), 0, 255).astype(np.uint8), 78)
region = lambda n: tx.read(f'{sys.argv[2]}/src/mpfb/data/textures/mpfb_{n}.jpg')[:, :, 0].astype(np.float32) / 255
steps = lambda a, k: (np.round(np.clip(a, 0, 1) * k) / k * 255).astype(np.uint8)
tx.write(OUT + '/tex/skin-area.webp', np.dstack([steps(tx.small(cover, 1024), 32), steps(tx.small(region('lips'), 1024), 16), steps(tx.small(np.maximum(region('fingernails'), region('toenails')), 1024), 16)]), 101)
tx.write(OUT + '/tex/skin-zone.webp', steps(np.concatenate([zones[:, :, k:k + 3] for k in (0, 3, 6)], 0), 64), 101)
wear.face_textures(ASSETS, OUT + '/tex'); tx.write(OUT + '/tex/hair-strands.webp', tx.strands(), 84)
total = sum(os.path.getsize(f) for f in glob.glob(OUT + '/**/*', recursive=True) if os.path.isfile(f)); print('all human assets', round(total / 1e6, 2), 'MB in', len(glob.glob(OUT + '/**/*.*', recursive=True)), 'files')
