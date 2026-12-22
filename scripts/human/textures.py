"""Skin maps and cloth, hair, eye and mouth textures from CC0 images."""
import numpy as np
import cv2

lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - .055)
LUM = np.array([.2126, .7152, .0722])
# Detail is stored as a ratio to the base colour: 0 to 2 times, gamma 2.2, so 186 means "unchanged".
ratio = lambda r: np.round(np.clip(r / 2, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


def read(path, alpha=False):
    a = cv2.imread(path, cv2.IMREAD_UNCHANGED); assert a is not None, path
    if a.dtype != np.uint8: a = (a / 257).astype(np.uint8)
    if a.ndim == 2: a = np.repeat(a[:, :, None], 3, 2)
    rgb = a[:, :, [2, 1, 0]]
    return np.dstack([rgb, a[:, :, 3] if a.shape[2] == 4 else np.full(a.shape[:2], 255, np.uint8)]) if alpha else rgb


def write(path, a, quality=82):
    """quality 101 is lossless, for masks."""
    a = np.asarray(a); a = a if a.ndim == 2 else a[:, :, [2, 1, 0, 3][:a.shape[2]]]
    assert cv2.imwrite(path, a, [cv2.IMWRITE_WEBP_QUALITY, quality])


def raster(uv, values, size):
    """Paint per-corner values into texture space. uv (n,3,2) with v down, values (n,3,k)."""
    out = np.zeros((size, size, values.shape[2]), np.float32); hit = np.zeros((size, size), bool); p = uv * size - .5
    for q, val in zip(p, values):
        x0, y0 = np.floor(q.min(0)).astype(int); x1, y1 = np.ceil(q.max(0)).astype(int) + 1; x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, size), min(y1, size)
        a, b, c = q; d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if x1 <= x0 or y1 <= y0 or abs(d) < 1e-12: continue
        X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
        u = ((X - a[0]) * (c[1] - a[1]) - (Y - a[1]) * (c[0] - a[0])) / d; v = ((b[0] - a[0]) * (Y - a[1]) - (b[1] - a[1]) * (X - a[0])) / d
        ok = (u >= -.02) & (v >= -.02) & (u + v <= 1.02)
        if ok.any(): out[y0:y1, x0:x1][ok] = (val[0] + u[ok][:, None] * (val[1] - val[0]) + v[ok][:, None] * (val[2] - val[0])); hit[y0:y1, x0:x1] |= ok
    return out, hit


def bleed(a, hit, reach=16):
    """Continue values past the edge of each island so filtering never picks up the background."""
    d, label = cv2.distanceTransformWithLabels((~hit).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    ys, xs = np.nonzero(hit); at = np.zeros(label.max() + 1, int); at[label[ys, xs]] = np.arange(len(ys)); k = at[label]; far = d > reach
    out = a[ys[k], xs[k]]; out[far] = a[hit].mean(0); return out


def small(a, size):
    return cv2.resize(a, (size, size) if np.isscalar(size) else size, interpolation=cv2.INTER_AREA)


def skin(paths, hit, layer, seams, size=1024):
    """Average several skins, divide out their base colour, and flatten everything under the painted base layer."""
    a = np.mean([lin(read(p) / 255.) for p in paths], 0).astype(np.float32); n = a.shape[0]
    on = cv2.resize(hit.astype(np.uint8), (n, n)) > 0; cover = cv2.resize(layer, (n, n)); bare = on & (cover < .02)
    tone = np.median(a[bare], 0); r = a / tone; blur = lambda x, s: cv2.GaussianBlur(x, (0, 0), s)
    # Slow drifts of colour and light belong to the photo session. Keep the detail, and let Sculta paint the flush.
    y = np.clip(r @ LUM, 1e-3, None).astype(np.float32); m = on.astype(np.float32); near = np.maximum(blur(m, 70), 1e-3); hue = (r / y[:, :, None]).astype(np.float32)
    slow = np.maximum(blur(hue * m[:, :, None], 70) / near[:, :, None], 1e-3); glow = np.exp(blur(np.log(y) * m, 90) / np.maximum(blur(m, 90), 1e-3)); r = (y / glow ** .75)[:, :, None] * (1 + (hue / slow - 1) * .9)
    r = seams.heal(r, hit).astype(np.float32)
    lum = np.log(np.clip(a @ LUM, 1e-3, None)).astype(np.float32)
    fine = lum - blur(lum, 5); broad = blur(lum, 1.6) - blur(lum, 22)
    k = np.clip(cv2.dilate(cover, np.ones((25, 25))) * 1.5, 0, 1)[:, :, None]; r = r * (1 - k) + k; fine, broad = fine * (1 - k[:, :, 0]), broad * (1 - k[:, :, 0])
    return small(r, size), small(fine, size), small(broad, size)


class Seams:
    """The photos do not match across their own UV borders. Both sides move to a shared colour, and the change fades out over the skin."""
    def __init__(self, VT, corner, tri):
        from scipy.sparse import coo_matrix, diags, identity
        from scipy.sparse.linalg import splu
        self.uv, self.corner = VT, corner; used, first = np.unique(corner, return_index=True); self.used = used; owner = tri.ravel()[first]
        order = np.argsort(owner, kind='stable'); same = np.split(order, np.nonzero(np.diff(owner[order]))[0] + 1); self.copies = [c for c in same if len(c) > 1]
        at = np.full(len(VT), -1); at[used] = np.arange(len(used)); self.t = at[corner]; e = np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]], self.t[:, [2, 0]]]); e = np.concatenate([e, e[:, ::-1]])
        A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(used),) * 2).tocsr(); A.data[:] = 1; pull = diags(1 / np.maximum(np.asarray(A.sum(1)).ravel(), 1)) @ A
        fixed = np.zeros(len(used)); fixed[np.concatenate(self.copies)] = 1; self.fixed = fixed; self.solve = splu((identity(len(used)) * 1.02 - diags(1 - fixed) @ pull - diags(fixed) * .02).tocsc()).solve

    def step(self, r, hit):
        """Colour of each UV point as the skin around it shows it, and how far its copies are apart."""
        n = len(r); m = hit.astype(np.float32); blur = lambda x: cv2.GaussianBlur(x, (0, 0), n / 340); L = np.log(np.clip(r, 1e-3, None)).astype(np.float32)
        L = blur(L * m[:, :, None]) / np.maximum(blur(m), 1e-3)[:, :, None]; q = np.clip((self.uv[self.used] * n).astype(int), 0, n - 1); L = L[q[:, 1], q[:, 0]]
        shift = np.zeros_like(L)
        for c in self.copies: shift[c] = L[c].mean(0) - L[c]
        return shift

    def heal(self, r, hit):
        n = len(r); on = cv2.resize(hit.astype(np.uint8), (n, n)) > 0; before = self.step(r, on)
        for _ in range(2):
            x = self.solve((self.step(r, on) * self.fixed[:, None]).astype(np.float64)); add, inside = raster(self.uv[self.corner], x[self.t], n // 2)
            r = r * np.exp(cv2.resize(bleed(add, inside, 40), (n, n), interpolation=cv2.INTER_LINEAR))
        near = self.fixed > 0; print(f'  seams: mean step {100 * np.abs(before[near]).mean():.1f}% to {100 * np.abs(self.step(r, on)[near]).mean():.1f}%, largest {100 * np.abs(before[near]).max():.0f}% to {100 * np.abs(self.step(r, on)[near]).max():.0f}%')
        return r


def neutral(rgb, mask=None):
    """Grey detail around a mean of one, for cloth and hair that take any colour."""
    y = lin(rgb / 255.) @ LUM; m = y > 0 if mask is None else mask; return y / max(1e-4, np.median(y[m]))


def patch(a, boxes):
    """Remove logos and lettering: refill each box from the cloth around it, with matching grain."""
    h, w = a.shape[:2]; out = a.copy()
    for x0, y0, x1, y1, *shift in boxes:
        m = np.zeros((h, w), np.uint8); m[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)] = 255
        s = 4; low = cv2.inpaint(cv2.resize(out, (w // s, h // s), interpolation=cv2.INTER_AREA), cv2.resize(m, (w // s, h // s), interpolation=cv2.INTER_NEAREST), 6, cv2.INPAINT_TELEA)
        fill = cv2.resize(low, (w, h), interpolation=cv2.INTER_CUBIC).astype(np.float32)
        ys, xs = np.nonzero(m); H, W = ys.max() - ys.min() + 1, xs.max() - xs.min() + 1; y, x = ys.min(), xs.min()
        # Grain comes from the same rows further along the sheet.
        x2 = min(max(0, x + int((shift[0] if shift else -.2) * w)), w - W); g = out[y:y + H, x2:x2 + W].astype(np.float32); g = np.clip(g - cv2.GaussianBlur(g, (0, 0), 6), -9, 9)
        fill[y:y + H, x:x + W] += g; soft = cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 3)[:, :, None]; out = np.clip(out * (1 - soft) + fill * soft, 0, 255).astype(np.uint8)
    return out


def strands(width=64, height=512, seed=7):
    """Eight columns of loose hairs, root at the top: four straight clumps, two curly ones and two with only a few thick hairs.
    Grey is detail around the hair's own colour, alpha the hair."""
    rng = np.random.default_rng(seed); grey, alpha = np.zeros((2, height, 8 * width), np.uint8); t = np.linspace(0, 1, 60)
    for c in range(8):
        curly, few = c in (4, 5), c > 5; beat = rng.uniform(0, 6.3)
        for k in range(3 if few else 46):
            x0 = (.2 + .3 * k if few else rng.uniform(.08, .92)); end = rng.uniform(.62, 1) if k % 3 else rng.uniform(.9, 1); begin = rng.uniform(0, .035); lean, sway, turn = rng.normal(0, .16 if few else .07), rng.uniform(0, .035), rng.uniform(0, 6.3)
            s = begin + t * (end - begin); x = x0 + (.5 - x0) * .5 * (s / 1.05) ** 2 + lean * s + sway * np.sin(s * 9 + turn)
            if curly: x = .5 + (x - .5) * .62 + (.06 + .15 * np.minimum(1, s * 4)) * np.sin(s * 34 + beat + .5 * np.sin(turn) + x0)
            q = np.round(np.stack([(c + np.clip(x, .06, .94)) * width, s * height], 1) * 16).astype(int); light = int(np.clip(rng.normal(186, 34), 96, 255))
            for i in range(59):
                a, b = tuple(map(int, q[i])), tuple(map(int, q[i + 1])); thick = (9 if s[i] < .5 * end else 6) if few else 2 if s[i] < .55 * end else 1; shown = int(255 * min(1, (1 - s[i] / end) * 5 + .25))
                cv2.line(grey, a, b, light, thick + 1, cv2.LINE_AA, 4); y = slice(max(0, a[1] // 16 - 3), b[1] // 16 + 4); one = np.zeros_like(alpha[y]); up = y.start * 16
                cv2.line(one, (a[0], a[1] - up), (b[0], b[1] - up), shown, thick, cv2.LINE_AA, 4); alpha[y] = np.maximum(alpha[y], one)
    # Around the hairs the grey runs on, so no dark rim shows where the picture is shrunk.
    hair = (alpha > 40).astype(np.float32); soft = lambda v: cv2.GaussianBlur(v, (0, 0), 6); near = soft(hair); fill = soft(grey * hair) / np.maximum(near, 1e-3)
    out = np.where(alpha > 40, grey, np.where(near > .004, fill, 186)).astype(np.uint8); return np.dstack([out, out, out, alpha])
