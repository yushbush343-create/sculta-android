import test from 'node:test';
import assert from 'node:assert/strict';
import { SculptTopologyWorker } from '../app/src/main/assets/js/sculpt-topology-client.mjs';
import { runTopologyJob, checkTopologyWorkerInputs, validateTopologyWorkerResult } from '../app/src/main/assets/js/sculpt-topology-worker.mjs';

function square(){return {positions:Float32Array.from([0,0,0,1,0,0,1,1,0,0,1,0]),indices:Uint32Array.from([0,1,2,0,2,3]),mask:Float32Array.from([0,0,0,0])};}
const options={center:[.5,.5,0],radius:2,targetLength:.4,maxOperations:2};
class TestWorker extends EventTarget {
 postMessage(packet,transfer){this.packet=structuredClone(packet,{transfer});}
 answer(data){this.dispatchEvent(new MessageEvent('message',{data}));}
 terminate(){this.ended=true;}
}
test('worker runs the same adaptive pass and rejects oversized requests before topology validation',()=>{
 const mesh=square(),r=runTopologyJob({mesh,options});
 assert.equal(r.operations,2);assert.equal(r.connectivityBuilds,1);
 assert.equal(r.mesh.positions.length,18);assert.equal(mesh.positions.length,12);
 assert.deepEqual(Array.from(r.render.normals),Array.from({length:18},(_,i)=>i%3===2?1:0));
 assert.deepEqual(r.render.min,[0,0,0]);assert.deepEqual(r.render.max,[1,1,0]);
 assert.equal(r.render.radius,Math.SQRT1_2);
 const noop=runTopologyJob({mesh,options:{...options,maxOperations:0}});
 assert.equal(noop.render,undefined);
 assert.throws(()=>runTopologyJob({mesh:{...mesh,positions:new Float32Array(20001*3)},options}),/worker mesh limit/i);
 assert.throws(()=>runTopologyJob({mesh,options:{...options,maxOperations:9}}),/worker operation limit/i);
});
test('client transfers copies, refuses concurrent jobs and ignores mismatched messages',async()=>{
 const port=new TestWorker(), client=new SculptTopologyWorker(()=>port), mesh=square();
 const pending=client.run(mesh,options);
 await assert.rejects(client.run(mesh,options),/already running/i);
 assert.deepEqual(mesh,square());assert.deepEqual(port.packet.mesh,mesh);
 port.answer({id:1000,result:{operations:99}});
 port.answer({id:port.packet.id,result:runTopologyJob(port.packet)});
 assert.equal((await pending).operations,2);assert.equal(mesh.positions.length,12);
 client.dispose();assert.equal(port.ended,true);
});
test('cancel aborts promptly and late responses cannot finish a newer job',async()=>{
 const ports=[],client=new SculptTopologyWorker(()=>{const p=new TestWorker();ports.push(p);return p;});
 const first=client.run(square(),options);client.cancel();
 await assert.rejects(first,{name:'AbortError'});assert.equal(ports[0].ended,true);
 const next=client.run(square(),options);
 ports[0].answer({id:ports[1].packet.id,result:{operations:99}});
 ports[1].answer({id:ports[1].packet.id,error:'invalid topology'});
 await assert.rejects(next,/invalid topology/i);
 client.dispose();
});

test('worker reports when a tighter output capacity prevents a topology pass',()=>{
 const mesh=square();
 const out=runTopologyJob({mesh,options:{...options,maxVertices:4,maxTriangles:2}});
 assert.equal(out.operations,0);assert.equal(out.budgetLimited,true);assert.equal(out.mesh,mesh);
 assert.equal(out.render,undefined);
 assert.throws(()=>runTopologyJob({mesh,options:{...options,maxTriangles:40001}}),/worker capacity limit/i);
});

test('worker transfers independent RGB buffers and returns interpolated colors',async()=>{
 const mesh={...square(),colors:Float32Array.from([1,0,0,0,1,0,0,0,1,1,1,1])};
 const port=new TestWorker(),client=new SculptTopologyWorker(()=>port);
 const task=client.run(mesh,{center:[.5,.5,0],radius:.15,targetLength:.4,maxOperations:1});
 assert.notEqual(port.packet.mesh.colors,mesh.colors);
 assert.equal(mesh.colors.byteLength,48);
 port.answer({id:port.packet.id,result:runTopologyJob(port.packet)});
 const out=await task;
 assert.equal(out.operations,1);
 assert.deepEqual(Array.from(out.mesh.colors.slice(-3)),[.5,0,.5]);
 client.dispose();
});

