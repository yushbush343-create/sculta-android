// Standalone offline preview budgets. Authored document and normal export stay
// untouched; these settings are an explicit rendering/quality choice.
import { normalizeAudioDocument, renderAudioDocument } from './vfx-audio-document.mjs';
import { processAudioEffects } from './vfx-audio-effects.mjs';
export const AUDIO_QUALITY=Object.freeze({
 low:Object.freeze({sampleRate:16000,tailSeconds:.25}),
 medium:Object.freeze({sampleRate:24000,tailSeconds:.75}),
 high:Object.freeze({sampleRate:48000,tailSeconds:2})
});
const MAX_SECONDS=10;
const finite=(v,lo,hi,name)=>{if(!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('Invalid audio '+name+'.');return v;};
export function renderAudioQuality(input,{quality='high',tail=0,ceiling=-1}={}){
 if(!Object.hasOwn(AUDIO_QUALITY,quality))throw new RangeError('Unknown audio quality.');
 finite(tail,0,MAX_SECONDS,'tail');if(ceiling!==null)finite(ceiling,-24,0,'ceiling');
 const settings=AUDIO_QUALITY[quality],doc=normalizeAudioDocument(input),sampleRate=Math.min(doc.sampleRate,settings.sampleRate);
 // Source render at selected rate, before effects. Padding is applied before the
 // authored DSP chain, so echoes/reverb can decay in reserved tail samples.
 const raw=renderAudioDocument({...doc,sampleRate,effects:[]});
 const tailFrames=Math.min(Math.round(Math.min(tail,settings.tailSeconds)*sampleRate),Math.max(0,MAX_SECONDS*sampleRate-raw.samples.length));
 const source=tailFrames?new Float32Array(raw.samples.length+tailFrames):raw.samples;
 if(tailFrames)source.set(raw.samples);
 let samples=processAudioEffects(source,sampleRate,doc.effects);
 // Master is separate to preserve the 16-stage authored-chain limit.
 if(ceiling!==null)samples=processAudioEffects(samples,sampleRate,[{type:'limiter',ceiling}]);
 let peak=0,energy=0,clipped=0;
 for(const x of samples){const a=Math.abs(x);peak=Math.max(peak,a);energy+=x*x;if(a>1)clipped++;}
 return {samples,sampleRate,metrics:{quality,sourceFrames:raw.samples.length,tailFrames,tailSeconds:tailFrames/sampleRate,pcmBytes:samples.byteLength,peak,rms:samples.length?Math.sqrt(energy/samples.length):0,clippedSamples:clipped}};
}
