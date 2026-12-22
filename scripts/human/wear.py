"""Fit MakeHuman's CC0 hair, clothes, teeth and brows to the T-pose body as points pinned to three skin points each."""
import json, os, re, subprocess, tempfile
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Clo:
    """An .mhclo file: every vertex is three weighted base vertices plus an offset."""
    def __init__(self, path):
        self.scale, rows, mode = {}, [], None
        for line in open(path, errors='ignore'):
            t = line.split()
            if not t or t[0] == '#': continue
            if t[0] == 'verts': mode = 'v'; continue
            if t[0] in ('delete_verts', 'weights'): mode = None; continue
            if t[0] in ('x_scale', 'y_scale', 'z_scale'): self.scale['xyz'.index(t[0][0])] = (int(t[1]), int(t[2]), float(t[3])); continue
            if t[0] == 'obj_file': self.obj = os.path.join(os.path.dirname(path), t[1]); continue
            if mode == 'v' and t[0].isdigit():
                rows.append([int(t[0])] * 3 + [1, 0, 0, 0, 0, 0] if len(t) == 1 else [int(x) for x in t[:3]] + [float(x) for x in t[3:9]])
        R = np.array(rows); self.i = R[:, :3].astype(int); self.w = R[:, 3:6]; self.d = R[:, 6:9]
        V, VT, F, FT = [], [], [], []
        for line in open(self.obj, errors='ignore'):
            t = line.split()
            if not t: continue
            if t[0] == 'v': V.append(t[1:4])
            elif t[0] == 'vt': VT.append([float(x) for x in t[1:3]])
            elif t[0] == 'f':
                c = [x.split('/') for x in t[1:]]; f = [int(x[0]) - 1 for x in c]; g = [int(x[1]) - 1 if len(x) > 1 and x[1] else 0 for x in c]
                for k in range(1, len(f) - 1): F.append([f[0], f[k], f[k + 1]]); FT.append([g[0], g[k], g[k + 1]])
        assert len(V) == len(self.i), path
        self.t, self.u = np.array(F), np.array(FT); vt = np.array(VT); self.vt = np.stack([vt[:, 0], 1 - vt[:, 1]], 1)

    def fit(self, P):
        k = np.array([abs(P[self.scale[a][0]][a] - P[self.scale[a][1]][a]) / self.scale[a][2] if a in self.scale else 1 for a in range(3)])
        return (P[self.i] * self.w[:, :, None]).sum(1) + self.d * k


def welded(q, t, digits=4):
    """Shared id for vertices at the same place, so texture seams do not count as edges."""
    _, w = np.unique(np.round(q, digits), axis=0, return_inverse=True); return w.ravel()


def normals(q, t, w=None):
    w = np.arange(len(q)) if w is None else w; n = np.zeros((w.max() + 1, 3)); f = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]])
    for k in range(3): np.add.at(n, w[t[:, k]], f)
    n = n[w]; return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def pieces(q, t):
    w = welded(q, t); n = w.max() + 1; e = np.concatenate([w[t[:, [0, 1]]], w[t[:, [1, 2]]]])
    label = connected_components(coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)), directed=False)[1]; return label[w[t[:, 0]]]


class Fitter:
    def __init__(self, src): self.src = src; self.pose = {g: src.tpose_frames(src.modest(src.MEAN[g])) for g in ('male', 'female')}; self.rest = {g: src.finish(src.MEAN[g])[0] for g in ('male', 'female')}

    def load(self, path, gender, keep=None, triangles=None, nudge=(0, 0, 0)):
        """Vertices split at texture seams: pins, weights, offsets in the T-pose, uv, triangles."""
        c, src = Clo(path), self.src; q = c.fit(src.MEAN[gender]); M = self.pose[gender]; W = (src.W[c.i] * c.w[:, :, None]).sum(1); W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
        p = np.zeros_like(q)
        for k, b in enumerate(src.B):
            if W[:, k].any(): p += W[:, k:k + 1] * (q @ M[b][0].T + M[b][1])
        p += nudge; t, u = c.t, c.u
        if keep is not None:
            label = pieces(p, t); ok = np.zeros(len(t), bool)
            for k in range(label.max() + 1):
                m = label == k; y = p[t[m]][:, :, 1]
                if keep(int(m.sum()), y.min(), y.max(), p[t[m]].reshape(-1, 3)): ok |= m
            t, u = t[ok], u[ok]
        key, inverse = np.unique(np.stack([t.ravel(), u.ravel()], 1), axis=0, return_inverse=True); v = key[:, 0]
        a = {'p': p[v], 'pin': c.i[v], 'w': c.w[v], 'uv': c.vt[key[:, 1]], 't': inverse.reshape(-1, 3), 'gender': gender}
        a['d'] = a['p'] - (self.rest[gender][a['pin']] * a['w'][:, :, None]).sum(1)
        area = np.linalg.norm(np.cross(a['p'][a['t'][:, 1]] - a['p'][a['t'][:, 0]], a['p'][a['t'][:, 2]] - a['p'][a['t'][:, 0]]), axis=1); a['t'] = a['t'][area > 1e-9]
        return reduce(a, triangles) if triangles and len(a['t']) > triangles else a