test('worker transfers UVs privately and protects open or seam-like chart edges',async()=>{
 const mesh={...square(),uv:Float32Array.from([0,0,1,0,1,1,0,1])};
 const port=new TestWorker(),client=new SculptTopologyWorker(()=>port);
 const task=client.run(mesh,options);
 assert.notEqual(port.packet.mesh.uv,mesh.uv);assert.equal(mesh.uv.byteLength,32);
 port.answer({id:port.packet.id,result:runTopologyJob(port.packet)});
 const out=await task;assert.equal(out.operations,0);assert.deepEqual(out.mesh.uv,mesh.uv);
 client.dispose();
});

test('worker mirror jobs prepare symmetric output with shared caps and reject malformed mirror options',()=>{
 const mesh={
  positions:Float32Array.from([1,0,0,2,0,0,2,1,0,1,1,0,-1,0,0,-2,0,0,-2,1,0,-1,1,0]),
  indices:Uint32Array.from([0,1,2,0,2,3,4,6,5,4,7,6]),
 };
 const options={center:[1.5,.5,0],radius:.3,targetLength:.4,maxOperations:2,mirror:{axis:'x',offset:0}};
 const out=runTopologyJob({mesh,options});
 assert.equal(out.operations,2);assert.equal(out.mesh.positions.length,30);
 assert.deepEqual(Array.from(out.mesh.positions.slice(-6)),[1.5,.5,0,-1.5,.5,0]);
 assert.equal(out.render.normals.length,30);
 assert.equal(runTopologyJob({mesh,options:{...options,maxVertices:9}}).budgetLimited,true);
 assert.throws(()=>runTopologyJob({mesh,options:{...options,mirror:true}}),/mirror options/i);
 assert.throws(()=>runTopologyJob({mesh,options:{...options,mirror:{axes:[{axis:'x'},{axis:'y'},{axis:'z'},{axis:'x'}]}}}),/one to three distinct mirror axes/i);
});

test('worker preserves UV0, UV1, and UV2 buffers without neutering any source',async()=>{
 const mesh={...square(),uv:Float32Array.from([0,0,1,0,1,1,0,1]),uv1:Float32Array.from([1,0,0,0,0,1,1,1]),
  uv2:Float32Array.from([.25,.25,.75,.25,.75,.75,.25,.75])};
 const port=new TestWorker(),client=new SculptTopologyWorker(()=>port),pending=client.run(mesh,options);
 assert.notEqual(port.packet.mesh.uv1,mesh.uv1);assert.notEqual(port.packet.mesh.uv2,mesh.uv2);
 port.answer({id:port.packet.id,result:runTopologyJob(port.packet)});
 const out=await pending;assert.equal(out.operations,0);
 assert.deepEqual(out.mesh.uv,mesh.uv);assert.deepEqual(out.mesh.uv1,mesh.uv1);assert.deepEqual(out.mesh.uv2,mesh.uv2);
 assert.equal(mesh.uv1.byteLength,32);assert.equal(mesh.uv2.byteLength,32);client.dispose();
});

