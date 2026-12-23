"""The posable skeleton: MPFB2's CC0 game rig weights, a jaw, eyes, and followers that keep joints full.

A follower is an ordinary bone that the app turns from another bone's rotation. Half-angle followers make ordinary
skinning behave almost like dual quaternions (Kavan, Collins and O'Sullivan 2009), and they survive any export.
"""
import json, re
import numpy as np

SIDES = ('.L', '.R')
FINGERS = [f + str(i) for f in ('thumb', 'index', 'middle', 'ring', 'pinky') for i in (1, 2, 3)]
LIGHT = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder.L', 'elbow.L', 'hand.L', 'shoulder.R', 'elbow.R', 'hand.R', 'hip.L', 'knee.L', 'foot.L', 'hip.R', 'knee.R', 'foot.R']
LIGHT_PIVOT = {'hips': 'root', 'spine': 'spine04', 'chest': 'spine01', 'neck': 'neck01', 'head': 'head', 'shoulder': 'upperarm01', 'elbow': 'lowerarm01', 'hand': 'wrist', 'hip': 'upperleg01', 'knee': 'lowerleg01', 'foot': 'foot'}
LIGHT_OWN = {'root': 'hips', 'pelvis': 'hips', 'spine05': 'hips', 'spine04': 'spine', 'spine03': 'spine', 'spine02': 'chest', 'spine01': 'chest', 'neck01': 'neck', 'head': 'head', 'upperarm01': 'shoulder', 'lowerarm01': 'elbow', 'wrist': 'hand', 'upperleg01': 'hip', 'lowerleg01': 'knee', 'foot': 'foot'}
base = lambda n: re.sub(r'\.[LR]$', '', n)
side = lambda n: n[-2:] if n[-2:] in SIDES else ''


def light(src):
    """17 joints for crowds: every fine bone gives its weight to the nearest kept ancestor."""
    def own(b):
        while base(b) not in LIGHT_OWN: b = src.parent[b]
        n = LIGHT_OWN[base(b)]; return n + (side(b) if n in ('shoulder', 'elbow', 'hand', 'hip', 'knee', 'foot') else '')
    W = np.zeros((len(src.V), len(LIGHT)))
    for k, b in enumerate(src.B): W[:, LIGHT.index(own(b))] += src.W[:, k]
    return W


def bones():
    """[id, parent, joint of the default rig that marks the pivot, light joint that moves it when proportions change]"""
    out = [['hips', None, 'root', 'hips'], ['spine', 'hips', 'spine04', 'spine'], ['spine2', 'spine', 'spine03', 'spine'], ['chest', 'spine2', 'spine02', 'chest'],
           ['neck', 'chest', 'neck01', 'neck'], ['head', 'neck', 'head', 'head'], ['jaw', 'head', 'jaw', 'head']]
    out += [['eye' + s, 'head', 'eye' + s, 'head'] for s in SIDES]
    for s in SIDES:
        out += [['clavicle' + s, 'chest', 'clavicle' + s, 'chest'], ['shoulder' + s, 'clavicle' + s, 'upperarm01' + s, 'shoulder' + s], ['elbow' + s, 'shoulder' + s, 'lowerarm01' + s, 'elbow' + s], ['hand' + s, 'elbow' + s, 'wrist' + s, 'hand' + s]]
        for k, f in enumerate(('thumb', 'index', 'middle', 'ring', 'pinky')):
            out += [[f'{f}{i}{s}', f'{f}{i - 1}{s}' if i > 1 else 'hand' + s, f'finger{k + 1}-{i}{s}', 'hand' + s] for i in (1, 2, 3)]
    for s in SIDES:
        out += [['hip' + s, 'hips', 'upperleg01' + s, 'hip' + s], ['knee' + s, 'hip' + s, 'lowerleg01' + s, 'knee' + s], ['foot' + s, 'knee' + s, 'foot' + s, 'foot' + s], ['toes' + s, 'foot' + s, 'toe3-1' + s, 'foot' + s]]
    return out


