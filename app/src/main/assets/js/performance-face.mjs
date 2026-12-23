import {preserveLidArea,blinkOffset,blinkWeight,closingDepth,seamClosure} from './character-lid-fit.mjs';
import {Float32BufferAttribute,Vector3} from '../vendor/three/build/three.module.js';

export const labels=['Blink L','Blink R','Lift brows','Grin','Frown','AA','EE','OH','MBP','Smile jaw correction'];
// Slots of the fitted shapes on a mesh: the ten above, then the wider set of a generated person where it was added.
export const fittedSlots=perf=>perf?[...labels.map((_,i)=>perf.start+i),...Array.from({length:perf.more?.count??0},(_,i)=>perf.more.start+i)]:[];
export function validPoints(m){
  if(!['left','right','mouth'].every(k=>Array.isArray(m?.[k])&&m[k].length===3&&
    m[k].every(x=>Number.isFinite(x)&&Math.abs(x)<1e8))) return false;
  const d=m.right[0]-m.left[0];
  return d>1e-6&&m.mouth[1]<Math.min(m.left[1],m.right[1])-.1*d;
}

// A thin sliver can invert under a sub-millimetre move. Damp the motion of the
// vertices of any triangle that would invert, or keep under 10% of its rest
// area, at half or full weight. Safe targets are left untouched.
// `fixed` vertices keep their motion (an exact eyelid closure, for example).
export function keepOrientation(g,target,floor=.1,fixed=null){
  const p=g.attributes.position,ix=g.index,d=target.array,tris=[];
  const at=(v,k,w)=>p.getComponent(v,k)+w*d[3*v+k];
  const normal=(t,w)=>{
    const u=[0,1,2].map(k=>at(t[1],k,w)-at(t[0],k,w)),v=[0,1,2].map(k=>at(t[2],k,w)-at(t[0],k,w));
    return [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  };
  for(let i=0;i<ix.count;i+=3){
    const t=[ix.getX(i),ix.getX(i+1),ix.getX(i+2)];
    if(!t.some(v=>d[3*v]||d[3*v+1]||d[3*v+2]))continue;
    const n0=normal(t,0);
    tris.push({t,n0,rest:n0.reduce((s,x)=>s+x*x,0)});
  }
  for(let pass=0;pass<80;pass++){
    const damp=new Set();
    for(const {t,n0,rest} of tris)for(const w of [.5,1]){
      const n=normal(t,w);
      if(n0.reduce((s,x,j)=>s+x*n[j],0)<floor*rest)t.forEach(v=>damp.add(v));
    }
    if(!damp.size)return;
    let moved=false;
    for(const v of damp)if(!fixed?.has(v)){for(let k=0;k<3;k++)d[3*v+k]*=.85;moved=true;}
    if(!moved)return;
  }
}

// Half-height of the mouth opening at x, read from the mesh's own boundary
// near the mouth (normalized like the morph coordinates). Undefined when the
// mesh has no opening there, e.g. a legacy closed mouth.
function mouthOpening(g,origin,size){
  if(!g.index)return;
  const p=g.attributes.position,ix=g.index,count=new Map();
  for(let i=0;i<ix.count;i+=3)for(let k=0;k<3;k++){
    const a=ix.getX(i+k),b=ix.getX(i+(k+1)%3),key=a<b?a+':'+b:b+':'+a;
    count.set(key,(count.get(key)??0)+1);
  }
  const upper=[],lower=[];
  for(const [key,n] of count){
    if(n!==1)continue;
    for(const v of key.split(':').map(Number)){
      const x=(p.getX(v)-origin[0])/size,y=(p.getY(v)-origin[1])/size,z=(p.getZ(v)-origin[2])/size;
      if(Math.abs(x)<.65&&Math.abs(y)<.38&&Math.abs(z)<.4)(y>=0?upper:lower).push([x,Math.abs(y)]);
    }
  }
  if(upper.length<4||lower.length<4)return;
  // Both lips share the two corners, and skin past a corner follows the
  // corner; the morph's own radial weight fades it out.
  const all=[...upper,...lower].sort((a,b)=>a[0]-b[0]);
  for(const side of [upper,lower]){side.push(all[0],all.at(-1));side.sort((a,b)=>a[0]-b[0]);}
  const at=(side,x)=>{
    if(x<=side[0][0])return side[0][1];
    if(x>=side.at(-1)[0])return side.at(-1)[1];
    const k=side.findIndex(q=>q[0]>=x),[x0,y0]=side[k-1],[x1,y1]=side[k];
    return y0+(x-x0)/((x1-x0)||1)*(y1-y0);
  };
  return (x,y)=>at(y>=0?upper:lower,x);
}

export function deltas(g,marks){
  if(!validPoints(marks)) throw Error('Place the screen-left eye, right eye and mouth below them in front view.');
  const p=g.attributes.position;
  if(p.count*labels.length>1000000) throw Error('Use a mesh with at most 100,000 vertices.');
  const out=labels.map(name=>{
    const a=new Float32BufferAttribute(new Float32Array(p.count*3),3);
    a.name=name;
    return a;
  });
  const eyeScale=(marks.right[0]-marks.left[0])/.7;
  // Generated heads have a physical scale independent of eye spacing. Keep
  // a bounded hint so narrowing those eyes does not shrink every feature's fit.
  const size=Number.isFinite(marks.fitScale)&&marks.fitScale>=eyeScale*.5&&marks.fitScale<=eyeScale*2
    ? marks.fitScale : eyeScale;
  const ranges=marks.count===p.count&&['left','right','mouth'].every(k=>{
    const r=marks.parts?.[k];
    return Array.isArray(r)&&r.length===3&&r.every(Number.isInteger)&&0<=r[0]&&r[0]<r[1]&&r[1]<r[2]&&r[2]<=p.count;
  })?marks.parts:null;
  const v=new Vector3();
  const lip=ranges?undefined:mouthOpening(g,marks.mouth,size);
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);
    for(const [side,key] of ['left','right','mouth'].entries()){
      const origin=marks[key],range=ranges?.[key];
      if(range&&(i<range[0]||i>=range[2])) continue;
      const x=(v.x-origin[0])/size,y=(v.y-origin[1])/size,z=(v.z-origin[2])/size;
      const put=(slot,dx,dy,dz=0)=>out[slot].setXYZ(i,dx*size,dy*size,dz*size);
      if(side<2){
        const eye=range?Number(i<range[1]):blinkWeight(x,y,z);
        const brow=range?1-eye:Math.max(0,1-(x/.32)**2-((y-.29)/.16)**2-(z/.42)**2);
        if(eye) put(side,0,blinkOffset(x,y,eye));
        if(brow) put(2,0,.14*brow);
        continue;
      }
      const w=range?1:Math.max(0,1-(x/.65)**2-(y/.38)**2-(z/.4)**2);
      if(!w) continue;
      const corner=Math.min(1,Math.abs(x)/.32)**1.6*w;
      const teeth=range&&i>=range[1];
      put(3,.16*x*w,.14*corner);
      put(4,0,-.115*corner);
      if(!teeth) put(5,0,Math.min(0,y-.08)*.78*w);
      put(6,.32*x*w,-.34*y*w);
      put(7,-.36*x*w,.53*y*w,.11*w);
      // Beyond the opening each lip travels only as far as its rim, so the
      // red lip band moves as a whole instead of folding over itself.
      put(8,0,-.88*(lip?Math.sign(y)*Math.min(Math.abs(y),lip(x,y)):y)*w);
      put(9,-.08*x*w,-.055*corner,.045*corner);
    }
  }
  for(const [side,ring] of (Array.isArray(marks.eyeRims)?marks.eyeRims:[]).slice(0,2).entries()){
    if(!Array.isArray(ring)||ring.length!==22||new Set(ring).size!==ring.length||
       ring.some(i=>!Number.isInteger(i)||i<0||i>=p.count)) continue;
    const origin=marks[side===0?'left':'right'];
    const depth=closingDepth(ring,i=>p.getX(i),i=>p.getY(i),i=>p.getZ(i),origin[1],.001*size)
      ??(()=>origin[2]+.005*size);
    for(const [k,[from,to,t]] of seamClosure(ring,i=>p.getX(i)).entries()){
      // Upper and lower rim close onto one polyline: constant height, a
      // shared depth at each node, so a fully closed lid shows neither the
      // back of the eyeball in profile nor a slit between the lids.
      const i=ring[k];
      out[side].setXYZ(i,from+t*(to-from)-p.getX(i),origin[1]-.008*size-p.getY(i),depth(from)+t*(depth(to)-depth(from))-p.getZ(i));
      out[1-side].setXYZ(i,0,0,0);
    }
    const supports=marks.eyeSupports?.[side],shape=out[side];
    if(preserveLidArea(g,ring,supports,shape)){
      // Pull the neighboring support rows back with the lid rather than
      // putting the whole depth change on the last edge. XY and closure
      // remain exactly those of the constrained blink.
      for(const [i,id] of ring.entries()){
        shape.setZ(supports[i][0],.22*shape.getZ(id));
        shape.setZ(supports[i][1],.57*shape.getZ(id));
      }
    }
  }
  // Brow and mouth must not invert. The blinks keep their exact rim and
  // support motion but must not flip the skin around them either: with a
  // fully raised brow the generic blink lifted the nose bridge until a
  // triangle there turned over.
  if(g.index){
    for(const t of out.slice(2))keepOrientation(g,t);
    for(const side of [0,1])keepOrientation(g,out[side],.1,
      new Set([...(marks.eyeRims?.[side]??[]),...(marks.eyeSupports?.[side]??[]).flat()]));
  }
  if(out.some(t=>!t.array.some(x=>Math.abs(x)>1e-8)))
    throw Error('Some features lack vertices. Adjust landmarks or subdivide the face.');
  return out;
}

