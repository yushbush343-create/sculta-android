// Local preview player. No audio is created until an explicit unlock() call
// made by the UI's user gesture handler. Project data never contains audio buffers.
import { synthesizeSound } from './vfx-sfx-synth.mjs';

const MAX_VOICES = 16, MAX_CACHE_BYTES = 2 * 1024 * 1024, MAX_CACHE_COUNT = 12;
const SAMPLE_RATE = 22050, MAX_DELAY = 120, MAX_SAMPLES = SAMPLE_RATE * 12;
const finite = (n, fallback, lo, hi) => Number.isFinite(n) ? Math.max(lo, Math.min(hi,n)) : fallback;
const ignore = fn => { try { return fn(); } catch { return undefined; } };

export function createSfxAudio({ AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext, synthesize = synthesizeSound } = {}) {
  let context = null, master = null, limiter = null, reverb = null, disposed = false, unlocked = false, unlocking = null, volume = .8, bytes = 0;
  let syncBuffer=null;
  const cache = new Map(), voices = new Set();
  const running = () => !disposed && unlocked && context?.state === 'running';
  const clearCache = () => { cache.clear(); bytes = 0; };
  const close = ctx => { const result = ignore(() => ctx?.close()); result?.catch?.(() => {}); };
  const positionOf = v => (Array.isArray(v)||ArrayBuffer.isView(v)) && v.length===3 && [...v].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6) ? [...v] : null;
  function room() {
    if(reverb)return reverb;
    if(typeof context.createConvolver !== 'function')return null;
    let node;
    try {
      node=context.createConvolver();
      const size=Math.round(SAMPLE_RATE*.7), impulse=context.createBuffer(1,size,SAMPLE_RATE),data=impulse.getChannelData(0);
      // Fixed small-room impulse response: deterministic decaying noise and
      // three early reflections. A single convolver is shared by all voices.
      let seed=0x715c3d;
      for(let i=0;i<size;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const t=i/SAMPLE_RATE;data[i]=(seed/4294967296*2-1)*Math.exp(-t*9)*.12;}
      data[0]=0;for(const [at,gain] of [[.021,.34],[.043,.22],[.071,.13]])data[Math.round(at*SAMPLE_RATE)]+=gain;
      node.buffer=impulse;node.connect(master);reverb=node;return node;
    }catch{ignore(()=>node?.disconnect());return null;}
  }
  function param(p,value,immediate=false){
    if(!p)return;
    if(!immediate&&typeof p.setTargetAtTime==='function') {
      // One target per active param: remove future automation first so the
      // number of scheduled events stays bounded during long moving effects.
      p.cancelScheduledValues?.(context.currentTime);p.setTargetAtTime(value,context.currentTime,.035);
    } else p.value=value;
  }
  function applySpatial(voice,state={},immediate=false) {
    const prior=voice.spatialState??{gain:1,pan:0,pitch:1,occlusion:0,reverb:0};
    const next={gain:finite(state.gain,prior.gain,0,1),pan:finite(state.pan,prior.pan,-1,1),pitch:finite(state.pitch,prior.pitch,.5,2),
      occlusion:finite(state.occlusion,prior.occlusion,0,1),reverb:finite(state.reverb,prior.reverb,0,1)};
    const at=positionOf(state.position);if(at)voice.position=at;
    // Occlusion is a material-agnostic approximation: low-pass plus level loss.
    param(voice.gain.gain,voice.baseGain*next.gain*(1-.65*next.occlusion),immediate);
    param(voice.source.playbackRate,finite(voice.basePitch*next.pitch,1,.5,2),immediate);
    param(voice.pan?.pan,next.pan,immediate);
    param(voice.filter?.frequency,12000*(1-next.occlusion)+700*next.occlusion,immediate);
    param(voice.wet?.gain,next.reverb,immediate);
    voice.spatialState=next;
  }
  function updateSpatial(resolve) {
    if(!running()||typeof resolve!=='function')return 0;
    let updated=0;
    for(const voice of voices)if(voice.spatial){
      // A resolver can fail for a disappeared scene source; leave its last
      // position and state rather than disconnect a still audible event.
      const state=ignore(()=>resolve({id:voice.id,emitter:voice.emitter,position:voice.position?.slice()??null}));
      if(!state||typeof state!=='object')continue;
      if(ignore(()=>{applySpatial(voice,state);return true;}))updated++;
    }
    return updated;
  }
  function remove(voice, stop = false) {
    if (!voices.delete(voice)) return;
    voice.source.onended = null;
    if (stop) ignore(() => voice.source.stop());
    ignore(() => voice.source.disconnect());
    ignore(() => voice.gain.disconnect());
    ignore(() => voice.pan?.disconnect());
    ignore(() => voice.filter?.disconnect());
    ignore(() => voice.wet?.disconnect());
  }
  function stop() { for (const voice of voices) remove(voice, true); ignore(()=>reverb?.disconnect()); reverb=null; }
  function releaseContext() {
    syncBuffer=null;
    stop(); clearCache();
    ignore(() => master?.disconnect()); ignore(() => limiter?.disconnect()); ignore(()=>reverb?.disconnect());
    close(context); context = master = limiter = reverb = null; unlocked = false;
  }
  function create() {
    context = new AudioContext();
    master = context.createGain(); master.gain.value = volume;
    // Conservative bounded master gain and a compressor to limit dense layered
    // cues. A missing compressor means audio unavailable, not unclipped output.
    limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -9; limiter.knee.value = 0;
    limiter.ratio.value = 20; limiter.attack.value = .003; limiter.release.value = .08;
    master.connect(limiter); limiter.connect(context.destination);
  }
  function unlock() {
    if (disposed || typeof AudioContext !== 'function') return Promise.resolve(false);
    if (running()) return Promise.resolve(true);
    if (unlocking) return unlocking;
    let ctx;
    try {
      if (context?.state === 'closed') releaseContext();
      if (!context) create();
      ctx = context;
      // Invoke resume() synchronously in the gesture call stack, not in .then.
      const resumed = ctx.state === 'running' ? undefined : ctx.resume();
      const task = Promise.resolve(resumed).then(() => {
        if (disposed || context !== ctx || ctx.state !== 'running') return false;
        unlocked = true; return true;
      }).catch(() => false).finally(() => { if (unlocking === task) unlocking = null; });
      unlocking = task;
      return task;
    } catch {
      releaseContext();
      return Promise.resolve(false);
    }
  }
  function buffer(sound) {
    if (cache.has(sound)) { const item = cache.get(sound); cache.delete(sound); cache.set(sound,item); return item.buffer; }
    const wave = synthesize(sound, { sampleRate: SAMPLE_RATE, seed: 1 });
    if (!(wave instanceof Float32Array) || !wave.length || wave.length > MAX_SAMPLES) return null;
    // AudioBuffer copies are cached only while within the fixed byte budget.
    const generated = context.createBuffer(1, wave.length, SAMPLE_RATE);
    const data = generated.getChannelData(0);
    for (let i = 0; i < wave.length; i++) data[i] = finite(wave[i], 0, -1, 1);
    const size = data.byteLength;
    if (size <= MAX_CACHE_BYTES) {
      while (cache.size >= MAX_CACHE_COUNT || bytes + size > MAX_CACHE_BYTES) {
        const first = cache.keys().next().value;
        bytes -= cache.get(first).size; cache.delete(first);
      }
      cache.set(sound,{buffer:generated,size}); bytes += size;
    }
    return generated;
  }
  function playBuffer(cue, delay = 0, supplied = null, offset = 0) {
    if (!running() || !cue || cue.enabled === false || typeof cue.sound !== 'string' || !cue.sound || !Number.isFinite(delay) || delay < 0 || delay > MAX_DELAY) return false;
    const gain = finite(cue.gain, 1, 0, 1), pitch = finite(cue.pitch,1,.5,2);
    if (!gain || !volume) return false;
    let voice, source, level;
    try {
      const priority=finite(cue.priority,0,-100,100);
      let victim=null;
      if (voices.size >= MAX_VOICES) {
        // Prefer existing higher priority voices; among equal priority preserve
        // the historical oldest-first eviction policy.
        for(const v of voices)if(!victim||v.priority<victim.priority)victim=v;
        if(victim.priority>priority)return false;
      }
      const audio = supplied ?? buffer(cue.sound);
      if (!audio || !Number.isFinite(offset) || offset < 0 || (supplied && offset >= audio.duration)) return false;
      if(victim)remove(victim,true);
      source = context.createBufferSource(); level = context.createGain();
      voice = {source,gain:level,priority,spatial:cue.spatial===true,id:cue.id??null,emitter:cue.emitter??null,position:positionOf(cue.position),baseGain:gain,basePitch:pitch};
      voices.add(voice);
      source.buffer = audio; source.playbackRate.value = pitch; level.gain.value = gain;
      source.connect(level);
      let output=level;
      if(voice.spatial&&typeof context.createBiquadFilter==='function'){
        voice.filter=context.createBiquadFilter();voice.filter.type='lowpass';voice.filter.Q.value=.5;output.connect(voice.filter);output=voice.filter;
      }
      if ((voice.spatial||Number.isFinite(cue.pan)) && typeof context.createStereoPanner==='function') {
        voice.pan=context.createStereoPanner();voice.pan.pan.value=finite(cue.pan,0,-1,1);output.connect(voice.pan);output=voice.pan;
      }
      output.connect(master);
      if(voice.spatial){
        const convolution=room();
        if(convolution){voice.wet=context.createGain();voice.wet.gain.value=0;output.connect(voice.wet);voice.wet.connect(convolution);}
        applySpatial(voice,cue.spatialState??{},true);
      }
      source.onended = () => remove(voice);
      if (supplied) source.start(context.currentTime + delay, offset); else source.start(context.currentTime + delay);
      return true;
    } catch {
      if (voice) remove(voice,true);
      else { ignore(() => source?.disconnect()); ignore(() => level?.disconnect()); }
      return false;
    }
  }
  return {
    unlock, stop, updateSpatial,
    play(cue,delay=0) { return playBuffer(cue,delay); },
    get currentTime(){return context?.currentTime??0;},
    stopVoice(id){for(const voice of voices)if(voice.id===id)remove(voice,true);},
    playSamples(samples,sampleRate,offset=0,options={}) {
      if(!running()||!volume||!(samples instanceof Float32Array)||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000||!samples.length||samples.length>sampleRate*10||!Number.isFinite(offset)||offset<0||offset>=samples.length/sampleRate)return false;
      try {
        let b;
        if(options.id==='model-sync'&&syncBuffer?.samples===samples&&syncBuffer.rate===sampleRate)b=syncBuffer.buffer;
        else {
          b=context.createBuffer(1,samples.length,sampleRate);const data=b.getChannelData(0);
          for(let i=0;i<data.length;i++)data[i]=finite(samples[i],0,-1,1);
          if(options.id==='model-sync')syncBuffer={samples,rate:sampleRate,buffer:b};
        }
        return playBuffer({sound:'custom-preview',gain:1,pitch:1,enabled:true,id:options.id??null,priority:options.priority??0},0,b,offset);
      }catch{return false;}
    },
    setVolume(value) { volume = finite(value,volume,0,1); if(master) ignore(() => { master.gain.value = volume; }); },
    get enabled() { return running(); },
    dispose() { if(disposed)return; disposed=true; releaseContext(); }
  };
}
