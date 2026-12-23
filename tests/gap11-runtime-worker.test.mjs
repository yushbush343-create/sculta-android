import test from 'node:test';
import assert from 'node:assert/strict';
import {createPgWorkerClient} from '../app/src/main/assets/js/pg-worker-client.mjs';

class MockWorker {
 static all=[];
 constructor(){this.sent=[];this.terminated=false;MockWorker.all.push(this);}
 postMessage(data){this.sent.push(data);}
 terminate(){this.terminated=true;}
 reply(data){this.onmessage?.({data});}
}
const graph={version:1,seed:17,nodes:[{id:'p',type:'box',params:{},x:0,y:0}],edges:[],output:['p','geometry']};

test('normal jobs reuse the same worker and expose cumulative cached stats',async()=>{
 MockWorker.all=[];
 const c=createPgWorkerClient({WorkerClass:MockWorker});
 const a=c.evaluate(graph),w=MockWorker.all[0],first=w.sent[0].id;
 w.reply({id:first,result:{parts:[]},stats:{hits:0,misses:1,entries:1,bytes:20}});await a;
 const b=c.evaluate(graph),second=w.sent[1].id;
 assert.notEqual(first,second);assert.equal(MockWorker.all.length,1);
 w.reply({id:second,result:{parts:[]},stats:{hits:1,misses:1,entries:1,bytes:20}});await b;
 assert.equal(c.stats.hits,1);assert.equal(w.terminated,false);c.dispose();assert.equal(w.terminated,true);
});
test('cancellation or supersession terminates stuck worker and discards stale responses',async()=>{
 MockWorker.all=[];
 const c=createPgWorkerClient({WorkerClass:MockWorker}),ctl=new AbortController();
 const a=c.evaluate(graph,{signal:ctl.signal});const w=MockWorker.all[0],id=w.sent[0].id;
 ctl.abort();await assert.rejects(a,/cancel/i);assert.ok(w.terminated);
 const b=c.evaluate(graph),fresh=MockWorker.all[1],next=fresh.sent[0].id;
 w.reply({id,result:'stale'});fresh.reply({id,result:'wrong generation'});fresh.reply({id:next,result:'fresh'});
 assert.equal(await b,'fresh');c.dispose();
});
test('worker error is recoverable and late progress cannot affect another job',async()=>{
 MockWorker.all=[];
 const c=createPgWorkerClient({WorkerClass:MockWorker}),progress=[];
 const a=c.evaluate(graph,{onProgress:p=>progress.push(p)});
 const w=MockWorker.all[0],id=w.sent[0].id;
 w.reply({id,progress:{fraction:.5}});w.reply({id,error:'Invalid graph'});
 await assert.rejects(a,/Invalid graph/);assert.equal(w.terminated,false);
 const b=c.evaluate(graph,{onProgress:p=>progress.push(p)}),next=w.sent[1].id;
 w.reply({id,progress:{fraction:.8}});w.reply({id:next,progress:{fraction:1}});w.reply({id:next,result:'ok'});
 assert.equal(await b,'ok');assert.deepEqual(progress,[{fraction:.5},{fraction:1}]);c.dispose();
});
test('actual worker thread transfers geometry without detaching persistent cached buffers',async()=>{
 const {Worker:Thread}=await import('node:worker_threads');
 // Emulate only the browser worker transport around the actual worker script.
 // Geometry kernels, DAG and transfer list execute unchanged in a real thread.
 class RealWorker{
  constructor(url){
   this.thread=new Thread(`
    const {parentPort,workerData}=require('node:worker_threads');
    global.self={postMessage:(d,t)=>parentPort.postMessage(d,t)};
    import(workerData).then(()=>parentPort.on('message',d=>self.onmessage({data:d})));
   `,{eval:true,workerData:String(url)});
   this.thread.on('message',data=>this.onmessage?.({data}));
   this.thread.on('error',error=>this.onerror?.(error));
  }
  postMessage(data){this.thread.postMessage(data);}
  terminate(){this.thread.terminate();}
 }
 const c=createPgWorkerClient({WorkerClass:RealWorker});
 try{
  const first=await c.evaluate(graph),expected=Array.from(first.parts[0].positions);
  assert.ok(expected.length>0);assert.equal(c.stats.misses,1);
  const measured=await c.evaluate(graph,{mode:'metrics'});
  assert.equal(measured.type,'geometry');assert.equal(measured.triangles,12);assert.equal(measured.parts,1);assert(!measured.positions);
  assert.equal(c.stats.hits,1);
  first.parts[0].positions[0]=12345;
  const second=await c.evaluate({...graph,nodes:[{...graph.nodes[0],x:100}]});
  assert.deepEqual(Array.from(second.parts[0].positions),expected);
  assert.equal(c.stats.hits,2);
  const scalar={...graph,nodes:[{id:'p',type:'positionField',params:{},x:0,y:0}],output:['p','field']};
  await assert.rejects(c.evaluate(scalar),/choose a geometry output/i);
  assert.deepEqual(await c.evaluate(scalar,{mode:'metrics'}),{type:'field',fieldType:'scalar'});
  const third=await c.evaluate(graph);assert.deepEqual(Array.from(third.parts[0].positions),expected);
  assert.equal(c.stats.hits,3);
  const foliage={version:1,seed:5,nodes:[
   {id:'land',type:'terrainHeightfield',params:{width:17,height:17,spacing:1,amplitude:0,seaLevel:-1},x:0,y:0},
   {id:'points',type:'scatter',params:{spacing:3,density:.7,species:['grass'],maxPoints:30},x:0,y:0},
   {id:'trees',type:'foliageInstances',params:{lod:2,variants:1},x:0,y:0}
  ],edges:[{from:['land','heightfield'],to:['points','heightfield']},{from:['points','points'],to:['trees','points']}],output:['trees','instances']};
  const compact=await c.evaluate(foliage,{quality:'preview'});
  assert.ok(compact.groups.length>0&&compact.placed>0);
  const baked=await c.evaluate(foliage,{quality:'final'});
  assert.ok(baked.parts.length>0);
  assert.equal(baked.parts.reduce((n,p)=>n+p.indices.length/3,0),compact.groups.reduce((n,{prototype,matrices})=>n+prototype.indices.length/3*matrices.length/16,0));

 }finally{c.dispose();}
});
