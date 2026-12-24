// Original bounded container writers. WebM supports VP8/VP9+Opus; ISO BMFF
// supports non-reordered AVC and AAC access units. No external codec copied.
const text=s=>Uint8Array.from(s,c=>c.charCodeAt(0));
const concat=(...parts)=>{const n=parts.reduce((s,p)=>s+p.byteLength,0),out=new Uint8Array(n);let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;};
const be=(n,len)=>{const a=new Uint8Array(len);for(let i=len-1;i>=0;i--){a[i]=n%256;n=Math.floor(n/256);}return a;};
const u16=n=>be(n,2),u32=n=>be(n,4),bytes=(...a)=>Uint8Array.from(a);
const table32=(count,fn)=>{const out=new Uint8Array(count*4),v=new DataView(out.buffer);for(let i=0;i<count;i++)v.setUint32(i*4,fn(i));return out;};
const f64=n=>{const a=new Uint8Array(8);new DataView(a.buffer).setFloat64(0,n);return a;};
function ensure(ok,message){if(!ok)throw Error(message);}
function packets(list,name){
 ensure(Array.isArray(list),'Invalid '+name+' packets.');
 let last=-1;
 for(const p of list){ensure(Number.isSafeInteger(p.timestamp)&&p.timestamp>=0&&p.timestamp>last&&Number.isSafeInteger(p.duration)&&p.duration>=1&&p.data instanceof Uint8Array&&p.data.length>0,'Invalid '+name+' timestamp or packet: '+JSON.stringify({timestamp:p.timestamp,duration:p.duration,last,bytes:p.data?.length}));last=p.timestamp;}
 return list;
}
function validate(o){
 const {width,height,duration,maxBytes=25<<20}=o;
 ensure(Number.isInteger(width)&&width>0&&width<=8192&&Number.isInteger(height)&&height>0&&height<=8192,'Invalid movie dimensions.');
 ensure(Number.isSafeInteger(duration)&&duration>0&&Number.isSafeInteger(maxBytes)&&maxBytes>0&&maxBytes<=256<<20,'Invalid output budget.');
 const video=packets(o.video,'video'),audio=packets(o.audio??[],'audio');
 ensure(video.length>0&&video[0].key===true&&video[0].timestamp===0,'Movie must start with a keyframe at timestamp zero.');
 ensure(video.length+audio.length<=300000,'Packet count exceeds budget.');
 const payload=video.reduce((n,p)=>n+p.data.length,0)+audio.reduce((n,p)=>n+p.data.length,0);
 ensure(payload<=maxBytes,'Encoded media exceeds output budget.');
 return {video,audio,maxBytes};
}
const blobLimit=(parts,mime,max)=>{const b=new Blob(parts,{type:mime});ensure(b.size<=max,'Encoded media exceeds output budget.');return b;};

