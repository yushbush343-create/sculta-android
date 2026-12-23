import test from 'node:test';
import assert from 'node:assert/strict';
import { compileAnimationTrack, sampleAnimationTrack } from '../app/src/main/assets/js/animation-core.mjs';

function fixture(step) {
  return { objectId:'arm', step, keyframes:[3,0,1].map(time=>({
    time, ease:[0.2,0,0.8,1],
    transform:{position:[time,0,0], quaternion:[0,0,0,1], scale:[1,1,1]}
  })) };
}

test('compiled playback snapshots keys and isolates returned transforms',()=>{
  for(const step of [true,false]){
    const input=fixture(step), sample=compileAnimationTrack(input);
    for(const t of [3,1,1.5,-1,0.3,0,4,2.99]) assert.deepEqual(sample(t),sampleAnimationTrack(input,t));
    input.keyframes[0].transform.position[0]=9;
    sample(3).position[0]=10;
    assert.equal(sample(3).position[0],3);
    assert.equal(compileAnimationTrack(input)(3).position[0],9);
    assert.throws(()=>sample(NaN),/finite/);
  }
});
test('compiled playback rejects duplicate times and supports empty tracks',()=>{
  const t=fixture(false);
  t.keyframes[0].time=1;
  assert.throws(()=>compileAnimationTrack(t),/duplicate/);
  assert.equal(compileAnimationTrack({objectId:'empty',keyframes:[]})(1),null);
});
