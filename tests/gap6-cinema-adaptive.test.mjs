import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlaybackWatch} from '../app/src/main/assets/js/animation-lod.mjs';

// Feeds frames `gap` ms apart and returns the last answer.
function run(watch,from,frames,gap,playing=true,fps=30){
  let slow=false,now=from;
  for(let i=0;i<frames;i++,now+=gap) slow=watch(now,playing,fps);
  return {slow,now};
}
test('playback on time, or with a single hitch, stays at full resolution',()=>{
  const watch=createPlaybackWatch();
  const {slow,now}=run(watch,0,100,1000/30);
  assert.equal(slow,false);
  assert.equal(run(watch,now+500,30,1000/30).slow,false);
});
test('playback that keeps missing the target is reduced, and stays reduced until it stops',()=>{
  const watch=createPlaybackWatch();
  assert.equal(run(watch,0,12,60).slow,false);
  const slow=run(watch,720,2,60);
  assert.equal(slow.slow,true);
  assert.equal(run(watch,slow.now,100,1000/30).slow,true,'no flapping once faster');
  assert.equal(watch(slow.now+4000,false,30),false);
  assert.equal(run(watch,slow.now+5000,5,1000/30).slow,false,'a new playback starts at full resolution');
});
test('the threshold follows the target frame rate',()=>{
  assert.equal(run(createPlaybackWatch(),0,40,33,true,60).slow,true);
  assert.equal(run(createPlaybackWatch(),0,40,33,true,30).slow,false);
});
