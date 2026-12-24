"""Offline external motion interchange, no learned inference or network access.

Accept only caller-owned numeric arrays in the documented local-rotation and
root-position layout, plus a separately supplied explicit ordered skeleton.
The caller must establish source license, sample ownership and coordinate
basis before conversion. No checkpoint deserialization or external execution.
"""
import hashlib
import io
import json
import math
import zipfile
from pathlib import Path
from .motion_reference import normalize_matrix_motion, LIMIT

MAX_ARCHIVE = 16 * 1024 * 1024
MAX_EXPANDED = 16 * 1024 * 1024
REQUIRED = {'local_rot_mats.npy', 'root_positions.npy'}
ALLOWED = REQUIRED | {'posed_joints.npy', 'global_rot_mats.npy', 'foot_contacts.npy',
                      'smooth_root_pos.npy', 'global_root_heading.npy'}


def normalize_npz(path, manifest, cancelled=lambda: False):
    import numpy as np
    path = Path(path)
    if not isinstance(manifest,dict) or manifest.get('version') != 1 or manifest.get('format') != 'sculta-motion-npz' or manifest.get('coordinates') != 'right-handed-y-up-z-forward-metres':
        raise ValueError('Explicit versioned NPZ skeleton and coordinate basis required')
    rig=manifest.get('rig')
    bones=rig.get('bones') if isinstance(rig,dict) else None
    fps=manifest.get('fps')
    if not isinstance(bones,list) or not 1<=len(bones)<=128 or type(fps) not in (int,float) or not math.isfinite(fps) or not 1<=fps<=60:
        raise ValueError('Invalid NPZ rig or frame rate')
    if not path.is_file() or path.is_symlink() or path.stat().st_size>MAX_ARCHIVE:
        raise ValueError('NPZ archive too large, symlinked or missing')
    if cancelled():raise RuntimeError('Cancelled')
    with path.open('rb') as stream:
        raw=stream.read(MAX_ARCHIVE+1)
    if len(raw)>MAX_ARCHIVE:raise ValueError('NPZ archive exceeds bounded input')
    digest=hashlib.sha256(raw).hexdigest()
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            members=archive.infolist()
            names=[m.filename for m in members]
            if len(names)!=len(set(names)) or not REQUIRED.issubset(names) or not set(names).issubset(ALLOWED) or sum(m.file_size for m in members)>MAX_EXPANDED:
                raise ValueError('Invalid or excessive NPZ entries')
            # Inspect NPY headers before np.load: a tiny forged compressed
            # member could otherwise declare an enormous allocation shape.
            shapes={}
            for name in REQUIRED:
                info=archive.getinfo(name)
                with archive.open(info) as stream:
                    version=np.lib.format.read_magic(stream)
                    if version==(1,0): shape,fortran,dtype=np.lib.format.read_array_header_1_0(stream,max_header_size=4096)
                    elif version==(2,0): shape,fortran,dtype=np.lib.format.read_array_header_2_0(stream,max_header_size=4096)
                    else:raise ValueError('Unsupported NPY header version')
                    if dtype.kind!='f' or not 2<=dtype.itemsize<=8:
                        raise ValueError('NPY header must declare floating-point data')
                    if any(not isinstance(n,int) or n<1 for n in shape) or math.prod(shape)*dtype.itemsize!=info.file_size-stream.tell():
                        raise ValueError('NPY array size disagrees with bounded ZIP member')
                    shapes[name]=shape
            shape=shapes['local_rot_mats.npy']
            if len(shape)!=4 or shape[1:]!=(len(bones),3,3) or not 2<=shape[0]<=7201 or shape[0]*len(bones)>100000 or shapes['root_positions.npy']!=(shape[0],3):
                raise ValueError('NPY header shape exceeds motion budget')
        # No object arrays/pickle. Header cap enforced by NumPy. Input member
        # sizes are bounded before decompression. Reject extra/batched layouts.
        with np.load(io.BytesIO(raw),allow_pickle=False,max_header_size=4096) as instance:
            matrices=instance['local_rot_mats']
            roots=instance['root_positions']
            if matrices.dtype.kind!='f' or roots.dtype.kind!='f' or not 2<=matrices.dtype.itemsize<=8 or not 2<=roots.dtype.itemsize<=8:
                raise ValueError('NPZ requires numeric floating-point arrays')
            if matrices.ndim!=4 or matrices.shape[1:]!=(len(bones),3,3):
                raise ValueError('NPZ local rotation shape must be [frames,joints,3,3]')
            frames=matrices.shape[0]
            if not 2<=frames<=7201 or frames*len(bones)>100000 or roots.shape!=(frames,3):
                raise ValueError('NPZ root or frame shape outside budget')
            if not np.isfinite(matrices).all() or not np.isfinite(roots).all():
                raise ValueError('Nonfinite NPZ motion values')
            if cancelled():raise RuntimeError('Cancelled')
            motion=normalize_matrix_motion({'version':1,'format':'local-rotation-matrices','rig':rig,'fps':fps,
                      'rootTranslations':roots.tolist(),'jointRotations':matrices.reshape((frames,len(bones),9)).tolist()},cancelled)
    except (zipfile.BadZipFile, OSError, KeyError, EOFError) as e:
        raise ValueError('Malformed numeric motion NPZ') from e
    encoded=json.dumps(motion,separators=(',',':'),allow_nan=False).encode()
    if len(encoded)>LIMIT:raise ValueError('Converted motion exceeds 8 MiB')
    proof={'format':'sculta-motion-npz','version':1,'sha256':digest,
           'frames':frames,'joints':len(bones),'fps':fps,'mode':'external-reference-not-inference'}
    return motion,proof
