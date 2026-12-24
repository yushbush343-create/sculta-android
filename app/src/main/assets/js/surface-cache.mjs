import {bytesToBase64,base64ToBytes} from './core.mjs';

export class PreviewCache {
  constructor(limit=2*1024*1024){
    this.limit=limit;
    this.entries=new Map();
    this.clear();
  }
  clear(){
    this.entries.clear();
    this.bytes=this.slow=this.fast=this.hits=0;
    this.reduced=false;
  }
  get(key){
    const item=this.entries.get(key);
    if(!item)return;
    this.hits++;
    this.entries.delete(key);
    this.entries.set(key,item);
    return item.pixels;
  }
  drop(key){
    const item=this.entries.get(key);
    if(!item)return;
    this.bytes-=item.cost;
    this.entries.delete(key);
  }
  store(key,pixels,ms){
    this.slow=ms>24?this.slow+1:0;
    this.fast=ms<10?this.fast+1:0;
    if(this.slow>=2)this.reduced=true;
    if(this.fast>=8)this.reduced=false;
    this.drop(key);
    const cost=key.length*2+pixels.byteLength;
    if(cost>this.limit)return;
    while(this.bytes+cost>this.limit)this.drop(this.entries.keys().next().value);
    this.entries.set(key,{pixels,cost});
    this.bytes+=cost;
  }
}

export function quality(tier,preview,lit){
  if(tier==='custom'&&[64,128,256].includes(preview)&&[128,256,512].includes(lit))return [preview,lit];
  const options={low:[64,128],medium:[128,128],high:[128,256],maximum:[256,512]};
  if(!Object.hasOwn(options,tier))throw Error('Invalid preview size.');
  return options[tier];
}

const linear=Float32Array.from({length:256},(_,i)=>{
  const x=i/255;
  return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
});
function encode(t){
  return Math.round(255*(t<=.0031308?12.92*t:1.055*t**(1/2.4)-.055));
}
export function mipRGB({width:n,height,data},{flipY=true}={}){
  if(![128,256].includes(n)||n!==height||data.length!==4*n*n)throw Error('Invalid preview image.');
  const rgb=new Uint8Array(4*n*n-1);
  // WebGL cannot apply UNPACK_FLIP_Y_WEBGL to block-compressed data.
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=(y*n+x)*4,j=((flipY?n-y-1:y)*n+x)*3;
    if(data[i+3]!==255)throw Error('Only opaque color previews can use ETC.');
    rgb[j]=data[i];rgb[j+1]=data[i+1];rgb[j+2]=data[i+2];
  }
  let start=0;
  while(n>1){
    const next=start+3*n*n;
    for(let y=0;y<n;y+=2)for(let x=0;x<n;x+=2){
      const i=start+3*(y*n+x),j=next+3*(y*n/4+x/2);
      for(let c=0;c<3;c++){
        const a=i+c,b=a+n*3;
        rgb[j+c]=encode(.25*(linear[rgb[a]]+linear[rgb[a+3]]+linear[rgb[b]]+linear[rgb[b+3]]));
      }
    }
    start=next;
    n/=2;
  }
  return rgb;
}
export function splitETC(bytes,n){
  if(![128,256].includes(n))throw Error('Invalid mip size.');
  const levels=[];
  let start=0;
  for(;n>=1;n/=2){
    const end=start+8*Math.ceil(n/4)**2;
    levels.push({data:bytes.subarray(start,end),width:n,height:n});
    start=end;
  }
  if(start!==bytes.length)throw Error('Invalid ETC chain length.');
  return levels;
}

let token=0;
const waiting=new Map();
export function requestETC(image,bridge,signal,options){
  if(!bridge?.compressSurface||signal?.aborted||![128,256].includes(image.width))return Promise.resolve(null);
  const id=++token;
  return new Promise(resolve=>{
    function finish(levels){
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      waiting.delete(id);
      resolve(levels);
    }
    function cancel(){finish(null);}
    const timer=setTimeout(cancel,1500);
    signal?.addEventListener('abort',cancel,{once:true});
    waiting.set(id,encoded=>{
      try{
        if(!encoded||encoded.length>60000)return cancel();
        finish(splitETC(base64ToBytes(encoded),image.width));
      }catch{cancel();}
    });
    try{
      if(!bridge.compressSurface(id,image.width,bytesToBase64(mipRGB(image,options))))cancel();
    }catch{cancel();}
  });
}
if(typeof window!=='undefined')window.onScultaSurfaceETC=(id,payload)=>waiting.get(id)?.(payload);