export function correct(values,start){
  values[start+9]=values[start+3]*values[start+5];
}

export function insertBlink(clip,time,start,values,sample=()=>null){
  if(!Number.isFinite(time)||time<0||time+.23>3600) throw Error('Blink exceeds the timeline.');
  const keys=structuredClone(clip.keyframes);
  for(const [dt,w] of [[0,0],[.1,1],[.23,0]]){
    const at=time+dt;
    let key=keys.find(k=>Math.abs(k.time-at)<.0005);
    if(!key){
      key={time:at,values:sample(clip,at)??values.slice()};
      keys.push(key);
    }
    key.values[start]=key.values[start+1]=w;
  }
  if(keys.length>1000) throw Error('Blink exceeds 1,000 keys.');
  return keys.sort((a,b)=>a.time-b.time);
}

export function envelope(samples,rate){
  if(!samples.length||!Number.isFinite(rate)||rate<8000||samples.length/rate>30)
    throw Error('Choose up to 30 seconds of audio.');
  const step=Math.round(rate/20),keys=[];
  for(let i=0;i<samples.length;i+=step){
    let power=0;
    const end=Math.min(i+step,samples.length);
    for(let j=i;j<end;j++) power+=samples[j]*samples[j];
    const rms=Math.sqrt(power/(end-i));
    keys.push({time:i/rate,value:Math.max(0,Math.min(1,(rms-.016)*3))});
  }
  keys.push({time:samples.length/rate,value:0});
  return keys;
}

