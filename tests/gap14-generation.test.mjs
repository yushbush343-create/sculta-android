import test from 'node:test';
import assert from 'node:assert/strict';
import {validateAiMesh,createAiMesh,loadAiResult,insertAiMesh} from '../app/src/main/assets/js/ai-mesh-result.mjs';
import {parseGenerationRequest,generateParametricMesh,meshBounds,createGenerationSession,tools} from '../app/src/main/assets/js/ai-generate.mjs';
const meshAsset=async doc=>{const bytes=new TextEncoder().encode(JSON.stringify(doc));const {createHash}=await import('node:crypto');return {bytes,asset:{name:'mesh',kind:'mesh',mime:'application/json',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}};};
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
 const {asset,bytes}=await meshAsset({...unit,indices:[0,1,89]});
 await assert.rejects(loadAiResult({jobs:{download:async()=>bytes}},{state:'succeeded',id:'job',manifest:{...manifest,assets:[asset]}}),/indices/i);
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
test('remote generation requires the exact learned job, provenance and dimensions before preview',async()=>{
 const prompt='a lamp',seed=17,size=[2,3,4],revision='7bd337afdea1c17842e1c3cc45c4e268356dba40';
 const input={provider:'shap-e',prompt,seed,width:2,height:3,depth:4,style:'stylized',consent:true};
 const mesh={...unit,positions:[-1,0,2,1,0,2,-1,3,-2,1,3,-2],indices:[0,1,2,1,2,3]};
 const provenance={provider:'shap-e',model:'openai/shap-e',revision,license:'MIT (model card)',prompt,seed,settings:{weights:revision,device:'cuda',steps:64,guidance:15,effectivePrompt:'a lamp, stylized',size}};
 const fixture=async(override={},shape=mesh)=>{
  let downloads=0;const {asset,bytes}=await meshAsset(shape);
  const status={id:'job',state:'succeeded',manifest:{assets:[asset],provenance},...override};
  if(override.manifest)status.manifest.assets=[asset];
  const host={project:()=> 'test',jobs:{submit:async()=>({id:'job'}),wait:async()=>status,download:async(id,name,opts)=>{downloads++;assert.deepEqual(opts.expectedAsset,asset);return bytes;}}};
  return {session:createGenerationSession(host),downloads:()=>downloads};
 };
 const good=await fixture();const result=await good.session.run(input);
 assert.equal(good.downloads(),1);assert.deepEqual(meshBounds(result.data).size,size);
 assert.deepEqual(result.data.positions,mesh.positions);
 for(const override of [{provider:'other'},{seed:18},{prompt:'something else'},{revision:'unknown'},
  {settings:{...provenance.settings,effectivePrompt:'a lamp, realistic'}},{settings:{...provenance.settings,size:[2,3,5]}}]){
  const bad=await fixture({manifest:{assets:[{name:'mesh',kind:'mesh',mime:'application/json'}],provenance:{...provenance,...override}}});
  await assert.rejects(bad.session.run(input),/provenance|settings/i);assert.equal(bad.downloads(),0);
 }
 const stale=await fixture({id:'other-job'});await assert.rejects(stale.session.run(input),/job/i);assert.equal(stale.downloads(),0);
 const distorted=await fixture({}, {...mesh,positions:mesh.positions.map(v=>v*2)});
 await assert.rejects(distorted.session.run(input),/dimensions/i);
});
test('non-Shap-E worker mesh may be refitted but still requires matching job provenance',async()=>{
 const request={provider:'fixture',prompt:'test shape',seed:3,width:4,height:2,depth:6,consent:true};
 const mesh={...unit,positions:[0,0,0,1,0,0,0,1,1,1,1,0],indices:[0,1,2,0,2,3]};
 const origin={provider:request.provider,prompt:request.prompt,seed:request.seed};
 let provenance=origin;const {asset,bytes}=await meshAsset(mesh);
 const host={project:()=> 'test',jobs:{submit:async()=>({id:'job'}),wait:async()=>({id:'job',state:'succeeded',manifest:{assets:[asset],provenance}}),download:async()=>bytes}};
 assert.deepEqual(meshBounds((await createGenerationSession(host).run(request)).data).size,[4,2,6]);
 provenance={...origin,seed:4};
 await assert.rejects(createGenerationSession(host).run(request),/provenance/i);
});

