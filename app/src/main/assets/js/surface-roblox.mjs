// Static SurfaceAppearance package. Keep the editable stacks, tiles and
// physical material on the original mesh and export an isolated UV0 copy.
import * as T from '../vendor/three/build/three.module.js';
import {portableMaterial} from './surface-physical.mjs';
import {streamPNG,crc32} from './surface-stream.mjs';

const slots={ColorMap:'map',NormalMap:'normalMap',RoughnessMap:'roughnessMap',MetalnessMap:'metalnessMap'};
const linear=Float64Array.from({length:256},(_,i)=>{
  const t=i/255;
  return t<=.04045?t/12.92:((t+.055)/1.055)**2.4;
});
const byte=x=>Math.round(Math.max(0,Math.min(1,x))*255);
const srgb=v=>byte(v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055);

export function studioSize(width,limit){
  if(![256,512,1024].includes(limit)||![256,512,1024,520,1032].includes(width))
    throw Error('Choose a 256, 512 or 1024 px export limit on a painted mesh.');
  return Math.min(limit,2**Math.floor(Math.log2(width)));
}

// Area-weighted box reduction includes fractional texels at UDIM gutters.
// Color is premultiplied only during filtering. Average signed normals
// before renormalizing. glTF metallic-roughness inputs share a packed image.
export function mapBytes(name,data,width,size,m){
  if(!Object.hasOwn(slots,name))throw Error('Unknown SurfaceAppearance map.');
  if(data&&data.length!==width*width*4)throw Error('Inconsistent pixel count.');
  const color=name==='ColorMap',normal=name==='NormalMap',rough=name==='RoughnessMap';
  const alpha=color&&(m.opacity<1||!!data?.some((v,i)=>i%4===3&&v!==255));
  const components=color?(alpha?4:3):normal?3:1,pixels=new Uint8Array(size*size*components);
  const ratio=width/size,area=ratio*ratio;
  const sx=m.normalScale?.x??1,sy=m.normalScale?.y??1;
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++){
    const x0=x*ratio,y0=y*ratio,x1=(x+1)*ratio,y1=(y+1)*ratio;
    let r=0,g=0,b=0,a=0;
    if(data){
      for(let j=Math.floor(y0);j<Math.ceil(y1);j++){
        const h=Math.min(y1,j+1)-Math.max(y0,j);
        for(let i=Math.floor(x0);i<Math.ceil(x1);i++){
          const t=4*(j*width+i),w=h*(Math.min(x1,i+1)-Math.max(x0,i));
          if(color){
            const weight=w*data[t+3]/255;
            r+=linear[data[t]]*weight;g+=linear[data[t+1]]*weight;b+=linear[data[t+2]]*weight;
            a+=weight;
          }else if(normal){
            r+=(data[t]-127.5)*w*sx;g+=(data[t+1]-127.5)*w*sy;b+=(data[t+2]-127.5)*w;
          }else r+=data[t+(rough?1:2)]*w;
        }
      }
    }
    if(color){
      pixels[k++]=srgb(m.color.r*(data?r/(a||1):1));
      pixels[k++]=srgb(m.color.g*(data?g/(a||1):1));
      pixels[k++]=srgb(m.color.b*(data?b/(a||1):1));
      if(alpha)pixels[k++]=byte(m.opacity*(data?a/area:1));
    }else if(normal){
      const len=Math.hypot(r,g,b);
      pixels[k++]=byte(len ? .5+.5*r/len : .5);
      pixels[k++]=byte(len ? .5+.5*g/len : .5);
      pixels[k++]=byte(len ? .5+.5*b/len : 1);
    }else pixels[k++]=byte((rough?m.roughness:m.metalness)*(data?r/(255*area):1));
  }
  return {pixels,components};
}

export function studioGeometry(source){
  const uv=source.attributes.uv,index=source.index;
  if(!uv||!index||!index.count||index.count>90000)throw Error('Unwrap a static mesh of up to 30,000 triangles.');
  const g=new T.BufferGeometry();
  g.setIndex(index.clone());
  for(const key of ['position','normal','uv']){
    const attr=source.attributes[key];
    if(!attr&&key==='normal')continue;
    if(!attr||attr.count!==uv.count||attr.array.some(v=>!Number.isFinite(v)))
      throw Error('Invalid '+key+' data.');
    g.setAttribute(key,attr.clone());
  }
  const signs=new Int8Array(uv.count);
  for(let k=0;k<index.count;k+=3){
    const i=index.getX(k),j=index.getX(k+1),l=index.getX(k+2);
    const x=uv.getX(i),y=uv.getY(i);
    const det=(uv.getX(j)-x)*(uv.getY(l)-y)-(uv.getY(j)-y)*(uv.getX(l)-x);
    if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw Error('Collapsed UV triangle '+(k/3+1)+'. Unwrap before export.');
    for(const v of [i,j,l]){
      if(uv.getX(v)<0||uv.getY(v)<0||uv.getX(v)>1||uv.getY(v)>1)
        throw Error('Pack UVs into 0–1 or convert to the tile atlas first.');
      if(signs[v]&&signs[v]!==Math.sign(det))throw Error('Split the seam between mirrored UV islands.');
      signs[v]=Math.sign(det);
    }
  }
  if(!g.attributes.normal)g.computeVertexNormals();
  g.normalizeNormals();
  g.computeTangents();
  const t=g.attributes.tangent;
  for(let i=0;i<t.count;i++)if(signs[i]&&!(Math.abs(Math.hypot(t.getX(i),t.getY(i),t.getZ(i))-1)<1e-4))
    throw Error('Cannot build tangents. Inspect the mesh normals and UV seams.');
  return g;
}

