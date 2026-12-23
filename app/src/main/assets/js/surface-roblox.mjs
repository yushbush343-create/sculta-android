// Static SurfaceAppearance package. Keep the editable stacks, tiles and
// physical material on the original mesh and export an isolated UV0 copy.
import * as T from '../vendor/three/build/three.module.js';
import {fieldBinding} from './surface-fields.mjs';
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

export function studioGeometry(source,{splitMirrors=false}={}){
  const {uv,position,normal}=source.attributes,index=source.index;
  if(!uv||!index||!index.count||index.count%3||index.count>90000||index.itemSize!==1)
    throw Error('Unwrap a static mesh of up to 30,000 complete triangles.');
  if(!position||uv.itemSize!==2||position.itemSize!==3||position.count!==uv.count||
    normal&&(normal.count!==uv.count||normal.itemSize!==3))throw Error('Invalid position, normal or UV data.');
  // Build a compact export copy. Split only corners that require incompatible
  // tangent frames. Keep the original winding, smooth normals and UV values.
  const vertices=[],indices=[],seen=new Map(),hand=new Map();
  for(let k=0;k<index.count;k+=3){
    const i=index.getX(k),j=index.getX(k+1),l=index.getX(k+2);
    for(const v of [i,j,l])if(!Number.isInteger(v)||v<0||v>=uv.count)throw Error('Invalid mesh index.');
    const x=uv.getX(i),y=uv.getY(i);
    const det=(uv.getX(j)-x)*(uv.getY(l)-y)-(uv.getY(j)-y)*(uv.getX(l)-x);
    if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw Error('Collapsed UV triangle '+(k/3+1)+'. Unwrap before export.');
    for(const v of [i,j,l]){
      if(uv.getX(v)<0||uv.getY(v)<0||uv.getX(v)>1||uv.getY(v)>1)
        throw Error('Pack UVs into 0–1 or convert to the tile atlas first.');
      const sign=Math.sign(det);
      if(hand.has(v)&&hand.get(v)!==sign&&!splitMirrors)throw Error('Split the seam between mirrored UV islands.');
      hand.set(v,sign);
      const key=2*v+(sign<0?1:0);
      if(!seen.has(key)){
        seen.set(key,vertices.length);
        vertices.push(v);
      }
      indices.push(seen.get(key));
    }
  }
  // Keep the original vertex order for conventional indexed meshes.
  const g=new T.BufferGeometry();
  if(vertices.length===uv.count&&hand.size===uv.count){
    g.setIndex(index.clone());
    for(let i=0;i<vertices.length;i++)vertices[i]=i;
  }else g.setIndex(indices);
  for(const key of ['position','normal','uv']){
    const attr=source.attributes[key];
    if(!attr)continue;
    const a=new Float32Array(vertices.length*attr.itemSize);
    let i=0;
    for(const v of vertices){
      a[i++]=attr.getX(v);a[i++]=attr.getY(v);
      if(key!=='uv')a[i++]=attr.getZ(v);
    }
    if(!a.every(Number.isFinite))throw Error('Invalid '+key+' data.');
    g.setAttribute(key,new T.BufferAttribute(a,attr.itemSize));
  }
  if(!normal)g.computeVertexNormals();
  g.normalizeNormals();
  const n=g.attributes.normal;
  for(let i=0;i<n.count;i++)if(!(Math.hypot(n.getX(i),n.getY(i),n.getZ(i))>.99))
    throw Error('Invalid mesh normal. Recalculate normals before export.');
  g.computeTangents();
  const t=g.attributes.tangent;
  for(let i=0;i<t.count;i++)if(!(Math.abs(Math.hypot(t.getX(i),t.getY(i),t.getZ(i))-1)<1e-4))
    throw Error('Cannot build tangents. Inspect the mesh normals and UV seams.');
  return g;
}

export function paintedParts(root,paintings){
  const list=[];
  root.traverseVisible(obj=>{
    if(obj.isMesh&&paintings.has(obj.material?.map))list.push(obj);
  });
  if(!list.length)throw Error('Paint and save a visible part first.');
  if(list.length>8)throw Error('Show up to eight painted parts at a time.');
  return list;
}

