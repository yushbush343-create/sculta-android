import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTerrainNode,expandTerrainNode} from '../app/src/main/assets/js/gap19-terrain.mjs';
import {defaults,generate} from '../app/src/main/assets/js/landscape-core.mjs';
import {sealAddon,createAddonRegistry} from '../app/src/main/assets/js/gap19-sdk.mjs';
const macro={type:'terrain-group',title:'Layered dunes',input:'height',members:[{id:'ripple',op:'noise',value:8},{id:'soft',op:'scale',input:'ripple',value:.35},{id:'join',op:'add',input:'height',other:'soft'}],output:'join'};

test('terrain addon is one scalar-input/output macro expanded into actual existing height graph with collision-free IDs',()=>{
 const validated=validateTerrainNode(macro);const scene={...defaults,trees:0};const original=generate(scene);let expanded=expandTerrainNode(scene,validated);const first=generate(expanded);assert.equal(first.heights.length,original.heights.length);assert.ok(first.heights.some((h,i)=>h!==original.heights[i]));assert.equal(expanded.nodes.length,scene.nodes.length+3);assert.equal(new Set(expanded.nodes.map(n=>n.id)).size,expanded.nodes.length);
 expanded=expandTerrainNode(expanded,macro);assert.equal(expanded.nodes.length,scene.nodes.length+6);assert.ok(generate(expanded).heights.every(Number.isFinite));assert.deepEqual(defaults.nodes,scene.nodes);
});
test('terrain addon validation refuses wrong types, cycles, dead members, missing port, unknown operators and graph overflow',()=>{
 for(const bad of [{...macro,members:[{id:'a',op:'add',input:'a',other:'height'}],output:'a'},{...macro,members:[{id:'a',op:'noise',value:4}],output:'a'},{...macro,members:[...macro.members,{id:'dead',op:'hill',value:3}]},{...macro,members:[{id:'a',op:'eval',value:3}],output:'a'},{...macro,members:[{id:'a',op:'scale',input:'height',value:1,url:'https://example.invalid'}],output:'a'}])assert.throws(()=>validateTerrainNode(bad));
 assert.throws(()=>expandTerrainNode({...defaults,nodes:Array.from({length:23},(_,i)=>({id:'n'+i,op:'hill',value:1})),output:'n0'},macro),/24|quota/i);
});
test('terrain addon contribution requires own grant, can be revoked and does not alter material node format',async()=>{
 const manifest={schema:1,sdk:1,id:'test.geometry',version:'1.0.0',name:'Terrain',permissions:{'nodes.geometry':'Insert terrain height macro'},dependencies:{},operators:[],nodes:[{id:'hills',label:'Layered dunes',graph:macro}]};
 const r=createAddonRegistry(),p=await r.prepare(await sealAddon(manifest));r.install(p,{confirmDigest:p.sha256,grant:['nodes.geometry']});assert.equal(r.terrainNode(manifest.id,'hills').type,'terrain-group');assert.equal(r.list()[0].nodes[0].domain,'geometry');assert.throws(()=>r.materialNode(manifest.id,'hills'));
 r.revoke(manifest.id,'nodes.geometry');assert.throws(()=>r.terrainNode(manifest.id,'hills'),/permission/i);
 await assert.rejects(sealAddon({...manifest,permissions:{'nodes.material':'Wrong'}}),/permission/i);
});
