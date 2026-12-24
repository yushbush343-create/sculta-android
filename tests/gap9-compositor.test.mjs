import test from 'node:test';import assert from 'node:assert/strict';
import {validateCompositorGraph,evaluateCompositor,displayPass,defaultCompositorGraph,createCompositorHistory} from '../app/src/main/assets/js/render-compositor.mjs';
const graph=(nodes,output)=>({version:1,nodes,output});
const source=(id,pass='beauty')=>({id,type:'pass',params:{pass}});
const grade=(id,input,exposure)=>({id,type:'grade',inputs:{image:input},params:{exposure}});
const sample={width:2,height:1,passes:{beauty:Float32Array.of(2,1,.5,.5,0,0,0,0),depth:Float32Array.of(1,3),normal:Float32Array.of(0,0,1,0,1,0),objectId:Uint32Array.of(1,2)}};
test('typed DAG validates cycles links parameter limits and unavailable pass',()=>{
 assert.throws(()=>validateCompositorGraph(graph([grade('a','b',0),grade('b','a',0)],'a')),/cycle/i);
 assert.throws(()=>validateCompositorGraph(graph([source('d','depth'),grade('a','d',0)],'a')),/type/i);
 assert.throws(()=>validateCompositorGraph(graph([source('a'),grade('g','a',Infinity)],'g')),/parameter/i);
 assert.throws(()=>evaluateCompositor(graph([source('a','emission')],'a'),sample),/unavailable/i);
 assert.throws(()=>validateCompositorGraph(graph([source('a'),source('a')],'a')),/duplicate/i);
});
test('HDR grade preserves straight alpha and source immutability',()=>{
 const r=evaluateCompositor(graph([source('a'),grade('g','a',1)],'g'),sample);
 assert.deepEqual([...r],[4,2,1,.5,0,0,0,0]);assert.equal(sample.passes.beauty[0],2);
});
test('over compositing and mask use straight-alpha',()=>{
 const passes={beauty:Float32Array.of(1,0,0,.5),albedo:Float32Array.of(0,0,1,.5),depth:Float32Array.of(.5)};
 const g=graph([source('a'),source('b','albedo'),source('m','depth'),{id:'mix',type:'over',inputs:{foreground:'a',background:'b'}},{id:'mask',type:'mask',inputs:{image:'mix',mask:'m'}}],'mask');
 const r=evaluateCompositor(g,{width:1,height:1,passes});
 assert.ok(Math.abs(r[0]-2/3)<1e-6);assert.ok(Math.abs(r[2]-1/3)<1e-6);assert.equal(r[3],.375);
});
test('blur/transform avoid transparent-color fringe and denoise respects feature edges',()=>{
 const p={width:3,height:1,passes:{beauty:Float32Array.of(1,0,0,1,0,4,0,0,0,0,1,1),depth:Float32Array.of(1,1,20),normal:Float32Array.of(0,0,1,0,0,1,1,0,0)}};
 for(const [type,params] of [['blur',{radius:1}],['transform',{x:.5,y:0,scale:1}]]){
  const r=evaluateCompositor(graph([source('a'),{id:'out',type,inputs:{image:'a'},params}],'out'),p);
  assert.equal(r[5],0);
 }
 const r=evaluateCompositor(graph([source('a'),source('d','depth'),source('n','normal'),{id:'out',type:'denoise',inputs:{image:'a',depth:'d',normal:'n'},params:{radius:2}}],'out'),p);
 assert.ok(r[0]>.99);assert.ok(r[2]<.01);assert.ok(r[10]>.99);
});
test('AOV display, history, cancellation and budget',()=>{
 assert.equal(displayPass(sample,'depth').length,8);assert.equal(displayPass(sample,'normal').length,8);assert.equal(displayPass(sample,'objectId').length,8);
 const g=defaultCompositorGraph();const history=createCompositorHistory(g);history.set(graph([source('a'),grade('g','a',1)],'g'));assert.equal(history.undo().output,g.output);assert.equal(history.redo().output,'g');
 assert.throws(()=>evaluateCompositor(g,sample,{signal:AbortSignal.abort()}),/abort/i);
 assert.throws(()=>evaluateCompositor(graph([source('a'),grade('g','a',1)],'g'),sample,{maxBytes:16}),/budget/i);
});
test('render job schema rejects invalid frame range and recovers interrupted jobs honestly',async()=>{
 const {validateRenderProductionSettings,restoreRenderQueue}=await import('../app/src/main/assets/js/render-production-ui.mjs');
 const settings=validateRenderProductionSettings({frameStart:10,frameEnd:20,fpsNumerator:30000,fpsDenominator:1001,graph:defaultCompositorGraph()});
 assert.equal(settings.fpsNumerator/settings.fpsDenominator,30000/1001);
 assert.throws(()=>validateRenderProductionSettings({frameStart:3,frameEnd:2}),/invalid/i);
 assert.throws(()=>validateRenderProductionSettings({apertureBlades:2}),/invalid/i);assert.throws(()=>validateRenderProductionSettings({subframes:2}),/invalid/i);assert.throws(()=>validateRenderProductionSettings({shutterOpen:.5,shutterClose:.1}),/invalid/i);assert.throws(()=>validateRenderProductionSettings({samples:4,adaptive:{minSamples:5,relativeError:.05}}),/invalid/i);
 const q=restoreRenderQueue([{id:1,mode:'animation',settings,status:'rendering'}]);assert.equal(q[0].status,'queued');assert.equal(q[0].mode,'animation');assert.deepEqual(q[0].settings.graph,settings.graph);
 assert.throws(()=>restoreRenderQueue([q[0],q[0]]),/invalid/i);
});