import * as protocol from '../app/src/main/assets/js/sculpt-topology-worker.mjs';
test('viewport result validation refuses bad indices, missing paint or UVs and invalid render data',()=>{
 const mesh={...square(),colors:new Float32Array(16).fill(.5)};
 const result=runTopologyJob({mesh,options});
 assert.doesNotThrow(()=>protocol.validateTopologyWorkerResult(result,mesh,options));
 const wrongIndices=result.mesh.indices.slice();wrongIndices[0]=9999;
 assert.throws(()=>protocol.validateTopologyWorkerResult({...result,mesh:{...result.mesh,indices:wrongIndices}},mesh,options),/invalid triangle index/i);
 const {colors,...missingPaint}=result.mesh;
 assert.throws(()=>protocol.validateTopologyWorkerResult({...result,mesh:missingPaint},mesh,options),/missing or invalid colors/i);
 assert.throws(()=>protocol.validateTopologyWorkerResult({...result,render:{...result.render,radius:NaN}},mesh,options),/invalid render data/i);
 assert.throws(()=>protocol.validateTopologyWorkerResult({...result,operations:3},mesh,options),/invalid operation count/i);
});
test('topology reply bounds must enclose the edited mesh before the viewport installs them',()=>{
 const mesh=square(),result=runTopologyJob({mesh,options});
 assert.ok(result.operations>0);
 const render=result.render;
 for(const bad of [
  {...render,min:[0,0,0],max:[0,0,0]},
  {...render,center:[100,0,0]},
  {...render,radius:render.radius*.5}
 ])assert.throws(()=>validateTopologyWorkerResult({...result,render:bad},mesh,options),/render bounds/i);
 assert.doesNotThrow(()=>validateTopologyWorkerResult(result,mesh,options));
});
test('viewport result validation refuses partial mirror groups',()=>{
 const mesh=square(),result=runTopologyJob({mesh,options});
 assert.throws(()=>protocol.validateTopologyWorkerResult({...result,operations:1},mesh,{...options,mirror:{axis:'x'}}),/invalid operation count/i);
});

test('worker accepts smaller symmetry orbits only with consistent operation totals',()=>{
 const mesh={
  positions:Float32Array.of(0,0,0,0,1,0,-1,.5,0,1,.5,0),
  indices:Uint32Array.of(0,1,2,1,0,3)
 };
 const settings={center:[0,.5,0],radius:.15,targetLength:.3,maxOperations:1,mirror:{axis:'x'}};
 const result=runTopologyJob({mesh,options:settings});
 assert.deepEqual(result.groupSizes,[1]);
 assert.doesNotThrow(()=>protocol.validateTopologyWorkerResult(result,mesh,settings));
 for(const groupSizes of [[2],[1,1],[],[.5,.5]])
  assert.throws(()=>protocol.validateTopologyWorkerResult({...result,groupSizes},mesh,settings),/invalid mirror group sizes/i);
});

test('worker refines more than one sampled dab without editing a gap between dabs',()=>{
 const mesh={
  positions:Float32Array.from([0,0,0,2,0,0,1,1,0,5,0,0,7,0,0,6,1,0,10,0,0,12,0,0,11,1,0]),
  indices:Uint32Array.from([0,1,2,3,4,5,6,7,8]),
 };
 const opt={center:[11,0,0],centers:[[1,0,0],[11,0,0]],radius:.15,targetLength:.9,maxOperations:2};
 const output=runTopologyJob({mesh,options:opt});
 assert.equal(output.operations,2);
 assert.deepEqual(Array.from(output.mesh.positions.slice(-6)),[1,0,0,11,0,0]);
 assert.ok(output.mesh.indices.join(',').includes('3,4,5'),'untouched gap face must stay intact');
 assert.equal(output.connectivityBuilds,1);
 assert.equal(runTopologyJob({mesh,options:{...opt,centers:undefined}}).operations,1);
 assert.deepEqual(runTopologyJob({mesh,options:opt}),output);
});

test('worker refuses invalid or more than eight sampled dabs before capturing a mesh',()=>{
 const mesh=square();
 for(const centers of [[],new Array(1),Array.from({length:9},()=>[0,0,0]),[[0,0,Infinity]],[[0,0]]])
  assert.throws(()=>checkTopologyWorkerInputs(mesh,{...options,centers}),/brush sample centers/i);
 assert.deepEqual(mesh,square());
});

test('multiple sampled dabs retain atomic mirrored edge groups and the shared cap',()=>{
 const positions=[],indices=[];
 for(const x of [1,5])for(const sign of [1,-1]){
  const i=positions.length/3;
  positions.push(sign*x,0,0,sign*(x+2),0,0,sign*(x+1),1,0);
  indices.push(...(sign===1?[i,i+1,i+2]:[i,i+2,i+1]));
 }
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
 const options={center:[6,0,0],centers:[[2,0,0],[6,0,0]],radius:.15,targetLength:.9,
  maxOperations:4,mirror:{axis:'x',offset:0}};
 const refined=runTopologyJob({mesh,options});
 assert.equal(refined.operations,4);
 assert.deepEqual(Array.from(refined.mesh.positions.slice(-12)),[2,0,0,-2,0,0,6,0,0,-6,0,0]);
 const capped=runTopologyJob({mesh,options:{...options,maxOperations:3}});
 assert.equal(capped.operations,2);
 assert.ok(capped.budgetLimited);
});