export function partGuard(list,collect){
  const stale=()=>{throw Error('Painted parts changed. Retry export.');};
  const checks=list.map(mesh=>{
    const binding=fieldBinding(mesh),m=mesh.material;
    // Double-sided transparent draws increment Material.version twice per
    // frame. Compare export inputs instead of that shader cache counter.
    const snapshot=()=>[mesh.parent,mesh.name,mesh.material,m.vertexColors,mesh.geometry.attributes.color,
      mesh.geometry.attributes.color?.version,mesh.geometry.attributes.color?.data?.version,m.alphaMap,m.opacity,m.roughness,m.metalness,
      m.color.r,m.color.g,m.color.b,m.transmission,m.sheen,m.anisotropy,m.normalScale?.x,m.normalScale?.y,
      ...Object.values(slots).flatMap(key=>{
        const t=m[key];
        return t?[t,t.version,t.image,t.flipY,t.channel,t.offset.x,t.offset.y,t.repeat.x,t.repeat.y,t.rotation]:[null];
      })];
    const before=snapshot();
    return ()=>{
      const now=snapshot();
      return binding.valid()&&now.length===before.length&&now.every((v,i)=>v===before[i]);
    };
  });
  return ()=>{
    const next=collect();
    if(next.length!==list.length||next.some((m,i)=>m!==list[i]||!checks[i]()))stale();
  };
}

