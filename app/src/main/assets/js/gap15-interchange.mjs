// Untrusted scene preflight. GLB is the Android interchange container; external
// authoring formats must be converted explicitly, never interpreted as scripts.
const MiB=1024*1024;
const LIMITS=Object.freeze({maxBytes:25*MiB,maxNodes:20000,maxVertices:2_000_000,maxTriangles:4_000_000,maxDecodedBytes:128*MiB,maxTexturePixels:64*1024*1024,maxDepth:256});
const decoder=new TextDecoder('utf-8',{fatal:true});
const KNOWN_EXT=new Set(['KHR_lights_punctual','KHR_materials_clearcoat','KHR_materials_dispersion','KHR_materials_ior','KHR_materials_specular','KHR_materials_transmission','KHR_materials_iridescence','KHR_materials_volume','KHR_materials_unlit','KHR_materials_sheen','KHR_materials_anisotropy','KHR_materials_emissive_strength','KHR_mesh_quantization','KHR_texture_transform','EXT_texture_webp','EXT_materials_bump']);
const COMPONENTS={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const SHAPES={SCALAR:[1,1],VEC2:[2,1],VEC3:[3,1],VEC4:[4,1],MAT2:[2,2],MAT3:[3,3],MAT4:[4,4]};
const fail=message=>{throw Error(message);};
const bytesOf=input=>input instanceof ArrayBuffer?new Uint8Array(input):ArrayBuffer.isView(input)?new Uint8Array(input.buffer,input.byteOffset,input.byteLength):fail('File must contain binary bytes.');
const uint=(n,label,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max?n:fail('Invalid '+label+'.');
const list=(o,k,max=100000)=>o[k]===undefined?[]:Array.isArray(o[k])&&o[k].length<=max?o[k]:fail('Invalid '+k+' list or count budget exceeded.');
const ref=(arr,n,label)=>uint(n,label,arr.length-1);
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
function safeJson(root,maxObjects=500000){
  const stack=[[root,0]];
  let objects=0;
  while(stack.length){
    const [v,depth]=stack.pop();
    if(depth>128||++objects>maxObjects)fail('JSON structure budget or depth exceeded.');
    if(v===null||typeof v==='boolean'||typeof v==='string')continue;
    if(typeof v==='number'){if(!Number.isFinite(v))fail('Non-finite JSON number.'); continue;}
    if(typeof v!=='object')fail('Invalid JSON data.');
    for(const k of Object.keys(v)){
      if(k==='__proto__'||k==='constructor'||k==='prototype')fail('Unsafe JSON key.');
      stack.push([v[k],depth+1]);
    }
  }
}
function cleanPath(path){
  if(typeof path!=='string'||!path||path.length>1024||/^[\\/]|[:\\\x00-\x1f\x7f]/.test(path)||path.split('/').some(p=>!p||p==='.'||p==='..'))
    fail('Unsafe package path.');
  return path;
}
export function canonicalSourceMetadata(input={}){
  if(!plain(input))fail('Invalid source metadata.');
  const format=String(input.format??'glb').toLowerCase();
  if(!['glb','gltf','blend','usd','usda','usdc','usdz','abc','fbx','obj','stl'].includes(format))fail('Unsupported source format.');
  const sourceName=cleanPath(input.sourceName??'scene.'+format);
  if(sourceName.includes('/'))fail('Source name must not be a path.');
  const units=input.units??'metre',upAxis=input.upAxis??'Y';
  if(!['metre','centimetre','millimetre','inch','foot','unknown'].includes(units)||!['X','Y','Z','unknown'].includes(upAxis))fail('Unsupported units or up axis.');
  const opaque=input.opaque??{};
  if(!plain(opaque))fail('Opaque metadata must be an object.');
  safeJson(opaque,20000);
  const serialized=JSON.stringify(opaque);
  if(new TextEncoder().encode(serialized).length>MiB)fail('Opaque metadata exceeds 1 MiB.');
  return {schema:'sculta-interchange/1',format,sourceName,units,upAxis,colorSpace:'linear-sRGB',opaque:JSON.parse(serialized)};
}
function imageSize(b){
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(b.length>=24&&b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71&&b[12]===73&&b[13]===72&&b[14]===68&&b[15]===82)return [v.getUint32(16),v.getUint32(20)];
  if(b.length>=4&&b[0]===255&&b[1]===216){
    let pos=2;
    while(pos+4<=b.length){
      if(b[pos++]!==255)break;
      while(pos<b.length&&b[pos]===255)pos++;
      const marker=b[pos++];
      if(marker===0xd9||marker===0xda)break;
      if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
      if(pos+2>b.length)break;
      const len=v.getUint16(pos);
      if(len<2||pos+len>b.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=8)
        return [v.getUint16(pos+5),v.getUint16(pos+3)];
      pos+=len;
    }
  }
  if(b.length>=30&&String.fromCharCode(...b.subarray(0,4))==='RIFF'&&String.fromCharCode(...b.subarray(8,12))==='WEBP'){
    const typ=String.fromCharCode(...b.subarray(12,16));
    if(typ==='VP8X')return [1+b[24]+(b[25]<<8)+(b[26]<<16),1+b[27]+(b[28]<<8)+(b[29]<<16)];
    if(typ==='VP8L'&&b[20]===0x2f){const packed=v.getUint32(21,true);return [1+(packed&16383),1+((packed>>>14)&16383)];}
    if(typ==='VP8 '&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a)return [v.getUint16(26,true)&0x3fff,v.getUint16(28,true)&0x3fff];
  }
  fail('Invalid or unsupported embedded image header.');
}
function dataURI(uri,kind,maxBytes){
  if(typeof uri!=='string'||uri.length>Math.ceil(maxBytes*4/3)+128)fail('Inline resource exceeds budget.');
  const m=/^data:([^;,]*);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(uri);
  if(!m)fail('External '+kind+' URI is not allowed; use a self-contained GLB.');
  if(m[2].length%4)fail('Invalid embedded '+kind+' base64.');
  if(kind==='image'&&!/^image\/(png|jpe?g|webp)$/i.test(m[1]))fail('Unsupported embedded image format.');
  const raw=atob(m[2]);
  return Uint8Array.from(raw,char=>char.charCodeAt(0));
}
function ranges(doc,binary,limits,progress){
  const views=list(doc,'bufferViews'),accessors=list(doc,'accessors'),buffers=list(doc,'buffers',64),sources=[];
  let bytes=0;
  for(let i=0;i<buffers.length;i++){
    const b=buffers[i];if(!plain(b))fail('Invalid buffer.');
    const n=uint(b.byteLength,'buffer length',limits.maxBytes);
    if(b.uri!==undefined){
      const inline=dataURI(b.uri,'buffer',limits.maxBytes);
      if(inline.length!==n)fail('Inline buffer length mismatch.');
      sources.push(inline);
      bytes+=inline.length;
    }else{
      if(i!==0||!binary||n>binary.length||binary.length-n>3)fail('GLB binary buffer length mismatch.');
      sources.push(binary.subarray(0,n));bytes+=n;
    }
  }
  if(bytes>limits.maxBytes)fail('Embedded buffer budget exceeded.');
  const viewRanges=views.map(b=>{
    const buffer=ref(sources,b?.buffer,'buffer reference'),offset=uint(b?.byteOffset??0,'bufferView offset'),length=uint(b?.byteLength,'bufferView length');
    if(offset+length>sources[buffer].length)fail('BufferView exceeds buffer length.');
    const stride=b.byteStride===undefined?undefined:uint(b.byteStride,'bufferView byteStride',252);
    if(stride!==undefined&&(stride<4||stride%4))fail('Invalid bufferView stride.');
    return {data:sources[buffer].subarray(offset,offset+length),stride};
  });
  let decodedBytes=0;
  const decoded=accessors.map((a,accessorIndex)=>{
    if(accessorIndex%32===0)progress(30+Math.floor(accessorIndex/Math.max(1,accessors.length)*35),"accessors");
    if(!plain(a))fail('Invalid accessor.');
    const count=uint(a.count,'accessor count',limits.maxDecodedBytes),shape=Object.hasOwn(SHAPES,a.type)?SHAPES[a.type]:null,component=Object.hasOwn(COMPONENTS,a.componentType)?COMPONENTS[a.componentType]:0;
    if(!count||!shape||!component)fail('Invalid accessor count or format.');
    const [rows,cols]=shape,element=(cols>1?Math.ceil(rows*component/4)*4:rows*component)*cols;
    const offset=uint(a.byteOffset??0,'accessor offset');
    decodedBytes+=count*rows*cols*component;
    if(decodedBytes>limits.maxDecodedBytes)fail('Accessor decoded memory budget exceeded.');
    let baseView=null, baseStride=element, sparseValues=null;
    if(a.bufferView!==undefined){
      const v=viewRanges[ref(views,a.bufferView,'accessor bufferView')],stride=v.stride??element;
      if(offset%component||stride<element||offset+(count-1)*stride+element>v.data.length)fail('Accessor exceeds bufferView range.');
      baseView=new DataView(v.data.buffer,v.data.byteOffset,v.data.byteLength);baseStride=stride;
    }else if(offset)fail('Accessor without bufferView must not have an offset.');
    if(a.sparse!==undefined){
      const s=a.sparse,n=uint(s?.count,'sparse count',count);
      if(!n||![5121,5123,5125].includes(s?.indices?.componentType))fail('Invalid sparse index type or count.');
      const i=viewRanges[ref(views,s.indices.bufferView,'sparse index bufferView')],v=viewRanges[ref(views,s.values?.bufferView,'sparse value bufferView')];
      const is=COMPONENTS[s.indices.componentType],io=uint(s.indices.byteOffset??0,'sparse index offset'),vo=uint(s.values.byteOffset??0,'sparse value offset');
      if(i.stride||v.stride||io%is||vo%component||io+n*is>i.data.length||vo+n*element>v.data.length)fail('Sparse accessor exceeds bufferView range.');
      const dv=new DataView(i.data.buffer,i.data.byteOffset,i.data.byteLength),indices=new Uint32Array(n);let prev=-1;
      for(let k=0;k<n;k++){const at=io+k*is,j=is===1?dv.getUint8(at):is===2?dv.getUint16(at,true):dv.getUint32(at,true);if(j<=prev||j>=count)fail('Sparse accessor indices invalid.');prev=j;indices[k]=j;}
      sparseValues={view:new DataView(v.data.buffer,v.data.byteOffset,v.data.byteLength),offset:vo,indices};
    }
    const colStride=cols>1?Math.ceil(rows*component/4)*4:rows*component;
    function read(view,at){
      if(a.componentType===5120)return view.getInt8(at);
      if(a.componentType===5121)return view.getUint8(at);
      if(a.componentType===5122)return view.getInt16(at,true);
      if(a.componentType===5123)return view.getUint16(at,true);
      if(a.componentType===5125)return view.getUint32(at,true);
      return view.getFloat32(at,true);
    }
    // Scan binary values directly without allocating materialized accessors.
    // Sparse overrides are applied as an ordered merge, not random per-index search.
    let maxValue=-Infinity,minValue=Infinity;
    const scan=(callback)=>{
      let patch=0;
      for(let i=0;i<count;i++){
        const overridden=sparseValues?.indices[patch]===i;
        const view=overridden?sparseValues.view:baseView,at=overridden?sparseValues.offset+patch++*element:offset+i*baseStride;
        for(let c=0;c<cols;c++)for(let r=0;r<rows;r++)callback(view?read(view,at+c*colStride+r*component):0,i,c*rows+r);
      }
    };
    if(a.componentType===5126||a.type==='SCALAR')scan(value=>{
      if(!Number.isFinite(value))fail('Non-finite binary accessor value.');
      if(value>maxValue)maxValue=value;if(value<minValue)minValue=value;
    });
    return {count,shape,component,format:a.type,type:a.componentType,normalized:a.normalized===true,maxValue,minValue,scan};
  });
  return {viewRanges,decoded,decodedBytes};
}
function validateTextures(doc,viewRanges,limits){
  const images=list(doc,'images',1024),textures=list(doc,'textures',1024),samplers=list(doc,'samplers',1024);let pixels=0;
  const info=images.map(im=>{
    if(!plain(im))fail('Invalid image.');
    const b=im.uri!==undefined?dataURI(im.uri,'image',limits.maxBytes):viewRanges[ref(viewRanges,im.bufferView,'image bufferView')].data;
    if(im.mimeType!==undefined&&!/^image\/(png|jpe?g|webp)$/i.test(im.mimeType))fail('Unsupported embedded image MIME type.');
    const [width,height]=imageSize(b);
    pixels+=width*height;
    if(!width||!height||width>8192||height>8192||pixels>limits.maxTexturePixels)fail('Texture image dimensions or pixel budget exceeded.');
    return {width,height};
  });
  for(const t of textures){
    if(!plain(t))fail('Invalid texture.');
    if(t.source!==undefined)ref(images,t.source,'texture source');
    const webp=t.extensions?.EXT_texture_webp;if(webp)ref(images,webp.source,'WebP texture source');
    if(t.sampler!==undefined)ref(samplers,t.sampler,'texture sampler');
    if(t.source===undefined&&!webp)fail('Unsupported texture encoding without supported fallback.');
  }
  for(const material of list(doc,'materials')){
    if(!plain(material))fail('Invalid material.');
    const stack=[material];
    while(stack.length){
      const o=stack.pop();
      for(const [k,value] of Object.entries(o)){
        if(k==='extras')continue;
        if(k.toLowerCase().endsWith('texture')&&plain(value)&&value.index!==undefined)ref(textures,value.index,k+' texture reference');
        if(plain(value))stack.push(value);
      }
    }
  }
  return {pixels,info};
}
function opaqueData(value,label,budget=64*1024){
  let data=value;
  if(typeof value==='string'){
    if(value.length>budget)fail(label+' exceeds metadata budget.');
    try{data=JSON.parse(value);}catch{fail('Invalid '+label+' JSON.');}
  }
  if(!plain(data))fail('Invalid '+label+'.');
  safeJson(data,8192);
  if(new TextEncoder().encode(JSON.stringify(data)).length>budget)fail(label+' exceeds metadata budget.');
  return data;
}
function sourceExtras(node){
  const extras=node.extras;
  if(!plain(extras))return {};
  const r={};
  // Non-executable data only. Never interpret source paths as URLs or commands.
  if(extras.scultaSourceId!==undefined){
    if(typeof extras.scultaSourceId!=='string'||extras.scultaSourceId.length>128||!/^[a-zA-Z0-9:_-]+$/.test(extras.scultaSourceId))fail('Invalid opaque source ID.');
    r.sourceId=extras.scultaSourceId;
  }
  if(extras.scultaSourceReference!==undefined){
    const d=opaqueData(extras.scultaSourceReference,'source reference',4096);
    // Legacy USD bridge used name instead of sourceName and omitted schema.
    if(d.schema!==undefined&&d.schema!=='sculta-interchange/1')fail('Unsupported source reference schema.');
    if(typeof d.sha256!=='string'||!/^[a-f0-9]{64}$/.test(d.sha256))fail('Invalid source reference digest.');
    const normalized=canonicalSourceMetadata({format:d.format,sourceName:d.sourceName??d.name});
    r.sourceReference={schema:'sculta-interchange/1',format:normalized.format,sourceName:normalized.sourceName,sha256:d.sha256};
  }
  if(extras.scultaOpaqueSource!==undefined){
    const d=opaqueData(extras.scultaOpaqueSource,'opaque source');
    // v0 entries were only names/types; retain without claiming settings.
    if(d.schema!==undefined&&d.schema!=='sculta-opaque-source/1')fail('Unsupported opaque source schema.');
    for(const key of ['modifiers','constraints','procedural']){
      if(d[key]!==undefined){
        if(!Array.isArray(d[key])||d[key].length>256)fail('Invalid opaque source '+key+' list.');
        for(const item of d[key])if(!plain(item)||typeof item.name!=='string'||item.name.length>256||typeof item.type!=='string'||item.type.length>128)fail('Invalid opaque source record.');
      }
    }
    r.opaqueSource={...d,schema:d.schema??'sculta-opaque-source/0'};
  }
  return r;
}
function validateGraph(doc,decoded,limits){
  const nodes=list(doc,'nodes',limits.maxNodes),meshes=list(doc,'meshes',limits.maxNodes),materials=list(doc,'materials',limits.maxNodes),scenes=list(doc,'scenes',1024),skins=list(doc,'skins',limits.maxNodes),cameras=list(doc,'cameras',limits.maxNodes),animations=list(doc,'animations',1024);
  const meshInfo=meshes.map(m=>{
    let vertices=0,triangles=0;
    for(const p of list(m,'primitives',limits.maxNodes)){
      if(!plain(p.attributes))fail('Invalid primitive attributes.');
      if(Object.keys(p.attributes).some(k=>/^(?:JOINTS|WEIGHTS)_[1-9]\d*$/.test(k)))fail('This GLB uses more than four joint weights per vertex. Export with at most four weights per vertex before importing into Sculta.');
      const pos=decoded[ref(decoded,p.attributes.POSITION,'POSITION accessor')],n=pos.count;
      if(pos.format!=='VEC3')fail('Invalid POSITION shape.');
      for(const [k,v] of Object.entries(p.attributes)){
        const a=decoded[ref(decoded,v,k+' accessor')];
        if(a.count!==n)fail('Primitive attribute count mismatch.');
      }
      for(const target of list(p,'targets',256))for(const v of Object.values(target)){
        if(decoded[ref(decoded,v,'morph accessor')].count!==n)fail('Morph target count mismatch.');
      }
      let indexCount=n;
      if(p.indices!==undefined){
        const a=decoded[ref(decoded,p.indices,'index accessor')];if(a.format!=='SCALAR'||![5121,5123,5125].includes(a.type))fail('Invalid index accessor.');if(a.maxValue>=n||a.minValue<0)fail('Primitive index exceeds vertex count.');indexCount=a.count;
      }
      if(p.material!==undefined)ref(materials,p.material,'material reference');
      const mode=uint(p.mode??4,'primitive mode',6);
      if(mode===4&&indexCount%3!==0)fail('Triangle primitive index count is not divisible by three.');
      vertices+=n;triangles+=mode===4?indexCount/3:mode===5||mode===6?Math.max(0,indexCount-2):0;
    }
    return {vertices,triangles};
  });
  const parents=new Int32Array(nodes.length).fill(-1),children=[];
  let vertices=0,triangles=0;
  for(let i=0;i<nodes.length;i++){
    const node=nodes[i];if(!plain(node))fail('Invalid scene node.');
    if(node.mesh!==undefined){const mesh=meshInfo[ref(meshes,node.mesh,'node mesh')];vertices+=mesh.vertices;triangles+=mesh.triangles;}
    if(node.skin!==undefined)ref(skins,node.skin,'node skin');
    if(node.camera!==undefined)ref(cameras,node.camera,'node camera');
    for(const [k,len] of [['matrix',16],['translation',3],['rotation',4],['scale',3]])if(node[k]!==undefined&&(!Array.isArray(node[k])||node[k].length!==len||!node[k].every(Number.isFinite)))fail('Invalid node transform.');
    const kids=list(node,'children',limits.maxNodes);children.push(kids);
    for(const child of kids){ref(nodes,child,'child node');if(parents[child]!==-1)fail('Scene graph has multiple parents or duplicate child.');parents[child]=i;}
  }
  if(vertices>limits.maxVertices||triangles>limits.maxTriangles)fail('Scene geometry budget exceeded.');
  const visit=new Uint8Array(nodes.length);
  let checked=0;
  for(let i=0;i<nodes.length;i++)if(parents[i]===-1){
    const stack=[[i,1]];
    while(stack.length){const [id,depth]=stack.pop();if(depth>limits.maxDepth)fail('Scene hierarchy depth exceeded.');if(visit[id])fail('Scene cycle.');visit[id]=1;checked++;for(const child of children[id])stack.push([child,depth+1]);}
  }
  if(checked!==nodes.length)fail('Scene graph contains a cycle.');
  for(const scene of scenes){const roots=list(scene,'nodes',limits.maxNodes);if(new Set(roots).size!==roots.length)fail('Duplicate root node.');for(const n of roots){ref(nodes,n,'scene root');if(parents[n]!==-1)fail('Scene root has a parent.');}}
  if(doc.scene!==undefined)ref(scenes,doc.scene,'default scene');
  for(const skin of skins){
    const joints=list(skin,'joints',4096);
    if(!joints.length||new Set(joints).size!==joints.length)fail('Invalid skin joint list.');
    for(const j of joints)ref(nodes,j,'skin joint');
    if(skin.skeleton!==undefined)ref(nodes,skin.skeleton,'skin skeleton');
    if(skin.inverseBindMatrices!==undefined){const a=decoded[ref(decoded,skin.inverseBindMatrices,'inverse bind accessor')];if(a.format!=='MAT4'||a.count<joints.length)fail('Invalid inverse bind matrices.');}
  }
  const jointMax=new Map();
  for(const node of nodes)if(node.mesh!==undefined&&node.skin!==undefined){
    const joints=skins[node.skin].joints.length;
    for(const primitive of list(meshes[node.mesh],'primitives')){
      const attrs=primitive.attributes;
      const joint=decoded[ref(decoded,attrs.JOINTS_0,'skin joint accessor')],weight=decoded[ref(decoded,attrs.WEIGHTS_0,'skin weight accessor')];
      if(joint.format!=='VEC4'||![5121,5123].includes(joint.type)||joint.normalized||weight.format!=='VEC4'||![5121,5123,5126].includes(weight.type)||(weight.type!==5126&&!weight.normalized))
        fail('Unsupported skin joint/weight format.');
      let max=jointMax.get(joint);
      if(max===undefined){max=0;joint.scan(value=>{max=Math.max(max,value);});jointMax.set(joint,max);}
      if(max>=joints)fail('Skin joint index exceeds rig joint count.');
    }
  }
  const checkedTimes=new Set();
  for(const anim of animations){
    const samplers=list(anim,'samplers'),channels=list(anim,'channels');
    for(const s of samplers){const a=decoded[ref(decoded,s.input,'animation input')];if(a.format!=='SCALAR'||a.type!==5126)fail('Invalid animation input.');
      if(!checkedTimes.has(a)){
        let previous=-Infinity;
        a.scan(t=>{if(t<0||t<=previous)fail('Animation input time must be strictly increasing and nonnegative.');previous=t;});
        checkedTimes.add(a);
      }
      ref(decoded,s.output,'animation output');if(s.interpolation!==undefined&&!['LINEAR','STEP','CUBICSPLINE'].includes(s.interpolation))fail('Invalid animation interpolation.');}
    for(const c of channels){ref(samplers,c.sampler,'animation sampler');if(c.target?.node!==undefined)ref(nodes,c.target.node,'animation target');}
  }
  return {nodes:nodes.length,meshes:meshes.length,materials:materials.length,skins:skins.length,animations:animations.length,vertices,triangles,nodeMetadata:nodes.map((n,i)=>({id:'node:'+i,name:String(n.name??'').slice(0,256),parent:parents[i]===-1?null:'node:'+parents[i],...sourceExtras(n)}))};
}
export function inspectGlb(input,options={}){
  const progress=typeof options.onProgress==='function'?options.onProgress:()=>{};
  progress(10,'container');
  const limits={...LIMITS};
  for(const k of Object.keys(options))if(Object.hasOwn(limits,k))limits[k]=uint(options[k],k,LIMITS[k]);
  const b=bytesOf(input);
  if(b.length>limits.maxBytes)fail('GLB byte budget exceeded.');
  if(b.length<20)fail('Invalid GLB header length.');
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  if(v.getUint32(0,true)!==0x46546c67||v.getUint32(4,true)!==2)fail('Invalid GLB signature or version.');
  if(v.getUint32(8,true)!==b.length)fail('GLB declared length mismatch.');
  let doc,binary;
  for(let at=12;at<b.length;){
    if(at+8>b.length)fail('Invalid GLB chunk length.');
    const len=v.getUint32(at,true),type=v.getUint32(at+4,true),start=at+8,end=start+len;
    if(len%4||end>b.length)fail('Invalid GLB chunk length.');
    if(at===12&&type!==0x4e4f534a)fail('GLB JSON must be first.');
    if(type===0x4e4f534a){if(doc)fail('Duplicate GLB JSON chunk.');try{doc=JSON.parse(decoder.decode(b.subarray(start,end)));}catch{fail('Malformed GLB JSON.');}}
    if(type===0x004e4942){if(binary)fail('Duplicate GLB binary chunk.');binary=b.subarray(start,end);}
    at=end;
  }
  if(!plain(doc)||doc.asset?.version!=='2.0')fail('Invalid glTF asset version.');
  safeJson(doc);progress(25,'schema');
  const required=list(doc,'extensionsRequired',256),used=list(doc,'extensionsUsed',256);
  for(const e of required)if(!KNOWN_EXT.has(e))fail('Unsupported required glTF extension: '+String(e).slice(0,100));
  const warnings=used.filter(e=>!KNOWN_EXT.has(e)).map(e=>'Unsupported optional extension: '+String(e).slice(0,100));
  const {viewRanges,decoded,decodedBytes}=ranges(doc,binary,limits,progress);
  progress(65,'textures');const textures=validateTextures(doc,viewRanges,limits);
  progress(80,'scene graph');const graph=validateGraph(doc,decoded,limits);progress(96,'report');
  const {nodeMetadata,...counts}=graph;
  if(nodeMetadata.some(n=>n.opaqueSource))warnings.push('Opaque source authoring metadata retained; not executed or restored as modifiers.');
  return {format:'glb',mode:'native',bytes:b.length,...counts,decodedBytes,texturePixels:textures.pixels,warnings,metadata:{...canonicalSourceMetadata({format:'glb'}),nodes:nodeMetadata}};
}
const crcTable=Uint32Array.from({length:256},(_,x)=>{for(let i=0;i<8;i++)x=x&1?0xedb88320^(x>>>1):x>>>1;return x>>>0;});
function crc32(b){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
export function inspectUsdz(input,{maxBytes=LIMITS.maxBytes,maxEntries=2048}={}){
  const b=bytesOf(input),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  uint(maxBytes,'USDZ byte limit',LIMITS.maxBytes);uint(maxEntries,'USDZ entry limit',2048);
  if(b.length>maxBytes||b.length<22)fail('USDZ size budget or truncation.');
  const u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true);
  let end=b.length-22;while(end>=Math.max(0,b.length-65557)&&!(u32(end)===0x06054b50&&end+22+u16(end+20)===b.length))end--;
  if(end<Math.max(0,b.length-65557))fail('Invalid ZIP end record.');
  if(u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))fail('Multi-disk ZIP not allowed.');
  const count=u16(end+10),size=u32(end+12),start=u32(end+16);
  if(!count||count>maxEntries||start+size!==end||count===65535)fail('Invalid ZIP directory size or budget.');
  const entries=[],names=new Set(),ranges=[];let total=0,at=start;
  for(let i=0;i<count;i++){
    if(at+46>end||u32(at)!==0x02014b50)fail('Invalid ZIP directory record.');
    const flags=u16(at+8),method=u16(at+10),crc=u32(at+16),packed=u32(at+20),length=u32(at+24),nl=u16(at+28),extra=u16(at+30),comment=u16(at+32),offset=u32(at+42),next=at+46+nl+extra+comment;
    if(flags&~0x800)fail('Unsupported ZIP flags or encrypted entry.');
    if(method!==0)fail('USDZ requires stored uncompressed entries.');
    if(length===0xffffffff||packed!==length||length>maxBytes||next>end||offset+30>start||u16(at+34))fail('Invalid ZIP64 or entry size budget.');
    const unixMode=u32(at+38)>>>16;if((unixMode&0xf000)===0xa000)fail('ZIP symbolic links are not allowed.');
    let name;try{name=cleanPath(decoder.decode(b.subarray(at+46,at+46+nl)));}catch{fail('Unsafe ZIP path.');}
    if(names.has(name.toLowerCase()))fail('Duplicate ZIP path.');names.add(name.toLowerCase());
    if(u32(offset)!==0x04034b50||u16(offset+6)!==flags||u16(offset+8)!==method||u32(offset+14)!==crc||u32(offset+18)!==packed||u32(offset+22)!==length||u16(offset+26)!==nl)fail('ZIP local and directory headers disagree.');
    const data=offset+30+nl+u16(offset+28),finish=data+length;
    if(data%64||finish>start)fail('USDZ entry size or 64-byte alignment invalid.');
    if(!b.subarray(offset+30,offset+30+nl).every((x,j)=>x===b[at+46+j]))fail('ZIP local path disagrees.');
    if(crc32(b.subarray(data,finish))!==crc)fail('ZIP CRC mismatch.');
    total+=length;if(total>maxBytes)fail('USDZ expanded size budget.');
    ranges.push([offset,finish,name]);entries.push({path:name,size:length,offset:data});at=next;
  }
  if(at!==end)fail('Invalid ZIP directory length.');
  ranges.sort((a,b)=>a[0]-b[0]);
  let last=0;for(const [lo,hi] of ranges){if(lo<last)fail('Overlapping ZIP records.');last=hi;}
  if(ranges[0][0]!==0||!/\.usd[ac]?$/i.test(ranges[0][2]))fail('USDZ first entry must be a USD root layer.');
  return {format:'usdz',mode:'desktop-bridge',root:ranges[0][2],entries,totalBytes:total,warnings:['Validated package container only. USD composition requires an external converter; nested asset references are not evaluated.']};
}
function textMesh(b,format){
  try{return decoder.decode(b);}catch{fail('Malformed '+format+' UTF-8 text.');}
}
const numberPattern=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function coordinates(values,label,min,max){
  if(values.length<min||values.length>max||values.some(x=>!numberPattern.test(x)||!Number.isFinite(Number(x))||Math.abs(Number(x))>3.4e38))
    fail('Invalid or non-finite '+label+' coordinates.');
}
function inspectObj(b){
  const source=textMesh(b,'OBJ');
  let vertices=0,normals=0,texcoords=0,triangles=0;
  const seen=()=>({v:vertices,vn:normals,vt:texcoords});
  function index(value,type,counts){
    if(!/^[+-]?\d+$/.test(value))fail('Invalid OBJ index.');
    const n=Number(value);
    if(!Number.isSafeInteger(n)||n===0||(n>0?n>counts[type]:-n>counts[type]))fail('OBJ index exceeds '+type+' vertex/attribute count.');
  }
  let logical='';
  for(const raw of source.split(/\r?\n/)){
    const comment=raw.indexOf('#'),line=(comment<0?raw:raw.slice(0,comment)).trim();
    logical+=line;
    if(logical.length>MiB)fail('OBJ continued line budget exceeded.');
    if(logical.endsWith('\\')){logical=logical.slice(0,-1)+' ';continue;}
    const parts=logical.trim().split(/\s+/);logical='';
    if(!parts[0])continue;
    const key=parts.shift();
    if(['call','csh','maplib','usemap'].includes(key))fail('OBJ external file/command reference is not supported; use self-contained GLB.');
    if(key==='mtllib'){
      // Rust static geometry parser ignores MTL directives and never opens a link.
      // Accept harmless relative filenames for ordinary exported OBJ, but refuse
      // path traversal, absolute paths and URI schemes.
      try{if(!parts.length)fail('Missing link.');parts.forEach(cleanPath);}catch{fail('Unsafe external OBJ material path.');}
      continue;
    }
    if(key==='v'){coordinates(parts,'OBJ vertex',3,7);if(++vertices>LIMITS.maxVertices)fail('OBJ vertex budget exceeded.');}
    else if(key==='vn'){coordinates(parts,'OBJ normal',3,3);if(++normals>LIMITS.maxVertices)fail('OBJ normal budget exceeded.');}
    else if(key==='vt'){coordinates(parts,'OBJ UV',1,3);if(++texcoords>LIMITS.maxVertices)fail('OBJ UV budget exceeded.');}
    else if(key==='f'){
      if(parts.length<3||parts.length>4096)fail('Invalid or over-budget OBJ face.');
      const counts=seen();
      for(const value of parts){
        const f=value.split('/');
        if(!f[0]||f.length>3)fail('Invalid OBJ face index.');
        index(f[0],'v',counts);
        if(f[1])index(f[1],'vt',counts);
        if(f[2])index(f[2],'vn',counts);
      }
      triangles+=parts.length-2;
      if(triangles>LIMITS.maxTriangles)fail('OBJ triangle budget exceeded.');
    }
    else if(!['o','g','s','usemtl'].includes(key))fail('Unsupported OBJ record: '+key.slice(0,50));
  }
  if(logical||!vertices||!triangles)fail('Malformed OBJ: requires vertices and faces.');
  return {format:'obj',mode:'native',bytes:b.length,vertices,triangles,warnings:['Static geometry only; external MTL files and textures are not loaded.']};
}
function inspectStl(b){
  if(b.length>=84){
    const v=new DataView(b.buffer,b.byteOffset,b.byteLength),triangles=v.getUint32(80,true);
    if(triangles>0&&b.length===84+50*triangles){
      if(triangles>LIMITS.maxTriangles)fail('STL triangle budget exceeded.');
      for(let i=0;i<triangles;i++)for(let j=0;j<12;j++)if(!Number.isFinite(v.getFloat32(84+i*50+j*4,true)))fail('Non-finite binary STL coordinate.');
      return {format:'stl',mode:'native',encoding:'binary',bytes:b.length,triangles,vertices:triangles*3,warnings:[]};
    }
  }
  const source=textMesh(b,'STL');
  if(!/^\s*solid(?:\s|$)/i.test(source))fail('Malformed STL binary length or signature.');
  let state=0,vertices=0,triangles=0;
  for(const line of source.split(/\r?\n/)){
    if(line.length>4096)fail('STL line budget exceeded.');
    const parts=line.trim().split(/\s+/),lower=parts.map(x=>x.toLowerCase());
    if(!parts[0])continue;
    const key=lower[0];
    if(state===0&&key==='solid'){state=1;continue;}
    if(state===1&&key==='endsolid'){state=0;continue;}
    if(state===1&&key==='facet'&&lower[1]==='normal'){coordinates(parts.slice(2),'STL normal',3,3);state=2;continue;}
    if(state===2&&lower.join(' ')==='outer loop'){state=3;vertices=0;continue;}
    if(state===3&&key==='vertex'&&vertices<3){coordinates(parts.slice(1),'STL vertex',3,3);vertices++;continue;}
    if(state===3&&vertices===3&&key==='endloop'&&parts.length===1){state=4;continue;}
    if(state===4&&key==='endfacet'&&parts.length===1){state=1;triangles++;if(triangles>LIMITS.maxTriangles)fail('STL triangle budget exceeded.');continue;}
    fail('Malformed ASCII STL facet structure.');
  }
  if(state!==0||!triangles)fail('Malformed ASCII STL: unclosed solid or empty geometry.');
  return {format:'stl',mode:'native',encoding:'ascii',bytes:b.length,triangles,vertices:triangles*3,warnings:[]};
}
export function validateImport(input,name,options={}){
  const b=bytesOf(input);
  if(b.length>LIMITS.maxBytes)fail('Import byte budget exceeded.');
  const ext=String(name??'').toLowerCase().split('.').pop(),sig=String.fromCharCode(...b.subarray(0,16));
  if(ext==='glb')return inspectGlb(b,options);
  if(ext==='obj')return inspectObj(b);
  if(ext==='stl')return inspectStl(b);
  if(ext==='usdz')return inspectUsdz(b);
  if(ext==='blend'&&!sig.startsWith('BLENDER'))fail('Invalid Blender signature (compressed .blend files require desktop Blender).');
  if(ext==='usda'&&!sig.startsWith('#usda'))fail('Invalid USDA signature.');
  if(ext==='usdc'&&!sig.startsWith('PXR-USDC'))fail('Invalid USDC signature.');
  if(ext==='usd'&&!sig.startsWith('PXR-USDC')&&!sig.startsWith('#usda'))fail('Invalid USD signature.');
  if(ext==='abc'&&!sig.startsWith('Ogawa')&&!(b[0]===137&&sig.slice(1).startsWith('HDF')))fail('Invalid Alembic signature.');
  if(['blend','usd','usda','usdc','abc','fbx','gltf'].includes(ext))return {format:ext,mode:'desktop-bridge',bytes:b.length,warnings:['Convert with the desktop bridge to self-contained GLB; retain the original file.']};
  if(['obj','stl','sculta','txt','scultaproject','scultabrush'].includes(ext))return {format:ext,mode:'native',bytes:b.length,warnings:[]};
  fail('Unsupported import format.');
}
