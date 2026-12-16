// FBX 7.4 uses absolute 32-bit end offsets and little-endian properties.
export const node=(name,props=[],children=[])=>({name,props,children});
export const int=n=>({int:n});
const utf8=new TextEncoder();
const limit=25*1024*1024;
export function encode(nodes){
  let bytes=new Uint8Array(65536),view=new DataView(bytes.buffer),offset=0;
  function reserve(n){
    const start=offset;
    offset+=n;
    if(offset>limit) throw Error('FBX exceeds 25 MiB. Reduce textures, animation or geometry.');
    if(offset>bytes.length){
      const bigger=new Uint8Array(Math.min(limit,Math.max(offset,bytes.length*2)));
      bigger.set(bytes);bytes=bigger;view=new DataView(bytes.buffer);
    }
    return start;
  }
  function put(a){const i=reserve(a.length);bytes.set(a,i);}
  function byte(n){const i=reserve(1);bytes[i]=n;}
  function u32(n){const i=reserve(4);view.setUint32(i,n,true);}
  function property(value){
    const tag=s=>byte(s.charCodeAt(0));
    if(typeof value==='bigint'){
      tag('L');const i=reserve(8);view.setBigInt64(i,value,true);
    }else if(typeof value==='number'){
      if(!Number.isFinite(value)) throw Error('Invalid FBX value.');
      tag('D');const i=reserve(8);view.setFloat64(i,value,true);
    }else if(typeof value==='string'||value instanceof Uint8Array){
      const raw=typeof value!=='string',a=raw?value:utf8.encode(value);
      tag(raw?'R':'S');u32(a.length);put(a);
    }else if(ArrayBuffer.isView(value)){
      const type={Int32Array:'i',Float32Array:'f',Float64Array:'d',BigInt64Array:'l'}[value.constructor.name];
      if(!type) throw Error('Unsupported FBX array.');
      tag(type);u32(value.length);u32(0);u32(value.byteLength);
      put(new Uint8Array(value.buffer,value.byteOffset,value.byteLength));
    }else if(Number.isInteger(value.int)){
      tag('I');u32(value.int);
    }else throw Error('Unsupported FBX property.');
  }
  function write({name,props,children}){
    const header=reserve(13),id=utf8.encode(name);
    bytes[header+12]=id.length;put(id);
    const start=offset;
    for(const value of props) property(value);
    view.setUint32(header+4,props.length,true);
    view.setUint32(header+8,offset-start,true);
    for(const child of children) write(child);
    if(children.length) reserve(13);
    view.setUint32(header,offset,true);
  }
  put(utf8.encode('Kaydara FBX Binary  \0\x1a\0'));u32(7400);
  for(const n of nodes) write(n);
  reserve(13);
  put([250,188,171,9,208,200,212,102,177,118,251,131,28,247,38,126]);
  reserve(16-offset%16);u32(0);u32(7400);reserve(120);
  put([248,90,140,106,222,245,217,126,236,233,12,227,117,143,41,11]);
  return bytes.slice(0,offset);
}
