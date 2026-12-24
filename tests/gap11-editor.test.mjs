import test from 'node:test';
import assert from 'node:assert/strict';
import {createPgJobs} from '../app/src/main/assets/js/pg-host.mjs';
import {createPgHistory,wireGraph,deleteNodes,fitGraph,zoomAt} from '../app/src/main/assets/js/pg-editor.mjs';
const graph=()=>({version:1,seed:7,nodes:[{id:'a',type:'source',x:0,y:0,params:{}},{id:'b',type:'target',x:300,y:0,params:{}}],edges:[],output:['b','value']});
test('editor history clones snapshots and rejects invalid transactions',()=>{
 const h=createPgHistory(graph(),g=>{if(g.seed<0)throw Error('seed');return g;});
 const changed=h.get(); changed.seed=9; h.commit(changed);
 changed.seed=15; assert.equal(h.get().seed,9);
 assert.throws(()=>h.commit({...changed,seed:-1}),/seed/);
 assert.equal(h.get().seed,9); assert.equal(h.undo().seed,7);assert.equal(h.redo().seed,9);
 h.undo();h.commit({...graph(),seed:2});assert.equal(h.canRedo(),false);
});
test('connect only replaces destination wire and rejects self/cycles',()=>{
 const g=graph(); const r=wireGraph(g,['a','value'],['b','input']);
 assert.deepEqual(r.edges,[{from:['a','value'],to:['b','input']}]);
 assert.equal(g.edges.length,0);
 assert.throws(()=>wireGraph(r,['b','value'],['a','input']),/cycle/);
 assert.throws(()=>wireGraph(r,['b','value'],['b','input']),/cycle/);
 assert.equal(wireGraph(r,['a','value2'],['b','input']).edges[0].from[1],'value2');
});
test('deletion removes incident wires and refuses output removal without replacement',()=>{
 const g=wireGraph(graph(),['a','value'],['b','input']);
 assert.equal(deleteNodes(g,new Set(['a'])).edges.length,0);
 assert.throws(()=>deleteNodes(g,new Set(['b'])),/output/i);
});
test('viewport zoom is anchored and fit is finite',()=>{
 const v=zoomAt({x:10,y:20,zoom:1},2,100,50);
 assert.deepEqual(v,{zoom:2,x:-80,y:-10});
 const fit=fitGraph(graph().nodes,390,240);assert.ok(Number.isFinite(fit.zoom)&&fit.zoom>0);
});
test('new preview invalidates a pending evaluation even if evaluator ignores abort',async()=>{
 const jobs=[],out=[];
 const runner=createPgJobs({evaluate:(g,{signal})=>new Promise(resolve=>jobs.push({g,signal,resolve})),onPreview:v=>out.push(v)});
 const first=runner.preview(graph()); const second=runner.preview({...graph(),seed:8});
 assert.equal(jobs[0].signal.aborted,true);
 jobs[1].resolve('second'); assert.equal(await second,'second');
 jobs[0].resolve('first'); assert.equal(await first,null);assert.deepEqual(out,['second']);
});
test('cancelled bake never invokes bake callback',async()=>{
 let resolve;let baked=0;
 const runner=createPgJobs({evaluate:()=>new Promise(r=>{resolve=r;})});
 const pending=runner.bake(graph(),()=>{baked++;});runner.cancel();resolve('mesh');
 assert.equal(await pending,null);assert.equal(baked,0);
});
test('portable presets validate before mutation, preserve graph and reject duplicates',async()=>{
 const {createPgLibrary}=await import('../app/src/main/assets/js/pg-editor.mjs');
 const memory=new Map(),storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)};
 const validate=g=>{if(g.seed<0)throw Error('seed');return g;};
 const lib=createPgLibrary(storage,validate);
 const a=lib.save('Example',graph());assert.equal(a.graph.seed,7);
 assert.throws(()=>lib.save('EXAMPLE',graph()),/already/i);
 assert.throws(()=>lib.import(JSON.stringify({schema:'sculta.pg-preset',version:1,name:'Broken',graph:{...graph(),seed:-1}})),/seed/);
 assert.equal(lib.list().length,1);
 const json=lib.export('example');lib.remove('example');assert.equal(lib.list().length,0);
 lib.import(json);assert.deepEqual(lib.list()[0].graph,graph());
 assert.equal(createPgLibrary(storage,validate).list()[0].name,'Example');
});
test('quality budget reaches preview but final bake keeps final profile',async()=>{
 const qualities=[];
 const controller=createPgJobs({evaluate:(g,{quality})=>{qualities.push(quality);return {parts:[]};},getPreviewQuality:()=> 'draft'});
 await controller.preview(graph());await controller.bake(graph(),()=>{});
 assert.deepEqual(qualities,['draft','final']);
});
test('editor history evicts old snapshots under a bounded memory budget',()=>{
 const h=createPgHistory(graph(),g=>g,100,1200);
 for(let i=0;i<20;i++)h.commit({...graph(),seed:i+100,nodes:[{...graph().nodes[0],params:{note:'x'.repeat(200)}},graph().nodes[1]]});
 let undo=0;while(h.canUndo()){h.undo();undo++;}
 assert.ok(undo>0&&undo<5);
});
