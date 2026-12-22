"""Sizes of real people, from the 6,068 measured in ANSUR II (US Army, 2012, public domain).

The base sculpt has thin wrists, its heaviest body puts as much fat on them as on the belly, its women have hands and feet
smaller than nearly any real woman, and its old man has short forearms. Shape by shape, this scales a narrow band around
wrists, ankles and neck until the girth follows the survey's trend against body mass index, and brings the length of
forearm, hand and foot to the survey's median share of stature. Only the numbers below come from the survey.
"""
import numpy as np
from scipy.spatial import ConvexHull

# Girth in cm at a body mass index of 22, its rise per unit, and the median stature.
TREND = {'m': (175.6, {'wrist': (16.9, .123), 'ankle': (21.6, .231), 'neck': (36.9, .508)}), 'f': (162.9, {'wrist': (15.1, .108), 'ankle': (20.8, .208), 'neck': (31.6, .392)})}


# Median length as a share of stature: elbow to wrist, wrist to fingertip, heel to toe.
SHARE = {'m': (.1521, .1100, .1543), 'f': (.1478, .1109, .1512)}


def tape(P, tri, axis, value, center, reach):
    """Length of a tape around the part cut by a plane, near a centre."""
    h = P[tri][:, :, axis] - value; out = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        m = (h[:, a] < 0) != (h[:, b] < 0); t = h[m, a] / (h[m, a] - h[m, b]); out.append(P[tri[m, a]] + t[:, None] * (P[tri[m, b]] - P[tri[m, a]]))
    q = np.delete(np.concatenate(out), axis, 1); q = q[np.linalg.norm(q - np.delete(center, axis), axis=1) < reach]
    return ConvexHull(q).area


class Sites:
    def __init__(self, src, tri):
        self.tri = tri; self.neck = sum(src.W[:, src.B.index(b)] for b in ('neck01', 'neck02', 'neck03')); self.skin = np.unique(tri); self.part = {}
        for s in ('.L', '.R'):
            hand, foot = src.subtree('wrist' + s), src.subtree('foot' + s); arm = [b for b in src.subtree('lowerarm01' + s) if b not in hand]
            self.part[s] = [(set(l), src.W[:, [src.B.index(b) for b in l]].sum(1)) for l in (arm, hand, foot)]

    def lengths(self, P, J):
        q = P[self.skin]; tall = np.ptp(q[:, 1]); foot = q[(q[:, 0] > 0) & (q[:, 1] < J['foot.L'][1])][:, 2]
        return np.array([J['wrist.L'][0] - J['lowerarm01.L'][0], q[:, 0].max() - J['wrist.L'][0], np.ptp(foot)]) / tall

    def stretch(self, P, J, k):
        """Forearm, hand and foot k times as long, with their joints."""
        P = P.copy(); J = {b: v.copy() for b, v in J.items()}
        for s, parts in self.part.items():
            elbow, wrist, ankle = (J[b + s].copy() for b in ('lowerarm01', 'wrist', 'foot')); push = (wrist - elbow) * (k[0] - 1)
            moves = (lambda q: (q - elbow) * [k[0] - 1, 0, 0], lambda q: push + (q - wrist) * (k[1] - 1), lambda q: (q - ankle) * (k[2] - 1))
            P = P + sum(w[:, None] * move(P) for (_, w), move in zip(parts, moves))
            for (names, _), move in zip(parts, moves):
                for b in names: J[b] = J[b] + move(J[b])
        return P, J

    def bmi(self, P, stature):
        a, b, c = (P[self.tri[:, k]] for k in range(3)); y = P[np.unique(self.tri), 1]; scale = stature / 100 / np.ptp(y)
        return np.einsum('ij,ij->', a, np.cross(b, c)) / 6 * scale ** 3 * 985 / (stature / 100) ** 2

    def girth(self, P, J, site):
        if site == 'wrist': a, b = J['lowerarm01.L'], J['wrist.L']; x = b[0] - .05 * (b[0] - a[0]); return tape(P, self.tri, 0, x, b, .8)
        if site == 'ankle': a, b = J['lowerleg01.L'], J['foot.L']; return min(tape(P, self.tri, 1, b[1] + t * (a[1] - b[1]), b + t * (a - b), 1) for t in (.08, .12, .16, .2, .24))
        a, b = J['neck01'], J['head']; return min(tape(P, self.tri, 1, a[1] + t * (b[1] - a[1]), a + t * (b - a), 1.7) for t in (-.1, 0, .1, .2, .3))

    def band(self, P, J, site, k):
        """P with that place k times as wide, fading out along the limb."""
        P = P.copy(); fade = lambda d, up, down: np.exp(-(d / np.where(d > 0, up, down)) ** 2)
        for s in ('.L', '.R') if site != 'neck' else ('',):
            if site == 'wrist': c = J['wrist' + s]; way = np.sign(c[0]); g = fade(-(P[:, 0] * way - abs(c[0]) + .13), .55, .3) * (P[:, 0] * way > 0); free = (1, 2)
            elif site == 'ankle': c = J['foot' + s]; g = fade(P[:, 1] - c[1] - .7, .9, .45) * (P[:, 0] * np.sign(c[0]) > 0); free = (0, 2)
            else: c = J['neck01'] + .1 * (J['head'] - J['neck01']); g = fade(P[:, 1] - c[1], .6, .6) * self.neck; free = (0, 2)
            for i in free: P[:, i] = c[i] + (P[:, i] - c[i]) * (1 + (k - 1) * g)
        return P


