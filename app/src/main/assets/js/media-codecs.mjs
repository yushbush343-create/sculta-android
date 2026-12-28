import {muxWebM,muxMp4} from './media-mux.mjs';
const DEFAULT_LIMIT=25*1024*1024;
function check(ok,message){if(!ok)throw Error(message);}
function fpsValue(fps=30){const f=typeof fps==='number'?{num:fps,den:1}:fps;check(Number.isSafeInteger(f?.num)&&Number.isSafeInteger(f?.den)&&f.num>0&&f.den>0&&f.num<=1000000&&f.den<=1000000&&f.num/f.den>=1&&f.num/f.den<=120,'Invalid rational frame rate.');return {num:f.num,den:f.den};}
export function frameTimestamp(frame,fps=30){const f=fpsValue(fps);check(Number.isSafeInteger(frame)&&frame>=0&&frame<=1000000,'Invalid frame index.');return Number((BigInt(frame)*BigInt(f.den)*1000000n+BigInt(Math.floor(f.num/2)))/BigInt(f.num));}
export const frameDuration=(i,fps)=>frameTimestamp(i+1,fps)-frameTimestamp(i,fps);
export function normalizeMediaSettings(o={}){
 const format=o.format??'webm',width=o.width??640,height=o.height??360,fps=fpsValue(o.fps),frameCount=o.frameCount??1,maxBytes=o.maxBytes??DEFAULT_LIMIT;
 check(['webm','mp4'].includes(format),'Unsupported media export format.');
 check(Number.isInteger(width)&&Number.isInteger(height)&&width>=2&&height>=2&&width%2===0&&height%2===0&&width<=3840&&height<=2160,'Choose positive even media dimensions up to 3840×2160.');
 check(Number.isSafeInteger(frameCount)&&frameCount>=1&&frameCount<=72000,'Frame count exceeds export budget.');
 check(frameTimestamp(frameCount,fps)<=0xffffffff,'Media duration exceeds supported container timestamp budget.');
 check(Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=256*1024*1024,'Invalid media output budget.');
 const videoBitrate=o.videoBitrate??2500000,audioBitrate=o.audioBitrate??128000;
 check(Number.isSafeInteger(videoBitrate)&&videoBitrate>=10000&&videoBitrate<=80000000,'Invalid video bitrate.');
 check(Number.isSafeInteger(audioBitrate)&&audioBitrate>=16000&&audioBitrate<=320000,'Invalid audio bitrate.');
 const audioRate=o.audioRate??48000,audioChannels=o.audioChannels??2;
 check(Number.isInteger(audioRate)&&audioRate>=8000&&audioRate<=48000&&[1,2].includes(audioChannels),'Invalid audio encoding settings.');
 return {format,width,height,fps,frameCount,maxBytes,videoBitrate,audioBitrate,audioRate,audioChannels};
}
function configs(o,format){
 return {video:{codec:format==='mp4'?(o.width*o.height>1280*720||o.width*o.height*o.fps.num/o.fps.den>1280*720*30?'avc1.42002a':'avc1.42001f'):'vp8',width:o.width,height:o.height,bitrate:o.videoBitrate,framerate:o.fps.num/o.fps.den,latencyMode:'realtime',hardwareAcceleration:'no-preference',...(format==='mp4'?{avc:{format:'avc'}}:{})},
 audio:{codec:format==='mp4'?'mp4a.40.2':'opus',sampleRate:format==='webm'?48000:o.audioRate,numberOfChannels:o.audioChannels,bitrate:o.audioBitrate}};
}
async function support(Encoder,config){if(typeof Encoder?.isConfigSupported!=='function')return false;try{return !!(await Encoder.isConfigSupported(config)).supported;}catch{return false;}}
export async function probeMediaCodecs(options={},platform=globalThis){
 const o=normalizeMediaSettings({...options,format:'webm',frameCount:1}),result={};
 for(const format of ['mp4','webm']){
  const c=configs(o,format),video=await support(platform.VideoEncoder,c.video),audio=await support(platform.AudioEncoder,c.audio);
  result[format]={supported:video&&(options.audio===false||audio),video,audio,videoConfig:c.video,audioConfig:c.audio,reason:video&&(options.audio===false||audio)?null:!platform.VideoEncoder?'WebCodecs unavailable.':!video?'Requested video encoder unavailable.':'Requested audio encoder unavailable.'};
 }
 return result;
}
const abort=signal=>{if(signal?.aborted)throw new DOMException('Media export cancelled','AbortError');};
const yieldTask=()=>new Promise(r=>setTimeout(r,0));
function chunkRecord(chunk){const data=new Uint8Array(chunk.byteLength);chunk.copyTo(data);return {timestamp:chunk.timestamp,duration:chunk.duration??1,data,key:chunk.type==='key'};}
function copyDescription(meta){const d=meta?.decoderConfig?.description;return d?new Uint8Array(d instanceof ArrayBuffer?d:d.buffer,d.byteOffset??0,d.byteLength).slice():null;}
function frameFrom(source,o,timestamp,duration){
 if(source?.rgba instanceof Uint8Array||source?.rgba instanceof Uint8ClampedArray){
  check(source.width===o.width&&source.height===o.height&&source.rgba.length===o.width*o.height*4,'Frame has wrong dimensions.');
  return new VideoFrame(source.rgba,{format:'RGBA',codedWidth:o.width,codedHeight:o.height,timestamp,duration});
 }
 return new VideoFrame(source,{timestamp,duration,alpha:'discard'});
}
function audioSample(input,channel,index,rate){
 const p=index*input.rate/rate,i=Math.floor(p),x=p-i;
 const data=channel===1?(input.right??input.left):input.left;
 return (data[i]??0)*(1-x)+(data[i+1]??0)*x;
}
async function flushEncoder(encoder,signal){abort(signal);await encoder.flush();abort(signal);}
// Flushing an Opus encoder midstream can pad its internal frames and emit
// overlapping timestamps. Drain only the submission queue between batches;
// flush exactly once at end of a continuous stream.
async function backpressure(encoder,limit,checkError){
 while(encoder.encodeQueueSize>limit){checkError();await yieldTask();}
}

