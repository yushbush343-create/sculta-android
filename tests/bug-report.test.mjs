import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhysicsScene} from '../app/src/main/assets/js/physics-contract.mjs';
import {createGap7PhysicsHost} from '../app/src/main/assets/js/gap7-physics-host.mjs';
import {createWorldFromPhysicsScene,PHYSICS_MCP_TOOLS} from '../app/src/main/assets/js/physics-panel.mjs';
import {parseWav} from '../app/src/main/assets/js/audio-core.mjs';
import {bevelSelectedEdges,buildMeshTopology} from '../app/src/main/assets/js/mesh-edit-core.mjs';
import {applySculptBrushSample,beginSculptStroke} from '../app/src/main/assets/js/sculpt-core.mjs';
import {getGap5Fixtures} from './fixtures/gap5-fixtures.mjs';
import {inspectVertexWeights,mirrorWeightsOp,paintWeightsOp,transferWeightsOp} from '../app/src/main/assets/js/weight-tools.mjs';
import {withCopies} from '../app/src/main/assets/js/seams.mjs';
import {createAssetSyncSession,createMemorySyncJournal} from '../app/src/main/assets/js/asset-library-sync.mjs';
import {createMemoryAssetLibrary} from '../app/src/main/assets/js/asset-library-store.mjs';
import {createRevision} from '../app/src/main/assets/js/asset-library-contract.mjs';

const tool=(host,name,args)=>PHYSICS_MCP_TOOLS.find(t=>t.name===name).handler({getScene:host.getScene,setScene:host.setScene,approved:true,...host},args);
const box=(id,position,extra={})=>({id,mode:'dynamic',shape:'box',size:[.5,.5,.5],position,mass:1,...extra});
const scene=(bodies,extra={})=>createPhysicsScene({bodies,...extra});
const at=(world,id)=>world.getBody(id).position;

test('a joint holds its bodies together in the running simulation',()=>{
  const world=createWorldFromPhysicsScene(scene([box('post',[0,5,0],{mode:'static'}),box('crate',[1,5,0])],
    {constraints:[{id:'j',kind:'fixed',bodyA:'post',bodyB:'crate'}]}));
  world.stepN(120);
  assert.ok(Math.hypot(at(world,'crate')[0]-1,at(world,'crate')[1]-5)<.1,String(at(world,'crate')));
});

test('a joint breaks at its force limit and the broken state reaches the scene',()=>{
  const host=createGap7PhysicsHost();
  host.loadScene(scene([box('post',[0,50,0],{mode:'static'}),box('crate',[0,49,0],{mass:10})],
    {constraints:[{id:'j',kind:'ball',bodyA:'post',bodyB:'crate',breakForce:5}]}));
  host.step(60);
  assert.ok(host.getScene().bodies.find(b=>b.id==='crate').position[1]<48);
  assert.equal(host.getScene().constraints[0].broken,true);
  host.reset();
  assert.ok(!host.getScene().constraints[0].broken);
});

test('constraint tool checks its bodies and limits',()=>{
  const host=createGap7PhysicsHost();host.loadScene(scene([box('a',[0,1,0]),box('b',[1,1,0])]));
  assert.equal(tool(host,'sculta_phys_add_constraint',{kind:'hinge',bodyA:'a',bodyB:'ghost'}).ok,false);
  assert.equal(tool(host,'sculta_phys_add_constraint',{kind:'hinge',bodyA:'a',bodyB:'b',limits:[1,-1]}).ok,false);
  const added=tool(host,'sculta_phys_add_constraint',{kind:'hinge',bodyA:'a',bodyB:'b',limits:[-1,1],breakForce:0});
  assert.equal(added.ok,true,JSON.stringify(added.issues));
  assert.deepEqual(host.getScene().constraints[0].limits,{min:-1,max:1});
});

test('sleeping bodies stay jointed when a neighbour moves',()=>{
  const world=createWorldFromPhysicsScene(scene([box('floor',[0,-.5,0],{mode:'static',size:[20,1,20]}),box('a',[0,.25,0]),box('b',[1,.25,0])],
    {constraints:[{id:'j',kind:'fixed',bodyA:'a',bodyB:'b'}]}));
  world.stepN(300);
  assert.ok(world.isSleeping('b'));
  world.applyImpulse('a',[-6,0,0]);world.stepN(60);
  assert.ok(Math.abs(at(world,'b')[0]-at(world,'a')[0]-1)<.1);
  assert.ok(at(world,'b')[0]<.95);
});

test('a body with only a sensor collider lets things fall through',()=>{
  const run=isSensor=>{const w=createWorldFromPhysicsScene(scene([box('zone',[0,0,0],{mode:'static'}),box('crate',[0,2,0])],
    {colliders:[{id:'c',bodyId:'zone',shape:'box',size:[.5,.5,.5],isSensor}]}));w.stepN(120);return at(w,'crate')[1];};
  assert.ok(run(true)<-1);assert.ok(run(false)>.3);
});

test('Reset keeps edits made after the simulation started',()=>{
  const host=createGap7PhysicsHost();host.loadScene(scene([box('a',[0,5,0]),box('gone',[3,5,0])]));
  host.step(30);
  const s=host.getScene();
  s.bodies=s.bodies.filter(b=>b.id!=='gone').map(b=>({...b,mass:7}));s.bodies.push(box('new',[2,1,0]));s.gravity=[0,-1,0];
  host.setScene(s);host.reset();
  const back=host.getScene();
  assert.deepEqual(back.bodies.map(b=>b.id),['a','new']);
  assert.equal(back.bodies[0].mass,7);
  assert.deepEqual(back.bodies[0].position,[0,5,0]);
  assert.deepEqual(back.gravity,[0,-1,0]);
});