def settle(src, tri, base, J0, shapes, joints):
    """The corrected base, shapes and joints."""
    sites = Sites(src, tri); out, moved = {}, dict(joints)

    def fit(P, J, sex, name='', share=None):
        stature, lines = TREND[sex]; note = []
        if share is not None:
            # Twice, because longer feet make a taller person.
            was = sites.lengths(P, J)
            for _ in range(2): P, J = sites.stretch(P, J, share / sites.lengths(P, J))
            note.append('forearm, hand, foot x ' + ' '.join(f'{b / a:.2f}' for a, b in zip(was, sites.lengths(P, J))))
        b = sites.bmi(P, stature); tall = np.ptp(P[sites.skin, 1])
        for site, (at22, rise) in lines.items():
            have = sites.girth(P, J, site) / tall * stature; want = at22 + rise * (b - 22)
            if site == 'neck' and name.endswith('muscle+'): want = max(want, have)  # muscle thickens a neck without weight
            # Again and again, because the band is widest at its middle and the tape finds the narrowest place.
            for _ in range(3): P = sites.band(P, J, site, want / (sites.girth(P, J, site) / tall * stature))
            note.append(f'{site} {have:.1f} to {sites.girth(P, J, site) / tall * stature:.1f}')
        return P, J, f'BMI {b:.1f}, ' + ', '.join(note)

    man, _, note = fit(base, J0, 'm'); print('  average man:', note)
    woman, Jw = base + shapes['feminine'], {b: J0[b] + joints['feminine'][b] for b in J0}
    lady, Jl, note = fit(woman, Jw, 'f', share=np.array(SHARE['f'])); print('  average woman:', note)
    out['feminine'] = lady - man; moved['feminine'] = {b: Jl[b] - J0[b] for b in J0}
    for name, d in shapes.items():
        if name == 'feminine': continue
        if name == 'child': out[name] = base + d - man; continue  # children keep their own wrists
        if name[:2] in ('m:', 'f:'): old, ref, Jo, Jr, sex = (base, man, J0, J0, 'm') if name[0] == 'm' else (woman, lady, Jw, Jl, 'f')
        elif name[:-1] in ('armFat', 'armMuscle', 'legFat', 'legMuscle'): old, ref, Jo, Jr, sex = base, man, J0, J0, 'm'
        else: out[name] = d; continue
        # Weight, muscle and age leave bones as long as they were.
        P, J, note = fit(old + d, {b: Jo[b] + joints[name][b] for b in Jo}, sex, name, sites.lengths(ref, Jr) if ':' in name else None)
        out[name] = P - ref; moved[name] = {b: J[b] - Jr[b] for b in Jr}; print(f'  {name}:', note)
    return man, out, moved