export async function encodeMedia(options){
 const o=normalizeMediaSettings(options),{frameAt,audio,onProgress,signal}=options;
 check(typeof frameAt==='function','Frame provider required.');abort(signal);
 const duration=frameTimestamp(o.frameCount,o.fps),withAudio=audio!=null;
 if(withAudio){
  // `block(first,n)` hands out a long mix piece by piece, already at the encoder's rate.
  if(audio.block)check(Number.isSafeInteger(audio.length)&&audio.length>0,'Invalid audio PCM source.');else{
  check(audio.left instanceof Float32Array&&(!audio.right||audio.right instanceof Float32Array)&&(!audio.right||audio.right.length===audio.left.length)&&Number.isInteger(audio.rate)&&audio.rate>=8000&&audio.rate<=96000&&audio.left.length>0,'Invalid audio PCM source.');
  check(audio.left.every(Number.isFinite)&&(!audio.right||audio.right.every(Number.isFinite)),'Audio PCM contains non-finite samples.');}
 }
 const caps=await probeMediaCodecs({...o,audio:withAudio}),chosen=caps[o.format];
 check(chosen.supported,chosen.reason??'Codec unavailable.');
 const v=[],a=[];let encoded=0,error=null,videoConfig=null,audioConfig=null;
 function add(list,chunk,meta,kind){
  if(error)return;
  try{
   encoded+=chunk.byteLength;if(encoded>o.maxBytes)throw Error('Encoded media exceeds output budget.');
   const record=chunkRecord(chunk);list.push(record);
   const d=copyDescription(meta);if(d){if(kind==='video')videoConfig=d;else audioConfig=d;}
  }catch(e){error=e;}
 }
 const videoEncoder=new VideoEncoder({output:(chunk,meta)=>add(v,chunk,meta,'video'),error:e=>error=e});
 let audioEncoder=null;
 const checkError=()=>{if(error)throw error;abort(signal);};
 const cancel=()=>{try{videoEncoder.close();}catch{}try{audioEncoder?.close();}catch{}};
 signal?.addEventListener('abort',cancel,{once:true});
 try{
  videoEncoder.configure(chosen.videoConfig);
  for(let i=0;i<o.frameCount;i++){
   checkError();const timestamp=frameTimestamp(i,o.fps),dt=frameDuration(i,o.fps);
   const source=await frameAt(i,{timestamp,duration:dt,signal});checkError();
   const frame=frameFrom(source,o,timestamp,dt);
   try{check(frame.codedWidth===o.width&&frame.codedHeight===o.height,'Frame dimensions differ from export settings.');videoEncoder.encode(frame,{keyFrame:i===0||i%Math.max(1,Math.round(o.fps.num/o.fps.den*2))===0});}
   finally{frame.close();}
   if(videoEncoder.encodeQueueSize>4)await backpressure(videoEncoder,4,checkError);
   onProgress?.({stage:'video',completed:i+1,total:o.frameCount,fraction:(i+1)/o.frameCount*(withAudio?.8:.95)});if(i%4===3)await yieldTask();
  }
  await flushEncoder(videoEncoder,signal);checkError();check(v.length===o.frameCount,'Encoder dropped video frames.');
  for(let i=0;i<v.length;i++){check(v[i].timestamp===frameTimestamp(i,o.fps),'Encoder reordered or altered frame timestamps.');v[i].duration=frameDuration(i,o.fps);}
  if(withAudio){
   audioEncoder=new AudioEncoder({output:(chunk,meta)=>add(a,chunk,meta,'audio'),error:e=>error=e});audioEncoder.configure(chosen.audioConfig);
   const sampleRate=chosen.audioConfig.sampleRate,channels=chosen.audioConfig.numberOfChannels,count=Math.round(duration*sampleRate/1e6),block=chosen.audioConfig.codec==='opus'?960:1024;
   check(!audio.block||audio.rate===sampleRate,'Mix the audio at '+sampleRate+' Hz.');
   for(let offset=0;offset<count;offset+=block){
    checkError();const n=Math.min(block,count-offset),pcm=new Float32Array(n*channels);
    if(audio.block){const mix=audio.block(offset,n);for(let ch=0;ch<channels;ch++)pcm.set(ch?mix.right:mix.left,ch*n);}
    else for(let ch=0;ch<channels;ch++)for(let i=0;i<n;i++)pcm[ch*n+i]=Math.max(-1,Math.min(1,audioSample(audio,ch,offset+i,sampleRate)));
    const data=new AudioData({format:'f32-planar',sampleRate,numberOfFrames:n,numberOfChannels:channels,timestamp:Math.round(offset*1e6/sampleRate),data:pcm});
    try{audioEncoder.encode(data);}finally{data.close();}
    if(audioEncoder.encodeQueueSize>8)await backpressure(audioEncoder,8,checkError);
    onProgress?.({stage:'audio',completed:offset+n,total:count,fraction:.8+.15*(offset+n)/count});if(offset%(block*8)===0)await yieldTask();
   }
   await flushEncoder(audioEncoder,signal);checkError();check(a.length>0,'No audio packets encoded.');
  }
  const args={...o,video:v,audio:a,duration,videoConfig,audioConfig,videoCodec:chosen.videoConfig.codec,audioRate:chosen.audioConfig.sampleRate,audioChannels:chosen.audioConfig.numberOfChannels};
  const output=o.format==='mp4'?muxMp4(args):muxWebM(args);onProgress?.({stage:'mux',completed:1,total:1,fraction:1});return output;
 }catch(e){abort(signal);throw e;}finally{signal?.removeEventListener('abort',cancel);cancel();}
}

