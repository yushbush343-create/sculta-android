// Deterministic bounded software composition of decoded video/image/render frames.
import {maskCoverage} from './media-mask.mjs';
import {normalizeSequence,sourceTick,evaluateClipChannels} from './media-sequence.mjs';
const clamp=v=>Math.max(0,Math.min(1,v));
const srgb=Float32Array.from({length:256},(_,i)=>{let x=i/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
const encode=x=>255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
const lerp=(a,b,t)=>a+(b-a)*t;
export function animatedClip(clip,tick){return {...clip,...evaluateClipChannels(clip,tick-clip.start)};}
// Where a clip sits in the frame: maps frame fractions to source fractions and back.
export function clipPlacement({width:w,height:h},clip,tick,sw,sh){
 const t=animatedClip(clip,tick).transform,canvasRatio=w/h,fit=clip.fit==='cover'?Math.max(w/sw,h/sh):Math.min(w/sw,h/sh),fw=sw*fit/w*t.scale,fh=sh*fit/h*t.scale,theta=-t.rotation*Math.PI/180,co=Math.cos(theta),si=Math.sin(theta);
 return{scale:fh,rotation:-t.rotation,
  toSource(x,y){const dx=(x-.5-t.x)*canvasRatio,dy=y-.5-t.y;return[(co*dx-si*dy)/canvasRatio/fw+.5,(si*dx+co*dy)/fh+.5];},
  toFrame(u,v){const a=(u-.5)*canvasRatio*fw,b=(v-.5)*fh;return[(co*a+si*b)/canvasRatio+.5+t.x,(co*b-si*a)+.5+t.y];}};
}
export async function composeFrame(input,tick,provider,{signal}={}){
 const d=normalizeSequence(input);if(!Number.isSafeInteger(tick)||tick<0)throw Error('Invalid composition time');const {width:w,height:h}=d;const premul=new Float32Array(w*h*4);
 for(const track of d.tracks){if(track.kind!=='video'||!track.enabled||track.mute)continue;const c=track.clips.find(c=>c.start<=tick&&tick<c.start+c.duration);if(!c)continue;if(signal?.aborted)throw Error('Composition cancelled');
 const asset=d.assets.find(a=>a.id===c.assetId),frame=await provider(asset,sourceTick(c,tick),{signal});if(!frame)throw Error('Missing media frame '+asset.id);
 const {width:sw,height:sh,rgba:src}=frame;if(!Number.isInteger(sw)||!Number.isInteger(sh)||sw<1||sh<1||sw*sh>16777216||!(src instanceof Uint8Array||src instanceof Uint8ClampedArray)||src.length!==sw*sh*4)throw Error('Invalid decoded media frame');
 const a=animatedClip(c,tick),t=a.transform,fx=a.color,ratio=sw/sh,canvasRatio=w/h,fit=c.fit==='cover'?Math.max(w/sw,h/sh):Math.min(w/sw,h/sh),fw=sw*fit/w,fh=sh*fit/h,theta=-t.rotation*Math.PI/180,co=Math.cos(theta),si=Math.sin(theta),progress=c.transition.duration?clamp((tick-c.start)/c.transition.duration):1,covered=c.mask&&maskCoverage(c.mask,sourceTick(c,tick),ratio,1/(h*fh*t.scale));
 for(let y=0;y<h;y++){if(signal?.aborted)throw Error('Composition cancelled');for(let x=0;x<w;x++){
  const dx=((x+.5)/w-.5-t.x)*canvasRatio,dy=(y+.5)/h-.5-t.y,u=(co*dx-si*dy)/canvasRatio/(fw*t.scale)+.5,v=(si*dx+co*dy)/(fh*t.scale)+.5;if(u<0||u>=1||v<0||v>=1||c.transition.kind==='wipe'&&u>progress)continue;
  const j=(Math.floor(v*sh)*sw+Math.floor(u*sw))*4,i=(y*w+x)*4,alpha=src[j+3]/255*a.opacity*(c.transition.kind==='fade'?progress:1)*(covered?covered(u,v):1),oldA=premul[i+3],A=alpha+oldA*(1-alpha);if(A<=0)continue;
  const gray=.2126*srgb[src[j]]+.7152*srgb[src[j+1]]+.0722*srgb[src[j+2]];
  for(let k=0;k<3;k++){const value=clamp((lerp(gray,srgb[src[j+k]],fx.saturation)-.5)*fx.contrast+.5+fx.brightness);premul[i+k]=value*alpha+premul[i+k]*(1-alpha);}premul[i+3]=A;
 }}
 }
 const rgba=new Uint8ClampedArray(w*h*4);for(let i=0;i<rgba.length;i+=4){const a=premul[i+3];if(a>0){for(let k=0;k<3;k++)rgba[i+k]=encode(clamp(premul[i+k]/a));rgba[i+3]=a*255;}}
 return{width:w,height:h,rgba};
}