test('dab distance prefilter skips out-of-box edges and preserves exact sphere boundaries',()=>{
 const mesh={
  positions:Float32Array.from([.25,0,0,2.25,0,0,1.25,1,0,10.2,.2,0,12.2,.2,0,11.2,1.2,0]),
  indices:Uint32Array.from([0,1,2,3,4,5]),
 };
 const options={center:[11,0,0],centers:[[1,0,0],[11,0,0]],radius:.25,targetLength:.9,maxOperations:1};
 const out=runTopologyJob({mesh,options});
 assert.equal(out.operations,1);
 assert.deepEqual(Array.from(out.mesh.positions.slice(-3)),[1.25,0,0]);
 assert.equal(out.candidateEdgesExamined,6);
 assert.equal(out.candidateDistanceChecks,2,'only the exact boundary and in-box outside-sphere candidates need a sphere check');
});

test('face-set buffers transfer privately, survive history, and cannot be relabeled in a worker reply',async()=>{
 const {validateTopologyWorkerResult}=await import('../app/src/main/assets/js/sculpt-topology-worker.mjs');
 const {createSculptTopologyDelta,applySculptTopologyDelta}=await import('../app/src/main/assets/js/sculpt-dyntopo.mjs');
 const input={...square(),faceIds:Uint8Array.of(7,9)},port=new TestWorker(),client=new SculptTopologyWorker(()=>port);
 const result=client.run(input,options);
 assert.deepEqual(port.packet.mesh.faceIds,input.faceIds);
 const output=runTopologyJob(port.packet);
 port.answer({id:port.packet.id,result:output});
 assert.deepEqual(await result,output);
 assert.deepEqual(new Set(output.mesh.faceIds),new Set(input.faceIds));
 assert.deepEqual(input.faceIds,Uint8Array.of(7,9));
 validateTopologyWorkerResult(output,input,options);
 assert.throws(()=>validateTopologyWorkerResult({...output,mesh:{...output.mesh,faceIds:output.mesh.faceIds.map(()=>7)}},input,options),/face set identity/i);
 const delta=createSculptTopologyDelta(input,output.mesh);
 assert.deepEqual(applySculptTopologyDelta(output.mesh,delta,'before'),input);
 assert.deepEqual(applySculptTopologyDelta(input,delta,'after'),output.mesh);
 client.dispose();
});

test('adaptive worker restricts refinement to non-protected labels and refuses unknown labels',()=>{
 const mesh={...square(),faceIds:Uint8Array.of(7,9)};
 assert.throws(()=>checkTopologyWorkerInputs(mesh,{...options,protectedFaceIds:[42]}),/protected face sets/i);
 const output=runTopologyJob({mesh,options:{...options,protectedFaceIds:[9]}});
 assert.ok(output.operations>0);
 assert.equal(output.mesh.faceIds.filter(id=>id===9).length,1);
 const idx=output.mesh.faceIds.indexOf(9),points=(m,ids)=>Array.from(ids,v=>Array.from(m.positions.subarray(v*3,v*3+3)));
 assert.deepEqual(points(output.mesh,output.mesh.indices.subarray(idx*3,idx*3+3)),points(mesh,mesh.indices.subarray(3)));
});

