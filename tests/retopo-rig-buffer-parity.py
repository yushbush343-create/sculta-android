"""Compare exported worker-built and synchronous cage positions and weights."""
import json
import struct
import sys
from pathlib import Path

def buffers(path):
    data=Path(path).read_bytes()
    length=struct.unpack_from('<I',data,12)[0]
    doc=json.loads(data[20:20+length])
    node=next(n for n in doc['nodes'] if n.get('name')=='QuadCage-rig')
    prim=doc['meshes'][node['mesh']]['primitives'][0]
    attributes={}
    for name in ('POSITION','JOINTS_0','WEIGHTS_0'):
        acc=doc['accessors'][prim['attributes'][name]]
        view=doc['bufferViews'][acc['bufferView']]
        size={5121:1,5123:2,5125:4,5126:4}[acc['componentType']]*int(acc['type'][-1])
        start=28+length+view.get('byteOffset',0)+acc.get('byteOffset',0)
        stride=view.get('byteStride',size)
        attributes[name]=(acc['componentType'],acc.get('normalized',False),b''.join(
            data[start+i*stride:start+i*stride+size] for i in range(acc['count'])))
    return attributes

assert buffers(sys.argv[1])==buffers(sys.argv[2])
print('PASS exact positions, joint indices and skin weights match the synchronous reference GLB')