// Bounded ISO BMFF metadata inspection (not a demuxer). Track handler decides
// M4A/audio-only vs MP4/video, not potentially ambiguous ftyp brand.
export function inspectIsoBmff(input){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
 check(bytes.byteLength>=8&&bytes.byteLength<=256*1024*1024,'Invalid ISO media length.');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const ascii=(at,n)=>String.fromCharCode(...bytes.subarray(at,at+n));
 let count=0;
 function boxes(start,end){
  const list=[];let at=start;
  while(at<end){
   check(++count<=20000&&at+8<=end,'Invalid ISO media box header.');
   let length=view.getUint32(at),head=8;const type=ascii(at+4,4);
   if(length===1){check(at+16<=end,'Invalid extended box size.');const hi=view.getUint32(at+8),lo=view.getUint32(at+12);length=hi*2**32+lo;head=16;}
   if(length===0)length=end-at;
   check(Number.isSafeInteger(length)&&length>=head&&length<=end-at,'Invalid ISO media box size.');
   list.push({type,start:at+head,end:at+length});at+=length;
  }
  return list;
 }
 const roots=boxes(0,bytes.length),moov=roots.find(b=>b.type==='moov');
 check(moov,'ISO media movie box missing.');
 const tracks=[];
 for(const trak of boxes(moov.start,moov.end).filter(b=>b.type==='trak')){
  const parts=boxes(trak.start,trak.end),mdia=parts.find(b=>b.type==='mdia'),tkhd=parts.find(b=>b.type==='tkhd');if(!mdia)continue;
  const media=boxes(mdia.start,mdia.end),hdlr=media.find(b=>b.type==='hdlr'),mdhd=media.find(b=>b.type==='mdhd'),minf=media.find(b=>b.type==='minf');
  if(!hdlr||hdlr.start+12>hdlr.end)continue;
  const handler=ascii(hdlr.start+8,4);if(!['vide','soun'].includes(handler))continue;
  const type=handler==='vide'?'video':'audio',track={type};
  if(mdhd){const a=mdhd.start,version=bytes[a];let timescale,duration;
   if(version===0&&a+20<=mdhd.end){timescale=view.getUint32(a+12);duration=view.getUint32(a+16);}
   else if(version===1&&a+32<=mdhd.end){timescale=view.getUint32(a+20);duration=view.getUint32(a+24)*2**32+view.getUint32(a+28);}
   if(timescale>0&&Number.isSafeInteger(duration)){track.duration=duration/timescale;track.timescale=timescale;}
  }
  if(tkhd&&tkhd.end-tkhd.start>=8&&type==='video'){track.width=view.getUint32(tkhd.end-8)/65536;track.height=view.getUint32(tkhd.end-4)/65536;}
  if(minf){const stbl=boxes(minf.start,minf.end).find(b=>b.type==='stbl');
   if(stbl){const stsd=boxes(stbl.start,stbl.end).find(b=>b.type==='stsd');
    if(stsd&&stsd.start+8<=stsd.end){const entry=boxes(stsd.start+8,stsd.end)[0];if(entry){track.codec=entry.type;
     if(type==='audio'&&entry.start+28<=entry.end){track.channels=view.getUint16(entry.start+16);track.sampleRate=view.getUint32(entry.start+24)/65536;}
    }}
   }
  }
  tracks.push(track);
 }
 check(tracks.length>0,'ISO media has no supported audio or video tracks.');
 const kind=tracks.some(t=>t.type==='video')?'video':'audio';return {kind,mime:kind==='video'?'video/mp4':'audio/mp4',tracks,duration:Math.max(0,...tracks.map(t=>t.duration??0))};
}