def followers():
    """What each follower copies. 'at' is a pivot joint or a point between two; 'carries' hangs those bones under it."""
    out = []
    for s in SIDES:
        k = 1 if s == '.L' else -1
        # The collarbone takes a share of every lift, so a raised arm no longer drags the chest.
        out.append({'id': 'clavicleLift' + s, 'parent': 'clavicle' + s, 'at': 'clavicle' + s, 'of': 'shoulder' + s, 'kind': 'lift', 'side': k, 'up': .35, 'down': .12, 'forward': .22,
                    'carries': ['shoulder' + s, 'shoulderHalf' + s, 'shoulderRoll' + s]})
        for j, p in (('shoulder', 'clavicle'), ('elbow', 'shoulder'), ('hand', 'elbow'), ('hip', 'hips'), ('knee', 'hip'), ('foot', 'knee')):
            out.append({'id': j + 'Half' + s, 'parent': p + (s if p != 'hips' else ''), 'at': j + s, 'of': j + s, 'kind': 'half', 'share': .5})
        out.append({'id': 'shoulderRoll' + s, 'parent': 'clavicle' + s, 'at': 'shoulder' + s, 'of': 'shoulder' + s, 'kind': 'roll', 'axis': [1, 0, 0], 'share': .5})
        out.append({'id': 'hipRoll' + s, 'parent': 'hips', 'at': 'hip' + s, 'of': 'hip' + s, 'kind': 'roll', 'axis': [0, 1, 0], 'share': .5})
        out.append({'id': 'forearmTwist' + s, 'parent': 'elbow' + s, 'at': ['elbow' + s, 'hand' + s, .5], 'of': 'hand' + s, 'kind': 'twist', 'axis': [1, 0, 0], 'share': .6})
    return out


def weights(src, mpfb):
    """Weights for bones() followed by followers()."""
    rows = json.load(open(mpfb + '/src/mpfb/data/rigs/standard/weights.game_engine.json')); assert rows['license'] == 'CC0'
    ids = [b[0] for b in bones()]; follow = followers(); names = ids + [f['id'] for f in follow]
    W = np.zeros((len(src.V), len(names))); ours = {'Root': 'hips', 'pelvis': 'hips', 'spine_01': 'spine', 'spine_02': 'spine2', 'spine_03': 'chest', 'neck_01': 'neck', 'head': 'head'}
    limb = {'clavicle': 'clavicle', 'upperarm': 'shoulder', 'lowerarm': 'elbow', 'hand': 'hand', 'thigh': 'hip', 'calf': 'knee', 'foot': 'foot', 'ball': 'toes'}
    for b, list_ in rows['weights'].items():
        if b in ours: n = ours[b]
        else:
            m = re.fullmatch(r'(\w+?)(?:_0(\d))?_([lr])', b); n = (limb.get(m[1]) or m[1] + m[2]) + {'l': '.L', 'r': '.R'}[m[3]]
        for i, w in list_: W[int(i), names.index(n)] += w
    empty = W.sum(1) < 1e-6; at = names.index
    # Helper points the game rig does not paint take the light weights.
    L = light(src)
    for k, n in enumerate(LIGHT): W[empty, at(n)] = L[empty, k]
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    part = lambda roots: sum(src.W[:, src.B.index(b)] for r in roots for b in src.subtree(r))
    head = part(['head']); h = W[:, at('head')].copy()
    for n in ('jaw', 'eye.L', 'eye.R'):
        share = h * part([n]) / np.maximum(head, 1e-9); W[:, at(n)] = share; W[:, at('head')] -= share
    parent = {b[0]: b[1] for b in bones()}
    share = lambda a, b, s: src.W[:, src.B.index(a + s)] / np.maximum(src.W[:, src.B.index(a + s)] + src.W[:, src.B.index(b + s)], 1e-9)
    for s in SIDES:
        c = at('clavicle' + s); W[:, at('clavicleLift' + s)] = W[:, c]; W[:, c] = 0
        for j in ('shoulder', 'elbow', 'hand', 'hip', 'knee', 'foot'):
            p = parent[j + s]; p = 'clavicleLift' + s if p == 'clavicle' + s else p
            m = np.minimum(W[:, at(j + s)], W[:, at(p)]); W[:, at(j + s)] -= m; W[:, at(p)] -= m; W[:, at(j + 'Half' + s)] = 2 * m
        for j, f, part_ in (('shoulder', 'shoulderRoll', share('upperarm01', 'upperarm02', s)), ('hip', 'hipRoll', share('upperleg01', 'upperleg02', s)), ('elbow', 'forearmTwist', share('lowerarm02', 'lowerarm01', s))):
            m = W[:, at(j + s)] * part_; W[:, at(j + s)] -= m; W[:, at(f + s)] = m
    return names, np.clip(W, 0, None)


def top4(M):
    i = np.argsort(-M, axis=1, kind='stable')[:, :4]; w = np.take_along_axis(M, i, 1); w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    q = np.round(w * 255).astype(int); q[:, 0] += np.where(q.sum(1) > 0, 255 - q.sum(1), 0)
    return np.where(q > 0, i, 0).astype(np.uint8), q.astype(np.uint8)
