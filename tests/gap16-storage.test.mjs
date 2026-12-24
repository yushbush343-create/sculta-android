import test from 'node:test';import assert from 'node:assert/strict';
import * as s from '../app/src/main/assets/js/gap16-storage.mjs';
import {createProject,serializeProject} from '../app/src/main/assets/js/project-core.mjs';
const bytes=value=>new TextEncoder().encode(value);
const p=bytes(serializeProject(createProject({name:'My scene',script:'box(1,1,1)'},{id:'p1'})));
test('bundle verifies SHA-256 over project and deduplicated content-addressed assets',async()=>{
  const source=bytes('same resource'),hash=await s.sha256(source);
  const bundle=await s.createProjectBundle(p,{projectId:'p1',assets:[{bytes:source,label:'A'},{bytes:source,label:'B'}]});
  const out=await s.readProjectBundle(bundle);
  assert.equal(out.projectId,'p1');assert.deepEqual(out.projectBytes,p);
  assert.equal(out.assets.length,1);assert.equal(out.assets[0].sha256,hash);assert.deepEqual(out.assets[0].bytes,source);
  assert.deepEqual(out.assets[0].labels,['A','B']);
  bundle[bundle.length-1]^=1;await assert.rejects(()=>s.readProjectBundle(bundle),/checksum|hash/i);
});
test('manifest/header bounds, path traversal, malformed assets and project payload are rejected',async()=>{
  await assert.rejects(()=>s.createProjectBundle(p,{projectId:'p1',assets:[{bytes:bytes('a'),label:'../secret'}]}),/label/i);
  await assert.rejects(()=>s.createProjectBundle(p,{projectId:'p1',limitBytes:40}),/limit|budget/i);
  await assert.rejects(()=>s.createProjectBundle(bytes('garbage'),{projectId:'p1'}),/project/i);
  const bundle=await s.createProjectBundle(p,{projectId:'p1'});
  await assert.rejects(()=>s.readProjectBundle(bundle.subarray(0,bundle.length-1)),/length|limit/i);
  const bigger=bundle.slice();new DataView(bigger.buffer).setUint32(4,0xffffffff,true);
  await assert.rejects(()=>s.readProjectBundle(bigger),/length|limit/i);
});
test('version plan preserves order, deduplicates payload and prunes atomically within quota',()=>{
  const entries=[{id:'a',projectId:'p1',sha256:'a'.repeat(64),size:40,time:1},{id:'b',projectId:'p1',sha256:'b'.repeat(64),size:40,time:2}];
  const duplicate={id:'c',projectId:'p1',sha256:'b'.repeat(64),size:40,time:3};
  const d=s.planVersionCommit(entries,duplicate,{limitBytes:100,maxVersions:3});assert.equal(d.reused.id,'b');assert.deepEqual(d.keep,entries);
  const n={...duplicate,sha256:'c'.repeat(64)};
  const r=s.planVersionCommit(entries,n,{limitBytes:80,maxVersions:2});assert.deepEqual(r.remove,['a']);assert.deepEqual(r.keep.map(v=>v.id),['b','c']);
  assert.throws(()=>s.planVersionCommit(entries,{...n,size:90},{limitBytes:80,maxVersions:2}),/budget/i);
});
test('version diff reports project/asset manifest differences without mutating source',async()=>{
  const a=await s.readProjectBundle(await s.createProjectBundle(p,{projectId:'p1',assets:[{bytes:bytes('one'),label:'X'}]}));
  const b=await s.readProjectBundle(await s.createProjectBundle(p,{projectId:'p1',assets:[{bytes:bytes('two'),label:'Y'}]}));
  const diff=s.diffBundle(a,b);assert.equal(diff.projectChanged,false);assert.equal(diff.addedAssets.length,1);assert.equal(diff.removedAssets.length,1);
});
test('bundle rejects a metadata identity different from the underlying project',async()=>{
  await assert.rejects(()=>s.createProjectBundle(p,{projectId:'p2'}),/identity|project id/i);
});
test('bundle snapshots mutable input at call time before hashing and writing',async()=>{
 const source=bytes('original'),project=p.slice();
 const pending=s.createProjectBundle(project,{assets:[{bytes:source,label:'Asset'}]});
 project[0]=0;source.fill(0);
 const data=await s.readProjectBundle(await pending);
 assert.deepEqual(data.projectBytes,p);assert.deepEqual(data.assets[0].bytes,bytes('original'));
});
test('script source references are extracted without matching comments or strings',()=>{
 const script='/* load("skip.glb") */\n// load("skip2.obj")\na = load("mesh.glb");\nb = load("mesh.glb");\nc = load("with space.stl");\ntext("load(hi.glb)")';
 assert.deepEqual(s.scriptSourceNames(script),['mesh.glb','with space.stl']);
});
test('source asset matching uses exact content, rejects same-name collision and wrong labeled content',async()=>{
 const source=bytes('mesh'),hash=await s.sha256(source),link={label:'mesh.glb',sha256:hash,byteLength:source.length};
 const plan=await s.planSourceInstall([{sha256:hash,labels:['mesh.glb'],bytes:source}],async()=>undefined);
 assert.deepEqual(plan.map(x=>x.name),['mesh.glb']);
 assert.deepEqual(await s.planSourceInstall([{sha256:hash,labels:['mesh.glb'],bytes:source}],async()=>source),[]);
 await assert.rejects(()=>s.planSourceInstall([{sha256:hash,labels:['mesh.glb'],bytes:source}],async()=>bytes('different')),/conflict/i);
 await assert.rejects(()=>s.planSourceInstall([{sha256:hash,labels:['mesh.glb','../mesh.glb'],bytes:source}],async()=>undefined),/label|name/i);
 assert.equal(await s.linkedAssetStatus(link,async()=>source),'available');
 assert.equal(await s.linkedAssetStatus(link,async()=>undefined),'missing');
 assert.equal(await s.linkedAssetStatus(link,async()=>bytes('wrong')),'mismatch');
});
test('bundle installation rejects ambiguous case-variant resource labels',async()=>{
 const source=bytes('valid resource'),hash=await s.sha256(source);
 await assert.rejects(()=>s.planSourceInstall([{sha256:hash,labels:['Mesh.glb','mesh.glb'],bytes:source}],async()=>undefined),/conflict|case/i);
});