const text=new TextEncoder();
const ceiling=25*1024*1024;
// APPNOTE 4.3.7, 4.3.12 and 4.3.16. Store already-compressed PNGs and a
// small GLB verbatim. Fixed ASCII basenames, no extras, directories or ZIP64.
export function bundle(files,limit=ceiling,{audio=false}={}){
  const entries=Object.entries(files);
  if(!entries.length||entries.length>(audio?55:35))throw Error('Invalid file count.');
  let length=22;
  for(const [name,value] of entries){
    if(!(audio?/^[a-zA-Z]+\.(glb|png|json|txt|wav)$/:/^[a-zA-Z]+\.(glb|png|json|txt)$/).test(name)||name.length>64)throw Error('Invalid file name.');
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

// glTF COLOR_0 is linear. Some asset exporters include a white multiplier
// on every vertex. A single constant can be baked exactly into ColorMap.
export function studioMaterial(mesh){
  const material=mesh.material;
  if(!material.vertexColors)return portableMaterial(material);
  const a=mesh.geometry.attributes.color;
  if(!a||![3,4].includes(a.itemSize)||!a.count||a.count!==mesh.geometry.attributes.position.count)
    throw Error('Invalid vertex color data.');
  const tint=new T.Color(a.getX(0),a.getY(0),a.getZ(0)),alpha=a.itemSize===4?a.getW(0):1;
  if(![tint.r,tint.g,tint.b,alpha].every(x=>x>=0&&x<=1))throw Error('Invalid vertex color values.');
  for(let i=1;i<a.count;i++){
    if(a.getX(i)!==tint.r||a.getY(i)!==tint.g||a.getZ(i)!==tint.b||(a.itemSize===4&&a.getW(i)!==alpha))
      throw Error('Bake varying vertex colors into base color first.');
  }
  const copy=portableMaterial(material);
  copy.color.multiply(tint);
  copy.opacity*=alpha;
  copy.vertexColors=false;
  return copy;
}

function footprint(meshes){
  if(!meshes.length||meshes.length>8)throw Error('Choose one to eight painted parts.');
  let triangles=0;
  for(const mesh of meshes){
    const m=mesh.material;
    if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||
       !m?.isMeshStandardMaterial||m.alphaMap)
      throw Error('Use a painted static mesh. Bake separate alpha into base color first.');
    triangles+=mesh.geometry.index?.count/3;
  }
  if(!(triangles<=60000))throw Error('Export up to 60,000 indexed triangles across the visible parts.');
}

export function studioPackage(mesh,limit,signal,transfer=ceiling){
  return assemble([mesh],limit,signal,transfer,false);
}

// Use the same mesh and map conversion for a selection and an assembled prop.
// Collect again before releasing bytes so a changed selection never produces
// a partially stale asset. Names in the archive are generated, never user paths.
export async function studioParts(root,paintings,limit,signal,transfer=ceiling){
  const collect=()=>paintedParts(root,paintings),meshes=collect();
  return assemble(meshes,limit,signal,transfer,true,collect);
}

async function assemble(meshes,limit,signal,transfer,multi,collect=()=>meshes){
  signal?.throwIfAborted();
  footprint(meshes);
  const check=partGuard(meshes,collect);
  const {GLTFExporter}=await import('../vendor/three/examples/jsm/exporters/GLTFExporter.js');
  const copies=new T.Group(),files={},parts=[];
  let used=0;
  const add=(name,bytes)=>{
    used+=bytes.byteLength;
    if(used>transfer)throw Error('Package exceeds transfer limit. Lower the map size.');
    files[name]=bytes;
  };
  try{
    for(const [i,mesh] of meshes.entries()){
      signal?.throwIfAborted();
      check();
      const name=multi?'Part'+String.fromCharCode(65+i):'Sculta';
      const size=studioSize(mesh.material.map?.image?.width,limit);
      const geometry=studioGeometry(mesh.geometry,{splitMirrors:true});
      const copy=new T.Mesh(geometry,new T.MeshStandardMaterial());
      copy.material.name=copy.name=name;
      copy.matrixAutoUpdate=false;
      copy.matrix.copy(mesh.matrixWorld);
      copies.add(copy);
      const part={format:'SurfaceAppearance',size,AlphaMode:'Opaque',uv:0,normal:'OpenGL +Y',maps:{}};
      if(multi)Object.assign(part,{node:name,source:mesh.name.slice(0,128)});
      parts.push(part);
      const portable=studioMaterial(mesh);
      try{
        for(const [slot,key] of Object.entries(slots)){
          signal?.throwIfAborted();
          const input=portable[key],width=input?.image?.width??size;
          const map=mapBytes(slot,readPixels(input),width,size,portable);
          if(slot==='ColorMap'&&map.components===4)part.AlphaMode='Transparency';
          const file=(multi?name:'')+slot+'.png';
          part.maps[slot]=file;
          add(file,await png(map,size,slot==='ColorMap'));
        }
      }finally{portable.dispose();}
    }
    signal?.throwIfAborted();
    const info=multi?{format:'SurfaceAppearance',parts}:parts[0];
    copies.updateMatrixWorld(true);
    const glb=await new GLTFExporter().parseAsync(multi?copies:copies.children[0],{binary:true,trs:false});
    signal?.throwIfAborted();
    check();
    add('Mesh.glb',new Uint8Array(glb));
    add('SurfaceAppearance.json',text.encode(JSON.stringify(info,null,2)));
    add('README.txt',text.encode([
      multi?'Extract the archive. Import Mesh.glb as separate MeshParts in one model. Preserve their relative locations.':
        'Extract the archive. In Studio import Mesh.glb with tangents as a MeshPart.',
      multi?'For each part import the four PNGs starting with its name. Add one SurfaceAppearance per MeshPart.':
        'Import the four PNG files. Add a SurfaceAppearance to the MeshPart.',
      'Assign each PNG to its matching property.',
      ...parts.map(p=>(p.node??'Sculta')+' uses AlphaMode '+p.AlphaMode+'.'),
      'Use white tint. ColorMap is sRGB. NormalMap uses OpenGL +Y. RoughnessMap and MetalnessMap are linear gray.',
      'Static UV0 meshes contain no embedded maps. The JSON is a checklist, not a Studio importer.',
      'Check colors, transparency and lighting in Studio. Glass uses alpha, sheen and anisotropy use approximate roughness.',
      'Keep the Sculta project for editable layers, tile addresses, graph, AO, emission, height, displacement and physical shading.'
    ].join('\n')));
    return {bytes:bundle(files,transfer),info};
  }finally{
    for(const copy of copies.children){copy.geometry.dispose();copy.material.dispose();}
  }
}
