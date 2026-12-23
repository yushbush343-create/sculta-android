import test from 'node:test'; import assert from 'node:assert/strict';
import {createAudioSync} from '../app/src/main/assets/js/vfx-audio-sync.mjs';
test('mix follows model play, pause, seek, loop, clip change, drift and end',()=>{
 const pcm={samples:new Float32Array(8000*3),sampleRate:8000};let clock=0,starts=[],stops=0;
 const s=createAudioSync({start:(p,offset)=>{starts.push(offset);return true;},stop:()=>stops++,time:()=>clock});
 const frame=(position,now,extra={})=>s.update({playing:true,position,duration:2,clip:'walk',pcm,now,...extra});
 frame(.2,0);clock=.1;frame(.3,100);assert.deepEqual(starts,[.2]);
 clock=.3;frame(.4,200);assert.deepEqual(starts,[.2,.4]);assert.equal(stops,1);
 frame(1.8,210);assert.equal(starts.at(-1),1.8);frame(.05,220);assert.equal(starts.at(-1),.05);
 frame(.05,230,{playing:false});assert.ok(stops>=4);const n=starts.length;frame(1,240,{playing:false});assert.equal(starts.length,n);
 frame(1,250);frame(1,260,{clip:'run'});assert.equal(starts.at(-1),1);frame(2,270);assert.equal(s.update({playing:false}).playing,false);
});
test('failed audio start retries later without fake active state',()=>{
 let called=0;const pcm={samples:new Float32Array(8000),sampleRate:8000};
 const s=createAudioSync({start:()=>++called>1,stop(){},time:()=>0});
 const a={playing:true,position:.1,duration:1,pcm,now:0};
 assert.equal(s.update(a).playing,false);assert.equal(s.update({...a,position:.2,now:100}).playing,true);
});