test('reads WAVE_FORMAT_EXTENSIBLE PCM',()=>{
  const n=8000,b=new Uint8Array(68+n*2),v=new DataView(b.buffer),put=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt());
  put(0,'RIFF');v.setUint32(4,60+n*2,true);put(8,'WAVEfmt ');v.setUint32(16,40,true);v.setUint16(20,0xfffe,true);v.setUint16(22,1,true);
  v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);v.setUint16(36,22,true);v.setUint16(38,16,true);
  v.setUint16(44,1,true);put(60,'data');v.setUint32(64,n*2,true);v.setInt16(68,16384,true);
  assert.doesNotThrow(()=>parseWav(b));
  v.setUint16(44,6,true);assert.throws(()=>parseWav(b),/PCM/);
});

test('bevelling a cube edge leaves no open edges and consistent winding',()=>{
  const p=new Float32Array([0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1]);
  const i=new Uint16Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5]);
  const edge=buildMeshTopology(p,i).edges.findIndex(e=>Math.min(e.a,e.b)===0&&Math.max(e.a,e.b)===1);
  const r=bevelSelectedEdges(p,i,[edge],.1),key=v=>[0,1,2].map(a=>r.positions[v*3+a].toFixed(4)).join(),seen=new Map();
  for(let f=0;f<r.indices.length;f+=3)for(let k=0;k<3;k++){const e=key(r.indices[f+k])+'>'+key(r.indices[f+(k+1)%3]);seen.set(e,(seen.get(e)??0)+1);}
  for(const [e,count] of seen){assert.equal(count,1,e);assert.ok(seen.has(e.split('>').reverse().join('>')),'open edge '+e);}
});

test('inflate keeps coincident hard-edge copies together',()=>{
  const positions=new Float32Array([0,0,0,1,0,0,0,1,0, 0,0,0,0,0,1,1,0,0]);
  const vertexNormals=new Float32Array([0,0,1,0,0,1,0,0,1, 0,1,0,0,1,0,0,1,0]);
  const stroke=beginSculptStroke('m');
  const r=applySculptBrushSample({positions,vertexNormals,brush:'inflate',center:[0,0,0],normal:[0,0,1],radius:.5,strength:1,stroke});
  const out=r?.positions??positions;
  assert.ok(Math.hypot(out[0],out[1],out[2])>0,'moved');
  assert.deepEqual([...out.slice(0,3)],[...out.slice(9,12)]);
});

test('mirroring weights leaves centre-line vertices alone',()=>{
  const f=getGap5Fixtures().organicHumanoidA,doc={rig:f.rig,mesh:f.mesh,binding:f.binding};
  const x=f.mesh.positions,centre=[...Array(x.length/3).keys()].filter(v=>Math.abs(x[v*3])<1e-6);
  assert.ok(centre.length);
  const v=centre[0],at=[...x.slice(v*3,v*3+3)];
  const painted=paintWeightsOp(doc,{boneId:'shoulder.L',center:at,radius:.2,strength:.8,mode:'replace'}).value;
  const before=inspectVertexWeights(painted,v).influences,after=inspectVertexWeights(mirrorWeightsOp(painted,{from:'left'}).value,v).influences;
  assert.deepEqual(after,before);
});

test('weight transfer respects locked bones and protected vertices',()=>{
  const f=getGap5Fixtures().organicHumanoidA,doc={rig:f.rig,mesh:f.mesh,binding:f.binding};
  const all=[...Array(f.binding.vertexCount).keys()];
  const source=paintWeightsOp(doc,{boneId:'elbow.L',center:[.47,1.44,0],radius:.4,strength:1,mode:'replace'}).value.binding;
  const dense=b=>JSON.stringify(all.map(v=>inspectVertexWeights({...doc,binding:b},v).influences.find(i=>i.boneId==='elbow.L')?.weight??0).map(w=>+w.toFixed(4)));
  const go=extra=>transferWeightsOp(doc,{sourceMesh:f.mesh,sourceBinding:source,...extra}).value.binding;
  assert.notEqual(dense(go({})),dense(f.binding));
  assert.equal(dense(go({lockedBones:['elbow.L']})),dense(f.binding));
  assert.equal(dense(go({protectedVertices:all})),dense(f.binding));
});

test('moving a face takes the coincident copies of its corners',()=>{
  const {vertexIds,pivot}=withCopies(new Float32Array([0,0,0,1,0,0,0,1,0,1,0,0,1,0,1]),[0,1,2]);
  assert.deepEqual([...vertexIds].sort(),[0,1,2,3]);
  assert.deepEqual(pivot.map(v=>+v.toFixed(4)),[.3333,.3333,0]);
});

test('sync reports a conflict only when neither head descends from the other',async()=>{
  const id='11111111-1111-4111-8111-111111111111';
  const base=await createRevision({assetId:id,name:'0',kind:'prop',blobs:[]});
  const next=(parent,name)=>createRevision({...base,parentRevisionId:parent.revisionId,name});
  const a=await next(base,'1'),b=await next(a,'2'),other=await next(base,'x');
  const pull=async(local,remote)=>{
    const library=createMemoryAssetLibrary();for(const r of local)await library.saveRevision(r);
    const all=[base,a,b,other],client={changes:async()=>({cursor:0,changes:[]}),list:async()=>({assets:[{assetId:id,head:remote.revisionId}]}),
      get:async(_,rev=remote.revisionId)=>({manifest:all.find(r=>r.revisionId===rev),conflicts:[]})};
    return (await createAssetSyncSession({library,journal:createMemorySyncJournal(),client}).pull()).conflicts.length;
  };
  assert.equal(await pull([base],b),0,'two behind');
  assert.equal(await pull([base,a,b],base),0,'two ahead');
  assert.equal(await pull([base,other],b),1,'diverged');
});
