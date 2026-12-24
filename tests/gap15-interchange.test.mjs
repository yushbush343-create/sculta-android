import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectGlb,inspectUsdz,validateImport,canonicalSourceMetadata} from '../app/src/main/assets/js/gap15-interchange.mjs';
function glb(json, bin = new Uint8Array(0)){
  const raw=new TextEncoder().encode(JSON.stringify(json)), size=(raw.length+3)&~3, binsize=(bin.length+3)&~3;
  const result=new Uint8Array(20+size+(binsize?8+binsize:0)),v=new DataView(result.buffer);
  v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,result.length,true);
  v.setUint32(12,size,true);v.setUint32(16,0x4e4f534a,true);
  result.fill(32,20,20+size);result.set(raw,20);
  if(binsize){v.setUint32(20+size,binsize,true);v.setUint32(24+size,0x004e4942,true);result.set(bin,28+size);}
  return result;
}
function triangle(){return {asset:{version:'2.0'},buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],nodes:[{name:'Object',mesh:0}],scenes:[{nodes:[0]}],scene:0};}
test('GLB inspection is read-only, reports canonical metres/Y-up and stable source IDs',()=>{
  const bytes=glb(triangle(),new Uint8Array(36)), snapshot=Uint8Array.from(bytes),r=inspectGlb(bytes);
  assert.equal(r.nodes,1); assert.equal(r.vertices,3);assert.equal(r.triangles,1);
  assert.equal(r.metadata.units,'metre'); assert.equal(r.metadata.upAxis,'Y');
  assert.equal(r.metadata.nodes[0].id,'node:0');assert.deepEqual(bytes,snapshot);
});
test('strict container catches truncation and declared length disagreement',()=>{
  const bytes=glb(triangle(),new Uint8Array(36));assert.throws(()=>inspectGlb(bytes.subarray(0,-1)),/length/);
});
test('missing external buffers and path traversal are refused before loader',()=>{
  for(const uri of ['../../secret.bin','https://example.invalid/a.bin','file:///private/a.bin']){
    const doc=triangle();doc.buffers=[{uri,byteLength:36}];assert.throws(()=>inspectGlb(glb(doc)),/external/i);
  }
});
test('rejects accessor integer overflow and out-of-buffer data, including sparse values',()=>{
  for(const count of [0xffffffff,100]){const d=triangle();d.accessors[0].count=count;assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/accessor|budget/i);}
  const d=triangle();d.accessors[0].sparse={count:2,indices:{bufferView:0,componentType:5125,byteOffset:32},values:{bufferView:0,byteOffset:0}};
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/sparse/i);
});
test('rejects cycles, repeated parents and extreme hierarchy depth',()=>{
  for(const nodes of [[{children:[1]},{children:[0]}],[{children:[2]},{children:[2]},{}]]){const d=triangle();d.nodes=nodes;assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/cycle|parent/i);}
  const d=triangle();d.nodes=Array.from({length:500},(_,i)=>i===499?{}:{children:[i+1]});assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/depth/i);
});
test('reports optional unsupported extensions and refuses required unsupported ones',()=>{
  const d=triangle();d.extensionsUsed=['VENDOR_custom'];assert.match(inspectGlb(glb(d,new Uint8Array(36))).warnings.join(' '),/VENDOR_custom/);
  d.extensionsRequired=['VENDOR_custom'];assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/required/i);
});
test('rejects unsafe prototype keys in extras and buffer/texture indices',()=>{
  const d=triangle();d.nodes[0].extras=JSON.parse('{"__proto__":{"x":1}}');assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/unsafe/i);
  const e=triangle();e.meshes[0].primitives[0].material=2;assert.throws(()=>inspectGlb(glb(e,new Uint8Array(36))),/material/i);
});
test('resource count budgets fail before any model mutation',()=>{
  assert.throws(()=>inspectGlb(glb(triangle(),new Uint8Array(36)),{maxVertices:2}),/budget/i);
});
test('image dimension bomb refused from PNG header before browser decode',()=>{
  const d=triangle(),bin=new Uint8Array(60),v=new DataView(bin.buffer);
  bin.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82],36);v.setUint32(52,90000);v.setUint32(56,90000);
  d.buffers[0].byteLength=60;d.bufferViews.push({buffer:0,byteOffset:36,byteLength:24});d.images=[{mimeType:'image/png',bufferView:1}];
  assert.throws(()=>inspectGlb(glb(d,bin)),/image|texture/i);
});
test('source metadata preserves opaque data without executing it and normalizes names',()=>{
  const r=canonicalSourceMetadata({format:'blend',sourceName:'model.blend',units:'metre',upAxis:'Z',opaque:{modifiers:[{type:'SUBSURF'}]}});
  assert.equal(r.schema,'sculta-interchange/1');assert.deepEqual(r.opaque.modifiers,[{type:'SUBSURF'}]);assert.throws(()=>canonicalSourceMetadata({format:'blend',sourceName:'../x'}),/path|name/i);
});
function zip(path, {method=0,flags=0,declared=4,crc=0xdb1720a5}={}){
  // A 64-byte-aligned uncompressed USDZ entry containing ABCD (CRC32 db1720a5).
  const n=new TextEncoder().encode(path), extraSize=64-30-n.length, central=68, total=central+46+n.length+22,b=new Uint8Array(total),v=new DataView(b.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,flags,true);v.setUint16(8,method,true);v.setUint32(14,crc,true);v.setUint32(18,declared,true);v.setUint32(22,declared,true);v.setUint16(26,n.length,true);v.setUint16(28,extraSize,true);b.set(n,30);if(extraSize>=4){v.setUint16(30+n.length,0x1986,true);v.setUint16(32+n.length,extraSize-4,true);} b.set([65,66,67,68],64);
  v.setUint32(central,0x02014b50,true);v.setUint16(central+4,20,true);v.setUint16(central+6,20,true);v.setUint16(central+8,flags,true);v.setUint16(central+10,method,true);v.setUint32(central+16,crc,true);v.setUint32(central+20,declared,true);v.setUint32(central+24,declared,true);v.setUint16(central+28,n.length,true);b.set(n,central+46);
  const end=total-22;v.setUint32(end,0x06054b50,true);v.setUint16(end+8,1,true);v.setUint16(end+10,1,true);v.setUint32(end+12,46+n.length,true);v.setUint32(end+16,central,true);return b;
}
test('USDZ validates stored aligned ZIP entries and CRC without extraction',()=>{
  const r=inspectUsdz(zip('scene.usda'));assert.equal(r.root,'scene.usda');assert.equal(r.entries[0].size,4);
});
test('USDZ rejects traversal, compression, encrypted entries, forged sizes and corrupt CRC',()=>{
  assert.throws(()=>inspectUsdz(zip('../scene.usd')),/path/i);
  assert.throws(()=>inspectUsdz(zip('scene.usd',{method:8})),/stored|compress/i);
  assert.throws(()=>inspectUsdz(zip('scene.usd',{flags:1})),/flag|encrypt/i);
  assert.throws(()=>inspectUsdz(zip('scene.usd',{declared:0xffffffff})),/budget|size|ZIP64/i);
  assert.throws(()=>inspectUsdz(zip('scene.usd',{crc:123})),/CRC/i);
});
test('validateImport routes external formats explicitly rather than silently dropping unsupported data',()=>{
  assert.equal(validateImport(glb(triangle(),new Uint8Array(36)),'example.glb').format,'glb');
  const blend=new TextEncoder().encode('BLENDER-v403');const r=validateImport(blend,'model.blend');assert.equal(r.mode,'desktop-bridge');
  assert.throws(()=>validateImport(new Uint8Array(10),'fake.blend'),/signature/i);
  assert.throws(()=>validateImport(new Uint8Array(10),'unknown.exe'),/format/i);
});
test('rejects binary NaN position values and indices outside the vertex count',()=>{
  const d=triangle(),buf=new Uint8Array(44),v=new DataView(buf.buffer);
  v.setFloat32(0,NaN,true);d.buffers[0].byteLength=44;
  d.bufferViews.push({buffer:0,byteOffset:36,byteLength:6});d.accessors.push({bufferView:1,componentType:5123,count:3,type:'SCALAR'});d.meshes[0].primitives[0].indices=1;
  assert.throws(()=>inspectGlb(glb(d,buf)),/non-finite/i);
  v.setFloat32(0,0,true);v.setUint16(36,99,true);
  assert.throws(()=>inspectGlb(glb(d,buf)),/index.*vertex/i);
});
test('rejects repeated roots and texture references even when source image list is empty',()=>{
  const d=triangle();d.scenes[0].nodes=[0,0];
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/duplicate root/i);
  d.scenes[0].nodes=[0];d.materials=[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}];d.meshes[0].primitives[0].material=0;
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/texture/i);
});
test('GLB optional unsupported encodings without fallback are refused',()=>{
  const d=triangle();d.images=[];d.textures=[{extensions:{KHR_texture_basisu:{source:0}}}];
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/texture.*fallback|unsupported texture/i);
});
const txt=s=>new TextEncoder().encode(s);
test('OBJ preflight accepts vertices, negative indices and faces but blocks external references',()=>{
  const source=txt('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt .5 .5\nvn 0 0 1\nf -3/1/1 -2/1/1 -1/1/1\n');
  const r=validateImport(source,'a.obj');assert.equal(r.vertices,3);assert.equal(r.triangles,1);
  for(const s of ['mtllib ../../secret.mtl\n','v 0 0 0\nf 1 2 3\n','v NaN 0 0\n','v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 2 3\n'])
    assert.throws(()=>validateImport(txt(s),'a.obj'),/external|vertex|index|finite/i);
});
test('binary STL validates declared triangle count and actual finite coordinates',()=>{
  const bytes=new Uint8Array(134),v=new DataView(bytes.buffer);v.setUint32(80,1,true);v.setFloat32(84+24,1,true);v.setFloat32(84+40,1,true);
  assert.equal(validateImport(bytes,'solid.stl').triangles,1);
  const bad=bytes.slice();new DataView(bad.buffer).setFloat32(84+12,Infinity,true);assert.throws(()=>validateImport(bad,'bad.stl'),/finite/i);
  v.setUint32(80,2,true);assert.throws(()=>validateImport(bytes,'truncated.stl'),/length|malformed/i);
});
test('ASCII STL validates exact facet structure and malformed data before CAD import',()=>{
  const r=validateImport(txt('solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t'),'a.stl');
  assert.equal(r.triangles,1);
  assert.throws(()=>validateImport(txt('solid a\nfacet normal 0 0 1\nendsolid a'),'bad.stl'),/malformed/i);
});
test('validating skin joint ranges and input animation times uses binary accessor values',()=>{
  const d=triangle(),b=new Uint8Array(88),v=new DataView(b.buffer); d.buffers[0].byteLength=88;
  const a=(start,len,type,componentType,count)=>{let i=d.bufferViews.length;d.bufferViews.push({buffer:0,byteOffset:start,byteLength:len});d.accessors.push({bufferView:i,componentType,type,count});return d.accessors.length-1;};
  const j=a(36,12,'VEC4',5121,3),w=a(48,12,'VEC4',5121,3);
  for(let i=0;i<3;i++)b[48+i*4]=255;
  d.accessors[w].normalized=true;
  d.meshes[0].primitives[0].attributes.JOINTS_0=j;d.meshes[0].primitives[0].attributes.WEIGHTS_0=w;
  d.nodes[0].skin=0;d.nodes.push({name:'Bone'});d.scenes[0].nodes.push(1);d.skins=[{joints:[1]}];
  b[36]=2;
  assert.throws(()=>inspectGlb(glb(d,b)),/joint.*range|joint.*count/i);
  b[36]=0;assert.equal(inspectGlb(glb(d,b)).skins,1);
  const time=a(60,8,'SCALAR',5126,2),rotation=a(68,20,'SCALAR',5126,5);
  v.setFloat32(60,1,true);v.setFloat32(64,0,true);
  d.animations=[{samplers:[{input:time,output:rotation}],channels:[{sampler:0,target:{node:0,path:'weights'}}]}];
  assert.throws(()=>inspectGlb(glb(d,b)),/animation.*time/i);
});
test('opaque authoring metadata remains inert, versioned and safely bounded',()=>{
  const d=triangle();
  d.nodes[0].extras={scultaSourceId:'source:abcdef',scultaSourceReference:JSON.stringify({schema:'sculta-interchange/1',sourceName:'thing.blend',format:'blend',sha256:'a'.repeat(64)}),scultaOpaqueSource:JSON.stringify({schema:'sculta-opaque-source/1',modifiers:[{name:'Subdivision',type:'SUBSURF',settings:{levels:2,render_levels:3},omitted:['object']}],constraints:[],procedural:[]})};
  const r=inspectGlb(glb(d,new Uint8Array(36)));
  assert.equal(r.metadata.nodes[0].sourceReference.sourceName,'thing.blend');
  assert.equal(r.metadata.nodes[0].opaqueSource.modifiers[0].settings.levels,2);
  assert.match(r.warnings.join(' '),/opaque|not executed/i);
  d.nodes[0].extras.scultaOpaqueSource='{"schema":"sculta-opaque-source/1","modifiers":[],"constraints":[],"procedural":[],"__proto__":{}}';
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/unsafe/i);
  d.nodes[0].extras.scultaOpaqueSource='{"schema":"sculta-opaque-source/9"}';
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/schema/i);
  d.nodes[0].extras.scultaSourceReference=JSON.stringify({schema:'sculta-interchange/1',sourceName:'../private.blend',format:'blend',sha256:'a'.repeat(64)});
  assert.throws(()=>inspectGlb(glb(d,new Uint8Array(36))),/path|name/i);
});
