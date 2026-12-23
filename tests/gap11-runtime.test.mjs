import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGraph,evaluateGraph,createEvaluator,seededRandom,sampleField} from '../app/src/main/assets/js/pg-runtime.mjs';
import {legacyToGraph,graphToLegacy,legacyRegistry} from '../app/src/main/assets/js/pg-legacy.mjs';
import {generate,defaults,validate} from '../app/src/main/assets/js/landscape-core.mjs';

const n=(id,type,params={},x=0,y=0)=>({id,type,params,x,y});
const e=(a,b,port='a',out='out')=>({from:[a,out],to:[b,port]});
const g=(nodes,edges=[],output=[nodes.at(-1).id,'out'],seed=17)=>({version:1,nodes,edges,output,seed});
const registry={
 value:{inputs:{},outputs:{out:'scalar'},run:({params})=>({out:params.value})},
 add:{inputs:{a:'scalar',b:{type:'scalar',default:1}},outputs:{out:'scalar'},run:({inputs})=>({out:inputs.a+inputs.b})},
 noise:{inputs:{},outputs:{out:'scalar'},run:({seed})=>({out:seededRandom(seed)()})},
 plane:{inputs:{},outputs:{out:'geometry'},run:()=>({out:{parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2])}]}})},
 field:{inputs:{},outputs:{out:'field'},run:()=>({out:{type:'scalar',sample:({position})=>position[0]+position[2]}})},
 fieldEval:{inputs:{a:'field'},outputs:{out:'scalar'},run:({inputs})=>({out:sampleField(inputs.a,{position:[2,0,3],index:1})})}
};

