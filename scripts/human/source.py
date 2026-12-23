"""Read MakeHuman's CC0 base mesh, targets and rigs, and put the body in the game T-pose.

Only CC0 data files are read. No MakeHuman or MPFB program code is used.
"""
import json, re
import numpy as np
from scipy.sparse import coo_matrix


def between(a, b):
    """Rotation that turns direction a onto b."""
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b); v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]); return np.eye(3) + K + K @ K / (1 + c)


class Source:
    def __init__(self, makehuman):
        self.data = makehuman + '/makehuman/data/'
        V, VT, F, FT, G, group = [], [], [], [], [], None
        for line in open(self.data + '3dobjs/base.obj'):
            t = line.split()
            if not t: continue
            if t[0] == 'v': V.append([float(x) for x in t[1:4]])
            elif t[0] == 'vt': VT.append([float(x) for x in t[1:3]])
            elif t[0] == 'g': group = t[1]
            elif t[0] == 'f':
                F.append([int(x.split('/')[0]) - 1 for x in t[1:]]); FT.append([int(x.split('/')[1]) - 1 for x in t[1:]]); G.append(group)
        self.V, self.VT, self.F, self.FT, self.G = np.array(V), np.array(VT), np.array(F), np.array(FT), np.array(G)
        # glTF images start at the top left.
        self.VT = np.stack([self.VT[:, 0], 1 - self.VT[:, 1]], 1)
        sk = json.load(open(self.data + 'rigs/default.mhskel')); self.skeleton = sk
        self.B = list(sk['bones']); self.parent = {b: sk['bones'][b]['parent'] for b in self.B}
        W = np.zeros((len(self.V), len(self.B)))
        for b, rows in json.load(open(self.data + 'rigs/default_weights.mhw'))['weights'].items():
            for i, w in rows: W[int(i), self.B.index(b)] = w
        self.W = W / np.maximum(W.sum(1, keepdims=True), 1e-9)
        order = []
        while len(order) < len(self.B):
            order += [b for b in self.B if b not in order and (self.parent[b] is None or self.parent[b] in order)]
        self.order = order
        body = self.G == 'body'; self.body = np.unique(self.F[body]); self.quads = self.F[body]; q, c = self.quads, self.FT[body]
        self.tri = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]); self.corner = np.concatenate([c[:, [0, 1, 2]], c[:, [0, 2, 3]]])
        t = self.tri; e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
        self.A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(self.V),) * 2).tocsr(); self.A.data[:] = 1
        self.degree = np.maximum(np.asarray(self.A.sum(1)).ravel(), 1)
        self.MEAN = {'male': self.shape('male'), 'female': self.shape('female')}
        self.REF = self.MEAN['female']; self.CROTCH = self.head(self.REF, 'root') * [0, 1, 0] + [0, -.9, .15]

    def head(self, P, b): return P[self.skeleton['joints'][self.skeleton['bones'][b]['head']]].mean(0)

    def subtree(self, root):
        out = [root]
        for b in self.order:
            if self.parent[b] in out: out.append(b)
        return out

    def target(self, name):
        d = np.zeros_like(self.V)
        for line in open(self.data + 'targets/' + name + '.target'):
            if line[0] == '#' or not line.strip(): continue
            t = line.split(); d[int(t[0])] = [float(x) for x in t[1:4]]
        return d

    def shape(self, gender, muscle='average', weight='average', age='young'):
        P = self.V + self.target(f'macrodetails/universal-{gender}-{age}-{muscle}muscle-{weight}weight')
        for r in ('african', 'asian', 'caucasian'): P = P + self.target(f'macrodetails/{r}-{gender}-{age}') / 3
        P = P + .7 * (self.target('mouth/mouth-upperlip-height-incr') + self.target('mouth/mouth-lowerlip-height-incr'))  # close the resting lips
        if age == 'young': P = P + .5 * self.target(f'macrodetails/proportions/{gender}-{age}-{muscle}muscle-{weight}weight-idealproportions')
        return P

    def modest(self, P):
        """A plain mannequin: relax small anatomical detail on the chest and between the legs."""
        P = P.copy(); tips = [self.skeleton['joints']['breast.%s____tail' % s][0] for s in 'LR']; REF = self.REF
        w = np.zeros(len(P))
        for s in (1, -1):  # the joint is shared by both sides, so mirror it
            near = np.argmin(np.linalg.norm(REF - REF[tips[0]] * [s, 1, 1], axis=1)); w = np.maximum(w, np.clip(1.6 - np.linalg.norm(REF - REF[near], axis=1) / .34, 0, 1))
        w = np.maximum(w, np.clip(1.5 - np.linalg.norm((REF - self.CROTCH) / [.45, .55, .9], axis=1), 0, 1))
        w[~np.isin(np.arange(len(P)), self.body)] = 0; w = w[:, None]
        for _ in range(60): P += w * (self.A @ P / self.degree[:, None] - P) * .6
        return P

    def tpose_frames(self, P):
        """Rotation and translation of every source bone: arms on the X axis, legs a little closer."""
        M, head = {}, self.head
        for b in self.order:
            R0, t0 = M[self.parent[b]] if self.parent[b] else (np.eye(3), np.zeros(3))
            h, s, side, R = head(P, b), 1 if b.endswith('.L') else -1, b[-2:], None
            if b[:-2] == 'clavicle':
                c, n = np.cos(.21 * s), np.sin(.21 * s); R = np.array([[c, -n, 0], [n, c, 0], [0, 0, 1]])
            if b[:-2] == 'upperarm01': R = between(R0 @ (head(P, 'lowerarm01' + side) - h), np.array([s, 0, 0.])) @ R0
            if b[:-2] == 'lowerarm01': R = between(R0 @ (head(P, 'wrist' + side) - h), np.array([s, 0, 0.])) @ R0
            if b[:-2] == 'upperleg01':
                leg = head(P, 'foot' + side) - h; R = between(leg, leg * [.35, 1, 1])
            if b[:-2] == 'foot': R = np.eye(3)
            M[b] = (R0, t0) if R is None else (R, R0 @ h + t0 - R @ h)
        return M

    def tpose(self, P):
        M = self.tpose_frames(P); out = np.zeros_like(P)
        for k, b in enumerate(self.B):
            w = self.W[:, k]
            if w.any(): out += w[:, None] * (P @ M[b][0].T + M[b][1])
        return out, {b: M[b][0] @ self.head(P, b) + M[b][1] for b in self.B}

    def tpose_blend(self, q, pins, weights):
        """Pose points of a proxy or garment with the bones of the vertices they are pinned to."""
        M = self.tpose_frames(self.modest(self.MEAN['male'])); W = np.clip((self.W[pins] * weights[:, :, None]).sum(1), 0, None); W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
        return sum(W[:, k:k + 1] * (q @ M[b][0].T + M[b][1]) for k, b in enumerate(self.B) if W[:, k].any())

    def finish(self, P): return self.tpose(self.modest(P))

    def zones(self, P, J):
        """Scalp, beard and joint-crease areas of the T-pose body, 0 to 1 per vertex."""
        ease = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
        head = sum(self.W[:, self.B.index(b)] for b in self.subtree('head')); x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]; on = np.isin(np.arange(len(P)), self.body)
        chin = y[on & (x < .07) & (head > .8) & (z > J['head'][2] + .35)].min(); high = y[on].max() - chin; eye = J['eye.L']
        c = np.array([0, chin + high * .63, (J['head'][2] + eye[2]) / 2 - .055 * high]); d = P - c; d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
        turn = np.degrees(np.abs(np.arctan2(d[:, 0], d[:, 2]))); line = np.interp(turn, [0, 28, 46, 58, 66, 71, 78, 84, 88, 105, 118, 126, 134, 150, 180], [35, 35, 29, 16, 4, -6, -14, -14, -5, -3, -8, -24, -40, -44, -43])  # same line as strands.mjs
        scalp = ease(-5, 6, np.degrees(np.arcsin(d[:, 1])) - line) * ease(.3, .9, head) * (x < np.where(np.abs(d[:, 1]) < .5, x[on & (np.abs(y - eye[1] - .5) < .1)].max() + .02, 9))  # ears stand out from the skull
        tip = P[on][np.argmax(np.where(x[on] < .1, z[on], -9))]; under = tip[1] - .13; ear = J['head'][2] + .02
        top = under + (eye[1] + .05 - under) * ease(.45, .74, x); beard = ease(-.06, .05, top - y) * ease(-.55, -.2, y - chin) * ease(ear, ear + .18, z) * ease(.1, .5, head) * (1 - .9 * ease(.3, .55, x) * ease(under - .32, under + .05, y) * ease(.74, .6, x))
        W = self.W; b = self.B.index; crease = np.zeros(len(P))
        for s in ('.L', '.R'):
            crease = np.maximum(crease, 3 * W[:, b('upperarm02' + s)] * W[:, b('lowerarm01' + s)] * ease(.1, -.1, z - J['lowerarm01' + s][2])); crease = np.maximum(crease, 3 * W[:, b('upperleg02' + s)] * W[:, b('lowerleg01' + s)] * ease(-.1, .1, z - J['lowerleg01' + s][2]))
            for f in range(1, 6):
                for k in (1, 2): crease = np.maximum(crease, 3 * W[:, b(f'finger{f}-{k}{s}')] * W[:, b(f'finger{f}-{k + 1}{s}')])
        return np.clip(np.stack([scalp * on, beard * on, crease * on], 1), 0, 1)


