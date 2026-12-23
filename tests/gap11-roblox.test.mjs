import test from 'node:test';
import assert from 'node:assert/strict';
import {createProceduralRobloxPackage} from '../app/src/main/assets/js/pg-roblox.mjs';
import {generateBuilding} from '../app/src/main/assets/js/pg-architecture.mjs';
const te=new TextDecoder();
const parseGLB=b=>{const d=new DataView(b.buffer,b.byteOffset,b.byteLength); assert.equal(d.getUint32(0,true),0x46546c67);assert.equal(d.getUint32(4,true),2);assert.equal(d.getUint32(8,true),b.length);const len=d.getUint32(12,true);assert.equal(d.getUint32(16,true),0x4e4f534a);return JSON.parse(te.decode(b.slice(20,20+len)));};
function unzip(b){const d=new DataView(b.buffer,b.byteOffset,b.byteLength),out={};let i=0;while(d.getUint32(i,true)===0x04034b50){const size=d.getUint32(i+18,true),nn=d.getUint16(i+26,true),en=d.getUint16(i+28,true),name=te.decode(b.slice(i+30,i+30+nn));i+=30+nn+en;out[name]=b.slice(i,i+size);i+=size;}assert.equal(d.getUint32(i,true),0x02014b50);return out;}
test('baked geometry package is deterministic with valid GLB and material/metadata mapping',()=>{
 const g=generateBuilding({width:10,depth:8,floors:1},12),graph={version:1,seed:12,nodes:[],edges:[],output:['test','geometry']};
 const p=createProceduralRobloxPackage(g,{name:'Horror house',graph,maxTriangles:100});
 assert.deepEqual(p.bytes,createProceduralRobloxPackage(g,{name:'Horror house',graph,maxTriangles:100}).bytes);
 const gltf=parseGLB(p.glb);assert.equal(gltf.meshes.length,p.manifest.parts.length);assert(gltf.meshes.length>g.parts.length);assert(p.manifest.parts.every(p=>p.triangles<=100));assert.equal(p.manifest.geometryMetadata.kind,'building');
 assert(gltf.accessors.some(a=>a.type==='VEC2'));assert(gltf.accessors.some(a=>a.type==='VEC3'));assert.equal(p.manifest.parts.reduce((a,p)=>a+p.triangles,0),g.parts.reduce((a,p)=>a+p.indices.length/3,0));
 const z=unzip(p.bytes);assert.deepEqual(z['Procedural.glb'],p.glb);assert.deepEqual(JSON.parse(te.decode(z['Manifest.json'])),p.manifest);assert.deepEqual(JSON.parse(te.decode(z['Graph.json'])),graph);assert(!te.decode(z['PlaceImported.luau']).includes('rbxassetid'));assert(te.decode(z['PlaceImported.luau']).includes('Selection'));
});
test('export rejects bad indices, >2048 stud extent, metadata pollution and metadata budget',()=>{
 const part={positions:new Float32Array([0,0,0,0,0,1,1,0,1]),indices:new Uint32Array([0,1,2]),color:[.3,.2,.1]};
 assert.throws(()=>createProceduralRobloxPackage({parts:[{...part,indices:new Uint32Array([0,1,3])}]}),/index/i);
 assert.throws(()=>createProceduralRobloxPackage({parts:[part]},{studsPerUnit:3000}),/2048/);
 assert.throws(()=>createProceduralRobloxPackage({parts:[part],metadata:JSON.parse('{"__proto__":{}}')}),/metadata/i);
 assert.throws(()=>createProceduralRobloxPackage({parts:[part],metadata:{text:'x'.repeat(1<<20)}}),/metadata/i);
 const p=createProceduralRobloxPackage({parts:[part]},{studsPerUnit:2,includeHelper:false});
 assert.equal(p.manifest.parts[0].bounds.max[0],2);assert.equal(p.manifest.parts[0].openEdges,3);assert(!unzip(p.bytes)['PlaceImported.luau']);
});
