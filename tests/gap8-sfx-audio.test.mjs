import test from 'node:test';
import assert from 'node:assert/strict';
import { createSfxAudio } from '../app/src/main/assets/js/vfx-sfx-audio.mjs';

function fake({blocked=false,pending=false,panner=true}={}) {
  const contexts=[], nodes=[];
  const node=(type, extra={})=>{const n={type,connected:[],disconnected:false,connect(to){this.connected.push(to);return to;},disconnect(){this.disconnected=true;},...extra};nodes.push(n);return n;};
  class AudioContext {
    constructor(){this.state='suspended';this.currentTime=3;this.destination={};contexts.push(this);}
    resume(){this.resumes=(this.resumes??0)+1;if(blocked)return Promise.reject(Error('blocked'));if(pending)return new Promise(resolve=>this.resolve=()=>{this.state='running';resolve();});this.state='running';return Promise.resolve();}
    close(){this.closed=(this.closed??0)+1;this.state='closed';return Promise.resolve();}
    createGain(){return node('gain',{gain:{value:1}});}
    createStereoPanner(){return node('pan',{pan:{value:0}});}
    createDynamicsCompressor(){return node('limiter',Object.fromEntries(['threshold','knee','ratio','attack','release'].map(k=>[k,{value:0}])));}
    createBuffer(ch,len,rate){this.buffers=(this.buffers??0)+1;const data=new Float32Array(len);return {ch,len,rate,duration:len/rate,getChannelData:()=>data};}
    createBufferSource(){return node('source',{playbackRate:{value:1},starts:[],start(t,...a){this.starts.push(a.length?[t,...a]:t);},stop(){this.stopped=true;}});}
  }
  if(!panner)AudioContext.prototype.createStereoPanner=undefined;
  return {AudioContext,contexts,nodes,sources:()=>nodes.filter(n=>n.type==='source')};
}
const cue=(sound='a',extra={})=>({id:'cue',sound,time:0,gain:1,pitch:1,enabled:true,...extra});
const make=(f,extra={})=>createSfxAudio({AudioContext:f.AudioContext,synthesize:()=>new Float32Array([0,.5,-.5]),...extra});

test('no autoplay: only explicit unlock constructs/resumes audio; scheduled voices use delay, gain, pitch', async()=>{
  const f=fake(),audio=make(f);assert.equal(audio.enabled,false);assert.equal(audio.play(cue()),false);assert.equal(f.contexts.length,0);
  assert.equal(await audio.unlock(),true);assert.equal(audio.enabled,true);assert.equal(f.contexts[0].resumes,1);
  audio.setVolume(.4);assert.equal(audio.play(cue('a',{gain:.5,pitch:1.5}),.2),true);
  const [s]=f.sources();assert.deepEqual(s.starts,[3.2]);assert.equal(s.playbackRate.value,1.5);assert.equal(s.connected[0].gain.value,.5);
  assert.equal(f.nodes[0].gain.value,.4);assert.equal(f.nodes[1].ratio.value,20);
  s.onended();assert.ok(s.disconnected&&s.connected[0].disconnected);audio.dispose();assert.equal(f.contexts[0].closed,1);
});
test('blocked or unsupported audio never throws, unlock can be retried',async()=>{
  const f=fake({blocked:true}),audio=make(f);assert.equal(await audio.unlock(),false);assert.equal(await audio.unlock(),false);
  assert.equal(f.contexts[0].resumes,2);assert.equal(audio.play(cue()),false);audio.dispose();
  const absent=createSfxAudio({AudioContext:null});assert.equal(await absent.unlock(),false);assert.equal(absent.play(cue()),false);absent.stop();absent.dispose();
});
test('pending unlock is shared and cannot revive disposed context',async()=>{
  const f=fake({pending:true}),audio=make(f),a=audio.unlock(),b=audio.unlock();assert.equal(a,b);assert.equal(f.contexts[0].resumes,1);
  assert.equal(audio.play(cue()),false);audio.dispose();f.contexts[0].resolve();assert.equal(await a,false);
  assert.equal(audio.enabled,false);assert.equal(await audio.unlock(),false);assert.equal(f.contexts[0].closed,1);
});
test('voice and LRU cache limits, future cancellation, natural end and reusable stop',async()=>{
  const f=fake(),audio=make(f);await audio.unlock();
  for(let i=0;i<20;i++)assert.equal(audio.play(cue('same'),i),true);
  assert.equal(f.contexts[0].buffers,1);assert.equal(f.sources().filter(n=>n.stopped).length,4);
  audio.stop();assert.ok(f.sources().every(n=>n.stopped&&n.disconnected));
  assert.equal(audio.enabled,true);for(let i=0;i<13;i++)audio.play(cue('s'+i));
  const b=f.contexts[0].buffers;audio.play(cue('s0'));assert.equal(f.contexts[0].buffers,b+1);
  audio.dispose();audio.dispose();assert.equal(f.contexts[0].closed,1);
});
test('disabled, muted, invalid, suspended and synth failures do not allocate voices',async()=>{
  const f=fake(),audio=make(f,{synthesize:id=>{if(id==='bad')throw Error('unknown');return new Float32Array([NaN,2,-2]);}});await audio.unlock();
  assert.equal(audio.play(cue('a',{enabled:false})),false);assert.equal(audio.play(cue('a'),Infinity),false);
  assert.equal(audio.play(cue('a'),-1),false);assert.equal(audio.play(cue('bad')),false);
  audio.setVolume(0);assert.equal(audio.play(cue('a')),false);audio.setVolume(1);
  f.contexts[0].state='suspended';assert.equal(audio.enabled,false);assert.equal(audio.play(cue('a')),false);
  await audio.unlock();assert.equal(audio.play(cue()),true);assert.deepEqual([...f.sources()[0].buffer.getChannelData()], [0,1,-1]);audio.dispose();
});