// Bounded EBML metadata inspection; skips packet data and reads Tracks only.
// Unknown-sized live segments/clusters are accepted, but metadata must precede
// an unknown-sized cluster because its ending offset is not declared.
export function inspectWebM(input){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 check(bytes.length>=5&&bytes.length<=256*1024*1024,'Invalid EBML media length.');
 let count=0;
 const vint=(at,end,max,strip)=>{
  check(at<end&&bytes[at]!==0,'Invalid EBML integer.');
  let n=1,mask=128;while(!(bytes[at]&mask)){n++;mask>>=1;}
  check(n<=max&&at+n<=end,'Invalid EBML integer width.');
  let value=strip?bytes[at]& (mask-1):bytes[at],unknown=strip&&value===mask-1;
  for(let i=1;i<n;i++){unknown=unknown&&bytes[at+i]===255;value=value*256+bytes[at+i];}
  check(unknown||Number.isSafeInteger(value),'EBML integer exceeds safe range.');
  return {value,n,unknown};
 };
 function* elements(start,end){for(let at=start;at<end;){
  check(++count<=100000,'EBML metadata element budget exceeded.');
  const tag=vint(at,end,4,false),size=vint(at+tag.n,end,8,true),a=at+tag.n+size.n,b=size.unknown?end:a+size.value;
  check(b<=end&&b>=a,'Invalid EBML element size.');
  yield {tag:tag.value,a,b,unknown:size.unknown};at=b;
 }}
 const ascii=e=>{check(e.b-e.a<=128,'EBML text exceeds budget.');return String.fromCharCode(...bytes.subarray(e.a,e.b));};
 const uint=e=>{check(e.b-e.a>0&&e.b-e.a<=7,'Invalid EBML unsigned integer.');let n=0;for(let i=e.a;i<e.b;i++)n=n*256+bytes[i];check(Number.isSafeInteger(n),'EBML number exceeds safe range.');return n;};
 const float=e=>{const n=e.b-e.a;check(n===4||n===8,'Invalid EBML float.');const value=n===4?view.getFloat32(e.a):view.getFloat64(e.a);check(Number.isFinite(value)&&value>=0,'Invalid EBML numeric metadata.');return value;};
 const roots=elements(0,bytes.length),header=roots.next().value;
 check(header?.tag===0x1a45dfa3&&!header.unknown,'EBML header missing.');
 const doc=[...elements(header.a,header.b)].find(e=>e.tag===0x4282);
 check(doc&&ascii(doc)==='webm','Unsupported EBML document type.');
 let segment;for(const e of roots){if(e.tag===0x18538067){segment=e;break;}}
 check(segment,'EBML segment missing.');
 let duration=0,scale=1000000;const tracks=[];
 for(const e of elements(segment.a,segment.b)){
  if(e.tag===0x1549a966&&!e.unknown){for(const x of elements(e.a,e.b)){if(x.tag===0x2ad7b1)scale=uint(x);else if(x.tag===0x4489)duration=float(x);}}
  if(e.tag===0x1654ae6b&&!e.unknown){for(const entry of elements(e.a,e.b)){
   if(entry.tag!==0xae||entry.unknown)continue;
   const track={};
   for(const x of elements(entry.a,entry.b)){
    if(x.tag===0x83){const t=uint(x);track.type=t===1?'video':t===2?'audio':null;}
    else if(x.tag===0x86)track.codec=ascii(x);
    else if(x.tag===0xe0){for(const y of elements(x.a,x.b)){if(y.tag===0xb0)track.width=uint(y);else if(y.tag===0xba)track.height=uint(y);}}
    else if(x.tag===0xe1){for(const y of elements(x.a,x.b)){if(y.tag===0x9f)track.channels=uint(y);else if(y.tag===0xb5)track.sampleRate=float(y);}}
   }
   if(track.type)tracks.push(track);check(tracks.length<=128,'EBML track budget exceeded.');
  }}
  if(e.tag===0x1f43b675&&e.unknown)break;
 }
 check(tracks.length>0,'EBML media has no supported audio or video tracks.');
 const kind=tracks.some(t=>t.type==='video')?'video':'audio';return {kind,mime:kind==='video'?'video/webm':'audio/webm',tracks,duration:duration*scale/1e9};
}
