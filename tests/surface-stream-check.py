"""Verify all decoded scanlines of the pixel-timber job without a full-size raster."""
import os,sys,struct,zlib
from pathlib import Path
import numpy as np
from PIL import Image

out=Path(sys.argv[1])
editor=Path(os.environ.get('SCULTA_SURFACE_OUT','/tmp/sculta-surface'))
assert (editor/'timber-2048.png').read_bytes()==(out/'timber-2048.png').read_bytes()
with Image.open(out/'timber-64.png') as im:
    ref=np.asarray(im)[::2,::2,:]
assert len(set(map(bytes,ref.reshape(-1,4))))>=3
for n in (64,128,256,512,1024,2048,4096,8192):
    with (out/f'timber-{n}.png').open('rb') as f:
        assert f.read(8)==b'\x89PNG\r\n\x1a\n'
        d=zlib.decompressobj()
        stride=1+n*4
        row=0
        pending=b''
        scale=n//32
        expected=np.repeat(ref,scale,axis=1)
        while True:
            size,tag=struct.unpack('>I4s',f.read(8))
            chunk=f.read(size)
            assert zlib.crc32(tag+chunk)==int.from_bytes(f.read(4),'big')
            if tag==b'IHDR':assert struct.unpack('>IIBBBBB',chunk)==(n,n,8,6,0,0,0)
            if tag==b'IEND':break
            if tag!=b'IDAT':continue
            while chunk:
                pending+=d.decompress(chunk,stride*32)
                chunk=d.unconsumed_tail
                length=(len(pending)//stride)*stride
                if not length:continue
                band=np.frombuffer(pending[:length],dtype=np.uint8).reshape(-1,stride)
                assert np.all(band[:,0]==1)
                rgba=np.cumsum(band[:,1:].reshape(-1,n,4),axis=1,dtype=np.uint8)
                rows=np.arange(row,row+len(band))//scale
                assert np.array_equal(rgba,expected[rows]),(n,row)
                row+=len(band)
                pending=pending[length:]
        assert row==n and not pending and d.eof and not f.read()
        print('Verified',n,'all pixels and CRCs')
