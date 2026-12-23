// Classic indexed AVI with one independently decodable JPEG and one PCM block per frame.
function words(...values){
  const v=new DataView(new ArrayBuffer(values.length*4));
  values.forEach((x,i)=>v.setUint32(i*4,x,true));
  return v.buffer;
}
function chunk(id,...data){
  const payload=new Blob(data);
  return new Blob([id,words(payload.size),payload,new Uint8Array(payload.size%2)]);
}
export function movie(frames,w,h,fps,wav){
  const n=frames.length,pcm=wav.subarray(44),stride=96000/fps;
  if(!n||!Number.isInteger(stride)||pcm.length!==stride*n) throw Error('Audio and video lengths differ.');
  const video=chunk('LIST','strl',
    chunk('strh','vidsMJPG',words(0,0,0,1,fps,0,n,0,-1,0,0,w|(h<<16))),
    chunk('strf',words(40,w,h,1|(24<<16)),'MJPG',words(w*h*3,0,0,0,0)));
  const audio=chunk('LIST','strl',
    chunk('strh','auds',words(0,0,0,0,4,96000,0,pcm.length/4,stride,-1,4,0,0)),
    chunk('strf',wav.subarray(20,36)));
  const header=chunk('LIST','hdrl',chunk('avih',words(Math.round(1e6/fps),0,0,16,n,0,2,0,w,h,0,0,0,0)),video,audio);
  const data=[],index=[];
  let offset=4;
  function add(id,payload){
    const block=chunk(id,payload);
    index.push(id,words(16,offset,payload.size??payload.length));
    data.push(block);
    offset+=block.size;
  }
  frames.forEach((frame,i)=>{
    add('00dc',frame);
    add('01wb',pcm.subarray(i*stride,(i+1)*stride));
  });
  return chunk('RIFF','AVI ',header,chunk('LIST','movi',...data),chunk('idx1',...index));
}
