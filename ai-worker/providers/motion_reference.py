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
            if not isinstance(k, dict) or not _finite(k.get('time')) or not (0 <= k['time'] <= duration + 1e-6 and previous < k['time']):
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


def _matrix_quaternion(matrix):
    # Flat row-major proper rotation matrix, absolute local orientation.
    if not isinstance(matrix, list) or len(matrix) != 9 or not all(_finite(x) and abs(x) <= 1.001 for x in matrix):
        raise ValueError('Invalid local rotation matrix')
    m = matrix
    for i in range(3):
        for j in range(3):
            expected = 1 if i == j else 0
            if abs(sum(m[3*i+k]*m[3*j+k] for k in range(3)) - expected) > 1e-4:
                raise ValueError('Local rotation matrix is not orthonormal')
    det = (m[0]*(m[4]*m[8]-m[5]*m[7])-m[1]*(m[3]*m[8]-m[5]*m[6])+m[2]*(m[3]*m[7]-m[4]*m[6]))
    if abs(det-1) > 1e-4:
        raise ValueError('Improper rotation matrix (reflection)')
    trace=m[0]+m[4]+m[8]
    if trace>0:
        s=2*math.sqrt(1+trace)
        q=[(m[7]-m[5])/s,(m[2]-m[6])/s,(m[3]-m[1])/s,s/4]
    elif m[0]>=m[4] and m[0]>=m[8]:
        s=2*math.sqrt(max(0,1+m[0]-m[4]-m[8]))
        q=[s/4,(m[1]+m[3])/s,(m[2]+m[6])/s,(m[7]-m[5])/s]
    elif m[4]>=m[8]:
        s=2*math.sqrt(max(0,1+m[4]-m[0]-m[8]))
        q=[(m[1]+m[3])/s,s/4,(m[5]+m[7])/s,(m[2]-m[6])/s]
    else:
        s=2*math.sqrt(max(0,1+m[8]-m[0]-m[4]))
        q=[(m[2]+m[6])/s,(m[5]+m[7])/s,s/4,(m[3]-m[1])/s]
    length=math.hypot(*q)
    return [v/length for v in q]


def normalize_matrix_motion(data, cancelled=lambda: False):
    """Neutral interchange, not a model-specific checkpoint or inference.
    Root translations and all local rotations must already use Sculta's
    right-handed Y-up coordinate system, meters, and supplied skeleton order.
    Nonroot translations/scales retain the explicit bind values.
    """
    if not isinstance(data,dict) or data.get('version')!=1 or data.get('format')!='local-rotation-matrices':
        raise ValueError('Unsupported matrix motion document')
    rig=data.get('rig')
    if not isinstance(rig,dict):
        raise ValueError('Missing matrix motion rig')
    bones=rig.get('bones')
    fps=data.get('fps')
    translations=data.get('rootTranslations')
    rotations=data.get('jointRotations')
    if not isinstance(bones,list) or not 1<=len(bones)<=128 or not _finite(fps) or not 1<=fps<=60:
        raise ValueError('Invalid matrix motion skeleton/rate')
    if not isinstance(rotations,list) or not isinstance(translations,list) or len(rotations)!=len(translations) or not 2<=len(rotations)<=7201 or len(rotations)*len(bones)>100000:
        raise ValueError('Invalid or excessive matrix motion frame count')
    duration=(len(rotations)-1)/fps
    if not .01<=duration<=120:
        raise ValueError('Matrix motion duration out of range')
    # Reuse existing hierarchy/transform validator rather than reimplementing it.
    rest_track=[]
    for bone in bones:
        if not isinstance(bone,dict):
            raise ValueError('Invalid matrix motion bone')
        rest=bone.get('restTransform')
        rest_track.append({'objectId':bone.get('id'),'keyframes':[{'time':duration,'transform':rest}]})
    canonical=normalize_motion({'version':1,'rig':rig,'fps':fps,'duration':duration,'tracks':rest_track})
    bones=canonical['rig']['bones']
    tracks=[{'objectId':b['id'],'keyframes':[]} for b in bones]
    previous=[None]*len(bones)
    for i,(frame,translation) in enumerate(zip(rotations,translations)):
        if i % 32 == 0 and cancelled():
            raise RuntimeError("Cancelled")
        if not isinstance(frame,list) or len(frame)!=len(bones) or not isinstance(translation,list) or len(translation)!=3 or not all(_finite(v) and abs(v)<=1e6 for v in translation):
            raise ValueError('Invalid matrix motion frame shape or root translation')
        for j,bone in enumerate(bones):
            q=_matrix_quaternion(frame[j])
            if previous[j] is not None and sum(a*b for a,b in zip(previous[j],q))<0:
                q=[-v for v in q]
            previous[j]=q
            rest=bone['restTransform']
            tracks[j]['keyframes'].append({'time':i/fps,'transform':{'position':translation if bone['parentId'] is None else rest['position'],'quaternion':q,'scale':rest['scale']}})
    if cancelled():
        raise RuntimeError("Cancelled")
    return normalize_motion({'version':1,'rig':canonical['rig'],'fps':fps,'duration':duration,'tracks':tracks})


def _strict_object(pairs):
    out={}
    for k,v in pairs:
        if k in out:
            raise ValueError('Duplicate JSON key')
        out[k]=v
    return out


def _reject_constant(value):
    raise ValueError('Nonfinite JSON constant')


class ReferenceMotion:
    id = 'reference-motion-json'
    operations = ['motion']
    license = 'GPL-3.0 (adapter); user-owned input'
    model = 'Sculta validated editable reference motion'
    revision = 'gap14-motion-v1'
    hardware = 'CPU, no neural inference'
    def available(self):
        return True, 'Normalizes caller-supplied editable motion JSON or local rotation matrices; no text synthesis'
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
            raw = json.load(stream, object_pairs_hook=_strict_object, parse_constant=_reject_constant)
            is_matrix = isinstance(raw,dict) and raw.get('format') == 'local-rotation-matrices'
            data = normalize_matrix_motion(raw, cancelled) if is_matrix else normalize_motion(raw)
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
                'settings': {'mode': 'reference-matrix' if is_matrix else 'reference'}}


PROVIDERS = [ReferenceMotion()]
