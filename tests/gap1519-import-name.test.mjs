import test from 'node:test';
import assert from 'node:assert/strict';
import {uniqueAssetName} from '../app/src/main/assets/js/gap1519-import-name.mjs';
test('keeps a first imported filename unchanged',()=>assert.equal(uniqueAssetName('chair.glb',[]),'chair.glb'));
test('never overwrites existing assets, including case-insensitive collisions',()=>{
  assert.equal(uniqueAssetName('chair.glb',['Chair.glb','chair-2.glb']),'chair-3.glb');
});
test('preserves the final extension and length when suffixing long names',()=>{
  const name='a'.repeat(96)+'.obj';
  const result=uniqueAssetName(name,[name]);
  assert.ok(result.length<=100);
  assert.ok(result.endsWith('-2.obj'));
});
test('rejects noncanonical or path-like names',()=>{
  assert.throws(()=>uniqueAssetName('../chair.glb',[]));
  assert.throws(()=>uniqueAssetName('chair',[]));
});