def take(a, used):
    ids = np.unique(used); at = np.full(len(a['p']), -1); at[ids] = np.arange(len(ids))
    return {**a, **{k: a[k][ids] for k in ('p', 'pin', 'w', 'uv', 'd') if k in a}, 't': at[used]}


def whole(a, t):
    """Drop triangles whose corners a seam collapse left at the same place."""
    w = welded(a['p'], t)[t]; return t[(w[:, 0] != w[:, 1]) & (w[:, 1] != w[:, 2]) & (w[:, 0] != w[:, 2])]


def reduce(a, triangles):
    n = normals(a['p'], a['t'], welded(a['p'], a['t']))
    with tempfile.TemporaryDirectory() as tmp:
        f, g = tmp + '/in.json', tmp + '/out.json'
        json.dump({'indices': a['t'].ravel().tolist(), 'positions': a['p'].ravel().tolist(), 'attributes': np.concatenate([n * .5, a['uv'] * 3], 1).ravel().tolist(), 'weights': [1] * 5, 'target': triangles}, open(f, 'w'))
        subprocess.check_call(['node', HERE + '/simplify-wear.mjs', f, g]); return take(a, whole(a, np.array(json.load(open(g))).reshape(-1, 3)))


def rims(side):
    """Edges that need a rim. Where a collar meets a shirt three sheets share a line, so edges are counted against their opposites."""
    return [x for (i, j), e in side.items() for x in e[len(side.get((j, i), ())):]]


def solid(a, thickness):
    """A closed shell: the cloth, the same cloth a little further in, and a rim around every opening."""
    w = welded(a['p'], a['t']); n = normals(a['p'], a['t'], w); t, c = a['t'], len(a['p'])
    side = {}
    for f in t:
        for k in range(3): side.setdefault((w[f[k]], w[f[(k + 1) % 3]]), []).append((f[k], f[(k + 1) % 3]))
    rim = rims(side)
    inner = {**a, 'd': a['d'] - n * thickness, 'p': a['p'] - n * thickness}
    out = {**a, **{k: np.concatenate([a[k], inner[k]]) for k in ('p', 'pin', 'w', 'uv', 'd')}}
    out['t'] = np.concatenate([t, t[:, [0, 2, 1]] + c] + [np.array([[i, i + c, j], [j, i + c, j + c]]) for i, j in rim]); out['rim'] = len(rim); return out


def closed(a):
    """Open edges, repeated edges."""
    w = welded(a['p'], a['t']); t = w[a['t']]; e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); u, n = np.unique(e, axis=0, return_counts=True)
    have = dict(zip(map(tuple, u.tolist()), n.tolist())); return sum(max(0, c - have.get((j, i), 0)) for (i, j), c in have.items()), int((n > 1).sum())


def crop(a, image, size):
    """Cut the garment's own part out of a shared texture. size is the longest side."""
    lo, hi = a['uv'].min(0), a['uv'].max(0); w, h = image.size; box = [max(0, int(lo[0] * w) - 6), max(0, int(lo[1] * h) - 6), min(w, int(np.ceil(hi[0] * w)) + 6), min(h, int(np.ceil(hi[1] * h)) + 6)]
    cw, ch = box[2] - box[0], box[3] - box[1]; k = size / max(cw, ch); target = [max(64, 2 ** round(np.log2(v * k))) for v in (cw, ch)]
    a['uv'] = (a['uv'] * [w, h] - box[:2]) / [cw, ch]; return image.crop(box).resize([min(size, v) for v in target], 3), box


# ---- one file per piece ----
CLOTH = ('top', 'bottom', 'dress', 'shoes', 'hat')


def image(folder, *skip):
    """The colour image next to an .mhclo file."""
    import glob
    names = [f for f in sorted(glob.glob(folder + '/*.png')) if not re.search('norm|_ao|bump', f, re.I)]; assert names, folder
    return names[0]