// ---- EBML / Matroska -------------------------------------------------------
function id(n){let len=1;while(n>=2**(len*8))len++;return be(n,len);}
function vint(n){for(let len=1;len<=8;len++)if(n<2**(7*len)-1){const p=be(n,len);p[0]|=1<<(8-len);return p;}throw Error('EBML element exceeds size budget.');}
function ebml(tag,data){return concat(id(tag),vint(data.length),data);}
function uint(tag,n){let len=1;while(n>=2**(len*8)&&len<8)len++;return ebml(tag,be(n,len));}
function str(tag,s){return ebml(tag,text(s));}
function bin(tag,b){return ebml(tag,b);}
function box(tag,...children){return ebml(tag,concat(...children));}
function fl(tag,n){return ebml(tag,f64(n));}
function opusHead(rate,channels){
 const a=new Uint8Array(19),v=new DataView(a.buffer);a.set(text('OpusHead'));a[8]=1;a[9]=channels;v.setUint16(10,312,true);v.setUint32(12,rate,true);return a;
}
function signed(tag,n){checkSigned(n);let len=1;while(n<-(2**(len*8-1))||n>=2**(len*8-1))len++;return ebml(tag,be(n<0?2**(len*8)+n:n,len));}
function checkSigned(n){ensure(Number.isSafeInteger(n),'Invalid signed EBML integer.');}
function simpleBlock(track,relative,key,data){
 ensure(relative>=-32768&&relative<=32767,'WebM cluster timestamp overflow.');
 return ebml(0xa3,concat(bytes(0x80|track),u16(relative&65535),bytes(key?0x80:0),data));
}
export function muxWebM(o){
 const {video,audio,maxBytes}=validate(o),{width,height,duration,videoCodec='vp8',audioRate=48000,audioChannels=2,audioConfig}=o;
 ensure(['vp8','vp09','vp9'].some(c=>videoCodec.startsWith(c)),'Unsupported WebM video codec.');
 ensure(!audio.length||audioRate===48000,'WebM Opus requires 48 kHz.');
 const header=box(0x1a45dfa3,uint(0x4286,1),uint(0x42f7,1),uint(0x42f2,4),uint(0x42f3,8),str(0x4282,'webm'),uint(0x4287,4),uint(0x4285,2));
 const info=box(0x1549a966,uint(0x2ad7b1,1000000),fl(0x4489,duration/1000),str(0x4d80,'Sculta'),str(0x5741,'Sculta'));
 let audioPadding=0;
 const tracks=[box(0xae,uint(0xd7,1),uint(0x73c5,1),uint(0x83,1),uint(0x9c,0),str(0x86,videoCodec.startsWith('vp8')?'V_VP8':'V_VP9'),box(0xe0,uint(0xb0,width),uint(0xba,height)))];
 if(audio.length){
  const config=audioConfig?.length>=19?audioConfig:opusHead(audioRate,audioChannels);
  const preSkip=new DataView(config.buffer,config.byteOffset,config.byteLength).getUint16(10,true);
  const decodedFrames=audio.reduce((n,p)=>n+Math.round(p.duration*48000/1e6),0);
  const authoredFrames=Math.round(duration*48000/1e6);
  audioPadding=Math.max(0,Math.round((decodedFrames-preSkip-authoredFrames)*1e9/48000));
  tracks.push(box(0xae,uint(0xd7,2),uint(0x73c5,2),uint(0x83,2),uint(0x9c,0),str(0x86,'A_OPUS'),bin(0x63a2,config),uint(0x56aa,Math.round(preSkip*1e9/48000)),uint(0x56bb,80000000),box(0xe1,fl(0xb5,48000),uint(0x9f,audioChannels))));
 }
 const trackBox=box(0x1654ae6b,...tracks);
 // Cluster every 1 second or at subsequent video keyframe. Blocks have
 // millisecond timestamp precision; rational source timestamps round once.
 let vi=0,ai=0;
 const clusters=[];let base=null,blocks=[];
 const flush=()=>{if(base!==null)clusters.push(box(0x1f43b675,uint(0xe7,base),...blocks));};
 while(vi<video.length||ai<audio.length){
  const takeVideo=vi<video.length&&(ai>=audio.length||video[vi].timestamp<=audio[ai].timestamp);
  const track=takeVideo?1:2,p=takeVideo?video[vi++]:audio[ai++],last=track===2&&ai===audio.length;
  const ms=Math.round(p.timestamp/1000);
  if(base===null||ms-base>=1000||(track===1&&p.key&&ms>base)){flush();base=ms;blocks=[];}
  if(track===2&&last&&audioPadding>0){
   blocks.push(box(0xa0,bin(0xa1,concat(bytes(0x82),u16((ms-base)&65535),bytes(0),p.data)),signed(0x75a2,audioPadding)));
  }else blocks.push(simpleBlock(track,ms-base,track===2||p.key,p.data));
 }
 flush();
 const size=info.length+trackBox.length+clusters.reduce((n,p)=>n+p.length,0);
 return blobLimit([header,id(0x18538067),vint(size),info,trackBox,...clusters],'video/webm',maxBytes);
}