test('result validation binds protected triangles to their ordered vertices and complete attributes',()=>{
 const positions=[],indices=[],labels=[],materials=[],uv=[],uv1=[],uv2=[];
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){
  positions.push(x,y,0);uv.push(x/4,y/4);uv1.push(1-x/4,y/4);uv2.push(.1+x/8,.1+y/8);
  if(x===4||y===4)continue;
  const i=y*5+x;indices.push(i,i+1,i+6,i,i+6,i+5);
  const hidden=x===0;labels.push(hidden?9:7,hidden?9:7);materials.push(hidden?0:1,hidden?0:1);
 }
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices),
  faceIds:Uint8Array.from(labels),materialIds:Uint8Array.from(materials),
  uv:Float32Array.from(uv),uv1:Float32Array.from(uv1),uv2:Float32Array.from(uv2),mask:new Float32Array(25),
  colors:Float32Array.from({length:100},(_,i)=>(i%17)/17)};
 const req={...options,center:[2.5,2.5,0],radius:.5,protectedFaceIds:[9]};
 const result=runTopologyJob({mesh,options:req});
 assert.ok(result.operations>0);
 const out=result.mesh,at=out.faceIds.indexOf(9)*3,id=out.indices[at];
 const wrongOrder=out.indices.slice();
 [wrongOrder[at],wrongOrder[at+1]]=[wrongOrder[at+1],wrongOrder[at]];
 const changedPositions=out.positions.slice();changedPositions[id*3+2]=.125;
 const changedUv=out.uv.slice();changedUv[id*2]+=.25;
 const changedUv1=out.uv1.slice();changedUv1[id*2]+=.25;
 const changedUv2=out.uv2.slice();changedUv2[id*2]+=.25;
 const changedMask=out.mask.slice();changedMask[id]=.5;
 const changedColors=out.colors.slice();changedColors[id*4]+=.25;
 const changedFaceIds=out.faceIds.slice();changedFaceIds[out.faceIds.indexOf(9)]=7;
 const changedMaterials=out.materialIds.slice();changedMaterials[out.faceIds.indexOf(9)]=1;
 for(const change of [{indices:wrongOrder},{positions:changedPositions},{uv:changedUv},{uv1:changedUv1},{uv2:changedUv2},
   {mask:changedMask},{colors:changedColors},
   {faceIds:changedFaceIds},{materialIds:changedMaterials}])
  assert.throws(()=>validateTopologyWorkerResult({...result,mesh:{...out,...change}},mesh,req),/protected triangle|identity changed/i);
 const cyclic=out.indices.slice();
 cyclic.set([cyclic[at+1],cyclic[at+2],cyclic[at]],at);
 assert.doesNotThrow(()=>validateTopologyWorkerResult({...result,mesh:{...out,indices:cyclic}},mesh,req));
});

test('adaptive worker transfers, validates, and preserves a third UV set',async()=>{
 const positions=[],uv=[],indices=[];
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){positions.push(x,y,0);uv.push(x/4,y/4);}
 for(let y=0;y<4;y++)for(let x=0;x<4;x++){const i=y*5+x;indices.push(i,i+1,i+6,i,i+6,i+5);}
 const baseUv=Float32Array.from(uv);
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices),uv:baseUv,
  uv1:Float32Array.from(uv,v=>.2+.5*v),uv2:Float32Array.from(uv,v=>.25+.5*v)};
 const req={...options,center:[1.5,1.5,0],radius:.21,targetLength:.36,maxOperations:1};
 assert.doesNotThrow(()=>checkTopologyWorkerInputs(mesh,req));
 const result=runTopologyJob({mesh,options:req});
 assert.ok(result.operations>0);
 validateTopologyWorkerResult(result,mesh,req);
 assert.throws(()=>validateTopologyWorkerResult({...result,mesh:{...result.mesh,uv2:new Float32Array(2)}},mesh,req),/UV2/i);
 const history=new (await import('../app/src/main/assets/js/sculpt-dyntopo.mjs')).SculptTopologyDeltaHistory(mesh);
 history.commit(result.mesh);assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),result.mesh);
});

test('protected triangle validation distinguishes positive and negative Float32 zero',()=>{
 const mesh={...square(),faceIds:Uint8Array.of(9,7)},req={...options,protectedFaceIds:[9]};
 const result=runTopologyJob({mesh,options:req}),positions=result.mesh.positions.slice();
 assert.ok(result.operations>0);
 assert.equal(mesh.positions[0],0);
 positions[0]=-0;
 assert.equal(Object.is(positions[0],-0),true);
 assert.throws(()=>validateTopologyWorkerResult({...result,mesh:{...result.mesh,positions}},mesh,req),/protected triangle/i);
});

