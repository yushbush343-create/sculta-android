// Clock-following authored mix. Position follows the model's animation time,
// not VFX wall time. The sink owns the native source and master routing.
export function createAudioSync({start,stop,time,threshold=.045}){
 let active=null,previous=null,lastCorrection=-Infinity;
 function reset(){if(active)stop();active=null;previous=null;lastCorrection=-Infinity;}
 function update({playing,position,duration,clip='',pcm,now,loop=false}){
  if(!playing||!pcm||!(duration>0)||!Number.isFinite(position)||position<0||!Number.isFinite(now)){reset();return {playing:false};}
  const length=pcm.samples.length/pcm.sampleRate;
  if(!(length>0)||position>=duration||position>=length){reset();return {playing:false};}
  const delta=previous?position-previous.position:0;
  const discontinuity=!previous||previous.clip!==clip||previous.pcm!==pcm||delta<-.001||Math.abs(delta-(now-previous.now)/1000)>.13;
  previous={position,clip,pcm,now};
  const offset=position;
  if(!active||discontinuity){if(active)stop();active=null;if(start(pcm,offset)){active={position:offset,clock:time(),pcm,clip};lastCorrection=now;}}
  else if(now-lastCorrection>=120){
    const clock=time(),predicted=active.position+(clock-active.clock),drift=offset-predicted;
    if(Math.abs(drift)>threshold){stop();active=null;if(start(pcm,offset)){active={position:offset,clock:time(),pcm,clip};lastCorrection=now;}}
  }
  return {playing:!!active,position:offset,loop};
 }
 return {update,reset};
}
