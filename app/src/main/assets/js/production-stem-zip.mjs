import {crc32} from './surface-stream.mjs';
// Minimal bounded STORE-only ZIP for generated audio stems. No arbitrary paths.
export function wavStemZip(files,max=25*1024*1024){
 if(!Array.isArray(files)||!files.length||files.length>64)throw Error('Invalid WAV stem count.');
 const enc=new TextEncoder(),names=new Set();let size=22;
 const entries=files.map(({name,bytes})=>{if(!/^track-[0-9]+\.wav$/.test(name)||names.has(name)||!(bytes instanceof Uint8Array))throw Error('Invalid stem entry.');names.add(name);const n=enc.encode(name);size+=76+n.length*2+bytes.length;if(size>max)throw Error('Audio stems exceed portable export budget.');return{n,bytes,crc:crc32(bytes)}}),out=new Uint8Array(size),v=new DataView(out.buffer);let i=0;
 const u16=n=>{v.setUint16(i,n,true);i+=2},u32=n=>{v.setUint32(i,n,true);i+=4},write=b=>{out.set(b,i);i+=b.length;};
 function header(e,central=false){u32(central?0x02014b50:0x04034b50);if(central)u16(20);u16(20);u16(0);u16(0);u16(0);u16(33);u32(e.crc);u32(e.bytes.length);u32(e.bytes.length);u16(e.n.length);u16(0);if(central){u16(0);u16(0);u16(0);u32(0);u32(e.offset);}write(e.n);}
 for(const e of entries){e.offset=i;header(e);write(e.bytes);}const start=i;for(const e of entries)header(e,true);const length=i-start;u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);u32(length);u32(start);u16(0);return out;
}
export function encodePCM16(left,right,rate,channels=2){if(![1,2].includes(channels)||!Number.isInteger(rate)||rate<8000||rate>96000||left.length!==right.length||!left.length)throw Error('Invalid audio output.');
 const data=new Uint8Array(44+left.length*2*channels),v=new DataView(data.buffer),e=new TextEncoder();data.set(e.encode('RIFF'),0);data.set(e.encode('WAVEfmt '),8);data.set(e.encode('data'),36);v.setUint32(4,data.length-8,true);v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2*channels,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);v.setUint32(40,data.length-44,true);for(let i=0;i<left.length;i++)for(let j=0;j<channels;j++){const x=channels===1?(left[i]+right[i])*.5:j===0?left[i]:right[i];if(!Number.isFinite(x))throw Error('Nonfinite PCM.');v.setInt16(44+2*(i*channels+j),Math.round(Math.max(-1,Math.min(1,x))*32767),true);}return data;
}
