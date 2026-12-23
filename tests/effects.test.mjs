import test from 'node:test';
import assert from 'node:assert/strict';
import {mix,timeline} from '../app/src/main/assets/js/audio-core.mjs';
import {emitter,createSystem} from '../app/src/main/assets/js/particles-core.mjs';
test('one sample clip survives mixing',()=>{
  const assets=new Map([['a',{rate:8000,channels:[Float32Array.of(1)]}]]);
  const tl=timeline({tracks:[{id:'a',clips:[{id:'a',asset:'a'}]}]},assets);
  assert.ok(mix(tl,assets,{rate:8000,duration:.1}).left[0]>.7);
});
test('integer burst sizes only',()=>assert.throws(()=>emitter({id:'a',bursts:[{time:0,count:1.1}]})));
test('include each loop crossed by a step',()=>{
  const s=createSystem({id:'a',duration:.1,rate:0,bursts:[{time:0,count:1}]});
  s.step(.24);
  assert.equal(s.count,3);
});
import {recipe} from '../app/src/main/assets/js/effects-core.mjs';
import {movie} from '../app/src/main/assets/js/avi.mjs';
test('effects project bounds and round trip',()=>{
  const r=recipe({first:4,tracks:[{data:'abc',pan:-.5}]});
  assert.deepEqual(recipe(JSON.parse(JSON.stringify(r))),r);
  for(const input of [{first:.5},{limit:10000},{tracks:[{data:'a'.repeat(4194305)}]},{quality:'bogus'}])
    assert.throws(()=>recipe(input));
});
test('refuse mismatched movie streams',()=>assert.throws(()=>movie([new Blob()],512,512,12,new Uint8Array(44))));
import {parseWav,toWav} from '../app/src/main/assets/js/audio-core.mjs';
test('truncated WAV or partial PCM frame cannot silently change timing',()=>{
  const samples=new Float32Array(4),wav=toWav(samples,samples,24000);
  assert.throws(()=>parseWav(wav.slice(0,-1)));
  wav[40]=15;
  assert.throws(()=>parseWav(wav));
});
test('audio export rejects fractional sample rates',()=>{
  assert.throws(()=>toWav([0],[0],8000.5));
});
test('spatial tracks need usable names and listener directions',()=>{
  assert.throws(()=>timeline({tracks:[{}]}));
  assert.throws(()=>timeline({listener:{forward:[0,0,0]}}));
  assert.throws(()=>timeline({listener:{forward:[0,1,0],up:[0,2,0]}}));
});