def normal_image(folder):
    import glob
    names = [f for f in sorted(glob.glob(folder + '/*.png')) if re.search('norm', f, re.I) and not re.search('objnorm', f)]; return names[0] if names else None


def inner_shell(a, thickness, share=.4):
    """Close the cloth: a lighter copy a little further in, joined to every opening by a rim."""
    w = welded(a['p'], a['t']); n = normals(a['p'], a['t'], w); t, c = a['t'], len(a['p']); side = {}
    for f in t:
        for k in range(3): side.setdefault((w[f[k]], w[f[(k + 1) % 3]]), []).append((f[k], f[(k + 1) % 3]))
    rim = rims(side)
    inner = t[:, [0, 2, 1]]
    with tempfile.TemporaryDirectory() as tmp:
        f, g = tmp + '/in.json', tmp + '/out.json'
        # Reduce on welded points with the openings locked, so the shell still meets its rim.
        first = np.full(w.max() + 1, -1); first[w[::-1]] = np.arange(c)[::-1]; lock = np.zeros(c, int); lock[first[w[np.array(rim).ravel()]]] = 1
        json.dump({'indices': first[w[inner]].ravel().tolist(), 'positions': (a['p'] - n * thickness).ravel().tolist(), 'attributes': (n * .5).ravel().tolist(), 'weights': [1] * 3, 'lock': lock.tolist(), 'target': int(len(t) * share)}, open(f, 'w'))
        subprocess.check_call(['node', HERE + '/simplify-wear.mjs', f, g]); inner = whole(a, np.array(json.load(open(g))).reshape(-1, 3))
    p = a['p'] - n * thickness; out = {**a, 'p': np.concatenate([a['p'], p]), 'd': np.concatenate([a['d'], a['d'] - n * thickness])}
    for k in ('pin', 'w', 'uv'): out[k] = np.concatenate([a[k], a[k]])
    out['t'] = np.concatenate([t, inner + c] + [np.array([[i, i + c, j], [j, i + c, j + c]]) for i, j in rim]); used = np.unique(out['t']); outer = int((used < c).sum())
    out = take(out, out['t']); out['outer'] = outer; out['faces'] = len(t); return out