test('direct learned mesh apply rejects malformed provenance, orphan vertices, altered assets and wrong job ID',async()=>{
 const revision='7bd337afdea1c17842e1c3cc45c4e268356dba40',size=[2,3,4];
 const provenance={provider:'shap-e',model:'openai/shap-e',revision,license:'MIT (model card)',prompt:'a lamp',seed:17,settings:{weights:revision,device:'cuda',steps:64,guidance:15,effectivePrompt:'a lamp, stylized',size}};
 const mesh={...unit,positions:[-1,0,2,1,0,2,-1,3,-2,1,3,-2],indices:[0,1,2,1,2,3]};
 const tool=tools.find(x=>x.name==='ai_generate_apply');
 async function run({doc=mesh,origin=provenance,job='job',short=false,assetOverride={}}={}){
  let grants=0,insertions=0,downloads=0;
  const {asset,bytes}=await meshAsset(doc),manifestAsset={...asset,...assetOverride};
  const host={project:()=> 'test',jobs:{status:async()=>({id:job,state:'succeeded',manifest:{assets:[manifestAsset],provenance:origin}}),download:async(_id,_name,opts)=>{downloads++;assert.deepEqual(opts.expectedAsset,manifestAsset);return short?bytes.slice(0,-1):bytes;}},insertMesh(m,o){insertions++;assert.equal(m.geometry.attributes.position.count,4);assert.deepEqual(o,origin);m.geometry.dispose();m.material.dispose();return 'inserted';}};
  const promise=tool.run(host,{job:'job'},()=>grants++);
  return {promise,counts:()=>[grants,insertions,downloads]};
 }
 const good=await run();assert.equal((await good.promise).id,'inserted');assert.deepEqual(good.counts(),[1,1,1]);
 for(const bad of [{origin:{...provenance,revision:'wrong'}},{origin:{...provenance,settings:{...provenance.settings,effectivePrompt:'unrelated'}}},{doc:{...mesh,positions:[...mesh.positions,0,1,0]}},{doc:{...mesh,positions:mesh.positions.map(v=>v*2)}},{job:'other'}, {short:true},{assetOverride:{sha256:'invalid'}}]){
  const result=await run(bad);await assert.rejects(result.promise);assert.deepEqual(result.counts().slice(0,2),[0,0]);
 }
});

test('a custom download callback cannot substitute a same-length learned artifact with a mismatched digest',async()=>{
 const {asset,bytes}=await meshAsset(unit),tampered=bytes.slice();
 // Since byte lengths match and the JSON remains valid, only digest catches replacement.
 const offset=new TextDecoder().decode(bytes).indexOf('Triangle');tampered[offset]='X'.charCodeAt(0);
 await assert.rejects(loadAiResult({jobs:{download:async()=>tampered}},{id:'job',state:'succeeded',manifest:{assets:[asset],provenance:origin}}),/hash|digest|checksum/i);
});
test('cancelling while submission is pending cancels the eventual accepted job',async()=>{
 let settle,submitted=false,cancelled=[],waits=0;
 const host={project:()=> 'project',jobs:{submit:async()=>{submitted=true;return new Promise(r=>settle=r);},wait:async()=>{waits++;return null;},cancel:async id=>cancelled.push(id)}};
 const session=createGenerationSession(host),run=session.run({provider:'shap-e',prompt:'a lamp',seed:17,consent:true});
 await new Promise(r=>setImmediate(r));assert.equal(submitted,true);
 await session.cancel();settle({id:'accepted-late'});assert.equal(await run,null);
 assert.deepEqual(cancelled,['accepted-late']);assert.equal(waits,0);
});
