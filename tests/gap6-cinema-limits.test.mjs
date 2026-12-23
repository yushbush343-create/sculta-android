import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,normalize,checkAudioFile,checkAudioDuration,trimHistory,HISTORY_AUDIO_CHARS} from '../app/src/main/assets/js/cinematic.mjs';

const MiB=1024*1024;
const entry=(name,chars)=>({value:{audio:{data:name.repeat(chars)}}});

test('audio files above 3 MiB are refused before they are read',()=>{
  checkAudioFile(3*MiB);
  assert.throws(()=>checkAudioFile(3*MiB+1),/up to 3 MiB/);
});
test('the largest accepted file still fits the project field, one byte group more does not',()=>{
  const sequence=data=>({...empty(),audio:{name:'a.wav',offset:0,duration:1,data}});
  const largest=Buffer.alloc(3*MiB).toString('base64');
  assert.equal(normalize(sequence(largest)).audio.data,largest);
  assert.throws(()=>normalize(sequence(largest+'AAAA')),/at most 3 MiB/);
});
test('audio longer than 2 minutes, or with no readable length, is refused',()=>{
  checkAudioDuration(120);
  for(const seconds of [120.001,NaN,Infinity]) assert.throws(()=>checkAudioDuration(seconds),/up to 2 minutes/);
});
test('undo keeps at most 32 edits',()=>{
  const history=Array.from({length:40},(_,i)=>({value:{n:i}}));
  trimHistory(history);
  assert.deepEqual([history.length,history[0].value.n],[32,8]);
});
test('undo drops the oldest edits once distinct audio passes the limit',()=>{
  const size=HISTORY_AUDIO_CHARS/2;
  const history=[entry('a',size),entry('b',size)];
  trimHistory(history);
  assert.equal(history.length,2,'exactly at the limit stays');
  history.push(entry('c',1));
  trimHistory(history);
  assert.deepEqual(history.map(h=>h.value.audio.data[0]),['b','c']);
});
test('edits sharing one audio file count it once; a single oversized entry stays undoable',()=>{
  const shared=Array.from({length:10},()=>entry('a',HISTORY_AUDIO_CHARS));
  trimHistory(shared);
  assert.equal(shared.length,10);
  const one=[entry('a',HISTORY_AUDIO_CHARS+1)];
  trimHistory(one);
  assert.equal(one.length,1);
  trimHistory([{value:null}]);
});