def shoulder_top(y, joint):
    """1 on the skin over the left or right shoulder joint, easing to 0 below the joint and above the neck."""
    ease = lambda a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((y - a) / (b - a), 0, 1))
    return ease(joint[1], joint[1] + .35) * ease(joint[1] + 1, joint[1] + .7)


def level_shoulders(P, joint):
    """Rise to add to the male base in its T-pose, in decimetres; joint is the left shoulder.

    The A-pose slopes evenly from neck to arm, but turning the arm and collarbone up leaves a hollow beside the neck and a pad
    over the joint. Heights only, so joints, triangles and vertex order stay as they were."""
    rise = np.interp(np.abs(P[:, 0]), np.arange(3, 16) / 5, [0, .05, .09, .14, .165, .13, .06, 0, -.04, -.04, -.03, -.015, 0])
    return rise * shoulder_top(P[:, 1], joint)


# Shapes whose T-pose raises the same pad again on top of the levelled base.
PADDED = ('m:muscle+', 'armMuscle+', 'backWidth+')


def level_deltoid(P, d, joint):
    """A PADDED shape's offsets d, with most of their rise taken off the top of the shoulder; P is the levelled base."""
    d = d.copy(); d[:, 1] -= np.interp(np.abs(P[:, 0]), [1, 1.75, 2.5, 3.4], [0, .75, .75, 0]) * shoulder_top(P[:, 1], joint) * np.maximum(d[:, 1], 0)
    return d