test('custom PCM playback owns its sample copy, honors offset and avoids allocations for invalid requests',async()=>{
  const f=fake(),audio=make(f);const pcm=new Float32Array(8000).fill(.3);
  assert.equal(audio.playSamples(pcm,8000),false);
  await audio.unlock();assert.equal(audio.playSamples(pcm,8000,.25),true);
  const [source]=f.sources();assert.deepEqual(source.starts,[[3,.25]]);assert.equal(source.buffer.rate,8000);assert.equal(source.buffer.duration,1);
  pcm.fill(0);assert.ok(source.buffer.getChannelData()[0]>.29);
  const count=f.contexts[0].buffers;
  assert.equal(audio.playSamples(pcm,8000,1),false);assert.equal(audio.playSamples(pcm,8000,-.1),false);
  assert.equal(audio.playSamples(pcm,8000,NaN),false);assert.equal(audio.playSamples(pcm,7999),false);
  assert.equal(audio.playSamples(pcm,48001),false);assert.equal(audio.playSamples(new Float32Array(80001),8000),false);
  assert.equal(f.contexts[0].buffers,count);assert.equal(f.sources().length,1);
  audio.setVolume(0);assert.equal(audio.playSamples(pcm,8000),false);assert.equal(f.contexts[0].buffers,count);
  audio.stop();assert.ok(source.stopped&&source.disconnected);audio.dispose();
});
test('stereo pan clamps, connects and disconnects correctly; old API fallback plays mono',async()=>{
  const f=fake(),audio=make(f);await audio.unlock();
  assert.equal(audio.play(cue('a',{pan:2})),true);
  const [s]=f.sources(),level=s.connected[0],pan=level.connected[0];
  assert.equal(pan.type,'pan');assert.equal(pan.pan.value,1);assert.equal(pan.connected[0],f.nodes[0]);
  s.onended();assert.equal(pan.disconnected,true);assert.equal(level.disconnected,true);
  audio.play(cue('a',{pan:-2}));const last=f.sources().at(-1);assert.equal(last.connected[0].connected[0].pan.value,-1);
  audio.stop();assert.ok(last.connected[0].connected[0].disconnected);audio.dispose();
  const older=fake({panner:false}),fallback=make(older);await fallback.unlock();
  assert.equal(fallback.play(cue('a',{pan:.4})),true);
  assert.equal(older.sources()[0].connected[0].connected[0],older.nodes[0]);fallback.dispose();
});