// Decode only bounded PCM samples. A compressed file's size cannot bound decoded memory.
export function readVoice(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const tag=i=>String.fromCharCode(...bytes.subarray(i,i+4));
  const u32=i=>view.getUint32(i,true),u16=i=>view.getUint16(i,true);
  const invalid=()=>{throw Error('Use 16-bit PCM WAV, mono or stereo, 8–48 kHz, up to 30 seconds.');};
  if(bytes.length>6*1024*1024||tag(0)!=='RIFF'||tag(8)!=='WAVE') invalid();
  let rate,channels;
  for(let i=12;i+8<=bytes.length;){
    const n=u32(i+4),start=i+8;
    if(start+n>bytes.length) invalid();
    if(tag(i)==='fmt '){
      if(n<16||u16(start)!==1||u16(start+14)!==16) invalid();
      rate=u32(start+4);channels=u16(start+2);
      if(rate<8000||rate>48000||![1,2].includes(channels)) invalid();
    }
    if(tag(i)==='data'){
      const length=n/(2*channels);
      if(!rate||!length||!Number.isInteger(length)||length>30*rate) invalid();
      const samples=new Float32Array(length);
      for(let j=0;j<length;j++) for(let k=0;k<channels;k++)
        samples[j]+=view.getInt16(start+2*(j*channels+k),true)/(32768*channels);
      return {samples,rate};
    }
    i=start+n+n%2;
  }
  invalid();
}