pair = lambda n: [n.replace('*', 'l'), n.replace('*', 'r')] if '*' in n else [n]
# Each slider: files for its lower and upper end. '*' stands for both sides; '=0.4' scales a file.
FACE = {
    'eyeSize': ('eyes/*-eye-scale-decr', 'eyes/*-eye-scale-incr'), 'eyeSpacing': ('eyes/*-eye-trans-in', 'eyes/*-eye-trans-out'),
    'browHeight': ('eyebrows/eyebrows-trans-down', 'eyebrows/eyebrows-trans-up'), 'noseWidth': ('nose/nose-scale-horiz-decr', 'nose/nose-scale-horiz-incr'),
    'noseLength': ('nose/nose-scale-depth-decr', 'nose/nose-scale-depth-incr'),
    'lipFullness': ('mouth/mouth-lowerlip-volume-decr+mouth/mouth-upperlip-volume-decr', 'mouth/mouth-lowerlip-volume-incr+mouth/mouth-upperlip-volume-incr'),
    'mouthWidth': ('mouth/mouth-scale-horiz-decr', 'mouth/mouth-scale-horiz-incr'), 'cheekFullness': ('cheek/*-cheek-volume-decr', 'cheek/*-cheek-volume-incr'),
    'jawWidth': ('chin/chin-width-decr', 'chin/chin-width-incr'), 'chinLength': ('chin/chin-height-decr', 'chin/chin-height-incr'),
    'skullWidth': ('head/head-scale-horiz-decr', 'head/head-scale-horiz-incr'), 'skullDepth': ('head/head-back-scale-depth-decr', 'head/head-back-scale-depth-incr'),
    'faceLength': ('head/head-scale-vert-decr', 'head/head-scale-vert-incr'), 'faceShape': ('head/head-round', 'head/head-square'),
    'foreheadHeight': ('forehead/forehead-scale-vert-decr', 'forehead/forehead-scale-vert-incr'), 'foreheadSlope': ('forehead/forehead-nubian-decr', 'forehead/forehead-nubian-incr'),
    'temples': ('forehead/forehead-temple-decr', 'forehead/forehead-temple-incr'), 'cheekbones': ('cheek/*-cheek-bones-decr', 'cheek/*-cheek-bones-incr'),
    'browAngle': ('eyebrows/eyebrows-angle-down', 'eyebrows/eyebrows-angle-up'), 'eyeTilt': ('eyes/*-eye-corner2-down', 'eyes/*-eye-corner2-up'),
    'eyeOpen': ('eyes/*-eye-height2-decr', 'eyes/*-eye-height2-incr'), 'eyelidFold': ('eyes/*-eye-eyefold-down', 'eyes/*-eye-eyefold-up'), 'innerEyeFold': ('eyes/*-eye-epicanthus-out', 'eyes/*-eye-epicanthus-in'), 'eyeBags': ('eyes/*-eye-bag-decr', 'eyes/*-eye-bag-incr'),
    'noseBridge': ('nose/nose-curve-concave', 'nose/nose-hump-incr'), 'noseTip': ('nose/nose-point-down', 'nose/nose-point-up'), 'nostrils': ('nose/nose-flaring-decr', 'nose/nose-flaring-incr'),
    'mouthHeight': ('mouth/mouth-trans-down', 'mouth/mouth-trans-up'), 'mouthCorners': ('mouth/mouth-angles-down', 'mouth/mouth-angles-up'), 'philtrum': ('mouth/mouth-philtrum-volume-decr', 'mouth/mouth-philtrum-volume-incr'),
    'chinForward': ('chin/chin-prominent-decr', 'chin/chin-prominent-incr'), 'chinCleft': ('chin/chin-cleft-decr', 'chin/chin-cleft-incr'), 'jawAngle': ('chin/chin-bones-decr', 'chin/chin-bones-incr'),
    'doubleChin': ('neck/neck-double-decr', 'neck/neck-double-incr'), 'earSize': ('ears/*-ear-scale-decr', 'ears/*-ear-scale-incr'), 'earAngle': ('ears/*-ear-wing-decr', 'ears/*-ear-wing-incr'), 'earPoint': ('ears/*-ear-shape-round', 'ears/*-ear-shape-pointed')}