test('typed evaluator, canonical layout and explicit default values',()=>{
 const graph=g([n('v','value',{value:3}),n('a','add',{b:2})],[e('v','a')]);
 assert.equal(evaluateGraph(graph,registry),5);
 assert.deepEqual(normalizeGraph(graph,registry),graph);
 assert.equal(evaluateGraph({...graph,nodes:[n('v','value',{value:3}),n('a','add')]},registry),4);
});
test('reject malformed and disconnected cyclic graphs before running',()=>{
 const baseline=g([n('v','value',{value:3}),n('a','add')],[e('v','a')]);
 const cases=[
 {...baseline,version:99},
 {...baseline,seed:-1},
 {...baseline,nodes:[...baseline.nodes,n('v','value',{value:5})]},
 {...baseline,nodes:[...baseline.nodes,n('__proto__','value',{value:5})]},
 {...baseline,nodes:[...baseline.nodes,n('x','add'),n('y','add')],edges:[...baseline.edges,e('x','y'),e('y','x')]},
 {...baseline,edges:[...baseline.edges,e('v','a')]},
 {...baseline,edges:[e('missing','a')]},
 {...baseline,edges:[e('v','a','unknown')]},
 {...baseline,nodes:[n('v','plane'),n('a','add')]},
 {...baseline,nodes:[n('v','value',{value:3}),n('a','add',{b:'2'})]},
 {...baseline,nodes:[n('v','value',{value:Infinity}),n('a','add')]},
 {...baseline,edges:[]}
 ];
 for(const c of cases) assert.throws(()=>evaluateGraph(c,registry));
});
test('stable graph seed and per-node seeding unaffected by layout and unrelated node ordering',()=>{
 const graph=g([n('v','noise'),n('unrelated','noise')],[],['v','out']);
 assert.equal(evaluateGraph(graph,registry),evaluateGraph({...graph,nodes:[n('unrelated','noise'),n('v','noise',{},300,40)]},registry));
 assert.notEqual(evaluateGraph(graph,registry),evaluateGraph({...graph,seed:18},registry));
});
test('cache ignores layout and invalidates only dependency changes',()=>{
 const evaluator=createEvaluator(registry);
 let graph=g([n('v','value',{value:1}),n('w','value',{value:2}),n('a','add')],[e('v','a'),e('w','a','b')]);
 assert.equal(evaluator.evaluate(graph),3); assert.equal(evaluator.stats.misses,3);
 graph={...graph,nodes:graph.nodes.map(v=>({...v,x:19}))}; 
 assert.equal(evaluator.evaluate(graph),3); assert.equal(evaluator.stats.hits,3);
 graph={...graph,nodes:graph.nodes.map(v=>v.id==='v'?{...v,params:{value:5}}:v)};
 assert.equal(evaluator.evaluate(graph),7); assert.equal(evaluator.stats.hits,4);assert.equal(evaluator.stats.misses,5);
});
test('cache protects stored meshes from downstream and caller mutation',()=>{
 const graph=g([n('p','plane')]);
 const evaluator=createEvaluator(registry);
 const output=evaluator.evaluate(graph); output.parts[0].positions[0]=42;
 assert.equal(evaluator.evaluate(graph).parts[0].positions[0],0);
});
test('cancellation and failed eval do not publish work or reuse corrupted results',()=>{
 const cancel=new AbortController();
 const graph=g([n('v','value',{value:2}),n('w','value',{value:3}),n('a','add')],[e('v','a'),e('w','a','b')]);
 const evaluator=createEvaluator(registry);
 assert.throws(()=>evaluator.evaluate(graph,{signal:cancel.signal,onProgress:()=>cancel.abort()}),/abort/i);
 assert.equal(evaluator.stats.entries,0);
 assert.equal(evaluator.evaluate(graph),5);
});
test('field values stay runtime-only and evaluate per sample',()=>{
 const graph=g([n('f','field'),n('x','fieldEval')],[e('f','x')]);
 assert.equal(evaluateGraph(graph,registry),5);
});
test('geometry output validates indices and byte limits',()=>{
 const bad={...registry,plane:{...registry.plane,run:()=>({out:{parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,9])}]}})}};
 assert.throws(()=>evaluateGraph(g([n('p','plane')]),bad),/index/i);
 assert.throws(()=>evaluateGraph(g([n('p','plane')]),registry,{budget:{maxBytes:12}}),/budget/i);
});
test('legacy lossless recipe roundtrip and exact seeded parity',()=>{
 const variants=[defaults,{...defaults,seed:0,credit:'Retained source',detail:24,reference:Array.from({length:256},(_,i)=>i/255),brushes:[{x:.5,y:.5,radius:.2,height:1}],nodes:[{id:'twice',op:'scale',input:'a',value:2},{id:'a',op:'reference'}],output:'twice'}];
 for(const spec of variants){const graph=legacyToGraph(spec);assert.deepEqual(graphToLegacy(graph),validate(spec));assert.deepEqual(evaluateGraph(graph,legacyRegistry),generate(spec));}
});
test('async nodes and cancellation share the bounded transactional evaluator',async()=>{
 const asyncRegistry={...registry,slow:{inputs:{a:'scalar'},outputs:{out:'scalar'},run:async({inputs})=>({out:inputs.a*2})}};
 const graph=g([n('v','value',{value:3}),n('s','slow')],[e('v','s')]);
 const evaluator=createEvaluator(asyncRegistry);
 assert.throws(()=>evaluator.evaluate(graph),/async/i);
 assert.equal(await evaluator.evaluateAsync(graph),6);
 assert.equal(await evaluator.evaluateAsync(graph),6);
 assert.equal(evaluator.stats.hits,2);
 const ctl=new AbortController(), fresh=createEvaluator(asyncRegistry);
 await assert.rejects(fresh.evaluateAsync(graph,{signal:ctl.signal,onProgress:()=>ctl.abort()}),/abort/i);
 assert.equal(fresh.stats.entries,0);
});
test('allowIncomplete supports editing missing inputs but evaluator rejects them',()=>{
 const graph=g([n('a','add')]);
 assert.deepEqual(normalizeGraph(graph,registry,{allowIncomplete:true}),graph);
 assert.throws(()=>evaluateGraph(graph,registry),/Required input/);
});
test('legacy graph can convert exact old output to standardized terrain or bake geometry',()=>{
 const graph=legacyToGraph({...defaults,trees:4});
 const old=evaluateGraph(graph,legacyRegistry);
 for(const type of ['legacyHeightfield','legacyGeometry']){
  const migrated={...graph,nodes:[...graph.nodes,n('convert',type)],edges:[e('landscape','convert','terrain')],output:['convert','out']};
  assert.deepEqual(graphToLegacy(migrated),old.spec);
  const value=evaluateGraph(migrated,legacyRegistry);
  if(type==='legacyHeightfield'){
   assert.deepEqual(value.origin,[-6,-6]); assert.equal(value.spacing,12/(old.width-1));
   assert.deepEqual(value.heights,Float32Array.from(old.heights));
  }else{
   assert.equal(value.parts[0].indices.length,(old.width-1)**2*6);
   assert.equal(value.parts[0].positions[1],Math.fround(old.heights[0]));
   assert.equal(value.parts.slice(1).reduce((a,p)=>a+p.indices.length/3,0),old.points.length*12);
  }
 }
});
test('typed per-vertex colors must align and contain normalized finite values',()=>{
 const bad={...registry,plane:{...registry.plane,run:()=>({out:{parts:[{positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2]),colors:new Float32Array([3,0,0])}]}})}};
 assert.throws(()=>evaluateGraph(g([n('p','plane')]),bad),/color/i);
});
test('empty and output-null draft graphs are serializable, not executable',()=>{
 const empty={version:1,seed:17,nodes:[],edges:[],output:null};
 assert.deepEqual(normalizeGraph(empty,registry,{allowIncomplete:true}),empty);
 assert.throws(()=>evaluateGraph(empty,registry),/output/i);
 const partial={...empty,nodes:[n('a','add')]};
 assert.deepEqual(normalizeGraph(partial,registry,{allowIncomplete:true}),partial);
});
test('reusable subgraph collapses a connected selection and permits distinct call inputs',async()=>{
 const {collapseToSubgraph,registryForGraph,evaluateGraphAsync}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const source=g([n('v','value',{value:2}),n('a','add',{b:3}),n('b','add',{b:4}),n('c','add',{b:5})],[e('v','a'),e('a','b'),e('b','c')]);
 const collapsed=collapseToSubgraph(source,['a','b'],'chain',registry);
 assert.equal(evaluateGraph(collapsed,registry),14);
 assert.equal(await evaluateGraphAsync(collapsed,registry),14);
 const call=collapsed.nodes.find(n=>n.type==='module.chain');assert.ok(call);
 const def=registryForGraph(collapsed,registry)['module.chain'];assert.equal(Object.keys(def.inputs).length,1);assert.deepEqual(def.outputs,{out:'scalar'});
 assert.deepEqual(normalizeGraph(JSON.stringify(collapsed),registry),collapsed);
 const more={...collapsed,nodes:[...collapsed.nodes,n('v2','value',{value:12}),n('other','module.chain'),n('total','add')],edges:[...collapsed.edges,e('v2','other',Object.keys(def.inputs)[0]),e('c','total'),e('other','total','b')],output:['total','out']};
 assert.equal(evaluateGraph(more,registry),33);
});
test('recursive, invalid and over-ambiguous reusable modules reject before execution',async()=>{
 const {collapseToSubgraph}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const source=g([n('a','value',{value:2}),n('b','value',{value:3}),n('c','add'),n('d','add')],[e('a','c'),e('b','c','b'),e('a','d'),e('b','d','b')]);
 assert.throws(()=>collapseToSubgraph(source,['a','b'],'multi',registry),/output/i);
 const body=g([n('self','module.loop')]);
 const graph={...g([n('call','module.loop')]),subgraphs:{loop:{graph:body,inputs:{},outputType:'scalar'}}};
 assert.throws(()=>normalizeGraph(graph,registry),/recurs/i);
 const bad={...graph,subgraphs:{loop:{graph:g([n('v','value',{value:1})]),inputs:{bad:{nodeId:'missing',port:'x',type:'scalar'}},outputType:'scalar'}}};
 assert.throws(()=>normalizeGraph(bad,registry),/socket|node/i);
});
test('exposed parameters are versioned JSON, validated and used when changed',async()=>{
 const {exposeParameter,setExposedParameter}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const graph=g([n('v','value',{value:2}),n('a','add',{b:3})],[e('v','a')]);
 const exposed=exposeParameter(graph,{name:'width',nodeId:'a',param:'b',type:'scalar'},registry);
 assert.equal(evaluateGraph(exposed,registry),5);
 assert.equal(evaluateGraph(setExposedParameter(exposed,'width',8,registry),registry),10);
 assert.throws(()=>setExposedParameter(exposed,'width','oops',registry),/scalar/i);
 assert.deepEqual(normalizeGraph(JSON.stringify(exposed),registry),exposed);
});
test('reject malformed curves, points, and instance collections at typed boundaries',()=>{
 for(const [type,value] of [['curve',[[0,0,0],[0,Infinity,0]]],['points',new Float32Array([1,2])],['points',[{x:0,y:NaN,z:1}]],['instances',{source:{parts:[]},points:new Float32Array([1,2])}]]){
  const r={bad:{inputs:{},outputs:{out:type},run:()=>({out:value})}};
  assert.throws(()=>evaluateGraph(g([n('bad','bad')]),r),/invalid/i);
 }
});
test('exposed defaults initialize previously disconnected required scalar sockets',async()=>{
 const {exposeParameter,setExposedParameter}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const graph=g([n('a','add')]);
 const exposed=exposeParameter(graph,{name:'x',nodeId:'a',param:'a',type:'scalar',default:7},registry);
 assert.equal(evaluateGraph(exposed,registry),8);
 assert.equal(evaluateGraph(setExposedParameter(exposed,'x',9,registry),registry),10);
});
test('nested module output budgets apply cumulatively across the full graph',async()=>{
 const {collapseToSubgraph}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const source=g([n('v','value',{value:1}),n('a','add'),n('b','add'),n('c','add')],[e('v','a'),e('a','b'),e('b','c')]);
 const module=collapseToSubgraph(source,['a','b'],'chain',registry);
 // Four ordinary outputs fit in 250 bytes; each currently costs 46 bytes.
 assert.equal(evaluateGraph(source,registry,{budget:{maxBytes:250}}),4);
 // The same graph plus module/virtual input accounting must be bounded too.
 assert.throws(()=>evaluateGraph(module,registry,{budget:{maxBytes:250}}),/budget/i);
});
test('preview quality is an explicit, stricter budget, without changing output geometry',()=>{
 const r={...registry,quality:{inputs:{},outputs:{out:'scalar'},run:({budget,quality})=>({out:quality==='preview'?budget.maxTriangles:budget.maxTriangles+1})}};
 assert.equal(evaluateGraph(g([n('q','quality')]),r,{quality:'preview'}),150000);
 assert.equal(evaluateGraph(g([n('q','quality')]),r,{quality:'final'}),1000001);
 assert.throws(()=>evaluateGraph(g([n('q','quality')]),r,{quality:'magic'}),/quality/i);
 assert.throws(()=>evaluateGraph(g([n('q','quality')]),r,{quality:'preview',budget:{maxTriangles:150001}}),/budget/i);
 const graph=g([n('p','plane')]);
 assert.deepEqual(evaluateGraph(graph,registry,{quality:'preview'}),evaluateGraph(graph,registry,{quality:'final'}));
});
test('malformed degenerate and duplicate indexed faces reject at the runtime geometry boundary',()=>{
 for(const [positions,indices] of [[[0,0,0,1,0,0,0,1,0],[0,0,2]],[[0,0,0,1,0,0,2,0,0],[0,1,2]],[[0,0,0,1,0,0,0,1,0],[0,1,2,2,0,1]]]){
 const r={bad:{inputs:{},outputs:{out:'geometry'},run:()=>({out:{parts:[{positions:Float32Array.from(positions),indices:Uint32Array.from(indices)}]}})}};
 assert.throws(()=>evaluateGraph(g([n('bad','bad')]),r),/degenerate|duplicate/i);
 }
});
test('cache clear during an asynchronous request does not republish stale cache state',async()=>{
 let release;const asyncRegistry={...registry,slow:{inputs:{},outputs:{out:'scalar'},run:()=>new Promise(r=>{release=r;})}};
 const evaluator=createEvaluator(asyncRegistry),pending=evaluator.evaluateAsync(g([n('v','slow')]));
 evaluator.clear();release({out:1});assert.equal(await pending,1);
 assert.equal(evaluator.stats.entries,0);
});
test('foliage instance packets validate prototype topology, matrices, and realized draw budgets',()=>{
 const prototype={positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2]),uv:new Float32Array([0,0,1,0,0,1]),material:'leaf',color:[0,1,0]};
 const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
 const packet={groups:[{key:'tree:leaf',prototype,matrices:Float32Array.from([...matrix,...matrix])}],placed:2,season:'summer',lod:1,variants:1};
 const r=v=>({node:{inputs:{},outputs:{out:'instances'},run:()=>({out:v})}});
 const graph=g([n('node','node')]);
 assert.deepEqual(evaluateGraph(graph,r(packet)),packet);
 assert.throws(()=>evaluateGraph(graph,r(packet),{budget:{maxTriangles:1}}),/budget/i);
 assert.throws(()=>evaluateGraph(graph,r({...packet,groups:[{...packet.groups[0],matrices:Float32Array.from(matrix.map((x,i)=>i===15?0:x))}]})),/matrix/i);
 assert.throws(()=>evaluateGraph(graph,r({...packet,groups:[{...packet.groups[0],prototype:{...prototype,indices:new Uint32Array([0,0,2])}}]})),/degenerate/i);
});
test('malformed hidden prototype recipe, deeply nested runtime output and oversized direct-object graph reject cleanly',()=>{
 const prototype={positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2]),uv:new Float32Array([0,0,1,0,0,1])};
 const packet={groups:[{key:'x',prototype,recipe:{species:'not-a-tree',seed:0,branches:6,depth:2,season:'summer'},matrices:new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}],placed:1,season:'summer',lod:1,variants:1};
 const r={bad:{inputs:{},outputs:{out:'instances'},run:()=>({out:packet})}};
 assert.throws(()=>evaluateGraph(g([n('bad','bad')]),r),/recipe/i);
 let deep={};for(let i=0;i<10000;i++)deep={deep};
 const data={bad:{inputs:{},outputs:{out:'collection'},run:()=>({out:deep})}};
 assert.throws(()=>evaluateGraph(g([n('bad','bad')]),data),/nest/i);
 const graph=g([n('v','value',{value:1,oversize:'a'.repeat((1<<20)+1)})]);
 assert.throws(()=>normalizeGraph(graph,registry),/budget/i);
});
test('equivalent seed to scalar boundary groups without changing authored numeric results',async()=>{
 const {collapseToSubgraph}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const r={...registry,seedValue:{inputs:{},outputs:{out:'seed'},run:()=>({out:5})}};
 const graph=g([n('s','seedValue'),n('a','add'),n('x','add')],[e('s','a'),e('a','x')]);
 assert.equal(evaluateGraph(collapseToSubgraph(graph,['a'],'seeded',r),r),evaluateGraph(graph,r));
});
test('exposed declared default remains effective after JSON inspector removes the current value',async()=>{
 const {exposeParameter}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const graph=g([n('a','add')]);
 const exposed=exposeParameter(graph,{name:'x',nodeId:'a',param:'a',type:'scalar',default:7},registry);
 exposed.nodes[0].params={};
 assert.equal(evaluateGraph(exposed,registry),8);
 const normalized=normalizeGraph(exposed,registry);
 assert.equal(normalized.nodes[0].params.a,7);
});
test('direct graph object validates aggregate nested parameter size and cyclic records safely',()=>{
 const many=Array(40).fill('x'.repeat(32000));
 assert.throws(()=>normalizeGraph(g([n('v','value',{value:1,many})]),registry),/budget/i);
 const cyclic={};cyclic.self=cyclic;
 assert.throws(()=>normalizeGraph(g([n('v','value',{value:1,cyclic})]),registry),/cyclic/i);
});
test('duplicate exposed value mappings cannot be redirected to unknown ignored parameters',async()=>{
 const {exposeParameter}=await import('../app/src/main/assets/js/pg-runtime.mjs');
 const graph=g([n('v','value',{value:2}),n('a','add')],[e('v','a')]);
 assert.throws(()=>exposeParameter(graph,{name:'ignored',nodeId:'a',param:'unused',type:'scalar',default:4},registry),/parameter/i);
});
