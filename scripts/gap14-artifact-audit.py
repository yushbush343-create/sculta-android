"""Validate local benchmark evidence, never fetch referenced URIs or mutate artifacts."""
import argparse, hashlib, json, pathlib, struct

MAX_SIZE=128*1024**2

def record(path):
    path=pathlib.Path(path)
    if path.is_symlink() or not path.is_file() or path.stat().st_nlink!=1 or not 0<path.stat().st_size<=MAX_SIZE:
        raise ValueError('Unsafe or oversized artifact')
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(1024**2),b''):h.update(chunk)
    return {'bytes':path.stat().st_size,'sha256':h.hexdigest()}

def unique_properties(pairs):
    out={}
    for key,value in pairs:
        if key in out:raise ValueError('Duplicate GLB property')
        out[key]=value
    return out

def parse_glb(path):
    size=record(path)['bytes']
    with pathlib.Path(path).open('rb') as f:
        if size<20:raise ValueError('Truncated GLB')
        magic,version,declared=struct.unpack('<4sII',f.read(12))
        if magic!=b'glTF' or version!=2 or declared!=size:raise ValueError('Invalid GLB header')
        chunks=[]
        while f.tell()<size:
            if size-f.tell()<8:raise ValueError('Truncated GLB chunk')
            n,kind=struct.unpack('<II',f.read(8))
            if n%4 or n>size-f.tell() or len(chunks)>=2:raise ValueError('Invalid GLB chunk length')
            if not chunks:
                if kind!=0x4e4f534a or n>16*1024**2:raise ValueError('Invalid GLB JSON chunk')
                doc=json.loads(f.read(n),object_pairs_hook=unique_properties,parse_constant=lambda _: (_ for _ in ()).throw(ValueError('Nonfinite GLB value')))
            else:
                if kind!=0x004e4942:raise ValueError('Unexpected GLB chunk type')
                binary_start=f.tell()
                f.seek(n,1)
            chunks.append(n)
    if not isinstance(doc,dict) or doc.get('asset',{}).get('version')!='2.0':raise ValueError('Invalid glTF version')
    for item in doc.get('buffers',[])+doc.get('images',[]):
        if 'uri' in item:raise ValueError('Benchmark GLB must be self-contained')
    if len(doc.get('buffers',[]))>1:raise ValueError('Unexpected GLB buffer count')
    length=doc.get('buffers',[{}])[0].get('byteLength',0) if doc.get('buffers') else 0
    if type(length)!=int or length<0 or length>(chunks[1] if len(chunks)==2 else 0):raise ValueError('Invalid declared buffer')
    for v in doc.get('bufferViews',[]):
        offset,n=v.get('byteOffset',0),v.get('byteLength')
        if v.get('buffer')!=0 or type(offset)!=int or type(n)!=int or offset<0 or n<0 or offset+n>length:raise ValueError('Out-of-range bufferView')
    # Validate accessor byte reach; interleaved vertex stride must include all components.
    types={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT2':4,'MAT3':9,'MAT4':16}
    components={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}
    views=doc.get('bufferViews',[])
    for a in doc.get('accessors',[]):
        index=a.get('bufferView'); count=a.get('count'); offset=a.get('byteOffset',0)
        if type(count)!=int or not 0<count<=20_000_000 or type(offset)!=int or offset<0:
            raise ValueError('Invalid accessor layout')
        n=components.get(a.get('componentType')); t=types.get(a.get('type'))
        if n is None or t is None:raise ValueError('Invalid accessor type')
        element=n*t
        if a.get('type','').startswith('MAT'):
            side=int(a['type'][-1]);element=((side*n+3)//4*4)*side
        if index is not None:
            if type(index)!=int or not 0<=index<len(views):raise ValueError('Invalid accessor view')
            view=views[index]; stride=view.get('byteStride',element)
            if type(stride)!=int or stride<element or offset+(count-1)*stride+element>view['byteLength']:
                raise ValueError('Out-of-range accessor')
        elif 'sparse' not in a or offset:
            raise ValueError('Missing accessor storage')
        if 'sparse' in a:
            sparse=a['sparse']
            if not isinstance(sparse,dict):raise ValueError('Invalid sparse accessor')
            amount=sparse.get('count'); indices=sparse.get('indices'); values=sparse.get('values')
            if type(amount)!=int or not 0<amount<=count or not isinstance(indices,dict) or not isinstance(values,dict):
                raise ValueError('Invalid sparse count/layout')
            code=indices.get('componentType')
            if type(code)!=int or code not in (5121,5123,5125):raise ValueError('Invalid sparse index encoding')
            width=components[code]
            def sparse_range(desc,bytes_per_element,alignment):
                vi=desc.get('bufferView');off=desc.get('byteOffset',0)
                if type(vi)!=int or not 0<=vi<len(views) or type(off)!=int or off<0:
                    raise ValueError('Invalid sparse buffer reference')
                view=views[vi];absolute=view.get('byteOffset',0)+off
                if 'byteStride' in view or 'target' in view or absolute%alignment or off%alignment or off+amount*bytes_per_element>view['byteLength']:
                    raise ValueError('Out-of-range or misaligned sparse buffer')
                return absolute
            start=sparse_range(indices,width,width)
            sparse_range(values,element,n)
            # Stream little-endian indices without allocating the full sparse array.
            fmt={1:'<B',2:'<H',4:'<I'}[width];last=-1
            with pathlib.Path(path).open('rb') as f:
                f.seek(binary_start+start)
                remaining=amount
                while remaining:
                    batch=min(remaining,16384);raw=f.read(batch*width)
                    if len(raw)!=batch*width:raise ValueError('Truncated sparse indices')
                    for (index_value,) in struct.iter_unpack(fmt,raw):
                        if index_value<=last or index_value>=count:raise ValueError('Unsorted, duplicate or out-of-range sparse index')
                        last=index_value
                    remaining-=batch
    meshes=doc.get('meshes',[])
    if not meshes or not all(m.get('primitives') for m in meshes):raise ValueError('No mesh primitives')
    triangles=0; accessors=doc.get('accessors',[])
    for mesh in meshes:
        for primitive in mesh['primitives']:
            idx=primitive.get('indices',primitive.get('attributes',{}).get('POSITION'))
            if type(idx)!=int or not 0<=idx<len(accessors):raise ValueError('Invalid primitive accessor')
            count=accessors[idx].get('count')
            if type(count)!=int or count<=0:raise ValueError('Invalid accessor count')
            if primitive.get('mode',4)==4:
                if count%3:raise ValueError('Invalid triangle count')
                triangles+=count//3
    return {'meshes':len(meshes),'triangles':triangles,'materials':len(doc.get('materials',[]))}

def inspect_png(path):
    from PIL import Image
    record(path)
    with Image.open(path) as image:
        if image.format!='PNG' or image.width*image.height>16_777_216:raise ValueError('Invalid PNG benchmark')
        size=list(image.size);image.verify()
    return {'dimensions':size}

def inspect_fbx(path):
    size=record(path)['bytes']
    with pathlib.Path(path).open('rb') as f:
        head=f.read(27)
    if size<40 or len(head)!=27 or head[:23]!=b'Kaydara FBX Binary  \0\x1a\0':
        raise ValueError('Invalid binary FBX signature or length')
    version=struct.unpack('<I',head[23:])[0]
    if not 7000<=version<=7700:raise ValueError('Unsupported FBX binary version')
    # Signature/version/length are only a basic transport sanity check. Full
    # node/property, geometry, skin and animation validation requires Blender.
    return {'fbxVersion':version,'verification':'binary-signature-and-size-only','structuralVerification':False}

def audit_directory(directory,records=None):
    directory=pathlib.Path(directory); results=[]
    for path in sorted(directory.iterdir()):
        if path.suffix.lower() not in ('.glb','.png','.scultaproject','.fbx'):continue
        item={'name':path.name,**record(path)}
        if path.suffix.lower()=='.glb':item.update(parse_glb(path))
        elif path.suffix.lower()=='.fbx':item.update(inspect_fbx(path))
        elif path.suffix.lower()=='.png':item.update(inspect_png(path))
        if records is not None:
            expected=records.get(path.name)
            if expected is None or any(item[k]!=expected[k] for k in ('bytes','sha256')):raise ValueError('Artifact checksum differs: '+path.name)
        results.append(item)
    if not results:raise ValueError('No benchmark artifacts')
    if records is not None and {r['name'] for r in results}!=set(records):raise ValueError('Missing benchmark artifacts')
    return results

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=pathlib.Path)
    args=parser.parse_args()
    print(json.dumps(audit_directory(args.directory),indent=2))
