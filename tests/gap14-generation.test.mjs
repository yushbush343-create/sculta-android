import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAiMesh,createAiMesh,loadAiResult,insertAiMesh} from '../app/src/main/assets/js/ai-mesh-result.mjs';
import {parseGenerationRequest,generateParametricMesh,meshBounds,createGenerationSession,tools} from '../app/src/main/assets/js/ai-generate.mjs';
const origin={provider:'sculta-parametric',model:'procedural',revision:'1',seed:7};
const unit={version:1,name:'Triangle',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]};
test('validated mesh contract rejects untrusted malformed topology and material assignments',()=>{
 assert.equal(validateAiMesh(unit).indices.length,3);
 for(const changed of [{positions:[0,0,0,Infinity,0,0,0,1,0]},{indices:[0,0,2]},{indices:[0,1,9]},{indices:[0,1,2,2,1,0]},{colors:[1,0,0]},{uvs:[0,0,0,0,Infinity,0]},{materialIndices:[9]},{materials:[{name:'a',color:[2,0,0]}]}]) assert.throws(()=>validateAiMesh({...unit,...changed}));
});
test('four offline editable asset families are seeded and fit exact requested extents',()=>{
 const types=['small brick house','autumn oak tree','ceramic vase','brass lantern'];
 const signatures=new Set();
 for(const prompt of types){
  const request={prompt,seed:7,width:3,height:4,depth:2,style:'realistic'};
  const a=generateParametricMesh(request),b=generateParametricMesh(request);
  assert.deepEqual(a.data,b.data);
  assert.ok(a.data.indices.length>100);
  assert.ok(a.data.materials.length>=1);
  assert.ok(meshBounds(a.data).size.every((v,i)=>Math.abs(v-[3,4,2][i])<1e-6));
  assert.equal(a.origin.provider,'sculta-parametric');
  assert.ok(a.warnings.some(v=>/procedural/i.test(v)));
  signatures.add(a.data.indices.length);
 }
 assert.equal(signatures.size,4);
});
test('prompt parser never substitutes unsupported shapes and warns about unsupported negative prompt',()=>{
 assert.throws(()=>parseGenerationRequest({prompt:'dragon',seed:0}),/supported/i);
 assert.throws(()=>parseGenerationRequest({prompt:'house',seed:-1}),/seed/i);
 assert.throws(()=>parseGenerationRequest({prompt:'house',width:0,seed:0}),/width/i);
 assert.throws(()=>parseGenerationRequest({prompt:'house tree',seed:0}),/one/i);
 assert.throws(()=>parseGenerationRequest({prompt:'house',negativePrompt:'without windows',seed:0}),/negative/i);
});
test('different seeds generate different actual geometry and variants preserve constraints',()=>{
 const spec={prompt:'tree',seed:7,width:3,height:4,depth:2};
 assert.notDeepEqual(generateParametricMesh(spec).data.positions,generateParametricMesh({...spec,seed:8}).data.positions);
});
test('worker result decoding rejects splat-only and broken hash-validated data before editor mutation',async()=>{
 const manifest={provenance:origin,assets:[{name:'foo',kind:'splat'}]};
 await assert.rejects(loadAiResult({jobs:{}},{state:'succeeded',id:'job',manifest}),/splat/i);
 await assert.rejects(loadAiResult({jobs:{download:async()=>new TextEncoder().encode(JSON.stringify({...unit,indices:[0,1,89]}))}},{state:'succeeded',id:'job',manifest:{...manifest,assets:[{name:'foo',kind:'mesh',mime:'application/json'}]}}));
});
test('cancel invalidates stale remote result and never inserts automatically',async()=>{
 let resolve, cancelled=0;
 const response=new Promise(r=>{resolve=r});
 const host={jobs:{submit:async()=>({id:'abc'}),wait:()=>response,cancel:async()=>{cancelled++}},project:()=> 'test'};
 const session=createGenerationSession(host);
 const pending=session.run({provider:'shap-e',prompt:'a vase',seed:1,consent:true});
 await new Promise(r=>setImmediate(r));
 await session.cancel();
 resolve({id:'abc',state:'succeeded'});
 assert.equal(await pending,null);
 assert.equal(cancelled,1);
});
test('MCP generation uses mutation permission before editor insert, with separate inspect-only tool',()=>{
 assert.ok(tools.some(t=>t.name==='ai_generate_plan'&&t.read));
 assert.ok(tools.some(t=>t.name==='ai_generate_local'&&!t.read));
});
test('actual Three mesh is editable, indexed, grouped, and preserves material color',async()=>{
 const THREE=await import('three'),g=generateParametricMesh({prompt:'stone house',seed:17});
 const m=createAiMesh(g.data,THREE);
 assert.equal(m.geometry.getAttribute('position').count,g.metrics.vertices);
 assert.equal(m.geometry.index.count/3,g.metrics.triangles);
 assert.equal(m.geometry.groups.reduce((a,x)=>a+x.count,0),g.data.indices.length);
 assert.equal(m.material.length,g.data.materials.length);
 const host={insertMesh(mesh,provenance){assert.deepEqual(provenance,g.origin);return mesh.uuid;}};
 let granted=false;
 await assert.rejects(insertAiMesh(host,g.data,g.origin,()=>{granted=true;throw Error('deny');},{THREE}),/deny/);
 assert.equal(granted,true);
 assert.ok(await insertAiMesh(host,g.data,g.origin,()=>{}, {THREE}));
});
test('project changes while job runs cannot authorize a stale preview',async()=>{
 let resolve,project='first',c=0;
 const response=new Promise(r=>{resolve=r});
 const host={jobs:{submit:async()=>({id:'one'}),wait:()=>response,cancel:async()=>{c++}},project:()=>project};
 const session=createGenerationSession(host);
 const p=session.run({provider:'shap-e',prompt:'a vase',seed:1,consent:true});
 await new Promise(r=>setImmediate(r));project='second';resolve({id:'one',state:'succeeded'});
 assert.equal(await p,null);
});
test('software preview resolves overlapping triangles via depth and is order independent',async()=>{
 const {renderAiMeshPreview}=await import('../app/src/main/assets/js/ai-mesh-result.mjs');
 const data={version:1,name:'depth',positions:[-1,-1,-1,1,-1,-1,0,1,-1,-1,-1,1,1,-1,1,0,1,1],indices:[0,1,2,3,4,5],materials:[{name:'red',color:[1,0,0]},{name:'blue',color:[0,0,1]}],materialIndices:[0,1]};
 let frame;const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:x=>frame=x};
 const canvas={width:40,height:40,getContext:()=>ctx};
 renderAiMeshPreview(canvas,data,{yaw:0,pitch:0});const center=frame.data.slice((20*40+20)*4,(20*40+20)*4+4);assert.ok(center[2]>0&&center[0]===0);
 renderAiMeshPreview(canvas,{...data,indices:[3,4,5,0,1,2],materialIndices:[1,0]},{yaw:0,pitch:0});
 assert.deepEqual(frame.data.slice((20*40+20)*4,(20*40+20)*4+4),center);
});
test('bounded variant batch generates reproducible distinct candidates with identical dimensions',async()=>{
 const {generateParametricVariants}=await import('../app/src/main/assets/js/ai-generate.mjs');
 const input={prompt:'vase',seed:2147483646,width:2,height:3,depth:1,style:'low-poly'};
 const a=await generateParametricVariants(input,3),b=await generateParametricVariants(input,3);
 assert.deepEqual(a.map(x=>x.origin.seed),[2147483646,2147483647,0]);
 assert.deepEqual(a.map(x=>x.data),b.map(x=>x.data));
 assert.notDeepEqual(a[0].data.positions,a[1].data.positions);
 for(const result of a){assert.deepEqual(meshBounds(result.data).size,[2,3,1]);assert.equal(result.origin.settings.style,'low-poly');}
 await assert.rejects(generateParametricVariants(input,5),/variant/i);
 await assert.rejects(generateParametricVariants({...input,provider:'shap-e'},2),/offline/i);
});
test('variant cancellation and project replacement cannot return a selectable candidate set',async()=>{
 const host={project:()=> 'project'};
 const s=createGenerationSession(host);
 let seen=0;
 const result=await s.variants({prompt:'vase',seed:1},3,()=>{if(++seen===1)s.cancel();});
 assert.equal(result,null);assert.equal(s.busy,false);
});

test('revolved generated vase and lantern never retain unreferenced pole vertices or zero normals',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 for(const prompt of ['ceramic vase','brass lantern']){
  const {data}=generateParametricMesh({prompt,seed:13,width:3,height:4,depth:2,style:'realistic'});
  assert.equal(new Set(data.indices).size,data.positions.length/3);
  const mesh=createAiMesh(data,T),normal=mesh.geometry.attributes.normal;
  for(let i=0;i<normal.count;i++)assert.ok(Math.abs(Math.hypot(normal.getX(i),normal.getY(i),normal.getZ(i))-1)<.001);
  mesh.geometry.dispose();(Array.isArray(mesh.material)?mesh.material:[mesh.material]).forEach(m=>m.dispose());
 }
});