test('protected triangle validation checks exact words after a corner-hash collision',()=>{
 const original=Float32Array.of(-3.929521083831787,-1.204134464263916,-7.203970432281494);
 const collision=Float32Array.of(8.383323669433594,-2.8168411254882812,2.057830572128296);
 const hash=point=>{
  const words=new Uint32Array(point.buffer,point.byteOffset,point.length);let value=0x811c9dc5;
  for(const word of words)value=Math.imul(value^word,0x01000193);
  return value>>>0;
 };
 assert.equal(hash(original),hash(collision),'fixture must produce a real hash collision');
 const mesh={...square(),faceIds:Uint8Array.of(9,7)};
 for(let i=0;i<mesh.positions.length;i++)mesh.positions[i]=Math.fround(mesh.positions[i]+original[i%3]);
 const req={...options,center:[original[0]+.5,original[1]+.5,original[2]],protectedFaceIds:[9]};
 const result=runTopologyJob({mesh,options:req}),positions=result.mesh.positions.slice();
 assert.ok(result.operations>0);
 positions.set(collision,0);
 assert.throws(()=>validateTopologyWorkerResult({...result,mesh:{...result.mesh,positions}},mesh,req),/protected triangle/i);
});

test('adaptive worker compacts material draw groups and keeps face set labels aligned',()=>{
 const mesh={...square(),materialIds:Uint8Array.of(1,0),faceIds:Uint8Array.of(4,9)};
 const out=runTopologyJob({mesh,options});
 assert.ok(out.operations>0);
 assert.deepEqual(new Set(out.mesh.materialIds),new Set([0,1]));
 assert.ok(out.mesh.materialIds.every((id,i)=>!i||out.mesh.materialIds[i-1]<=id));
 assert.ok(out.mesh.faceIds.every((id,i)=>id===(out.mesh.materialIds[i]===0?9:4)));
});

test('split-only jobs retain every old vertex and return exact ordered split parents',()=>{
 const mesh=square(), settings={...options,onlySplits:true,targetLength:.36,maxOperations:8};
 const result=runTopologyJob({mesh,options:settings});
 assert.equal(result.operations,8);
 assert.deepEqual(result.mesh.positions.slice(0,12),mesh.positions);
 assert.ok(result.splitParents instanceof Uint32Array);
 assert.equal(result.splitParents.length,16);
 assert.ok(result.splitParents.some(i=>i>=4),'a later split must be able to use a new vertex');
 for(let i=0;i<result.operations;i++){
  const [a,b]=result.splitParents.subarray(i*2,i*2+2), v=i+4, p=result.mesh.positions;
  assert.ok(a<v&&b<v&&a!==b);
  for(let k=0;k<3;k++)assert.equal(p[v*3+k],Math.fround((p[a*3+k]+p[b*3+k])/2));
 }
 validateTopologyWorkerResult(result,mesh,settings);
 const wrong=result.splitParents.slice();wrong[0]=4;
 assert.throws(()=>validateTopologyWorkerResult({...result,splitParents:wrong},mesh,settings),/split parents/i);
 const coarse={...settings,targetLength:3};
 assert.ok(runTopologyJob({mesh,options:{...coarse,onlySplits:false}}).operations>0);
 assert.equal(runTopologyJob({mesh,options:coarse}).operations,0);
});

test('split-only mirror jobs identify both parents in each full orbit',()=>{
 const mesh={
  positions:Float32Array.from([1,0,0,2,0,0,2,1,0,1,1,0,-1,0,0,-2,0,0,-2,1,0,-1,1,0]),
  indices:Uint32Array.from([0,1,2,0,2,3,4,6,5,4,7,6]),
 };
 const settings={center:[1.5,.5,0],radius:.3,targetLength:.4,maxOperations:2,onlySplits:true,mirror:{axis:'x',offset:0}};
 const result=runTopologyJob({mesh,options:settings});
 assert.equal(result.operations,2);
 assert.deepEqual(result.groupSizes,[2]);
 assert.deepEqual(result.mesh.positions.slice(24),new Float32Array([1.5,.5,0,-1.5,.5,0]));
 assert.deepEqual(result.splitParents,new Uint32Array([0,2,4,6]));
 validateTopologyWorkerResult(result,mesh,settings);
});