// ---- ISO BMFF / MP4 --------------------------------------------------------
const iso=(tag,...payload)=>{const n=8+payload.reduce((s,p)=>s+p.length,0);return concat(u32(n),text(tag),...payload);};
const full=(tag,version,flags,...payload)=>iso(tag,bytes(version),be(flags,3),...payload);
const zeros=n=>new Uint8Array(n),matrix=concat(u32(0x10000),u32(0),u32(0),u32(0),u32(0x10000),u32(0),u32(0),u32(0),u32(0x40000000));
const desc=(tag,data)=>{let n=data.length,a=[n&127];while((n>>=7)>0)a.unshift((n&127)|128);return concat(bytes(tag,...a),data);};
function esds(config,bitrate){
 const dec=desc(0x04,concat(bytes(0x40,0x15),be(0,3),u32(bitrate),u32(bitrate),desc(0x05,config)));
 return full('esds',0,0,desc(0x03,concat(u16(2),bytes(0),dec,desc(0x06,bytes(2)))));
}
function visualEntry(w,h,config){
 return iso('avc1',zeros(6),u16(1),zeros(16),u16(w),u16(h),u32(0x00480000),u32(0x00480000),u32(0),u16(1),zeros(32),u16(24),u16(0xffff),iso('avcC',config));
}
function audioEntry(rate,channels,config,bitrate){
 return iso('mp4a',zeros(6),u16(1),zeros(8),u16(channels),u16(16),zeros(4),u32(rate*65536),esds(config,bitrate));
}
function stts(samples,scale){
 const entries=[];for(let i=0;i<samples.length;i++){
  const end=i+1<samples.length?samples[i+1].timestamp:samples[i].timestamp+samples[i].duration;
  const dt=Math.round(end*scale/1e6)-Math.round(samples[i].timestamp*scale/1e6);
  ensure(dt>0,'MP4 timestamp resolution too low.');
  const prev=entries.at(-1);if(prev?.dt===dt)prev.count++;else entries.push({dt,count:1});
 }
 return full('stts',0,0,u32(entries.length),table32(entries.length*2,i=>i%2?entries[i>>1].dt:entries[i>>1].count));
}
function trackBox(samples,track,offset,options){
 const video=track===1,w=video?options.width:0,h=video?options.height:0,scale=video?1000000:options.audioRate;
 const end=samples.at(-1).timestamp+samples.at(-1).duration,mediaDuration=Math.round(end*scale/1e6),trackDuration=Math.round(end/1000);
 const tkhd=full('tkhd',0,7,u32(0),u32(0),u32(track),u32(0),u32(trackDuration),zeros(8),u16(0),u16(0),u16(video?0:0x100),u16(0),matrix,u32(w*65536),u32(h*65536));
 const mdhd=full('mdhd',0,0,u32(0),u32(0),u32(scale),u32(mediaDuration),u16(0x55c4),u16(0));
 const hdlr=full('hdlr',0,0,u32(0),text(video?'vide':'soun'),zeros(12),text(video?'VideoHandler\0':'SoundHandler\0'));
 const mediaHeader=video?full('vmhd',0,1,u16(0),zeros(6)):full('smhd',0,0,zeros(4));
 const dinf=iso('dinf',full('dref',0,0,u32(1),full('url ',0,1)));
 const entry=video?visualEntry(w,h,options.videoConfig):audioEntry(options.audioRate,options.audioChannels,options.audioConfig,options.audioBitrate??128000);
 const stsd=full('stsd',0,0,u32(1),entry);
 const stsc=full('stsc',0,0,u32(1),u32(1),u32(samples.length),u32(1));
 const stsz=full('stsz',0,0,u32(0),u32(samples.length),table32(samples.length,i=>samples[i].data.length));
 const stco=full('stco',0,0,u32(1),u32(offset));
 const keys=video?samples.flatMap((p,i)=>p.key?[i+1]:[]):[];
 const stss=video?full('stss',0,0,u32(keys.length),table32(keys.length,i=>keys[i])):zeros(0);
 return iso('trak',tkhd,iso('mdia',mdhd,hdlr,iso('minf',mediaHeader,dinf,iso('stbl',stsd,stts(samples,scale),stsc,stsz,stco,stss))));
}
export function muxMp4(o){
 const {video,audio,maxBytes}=validate(o),{videoConfig,audioConfig,audioRate=48000,audioChannels=2,duration}=o;
 ensure(videoConfig instanceof Uint8Array&&videoConfig.length>=7&&videoConfig[0]===1,'Missing H.264 decoder config.');
 ensure(!audio.length||(audioConfig instanceof Uint8Array&&audioConfig.length>=2&&audioRate<=65535),'Missing AAC decoder config.');
 ensure(duration<=0xffffffff,'MP4 duration exceeds supported timestamp budget.');
 const ftyp=iso('ftyp',text('isom'),u32(0x200),text('isomiso2avc1mp41'));
 const videoBytes=video.reduce((n,p)=>n+p.data.length,0),audioBytes=audio.reduce((n,p)=>n+p.data.length,0);
 const mkMoov=offset=>{
  const ms=Math.round(duration/1000),mvhd=full('mvhd',0,0,u32(0),u32(0),u32(1000),u32(ms),u32(0x10000),u16(0x100),zeros(10),matrix,zeros(24),u32(audio.length?3:2));
  return iso('moov',mvhd,trackBox(video,1,offset,{...o,videoConfig}),...(audio.length?[trackBox(audio,2,offset+videoBytes,{...o,audioConfig,audioRate,audioChannels})]:[]));
 };
 const initial=mkMoov(0),moov=mkMoov(ftyp.length+initial.length+8);
 const parts=[ftyp,moov,u32(8+videoBytes+audioBytes),text('mdat')];
 for(const track of [video,audio]){
  let batch=[],size=0;
  const flush=()=>{if(batch.length){parts.push(concat(...batch));batch=[];size=0;}};
  for(const p of track){if(size+p.data.length>1024*1024||batch.length>=1024)flush();if(p.data.length>=1024*1024)parts.push(p.data);else{batch.push(p.data);size+=p.data.length;}}
  flush();
 }
 return blobLimit(parts,'video/mp4',maxBytes);
}
