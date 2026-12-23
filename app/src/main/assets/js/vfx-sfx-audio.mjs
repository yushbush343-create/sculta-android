// Local preview player. No audio is created until an explicit unlock() call
// made by the UI's user gesture handler. Project data never contains audio buffers.
import { synthesizeSound } from './vfx-sfx-synth.mjs';

const MAX_VOICES = 16, MAX_CACHE_BYTES = 2 * 1024 * 1024, MAX_CACHE_COUNT = 12;
const SAMPLE_RATE = 22050, MAX_DELAY = 120, MAX_SAMPLES = SAMPLE_RATE * 12;
const finite = (n, fallback, lo, hi) => Number.isFinite(n) ? Math.max(lo, Math.min(hi,n)) : fallback;
const ignore = fn => { try { return fn(); } catch { return undefined; } };

export function createSfxAudio({ AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext, synthesize = synthesizeSound } = {}) {
  let context = null, master = null, limiter = null, disposed = false, unlocked = false, unlocking = null, volume = .8, bytes = 0;
  const cache = new Map(), voices = new Set();
  const running = () => !disposed && unlocked && context?.state === 'running';
  const clearCache = () => { cache.clear(); bytes = 0; };
  const close = ctx => { const result = ignore(() => ctx?.close()); result?.catch?.(() => {}); };
  function remove(voice, stop = false) {
    if (!voices.delete(voice)) return;
    voice.source.onended = null;
    if (stop) ignore(() => voice.source.stop());
    ignore(() => voice.source.disconnect());
    ignore(() => voice.gain.disconnect());
    ignore(() => voice.pan?.disconnect());
  }
  function stop() { for (const voice of voices) remove(voice, true); }
  function releaseContext() {
    stop(); clearCache();
    ignore(() => master?.disconnect()); ignore(() => limiter?.disconnect());
    close(context); context = master = limiter = null; unlocked = false;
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
      const audio = supplied ?? buffer(cue.sound);
      if (!audio || !Number.isFinite(offset) || offset < 0 || (supplied && offset >= audio.duration)) return false;
      if (voices.size >= MAX_VOICES) remove(voices.values().next().value,true);
      source = context.createBufferSource(); level = context.createGain();
      voice = {source,gain:level};
      voices.add(voice);
      source.buffer = audio; source.playbackRate.value = pitch; level.gain.value = gain;
      source.connect(level);
      if (Number.isFinite(cue.pan) && context.createStereoPanner) {voice.pan=context.createStereoPanner();voice.pan.pan.value=finite(cue.pan,0,-1,1);level.connect(voice.pan);voice.pan.connect(master);} else level.connect(master);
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
    unlock, stop,
    play(cue,delay=0) { return playBuffer(cue,delay); },
    playSamples(samples,sampleRate,offset=0) {
      if(!running()||!volume||!(samples instanceof Float32Array)||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000||!samples.length||samples.length>sampleRate*10||!Number.isFinite(offset)||offset<0||offset>=samples.length/sampleRate)return false;
      try {
        const b=context.createBuffer(1,samples.length,sampleRate);
        const data=b.getChannelData(0);
        for(let i=0;i<data.length;i++)data[i]=finite(samples[i],0,-1,1);
        return playBuffer({sound:'custom-preview',gain:1,pitch:1,enabled:true},0,b,offset);
      }catch{return false;}
    },
    setVolume(value) { volume = finite(value,volume,0,1); if(master) ignore(() => { master.gain.value = volume; }); },
    get enabled() { return running(); },
    dispose() { if(disposed)return; disposed=true; releaseContext(); }
  };
}
