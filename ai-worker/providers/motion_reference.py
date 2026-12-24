"""Offline, deterministic trusted reference-motion normalization.
No model weights, network calls, code execution, or pickle loading.
An audited neural provider may publish the same bounded JSON schema;
this provider must never be represented as neural inference.
"""
import json
import math

LIMIT = 8 * 1024 * 1024


def _finite(x):
    return type(x) in (int, float) and math.isfinite(x)


def normalize_motion(data):
    if not isinstance(data, dict) or data.get('version') != 1:
        raise ValueError('Unsupported motion document')
    rig = data.get('rig')
    bones = rig.get('bones') if isinstance(rig, dict) else None
    if not isinstance(bones, list) or not 1 <= len(bones) <= 128:
        raise ValueError('Motion rig requires 1–128 bones')
    def transform(value):
        if not isinstance(value, dict):
            raise ValueError('Invalid transform')
        result = {}
        for key, count in [('position', 3), ('quaternion', 4), ('scale', 3)]:
            v = value.get(key)
            if not isinstance(v, list) or len(v) != count or not all(_finite(x) and abs(x) <= 1e6 for x in v):
                raise ValueError('Invalid motion ' + key)
            if key == 'quaternion':
                length = math.hypot(*v)
                if length < 1e-8:
                    raise ValueError('Zero quaternion')
                v = [x / length for x in v]
            if key == 'scale' and any(abs(x) < 1e-8 for x in v):
                raise ValueError('Collapsed scale')
            result[key] = v
        return result
    by_id = {}
    for b in bones:
        if not isinstance(b, dict):
            raise ValueError('Invalid bone')
        name = b.get('id')
        if not isinstance(name, str) or not name.strip() or len(name) > 128 or name in by_id:
            raise ValueError('Invalid bone ID')
        display = b.get('name', name)
        if not isinstance(display, str) or len(display) > 128:
            raise ValueError('Invalid bone name')
        parent = b.get('parentId')
        if parent is not None and not isinstance(parent, str):
            raise ValueError('Invalid parent ID')
        by_id[name] = {'id': name, 'name': display, 'parentId': parent, 'restTransform': transform(b.get('restTransform'))}
    if sum(x['parentId'] is None for x in by_id.values()) != 1:
        raise ValueError('Motion rig requires one root')
    ordered = []
    for b in by_id.values():
        visited = set()
        x = b
        while x['parentId'] is not None:
            if x['id'] in visited or x['parentId'] not in by_id:
                raise ValueError('Invalid motion hierarchy')
            visited.add(x['id'])
            x = by_id[x['parentId']]
        ordered.append(b)
    fps, duration = data.get('fps'), data.get('duration')
    if not _finite(fps) or not 1 <= fps <= 60 or not _finite(duration) or not 0.01 <= duration <= 120:
        raise ValueError('Motion rate/duration out of range')
    tracks = data.get('tracks')
    if not isinstance(tracks, list) or not 1 <= len(tracks) <= len(bones):
        raise ValueError('Invalid motion tracks')
    result, seen, total, end = [], set(), 0, 0
    for t in tracks:
        if not isinstance(t, dict):
            raise ValueError('Invalid motion track')
        name, keys = t.get('objectId'), t.get('keyframes')
        if not isinstance(name, str) or name not in by_id or name in seen or not isinstance(keys, list) or not 1 <= len(keys) <= 10000:
            raise ValueError('Invalid track ID or keys')
        total += len(keys)
        if total > 100000:
            raise ValueError('Motion key budget exceeded')
        seen.add(name)
        frames, previous = [], -1
        for k in keys:
            if not isinstance(k, dict) or not _finite(k.get('time')) or not previous < k['time'] <= duration + 1e-6:
                raise ValueError('Motion key times must increase in range')
            previous = k['time']
            frame = {'time': k['time'], 'transform': transform(k.get('transform'))}
            if 'ease' in k:
                ease = k['ease']
                if not isinstance(ease, list) or len(ease) != 4 or not all(_finite(n) and 0<=n<=1 for n in ease):
                    raise ValueError('Invalid easing curve')
                frame['ease'] = ease
            frames.append(frame)
        end = max(end, previous)
        result.append({'objectId': name, 'keyframes': frames, **({'step': True} if t.get('step') is True else {})})
    if abs(end-duration) > 1e-5:
        raise ValueError('Duration disagrees with tracks')
    return {'version': 1, 'rig': {'bones': ordered}, 'fps': fps, 'duration': duration, 'tracks': result}


class ReferenceMotion:
    id = 'reference-motion-json'
    operations = ['motion']
    license = 'GPL-3.0 (adapter); user-owned input'
    model = 'Sculta validated editable reference motion'
    revision = 'gap14-motion-v1'
    hardware = 'CPU, no neural inference'
    def available(self):
        return True, 'Normalizes caller-supplied editable motion JSON; no text synthesis'
    def run(self, op, input, files, seed, out, progress, cancelled):
        if op != 'motion' or set(files) != {'reference'} or input:
            raise ValueError('Supply one reference motion JSON and no extra settings')
        file = files['reference']
        if file.stat().st_size > LIMIT:
            raise ValueError('Motion file too large')
        if cancelled():
            raise RuntimeError('Cancelled')
        progress(0.2, 'Validating motion skeleton and keys')
        with file.open(encoding='utf-8') as stream:
            data = normalize_motion(json.load(stream))
        if cancelled():
            raise RuntimeError('Cancelled')
        path = out / 'motion.json'
        with path.open('w', encoding='utf-8') as stream:
            json.dump(data, stream, separators=(',', ':'), allow_nan=False)
        if path.stat().st_size > LIMIT:
            raise ValueError('Motion result too large')
        progress(1, 'Reference motion ready')
        return {'assets': [{'name': 'motion.json', 'kind': 'motion', 'mime': 'application/json'}],
                'metrics': {'bones': len(data['rig']['bones']), 'tracks': len(data['tracks']),
                            'keys': sum(len(t['keyframes']) for t in data['tracks']), 'duration': data['duration']},
                'warnings': ['Reference normalization, not neural motion synthesis'],
                'settings': {'mode': 'reference'}}


PROVIDERS = [ReferenceMotion()]