BODY = {
    'belly': ('stomach/stomach-tone-incr', 'stomach/stomach-pregnant-incr=0.55'), 'bust': ('measure/measure-bust-circ-decr', 'measure/measure-bust-circ-incr'),
    'backWidth': ('torso/torso-vshape-decr', 'torso/torso-vshape-incr'), 'seat': ('buttocks/buttocks-volume-decr', 'buttocks/buttocks-volume-incr'),
    'armMuscle': ('armslegs/*-upperarm-muscle-decr+armslegs/*-lowerarm-muscle-decr+armslegs/*-upperarm-shoulder-muscle-decr', 'armslegs/*-upperarm-muscle-incr+armslegs/*-lowerarm-muscle-incr+armslegs/*-upperarm-shoulder-muscle-incr'),
    'armFat': ('armslegs/*-upperarm-fat-decr+armslegs/*-lowerarm-fat-decr', 'armslegs/*-upperarm-fat-incr+armslegs/*-lowerarm-fat-incr'),
    'legMuscle': ('armslegs/*-upperleg-muscle-decr+armslegs/*-lowerleg-muscle-decr', 'armslegs/*-upperleg-muscle-incr+armslegs/*-lowerleg-muscle-incr'),
    'legFat': ('armslegs/*-upperleg-fat-decr+armslegs/*-lowerleg-fat-decr', 'armslegs/*-upperleg-fat-incr+armslegs/*-lowerleg-fat-incr'),
    'neckSize': ('neck/neck-scale-horiz-decr+neck/neck-scale-depth-decr', 'neck/neck-scale-horiz-incr+neck/neck-scale-depth-incr')}
# Uneven features, one file per side.
ASYM = {'brow': 'asym-brown-1', 'cheek': 'asym-cheek-1', 'ear': 'asym-ear-1', 'earTurn': 'asym-ear-3', 'eyeRaise': 'asym-eye-1', 'eyeSize': 'asym-eye-3', 'eyeLid': 'asym-eye-5', 'eyeDepth': 'asym-eye-7',
        'jaw': 'asym-jaw-1', 'jawTurn': 'asym-jaw-2', 'chin': 'asym-jaw-3', 'mouth': 'asym-mouth-1', 'mouthTurn': 'asym-mouth-2', 'nose': 'asym-nose-1', 'noseTurn': 'asym-nose-3', 'temple': 'asym-temple-1', 'crown': 'asym-top-1', 'trunk': 'asymm-trunk-1'}


def files(src, text):
    d = 0
    for part in text.split('+'):
        name, _, k = part.partition('=')
        d = d + sum(src.target(n) for n in pair(name)) * float(k or 1)
    return d