const text=new TextEncoder();
const ceiling=25*1024*1024;
// APPNOTE 4.3.7, 4.3.12 and 4.3.16. Store already-compressed PNGs and a
// small GLB verbatim. Fixed ASCII basenames, no extras, directories or ZIP64.
export function bundle(files,limit=ceiling){
  const entries=Object.entries(files);
  if(!entries.length||entries.length>8)throw Error('Invalid file count.');
  let length=22;
  for(const [name,value] of entries){
    if(!/^[a-zA-Z]+\.(glb|png|json|txt)$/.test(name)||name.length>64)throw Error('Invalid file name.');
    if(!(value instanceof Uint8Array))throw Error('Missing file data.');
    length+=76+2*name.length+value.byteLength;
  }
  if(length>limit)throw Error('Package exceeds transfer limit. Lower the map size.');
  const bytes=new Uint8Array(length),view=new DataView(bytes.buffer);
  let at=0;
  function u16(v){view.setUint16(at,v,true);at+=2;}
  function u32(v){view.setUint32(at,v,true);at+=4;}
  function write(data){bytes.set(data,at);at+=data.length;}
  function header(name,data,sum,offset){
    const directory=offset!==undefined;
    u32(directory?0x02014b50:0x04034b50);
    if(directory)u16(20);
    u16(20);u16(0);u16(0);u16(0);u16(33);
    u32(sum);u32(data.length);u32(data.length);
    u16(name.length);u16(0);
    if(directory){u16(0);u16(0);u16(0);u32(0);u32(offset);}
    write(name);
  }
  const records=entries.map(([file,data])=>{
    const name=text.encode(file),sum=crc32(data),offset=at;
    header(name,data,sum);
    write(data);
    return [name,data,sum,offset];
  });
  const start=at;
  for(const record of records)header(...record);
  const size=at-start;
  u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);
  u32(size);u32(start);u16(0);
  return bytes;
}

async function png({pixels,components},size,color){
  const chunks=[];
  await streamPNG(size,color,(x,y,w,h)=>{
    const tile=new Uint8Array(w*h*components);
    for(let j=0;j<h;j++){
      const start=((y+j)*size+x)*components;
      tile.set(pixels.subarray(start,start+w*components),j*w*components);
    }
    return tile;
  },chunk=>chunks.push(chunk),undefined,components);
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
function readPixels(texture){
  if(!texture)return null;
  const {image,offset,repeat}=texture;
  if(!image?.width||image.width!==image.height||image.width>2048||texture.channel!==0||
     offset.x!==0||offset.y!==0||repeat.x!==1||repeat.y!==1||texture.rotation)
    throw Error('Use square painted maps on UV0 without texture transforms.');
  const canvas=document.createElement('canvas');
  const n=canvas.width=canvas.height=image.width;
  const ctx=canvas.getContext('2d');
  if(texture.flipY){ctx.translate(0,n);ctx.scale(1,-1);}
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,n,n).data;
}

export async function studioPackage(mesh,limit,signal,transfer=ceiling){
  const size=studioSize(mesh.material.map?.image?.width,limit);
  if(mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.material.vertexColors||mesh.material.alphaMap)
    throw Error('Use a painted static mesh. Bake vertex colors and separate alpha into base color first.');
  const {GLTFExporter}=await import('../vendor/three/examples/jsm/exporters/GLTFExporter.js');
  signal?.throwIfAborted();
  const geometry=studioGeometry(mesh.geometry);
  const portable=portableMaterial(mesh.material);
  const copy=new T.Mesh(geometry,new T.MeshStandardMaterial());
  copy.name='Sculta';
  mesh.updateWorldMatrix(true,false);
  copy.matrixAutoUpdate=false;
  copy.matrix.copy(mesh.matrixWorld);
  const files={};
  const info={format:'SurfaceAppearance',size,AlphaMode:'Opaque',uv:0,normal:'OpenGL +Y',maps:{}};
  try{
    files['Mesh.glb']=new Uint8Array(await new GLTFExporter().parseAsync(copy,{binary:true,trs:false}));
    for(const [name,key] of Object.entries(slots)){
      signal?.throwIfAborted();
      const input=portable[key],width=input?.image?.width??size;
      const map=mapBytes(name,readPixels(input),width,size,portable);
      if(name==='ColorMap'&&map.components===4)info.AlphaMode='Transparency';
      info.maps[name]=name+'.png';
      files[name+'.png']=await png(map,size,name==='ColorMap');
    }
    signal?.throwIfAborted();
    files['SurfaceAppearance.json']=text.encode(JSON.stringify(info,null,2));
    files['README.txt']=text.encode([
      'Extract the archive. In Studio import Mesh.glb with tangents as a MeshPart.',
      'Import the four PNG files. Add a SurfaceAppearance to the MeshPart.',
      'Assign each PNG to its matching property. Set AlphaMode to '+info.AlphaMode+'.',
      'Use white tint. ColorMap is sRGB. NormalMap uses OpenGL +Y. RoughnessMap and MetalnessMap are linear gray.',
      'This is a static UV0 mesh. The GLB contains no embedded maps. The JSON is a checklist, not a Studio importer.',
      'Check colors, transparency and lighting in Studio. Glass uses alpha, sheen and anisotropy use approximate roughness.',
      'Keep the Sculta project for editable layers, tile addresses, graph, AO, emission, height, displacement and physical shading.'
    ].join('\n'));
    return {bytes:bundle(files,transfer),info};
  }finally{geometry.dispose();copy.material.dispose();portable.dispose();}
}
