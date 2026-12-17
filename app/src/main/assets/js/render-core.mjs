export const defaults={mode:'material',preset:'neutral',ground:false,shadows:false,key:2.3,fill:.75,rim:0,exposure:1.12,
  area:0,skin:.65,fov:42,focus:100,blur:0,size:1024,alpha:false,fps:12};
export function settings(input={}){
  const o={};
  for(const [key,value] of Object.entries(defaults)) o[key]=Object.hasOwn(input,key)?input[key]:value;
  const ranges={key:[0,5],fill:[0,5],rim:[0,5],exposure:[.1,3],area:[0,15],skin:[0,1],fov:[15,90],focus:[40,160],blur:[0,8]};
  if(!['material','solid','rendered','clay'].includes(o.mode)||!['neutral','warm','cool'].includes(o.preset)||
    ![512,1024,2048].includes(o.size)||![6,12,24].includes(o.fps)||
    [o.alpha,o.ground,o.shadows].some(v=>typeof v!=='boolean')||
    Object.entries(ranges).some(([k,[a,b]])=>!Number.isFinite(o[k])||o[k]<a||o[k]>b))
    throw Error('Invalid render settings.');
  return o;
}
export function dimensions(size,aspect){
  return aspect>=1?[size,Math.max(1,Math.round(size/aspect))]:[Math.max(1,Math.round(size*aspect)),size];
}
export function frames(seconds,fps){
  const count=Math.ceil(seconds*fps);
  if(!Number.isFinite(count)||count<2) throw Error('Add a longer animation first.');
  if(count>120) throw Error('Over 120 frames. Lower the frame rate or shorten the clip.');
  return count;
}

// Wrap lossless canvas PNG data as full replacement frames, without recompressing pixels.
function words(...values){
  const b=new Uint8Array(4*values.length),v=new DataView(b.buffer);
  values.forEach((x,i)=>v.setUint32(i*4,x));
  return b;
}
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
function chunk(type,...data){
  const name=new TextEncoder().encode(type);
  let crc=-1,length=0;
  for(const block of [name,...data]){
    length+=block.length;
    for(const byte of block) crc=(crc>>>8)^crcTable[(crc^byte)&255];
  }
  return new Blob([words(length-4),name,...data,words(~crc)]);
}
export class AnimationPNG {
  constructor(count,fps){
    this.count=count;this.fps=fps;this.index=0;this.sequence=0;this.parts=[];this.size=0;
  }
  add(bytes){
    if(bytes.length<45||bytes[0]!==137||this.index>=this.count) throw Error('Invalid PNG frame.');
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
    if(!this.index) this.parts.push(bytes.slice(0,33),chunk('acTL',words(this.count,0)));
    const frame=[chunk('fcTL',words(this.sequence++),bytes.slice(16,24),words(0,0,65536+this.fps),new Uint8Array(2))];
    for(let i=33;i+12<=bytes.length;){
      const n=v.getUint32(i);
      if(v.getUint32(i+4)===0x49444154){
        frame.push(this.index?chunk('fdAT',words(this.sequence++),bytes.subarray(i+8,i+8+n)):bytes.slice(i,i+n+12));
      }
      i+=n+12;
    }
    if(frame.length<2) throw Error('Missing frame pixels.');
    this.size+=bytes.length+frame.length*16+64;
    if(this.size>25*1024*1024) throw Error('Animation exceeds 25 MiB. Lower the frame rate.');
    this.parts.push(...frame);
    this.index++;
  }
  finish(){
    if(this.index!==this.count) throw Error('Incomplete animation.');
    return new Blob([...this.parts,chunk('IEND')],{type:'image/png'});
  }
}
