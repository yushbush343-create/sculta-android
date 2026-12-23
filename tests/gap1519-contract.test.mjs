import test from 'node:test';
import assert from 'node:assert/strict';
import {assertStableId,validateAssetReference,validateJsonData,createRevisionGate,CONTRACT_VERSION} from '../app/src/main/assets/js/gap1519-contract.mjs';

test('accepts existing IDs without renaming and rejects unsafe or ambiguous IDs',()=>{
  assert.equal(CONTRACT_VERSION,1);
  for(const id of ['project-1','a2dc-42.3','mesh:part','日本語','root.model/1']) assert.equal(assertStableId(id),id);
  for(const id of ['', '  a','x\0','x\n','constructor','__proto__','prototype','a'.repeat(129),null,0]) assert.throws(()=>assertStableId(id));
});
test('asset references require exact canonical sha256, bounded length and a MIME type',()=>{
  const record={id:'asset-1',sha256:'a'.repeat(64),byteLength:123,mediaType:'model/gltf-binary'};
  const out=validateAssetReference(record);
  assert.deepEqual(out,record);
  assert.notEqual(out,record);
  for(const patch of [{sha256:'A'.repeat(64)},{sha256:'a'},{byteLength:-1},{byteLength:Infinity},{byteLength:1.1},{mediaType:'text/html\n'},{id:'__proto__'}])
    assert.throws(()=>validateAssetReference({...record,...patch}));
});
test('bounded JSON cloning preserves serializable values and isolates subsequent mutation',()=>{
  const value={array:[true,null,2,'ä',{name:'draft'}],revision:1};
  const result=validateJsonData(value);
  assert.deepEqual(result,value);
  value.array[4].name='edited'; assert.equal(result.array[4].name,'draft');
  assert.doesNotThrow(()=>validateJsonData({one:1,two:2},{maxBytes:17}));
  assert.throws(()=>validateJsonData({one:1,two:2},{maxBytes:16}),/bytes/i);
});
test('rejects non-JSON values and dangerous records without running accessors',()=>{
  let called=false;
  const getter={get x(){called=true;throw new Error('getter ran')}};
  for(const bad of [NaN,Infinity,undefined,1n,()=>{},new Date(),new Uint8Array(4),JSON.parse('{"__proto__":1}'),{constructor:1},Object.create({x:1}),getter,[,1],{[Symbol('x')]:1},Object.assign([1],{extra:1})])
    assert.throws(()=>validateJsonData(bad));
  assert.equal(called,false);
  const cycle={};cycle.self=cycle;assert.throws(()=>validateJsonData(cycle),/cycle/i);
});
test('bounds count, nesting and encoded JSON bytes including escaping and UTF-8',()=>{
  assert.throws(()=>validateJsonData([[['x']]],{maxDepth:2}),/depth/i);
  assert.throws(()=>validateJsonData([1,2,3],{maxNodes:3}),/nodes/i);
  assert.throws(()=>validateJsonData('😁',{maxBytes:5}),/bytes/i);
  assert.doesNotThrow(()=>validateJsonData('😁',{maxBytes:6}));
  assert.throws(()=>validateJsonData('\u0000',{maxBytes:7}),/bytes/i);
  assert.doesNotThrow(()=>validateJsonData('\u0000',{maxBytes:8}));
});
test('prevents stale, aborted, forged and foreign revision completions',()=>{
  const gate=createRevisionGate(), other=createRevisionGate();
  const token=gate.capture(), abort=new AbortController();
  assert.ok(gate.isCurrent(token,abort.signal));
  assert.equal(other.isCurrent(token),false);
  assert.equal(gate.isCurrent({}),false);
  gate.invalidate();
  assert.equal(gate.isCurrent(token),false);
  const next=gate.capture();assert.ok(gate.isCurrent(next));
  abort.abort();assert.equal(gate.isCurrent(next,abort.signal),false);
});