test('packed adaptive requests transfer half-size indices and match the exact legacy output',async()=>{
 const base=square(),mesh={...base,indices:Uint16Array.from(base.indices)};
 const expected=runTopologyJob({mesh:base,options});
 const port=new TestWorker(),client=new SculptTopologyWorker(()=>port);
 const pending=client.run(mesh,options);
 pending.catch(()=>{}); // Assert on the request first; avoid a second unhandled rejection on failure.
 assert.ok(port.packet?.mesh.indices instanceof Uint16Array,'Transfer the owned packed indices without widening on the UI thread');
 assert.equal(port.packet.mesh.indices.byteLength,base.indices.byteLength/2);
 assert.equal(mesh.indices.byteLength,12);
 port.answer({id:port.packet.id,result:runTopologyJob(port.packet)});
 const result=await pending;
 assert.deepEqual(result,expected);
 validateTopologyWorkerResult(result,mesh,options);
 client.dispose();
});

test('prewarming only starts one worker and defers data transfer until an actual refine',async()=>{
 const ports=[],client=new SculptTopologyWorker(()=>{
  const worker=new TestWorker();ports.push(worker);return worker;
 });
 assert.equal(client.prewarm(),true);
 assert.equal(client.prewarm(),true);
 assert.equal(ports.length,1);
 assert.equal(ports[0].packet,undefined);
 const job=client.run(square(),options);
 assert.equal(ports.length,1);
 assert.ok(ports[0].packet.mesh);
 ports[0].answer({id:ports[0].packet.id,result:runTopologyJob(ports[0].packet)});
 assert.equal((await job).operations,2);
 client.dispose();
 assert.equal(client.prewarm(),false);
 const broken=new SculptTopologyWorker(()=>{throw Error('no worker');});
 assert.equal(broken.prewarm(),false);
 await assert.rejects(broken.run(square(),options),/no worker/i);
});

test('a missing topology reply times out, ignores late data, and allows a fresh worker',async()=>{
 const ports=[],client=new SculptTopologyWorker(()=>{
  const worker=new TestWorker();ports.push(worker);return worker;
 },{timeoutMs:10});
 const mesh=square();
 try{
  await assert.rejects(Promise.race([client.run(mesh,options),new Promise((_,reject)=>
   setTimeout(()=>reject(Error('no timeout implemented')),50))]),/topology worker timed out/i);
  assert.equal(ports[0].ended,true);
  const next=client.run(mesh,options);
  assert.equal(ports.length,2);
  const {packet}=ports[1];
  ports[0].answer({id:packet.id,result:{mesh,operations:99}});
  ports[1].answer({id:packet.id,result:runTopologyJob(packet)});
  assert.equal((await next).operations,2);
  assert.deepEqual(mesh,square());
 }finally{client.dispose();}
});

test('adaptive worker transfers, validates, and preserves a fourth UV set',async()=>{
 const positions=[],uv=[],indices=[];
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){positions.push(x,y,0);uv.push(x/4,y/4);}
 for(let y=0;y<4;y++)for(let x=0;x<4;x++){const i=y*5+x;indices.push(i,i+1,i+6,i,i+6,i+5);}
 const baseUv=Float32Array.from(uv);
 const mesh={positions:Float32Array.from(positions),indices:Uint32Array.from(indices),uv:baseUv,
  uv1:Float32Array.from(uv,v=>.2+.5*v),uv2:baseUv.slice(),uv3:Float32Array.from(uv,v=>.25+.5*v)};
 const req={...options,center:[1.5,1.5,0],radius:.21,targetLength:.36,maxOperations:1};
 assert.doesNotThrow(()=>checkTopologyWorkerInputs(mesh,req));
 const result=runTopologyJob({mesh,options:req});
 assert.ok(result.operations>0);
 assert.equal(result.mesh.uv3.length,result.mesh.uv.length);
 const missing={...mesh};delete missing.uv2;
 assert.throws(()=>checkTopologyWorkerInputs(missing,req));
 assert.throws(()=>checkTopologyWorkerInputs({...mesh,uv4:baseUv},req));
 validateTopologyWorkerResult(result,mesh,req);
 assert.throws(()=>validateTopologyWorkerResult({...result,mesh:{...result.mesh,uv3:new Float32Array(2)}},mesh,req),/UV3/i);
 const history=new (await import('../app/src/main/assets/js/sculpt-dyntopo.mjs')).SculptTopologyDeltaHistory(mesh);
 history.commit(result.mesh);assert.deepEqual(history.undo(),mesh);assert.deepEqual(history.redo(),result.mesh);
});
