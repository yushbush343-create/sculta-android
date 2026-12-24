import test from 'node:test';
import assert from 'node:assert/strict';
import {PG_MCP_TOOL_NAMES,PG_MCP_TOOLS,runPgMcpTool} from '../app/src/main/assets/js/pg-mcp.mjs';
import {registry} from '../app/src/main/assets/js/pg-registry.mjs';
import {presets} from '../app/src/main/assets/js/pg-presets.mjs';
const box={version:1,seed:17,nodes:[{id:'b',type:'box',x:0,y:0,params:{width:2,height:4,depth:6}}],edges:[],output:['b','geometry']};
const run=(suffix,args={},options={})=>runPgMcpTool('sculta_procedural_'+suffix,args,{getGraph:()=>box,...options});

test('read-only procedural catalog definitions and bounded pagination match handler names',async()=>{
 assert.equal(PG_MCP_TOOL_NAMES.length,5);
 assert.deepEqual(PG_MCP_TOOLS.map(t=>t.name),PG_MCP_TOOL_NAMES);
 assert(PG_MCP_TOOLS.every(t=>t.inputSchema.additionalProperties===false));
 const nodes=await run('list_nodes',{offset:1,limit:3});
 assert.equal(nodes.total,Object.keys(registry).length);assert.equal(nodes.items.length,3);
 assert(nodes.items.every(n=>typeof n.type==='string'&&n.outputs));
 const library=await run('list_presets',{limit:4});
 assert.equal(library.total,presets.length);assert.equal(library.items.length,4);
 assert(!library.items.some(n=>n.graph));
 await assert.rejects(run('list_nodes',{limit:500}),/limit/i);
 await assert.rejects(run('list_nodes',{unexpected:true}),/argument/i);
});
test('get current graph by value; malformed supplied graph validation reports diagnostics',async()=>{
 const result=await run('get_graph');
 assert.deepEqual(result.graph,box);
 result.graph.nodes[0].params.width=100;
 assert.equal(box.nodes[0].params.width,2);
 const invalid=await run('validate',{graph:JSON.stringify({...box,output:['missing','out']})});
 assert.equal(invalid.valid,false);assert.ok(invalid.diagnostics.length>0);
 const valid=await run('validate',{graph:JSON.stringify(box)});
 assert.equal(valid.valid,true);assert.equal(valid.nodes,1);
 await assert.rejects(run('validate',{graph:'{}',preset:presets[0].name}),/one/i);
});
test('metrics evaluate actual geometry but return counts and finite bounds only',async()=>{
 const result=await run('metrics',{quality:'draft'});
 assert.equal(result.type,'geometry');assert.equal(result.triangles,12);
 assert.deepEqual(result.bounds,{min:[-1,-2,-3],max:[1,2,3]});
 assert(Number.isInteger(result.parts));assert(!Object.hasOwn(result,'positions'));
 assert.equal(result.quality,'draft');
 const other=await run('metrics',{preset:'Painted block'});
 assert(other.triangles>0);
 assert.equal(box.nodes[0].params.width,2);
 await assert.rejects(run('metrics',{quality:'invalid'}),/quality/i);
});
test('metrics summarize compact instances and forbid field closures or arbitrary mutation',async()=>{
 const p=presets.find(p=>p.name==='Instanced woodland preview');
 assert(p);
 const result=await run('metrics',{preset:p.name,quality:'high'});
 assert.equal(result.type,'instances');assert(result.drawTriangles>0);assert(result.instances>0);
 assert(Number.isInteger(result.groups));
 const field={...box,nodes:[{id:'f',type:'positionField',params:{},x:0,y:0}],output:['f','field']};
 const value=await run('metrics',{graph:JSON.stringify(field)});
 assert.deepEqual({type:value.type,fieldType:value.fieldType},{type:'field',fieldType:'scalar'});
 await assert.rejects(run('set_graph',{}),/unsupported/i);
});
test('app and relay tool catalogs match procedural contract; existing access guard remains read-only',async()=>{
 const {SCULTA_TOOLS:app}=await import('../app/src/main/assets/js/mcp-tools.mjs');
 const {SCULTA_TOOLS:relay}=await import('../mcp-relay/lib/tools.mjs');
 const {createAccess}=await import('../app/src/main/assets/js/mcp-access.mjs');
 for(const t of PG_MCP_TOOLS){
  const a=app.find(x=>x.name===t.name),r=relay.find(x=>x.name===t.name);
  assert(a?.annotations.readOnlyHint&&r?.annotations.readOnlyHint);
  assert.deepEqual(a.inputSchema,t.inputSchema);assert.deepEqual(r.inputSchema,t.inputSchema);
 }
 let mode='read',reviews=0,mutations=0;
 const access=createAccess({mode:()=>mode,target:()=>'',review:()=>{reviews++;return false;},snapshot:()=>{mutations++;},restore:()=>{mutations++;},changed:()=>{},run:(name,args,granted)=>{granted();return runPgMcpTool(name,args,{getGraph:()=>box});}});
 assert.equal((await access.call('sculta_procedural_metrics',{quality:'draft'})).triangles,12);
 assert.equal(reviews,0);assert.equal(mutations,0);
 mode='off';await assert.rejects(access.call('sculta_procedural_get_graph',{}),/disabled/i);
 await assert.rejects(access.call('sculta_procedural_metrics',{quality:'draft',other:true}),/invalid/i);
});
