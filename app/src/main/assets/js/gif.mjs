// A small animated GIF writer (GIF89a). One palette for the whole film, no dithering.
function lzw(pixels,bits) {
  const out=[],clear=1<<bits,stop=clear+1;let size=bits+1,next=stop+1,table=new Map(),hold=0,count=0;
  const put=code=>{ hold|=code<<count; count+=size; while(count>=8) { out.push(hold&255); hold>>>=8; count-=8; } };
  put(clear); let run=pixels[0];
  for(let i=1;i<pixels.length;i++) {
    const key=run<<8|pixels[i],known=table.get(key);
    if(known!==undefined) { run=known; continue; }
    put(run);
    if(next<4096) { table.set(key,next); if(next===1<<size&&size<12) size++; next++; }
    else { put(clear); table=new Map(); size=bits+1; next=stop+1; }
    run=pixels[i];
  }
  put(run); if(next===1<<size&&size<12) size++; put(stop); if(count) out.push(hold&255);
  return out;
}
/** frames: RGBA arrays of width*height. fps up to 50; delays are rounded so the total stays right. */
export async function encodeGif({width,height,fps,frameCount,frameAt,onProgress}) {
  if(!(width>0&&height>0&&width<=2048&&height<=2048&&frameCount>0&&fps>0&&fps<=50)) throw Error('Invalid GIF settings.');
  const slot=(r,g,b)=>(r>>3)<<10|(g>>3)<<5|b>>3,uses=new Uint32Array(32768),pause=()=>new Promise(r=>setTimeout(r,0));
  for(let f=0;f<frameCount;f+=Math.max(1,Math.floor(frameCount/24))) { const d=await frameAt(f); for(let i=0;i<d.length;i+=4) uses[slot(d[i],d[i+1],d[i+2])]++; }
  const colors=[...uses.keys()].filter(k=>uses[k]).sort((a,b)=>uses[b]-uses[a]).slice(0,256),wide=k=>[k>>10,k>>5&31,k&31].map(x=>x<<3|x>>2),palette=colors.map(wide);
  const bits=Math.max(2,Math.ceil(Math.log2(Math.max(2,colors.length)))),near=new Int16Array(32768).fill(-1);
  const pick=k=>{ if(near[k]<0) { const c=wide(k);let best=Infinity; palette.forEach((p,i)=>{ const d=(p[0]-c[0])**2+(p[1]-c[1])**2+(p[2]-c[2])**2; if(d<best) { best=d; near[k]=i; } }); } return near[k]; };
  const word=n=>[n&255,n>>8&255],parts=[];
  parts.push(Uint8Array.from([...'GIF89a'].map(c=>c.charCodeAt()).concat(word(width),word(height),0xf0|bits-1,0,0,Array.from({length:1<<bits},(_,i)=>palette[i]??[0,0,0]).flat(),[0x21,0xff,11],[...'NETSCAPE2.0'].map(c=>c.charCodeAt()),[3,1,0,0,0])));
  for(let f=0;f<frameCount;f++) {
    const d=await frameAt(f),pixels=new Uint8Array(width*height); if(d.length!==pixels.length*4) throw Error('Wrong frame size.');
    for(let i=0;i<pixels.length;i++) pixels[i]=pick(slot(d[4*i],d[4*i+1],d[4*i+2]));
    const data=lzw(pixels,bits),delay=Math.round((f+1)*100/fps)-Math.round(f*100/fps),body=[0x21,0xf9,4,4,...word(delay),0,0,0x2c,0,0,0,0,...word(width),...word(height),0,bits];
    for(let i=0;i<data.length;i+=255) { const n=Math.min(255,data.length-i); body.push(n); for(let j=0;j<n;j++) body.push(data[i+j]); }
    body.push(0); parts.push(Uint8Array.from(body)); onProgress?.((f+1)/frameCount); await pause();
  }
  parts.push(Uint8Array.of(0x3b));
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0; for(const p of parts) { out.set(p,at); at+=p.length; }
  return out;
}