def prepare(fitter, assets, name, path, gender, opt):
    from . import textures as tx
    kind, folder = opt['kind'], assets + os.path.dirname(path); a = fitter.load(assets + path + '.mhclo', gender, opt.get('keep'), opt.get('tris')); a['opt'] = opt; a['out'] = {}
    if kind == 'mouth':
        b = fitter.load(assets + opt['join'] + '.mhclo', gender); src = fitter.src; jaw = [src.B.index(x) for x in src.subtree('jaw')]; lower = []
        for part in (a, b):
            share = (src.W[part['pin']][:, :, jaw].sum(2) * part['w']).sum(1); label = pieces(part['p'], part['t']); flag = np.zeros(len(part['p'])); size = np.bincount(label)
            for k in range(label.max() + 1): v = np.unique(part['t'][label == k]); flag[v] = share[v].mean() > .5
            if len(size) > 1:
                # The gums are one piece, joined at the throat: take each side from its nearest tooth, then grade the join.
                from scipy.spatial import cKDTree
                gum = np.unique(part['t'][label == size.argmax()]); teeth = np.setdiff1d(np.unique(part['t']), gum); w = welded(part['p'], part['t']); flag[gum] = flag[teeth][cKDTree(part['p'][teeth]).query(part['p'][gum])[1]]
                t = w[part['t'][label == size.argmax()]]; e = np.unique(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), axis=0); m = np.zeros(w.max() + 1); m[w] = flag; deg = np.maximum(np.bincount(e.ravel(), minlength=len(m)), 1)
                for _ in range(6): s = np.zeros(len(m)); np.add.at(s, e[:, 0], m[e[:, 1]]); np.add.at(s, e[:, 1], m[e[:, 0]]); m = np.where(np.bincount(e.ravel(), minlength=len(m)) > 0, .5 * m + .5 * s / deg, m)
                flag[gum] = m[w[gum]]
            lower.append(np.round(flag * 255).astype(np.uint8))
        n = len(a['p']); a = {**a, **{k: np.concatenate([a[k], b[k]]) for k in ('p', 'pin', 'w', 'd')}, 'uv': np.concatenate([a['uv'] * [.5, 1], b['uv'] * [.5, 1] + [.5, 0]]), 't': np.concatenate([a['t'], b['t'] + n]), 'lower': np.concatenate(lower)}
        sheet = np.concatenate([tx.small(tx.read(image(folder)), 512), tx.small(tx.read(image(assets + os.path.dirname(opt['join']))), 512)], 1); 
        # The arch is a little too wide and too far forward for these lips: a grin while speaking pulled them behind the teeth.
        # Deeper inside is darker, and the tongue lies a little lower and further back.
        tongue = np.arange(len(a['p'])) >= n; move = np.where(tongue[:, None], [0, -.05, -.08], [0, 0, -.03]) + a['p'] * [-.09, 0, 0]; a['p'] = a['p'] + move; a['d'] = a['d'] + move
        z, on = tx.raster((a['uv'] * [1, .5] + [0, 0])[a['t']], a['p'][a['t']][:, :, 2:3], 1024); z = tx.bleed(z, on, 30)[:512, :, 0]; dark = np.clip((z - .72) / .62, 0, 1); sheet = np.clip(sheet * (.22 + .78 * dark * dark * (3 - 2 * dark))[:, :, None], 0, 255).astype(np.uint8)
        a['out'] = {'': (sheet, 84)}; a['sheet'] = sheet; return a
    if kind in ('brow', 'lash'):
        a['out'] = {'': (tx.small(tx.read(image(folder), True)[:, :, 3], 256), 90)}; return a
    big = tx.read(image(folder), True); h, w = big.shape[:2]; lo, hi = a['uv'].min(0), a['uv'].max(0)
    box = [max(0, int(lo[0] * w) - 6), max(0, int(lo[1] * h) - 6), min(w, int(np.ceil(hi[0] * w)) + 6), min(h, int(np.ceil(hi[1] * h)) + 6)]; cw, ch = box[2] - box[0], box[3] - box[1]
    if (lo < 0).any() or (hi > 1).any(): a['uv'] = np.clip(a['uv'], 0, 1)
    a['uv'] = (a['uv'] * [w, h] - box[:2]) / [cw, ch]; side = opt.get('tex', 1024 if kind != 'hat' else 512); k = side / max(cw, ch); size = tuple(int(min(side, max(64, 2 ** round(np.log2(v * k))))) for v in (cw, ch))
    part = big[box[1]:box[3], box[0]:box[2]]; rgb = tx.patch(part[:, :, :3], opt.get('clean', [])); alpha = part[:, :, 3]
    if kind == 'hair':
        g = tx.neutral(rgb, alpha > 140); rough = 5 if (alpha > 0).mean() > .02 else 1
        # Colour under transparent pixels matters for filtering, so continue the strands outwards.
        g = tx.bleed(g[:, :, None], alpha > 60, 24)[:, :, 0]; a['sheet'] = np.repeat(tx.ratio(tx.small(g, size))[:, :, None], 3, 2); a['out'] = {'': (np.dstack([a['sheet'], tx.small(alpha, size)]), 78)}; a['alpha'] = tx.small(alpha, size)
        return a
    uvmask = tx.raster(a['uv'][a['t']], np.zeros((len(a['t']), 3, 1)), 1024)[1].astype(np.float32); used = tx.cv2.resize(uvmask, (cw, ch)) > .5; used = tx.cv2.erode((used & (rgb.min(2) < 236) if opt.get('paper') else used).astype(np.uint8), np.ones((3, 3) if not opt.get('paper') else (5, 5))) > 0
    # Only the cloth itself is kept: the rest of the sheet can hold other garments or lettering.
    if opt.get('tint'):
        g = 1 + (tx.neutral(rgb, used) - 1) * opt.get('soft', 1); sheet = np.repeat(tx.ratio(tx.small(tx.bleed(g[:, :, None].astype(np.float32), used, 14)[:, :, 0], size))[:, :, None], 3, 2); a['out'] = {'': (sheet[:, :, 0], 82)}
    else:
        sheet = tx.small(tx.bleed(rgb, used, 14), size); a['out'] = {'': (sheet, 82)}
        for x0, y0, x1, y1 in opt.get('brass', []):  # a button keeps its shading and turns to dark brass
            b = sheet[int(y0 * size[1]):int(y1 * size[1]), int(x0 * size[0]):int(x1 * size[0])]; g = b.mean(2, keepdims=True) / b.mean(2).max(); b[:] = np.round(g * [150, 116, 66])
    a['sheet'] = sheet; f = normal_image(folder)
    if f:
        m = tx.read(f); mh, mw = m.shape[:2]; m = m[int(box[1] * mh / h):int(box[3] * mh / h), int(box[0] * mw / w):int(box[2] * mw / w)]; half = tuple(max(64, v // 2) for v in size); m = tx.small(m, half); m[tx.cv2.resize(uvmask, half, interpolation=tx.cv2.INTER_AREA) < .02] = (128, 128, 255); a['out']['-n'] = (m, 80)
    keep = {k: a[k] for k in ('opt', 'out', 'sheet')}
    for share in (.4, .7, 1):
        shell = inner_shell(a, opt.get('thick', .05), share)
        if not closed(shell)[0]: break
    shell.update(keep); return shell


def covered(a, P, N, reach, need=7, margin=.2):
    """Skin points with cloth in front of them in (nearly) every direction, so they can be left out."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    from scipy.spatial import cKDTree
    t = a['t'][:a['faces']]; tree = BVHTree.FromPolygons(a['p'].tolist(), t.tolist()); lo, hi = a['p'].min(0) - .3, a['p'].max(0) + .3; out = np.zeros(len(P), bool)
    for i in np.nonzero(((P > lo) & (P < hi)).all(1))[0]:
        n = N[i]; u = np.cross(n, [0, 1, 0] if abs(n[1]) < .9 else [1, 0, 0]); u /= np.linalg.norm(u); v = np.cross(n, u); o = Vector(P[i] - n * .22)
        out[i] = need <= sum(tree.ray_cast(o, Vector(n + s * (np.cos(k) * u + np.sin(k) * v)).normalized(), (reach + .22) * r)[0] is not None for s, k, r in [(0, 0, 1)] + [(.7, k * np.pi / 3, 1.5) for k in range(6)])
    if out.any() and not out.all():  # stay a little inside every opening
        d = cKDTree(P[~out]).query(P)[0]; out &= d > margin
    return out


def save(pack, out, name, a, at, skins, src):
    from . import textures as tx
    opt = a['opt']; ref = a.get('ref'); rest = src.finish(src.MEAN[a['gender']])[0] if ref is None else ref; q = rest[a['pin']]
    span = np.linalg.norm(q - q[:, [1, 2, 0]], axis=2).sum(1); s = max(np.abs(a['d']).max(), 1e-6) / 32767; wide = max(span.max(), 1e-6) / 65535
    assert np.abs(a['w']).max() < 7.9, (name, np.abs(a['w']).max()); assert len(a['p']) < 65536
    pack.put('pins', at[a['pin']].astype(np.uint16)); pack.put('weights', np.round(a['w'] * 4096).astype(np.int16)); pack.put('offsets', np.round(a['d'] / s).astype(np.int16)); pack.put('span', np.round(span / wide).astype(np.uint16))
    pack.put('uv', np.round(np.clip(a['uv'], 0, 1) * 65535).astype(np.uint16)); pack.put('index', a['t'].astype(np.uint16))
    if 'lower' in a: pack.put('lower', a['lower'])
    if 'sheet' in a:  # a colour per vertex for untextured use
        h, w = a['sheet'].shape[:2]; soft = tx.cv2.GaussianBlur(a['sheet'], (0, 0), 3); x = np.clip((a['uv'] * [w, h]).astype(int), 0, [w - 1, h - 1]); pack.put('color', soft[x[:, 1], x[:, 0]].astype(np.uint8))
    kind = opt['kind']; info = {'id': name, 'label': opt['label'], 'kind': kind, 'gender': a['gender'], 'triangles': len(a['t']), **({'tint': True} if opt.get('tint') or kind == 'hair' else {}), **({'normal': True} if '-n' in a['out'] else {}), **({'node': opt['node']} if 'node' in opt else {})}
    if kind in CLOTH:
        seen = covered(a, *skins[a['gender']], opt.get('hide', .9), *((4, .06) if kind == 'shoes' else (7, .2))); pack.put('cover', np.packbits(seen, bitorder='little')); o, r = closed(a); info['closed'] = o == 0; print(f"{name:16s}{len(a['t']):6d} triangles, {a['faces']} outside, open {o}, repeated {r}, covers {int(seen.sum())}")
    header = {'version': 1, 'scale': s, 'span': wide, **{k: a[k] for k in ('outer', 'faces') if k in a}, **info}; pack.save(f'{out}/wear/{name}.bin', header)
    for suffix, (img, quality) in a['out'].items(): tx.write(f'{out}/tex/{name}{suffix}.webp', img, quality)
    return info


def face_textures(assets, out):
    from . import textures as tx
    a = tx.read(assets + 'sys/eyes/materials/grey_eye.png'); n = a.shape[0]; cx, cy, r = .2905 * n, .7085 * n, .283 * n; tx.write(out + '/eye.webp', tx.small(a[int(cy - r):int(cy + r), int(cx - r):int(cx + r)], 512), 84)
