// Humans from an artist-made base: MakeHuman's CC0 mesh, shape targets, rig weights and face poses, baked by
// scripts/bake-human.py. Shapes are blended, limbs resized along their bones, then scaled to the requested height.
import {BODY_TYPES,proportionControls} from './anatomy.mjs';
import {HUMANOID} from './autorig.mjs';
import {hexToLinearRgb} from './character-materials.mjs';

export const BUILDS=Object.freeze({
  average:{muscle:.1,weight:0},slim:{muscle:-.15,weight:-.6},athletic:{muscle:.75,weight:-.1},
  heavy:{muscle:.05,weight:.85},petite:{muscle:-.1,weight:-.3},child:{muscle:0,weight:0}
});
export const FEATURES=Object.freeze(['eyeSize','eyeSpacing','browHeight','noseWidth','noseLength','lipFullness','mouthWidth','cheekFullness','jawWidth','chinLength']);
export const BASE_LAYER='#3b4048';
export const DETAILS=Object.freeze(['game','high']);
const TYPES={float32:Float32Array,int16:Int16Array,uint16:Uint16Array,uint8:Uint8Array};
let base,loading;

export function parseHuman(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<12||new TextDecoder().decode(bytes.subarray(0,4))!=='SHUM') throw Error('The human base file is damaged.');
  const start=8+view.getUint32(4,true),head=JSON.parse(new TextDecoder().decode(bytes.subarray(8,start)));
  if(head.version!==1) throw Error('Unsupported human base file.');
  const arrays=Object.fromEntries(Object.entries(head.arrays).map(([name,{type,offset,length}])=>{
    const A=TYPES[type],from=start+offset;
    return [name,new A(bytes.slice(from,from+length*A.BYTES_PER_ELEMENT).buffer)];
  }));
  return {...head,arrays};
}
export async function loadHuman(bytes){
  if(base) return base;
  if(bytes) return base=parseHuman(bytes);
  loading??=(async()=>{
    const response=await fetch(new URL('../human/base.bin',import.meta.url));
    if(!response.ok) throw Error('The human base file could not be loaded.');
    return base=parseHuman(new Uint8Array(await response.arrayBuffer()));
  })().finally(()=>{loading=null;});
  return loading;
}
const ready=()=>{if(!base) throw Error('Load the human base first.');return base;};

const mix=(a,b,t)=>a+(b-a)*t;
const ease=t=>{t=Math.min(1,Math.max(0,t));return t*t*(3-2*t);};
const amount=(value,name,low=-1)=>{
  if(!Number.isFinite(value)||value<low||value>1) throw new RangeError(`${name} must be from ${low} to 1.`);
  return value;
};
export function buildOf(spec){
  const preset=BUILDS[spec.bodyType];
  if(!preset) throw new RangeError(`Unknown body type: ${spec.bodyType}.`);
  const b={figure:-1,...preset,...spec.build};
  for(const key of ['figure','muscle','weight']) amount(b[key],key);
  return b;
}

// Every point of the character (skin, lashes, teeth, joints) in metres, feet on the floor, arms on the X axis.
function shapePoints(spec){
  if(!DETAILS.includes(spec.detail??'game')) throw new RangeError('Choose game or high detail.');
  const {arrays:a,scales,dense,joints:names,points:count}=ready(),p=Float32Array.from(a.points);
  const add=(name,w)=>{
    if(!w) return;
    const d=a['shape:'+name],rows=a['rows:'+name],k=w*scales[name];
    if(rows) rows.forEach((r,i)=>{for(let c=0;c<3;c++) p[3*r+c]+=k*d[3*i+c];});
    else for(let i=0;i<d.length;i++) p[i]+=k*d[i];
  };
  if(spec.bodyType==='child') add('child',1);
  else{
    const {figure,muscle,weight}=buildOf(spec),f=(figure+1)/2;
    add('feminine',f);
    for(const [g,share] of [['m',1-f],['f',f]]) for(const [key,v] of [['muscle',muscle],['weight',weight]])
      add(`${g}:${key}${v<0?'-':'+'}`,share*Math.abs(v));
  }
  for(const [name,v] of Object.entries(spec.face??{})){
    if(!FEATURES.includes(name)) throw new RangeError(`Unknown face feature: ${name}.`);
    add(name+(v<0?'-':'+'),Math.abs(amount(v,name)));
  }
  const jointRow=name=>count-names.length+names.indexOf(name);
  const read=i=>[p[3*i],p[3*i+1],p[3*i+2]];
  const J=Object.fromEntries(HUMANOID.map(([id])=>[id,read(jointRow('game:'+id))]));

  // Sliders are read against the body type's own preset, so a preset keeps its sculpted shape.
  const controls=proportionControls(spec.bodyType,spec.proportions),preset=BODY_TYPES[spec.bodyType];
  const r=Object.fromEntries(Object.keys(preset).map(k=>[k,controls[k]/preset[k]]));
  const K=structuredClone(J),bones=HUMANOID.map(([id])=>id);
  const waistY=mix(J.hips[1],J.chest[1],.42);
  const girth=y=>y<waistY?mix(r.hips,r.waist,ease((y-J['hip.L'][1])/(waistY-J['hip.L'][1]))):mix(r.waist,r.shoulders,ease((y-waistY)/(J['shoulder.L'][1]-.1-waistY)));
  for(const s of ['.L','.R']){
    K['shoulder'+s][0]*=r.shoulders;K['hip'+s][0]*=r.hips;
    for(const [chain,k] of [[['shoulder','elbow','hand'],r.arms],[['hip','knee','foot'],r.legs]])
      for(let i=1;i<3;i++) K[chain[i]+s]=K[chain[i-1]+s].map((v,c)=>v+(J[chain[i]+s][c]-J[chain[i-1]+s][c])*k);
  }
  K.head=K.neck.map((v,c)=>v+(J.head[c]-J.neck[c])*r.neck);
  const along={shoulder:['elbow',r.arms],elbow:['hand',r.arms],hip:['knee',r.legs],knee:['foot',r.legs]};
  const uniform={hand:r.hands,foot:r.feet,head:r.head};
  const moves=bones.map(id=>{
    const [part,side='']=id.split('.'),from=J[id],to=K[id];
    if(along[part]){
      const [next,k]=along[part],end=J[next+(side&&'.'+side)],d=end.map((v,c)=>v-from[c]),l=d.reduce((s,v)=>s+v*v,0);
      return q=>{const t=(k-1)*d.reduce((s,v,c)=>s+v*(q[c]-from[c]),0)/l;return q.map((v,c)=>v-from[c]+to[c]+d[c]*t);};
    }
    if(uniform[part]) return q=>q.map((v,c)=>to[c]+(v-from[c])*uniform[part]);
    if(part==='neck') return q=>{const t=(q[1]-from[1])*(r.neck-1);return [q[0]*mix(r.shoulders,1,ease((q[1]-J['shoulder.L'][1])/.9)),q[1]+t,q[2]];};
    return q=>{const g=girth(q[1]);return [q[0]*g,q[1],from[2]+(q[2]-from[2])*(1+(g-1)*.7)];};
  });
  const unchanged=Object.values(r).every((v,i)=>v===1||Object.keys(r)[i]==='height');
  if(!unchanged) for(let i=0;i<count;i++){
    const q=read(i),out=[0,0,0],face=i>=count-names.length;
    if(face&&names[i-count+names.length].startsWith('game:')){p.set(K[names[i-count+names.length].slice(5)],3*i);continue;}
    if(face) moves[bones.indexOf('head')](q).forEach((v,c)=>{out[c]=v;});
    else for(let k=0;k<4;k++){
      const w=a.weights[4*i+k]/255;
      if(w) moves[a.joints[4*i+k]](q).forEach((v,c)=>{out[c]+=w*v;});
    }
    p.set(out,3*i);
  }
  let low=Infinity,high=-Infinity;
  for(const i of new Set(a['index:'+(spec.detail??'game')])){low=Math.min(low,p[3*i+1]);high=Math.max(high,p[3*i+1]);}
  const H=spec.heightMeters*controls.height/100,scale=H/(high-low);
  for(let i=0;i<count;i++){p[3*i]*=scale;p[3*i+1]=(p[3*i+1]-low)*scale;p[3*i+2]*=scale;}
  const joints=Object.fromEntries(bones.map(id=>[id,read(jointRow('game:'+id))]));
  return {p,joints,read,row:jointRow,H,unit:scale};
}

// Vertices used by one level of detail, renumbered from zero.
function level(detail){
  const index=ready().arrays['index:'+detail],ids=[...new Set(index)].sort((a,b)=>a-b),at=new Map(ids.map((v,i)=>[v,i]));
  return {ids,indices:Uint32Array.from(index,v=>at.get(v))};
}
const pick=(p,ids)=>Float32Array.from({length:ids.length*3},(_,i)=>p[3*ids[Math.floor(i/3)]+i%3]);
function part(p,...names){
  const all=names.flatMap(n=>[...base.arrays['index:'+n]]),ids=[...new Set(all)],at=new Map(ids.map((v,i)=>[v,i]));
  return {ids,positions:pick(p,ids),indices:Uint32Array.from(all,v=>at.get(v))};
}
function browPoints(p,unit){
  const {browPins:v,browWeights:w,browOffsets:o}=base.arrays;
  return Float32Array.from({length:v.length},(_,i)=>{
    const n=Math.floor(i/3),c=i%3;
    return [0,1,2].reduce((s,k)=>s+p[3*v[3*n+k]+c]*w[3*n+k],o[i]*unit);
  });
}
const paint=(count,color)=>Float32Array.from({length:count*3},(_,i)=>typeof color==='function'?color(Math.floor(i/3))[i%3]:color[i%3]);
const join=(...parts)=>{
  let n=0;const indices=[];
  for(const m of parts){for(const i of m.indices) indices.push(i+n);n+=m.positions.length/3;}
  return {positions:Float32Array.from(parts.flatMap(m=>[...m.positions])),colors:Float32Array.from(parts.flatMap(m=>[...m.colors])),indices:Uint32Array.from(indices)};
};

function eyeball(center,radius,iris){
  const segments=16,positions=[],colors=[],indices=[];
  // [angle from the pupil, color]: a doubled ring keeps the edge between two colors sharp.
  const white=[.82,.80,.77],dark=iris.map(v=>v*.35),black=[.006,.006,.008];
  const rings=[[.17,black],[.17,iris],[.36,iris],[.45,dark],[.45,white],[.8,white],[1.3,white.map(v=>v*.86)],[2,white.map(v=>v*.6)]];
  const put=(angle,turn,color)=>{
    const s=Math.sin(angle)*radius;
    positions.push(center[0]+s*Math.cos(turn),center[1]+s*Math.sin(turn),center[2]+Math.cos(angle)*radius);colors.push(...color);
  };
  put(0,0,black);
  for(const [angle,color] of rings) for(let k=0;k<segments;k++) put(angle,2*Math.PI*k/segments,color);
  for(let k=0;k<segments;k++){
    const n=(k+1)%segments;
    indices.push(0,1+k,1+n);
    for(let r=0;r+1<rings.length;r++){
      if(rings[r][0]===rings[r+1][0]) continue;
      const a=1+r*segments+k,b=1+r*segments+n;
      indices.push(a,a+segments,b,b,a+segments,b+segments);
    }
  }
  return {positions,colors,indices};
}

// Distance from a point inside the skull to the first skin in a direction, so ears never count. Long hair rests on the shoulders.
function skullSampler(positions,indices,center,headH){
  const faces=[];
  for(let i=0;i<indices.length;i+=3){
    const [a,b,c]=[0,1,2].map(k=>[0,1,2].map(n=>positions[3*indices[i+k]+n]-center[n]));
    if(Math.max(a[1],b[1],c[1])>-1.5*headH) faces.push([a,b.map((v,k)=>v-a[k]),c.map((v,k)=>v-a[k])]);
  }
  return d=>{
    let best=headH;
    for(const [a,e,f] of faces){
      const h0=d[1]*f[2]-d[2]*f[1],h1=d[2]*f[0]-d[0]*f[2],h2=d[0]*f[1]-d[1]*f[0],det=e[0]*h0+e[1]*h1+e[2]*h2;
      if(Math.abs(det)<1e-14) continue;
      const u=-(a[0]*h0+a[1]*h1+a[2]*h2)/det;
      if(u<-1e-6||u>1+1e-6) continue;
      const q0=-a[1]*e[2]+a[2]*e[1],q1=-a[2]*e[0]+a[0]*e[2],q2=-a[0]*e[1]+a[1]*e[0],v=(d[0]*q0+d[1]*q1+d[2]*q2)/det;
      const l=(f[0]*q0+f[1]*q1+f[2]*q2)/det;
      if(v>=-1e-6&&u+v<=1+1e-6&&l>1e-6&&l<best) best=l;
    }
    return best;
  };
}

function landmarks(p,joints,read,H,skin){
  const w=base.arrays,headBone=4;let chin=null,tip=null;
  for(let i=0;i<skin;i++){
    const [x,y,z]=read(i);
    if(Math.abs(x)<.004*H&&z>joints.head[2]+.02*H&&w.joints[4*i]===headBone&&w.weights[4*i]>200&&(!chin||y<chin[1])) chin=[0,y,z];
    if(!tip||x>tip[0]) tip=[x,y,z];
  }
  const m={height:H,crown:[0,H,0],chin:[0,chin[1],0]};
  let toe=0;for(let i=0;i<skin;i++) if(p[3*i+1]<joints['foot.L'][1]) toe=Math.max(toe,p[3*i+2]);
  for(const [s,k] of [['.L',1],['.R',-1]]){
    const sh=joints['shoulder.L'],hang=x=>[k*sh[0],sh[1]-(x-sh[0]),0],leg=n=>[k*joints[n+'.L'][0],joints[n+'.L'][1],0];
    Object.assign(m,{['shoulder'+s]:[k*sh[0],sh[1],0],['elbow'+s]:hang(joints['elbow.L'][0]),['wrist'+s]:hang(joints['hand.L'][0]),['fingertip'+s]:hang(tip[0]),
      ['hip'+s]:[k*joints['hip.L'][0],joints['hip.L'][1]+.02*H,0],['crotch'+s]:leg('hip'),['knee'+s]:leg('knee'),['ankle'+s]:leg('foot'),['toe'+s]:[k*joints['foot.L'][0],joints['foot.L'][1],toe],
      ['waist'+s]:[k*.08*H,mix(joints.hips[1],joints.chest[1],.42),0],['chest'+s]:[k*.1*H,joints.chest[1],0]});
  }
  return m;
}

// Body measurements for the proportion guide, without building a mesh.
export function humanMarks(spec){
  const {p,joints,read,row,H}=shapePoints(spec),m=landmarks(p,joints,read,H,base.skin);
  return {...m,eye:[0,read(row('eye.L'))[1],0]};
}

export function buildHuman(spec){
  const {p,joints,read,row,H,unit}=shapePoints(spec),{arrays:a,skin,eyeFront}=base;
  const {ids,indices}=level(spec.detail??'game'),positions=pick(p,ids),marks=landmarks(p,joints,read,H,skin);
  const tint=name=>hexToLinearRgb(spec[name]??'#ffffff'),lip=tint('lipTint'),palm=tint('palmTint'),sole=tint('soleTint'),cloth=hexToLinearRgb(spec.baseLayer??BASE_LAYER);
  const tone=hexToLinearRgb(spec.skinColor),full=spec.skinMaterial??tone;
  const colors=paint(ids.length,i=>{
    const [shade,l,hand,foot,flush,layer]=[0,1,2,3,4,5].map(k=>a.masks[6*ids[i]+k]/255);
    return [0,1,2].map(c=>{
      // The mouth and eye sockets are fully enclosed, so they fall to near black.
      const skinColor=(1-.8*ease((shade-.8)/.15))*(1-Math.min(.55,shade)*[.42,.58,.62][c])*(1-flush*[.02,.20,.17][c])*mix(1,[.80,.52,.50][c]*lip[c],l)*
        mix(1,Math.min(1,[1,.93,.90][c]*palm[c]),hand)*mix(1,[1,.93,.90][c]*sole[c],foot);
      return Math.min(1,mix(skinColor*tone[c],cloth[c]*(1-shade*.5),layer)/full[c]);
    });
  });
  const influences=ids.map(v=>({boneIndices:[...a.joints.subarray(4*v,4*v+4)],weights:Array.from(a.weights.subarray(4*v,4*v+4),w=>w/255)}));
  const eyes=['eye.L','eye.R'].map((n,i)=>{const c=read(row(n)),f=read(eyeFront[i]);return eyeball(c,Math.hypot(...f.map((v,k)=>v-c[k]))*.985,hexToLinearRgb(spec.irisColor));});
  const teeth=part(p,'teeth'),tongue=part(p,'tongue'),lashes=part(p,'lashes');
  const hair=hexToLinearRgb(spec.hair?.color??'#3a2c22').map(v=>v*.6),brow={positions:browPoints(p,unit),indices:a.browIndex};
  const chinY=marks.chin[1],headH=H-chinY,skull=[0,chinY+headH*.63,(joints.head[2]+read(row('eye.L'))[2])/2-.055*headH];
  const mouth=['oris05','oris01'].map(n=>read(row(n))),center=mouth[0].map((v,c)=>c?(v+mouth[1][c])/2:0);
  return {
    marks,joints,influences,
    head:{chinY,headH,center:skull,radial:skullSampler(positions,indices,skull,headH)},
    // Screen left is the character's right.
    facePoints:{left:read(eyeFront[1]),right:read(eyeFront[0]),mouth:center,fitScale:headH*.44},
    body:{positions,indices,colors},
    eyes:join(...eyes),
    teeth:join({...teeth,colors:paint(teeth.ids.length,[.80,.77,.70])},{...tongue,colors:paint(tongue.ids.length,[.46,.12,.12])}),
    lashes:join({...lashes,colors:paint(lashes.ids.length,[.012,.010,.009])},{...brow,colors:paint(brow.positions.length/3,hair)})
  };
}

const turn=([x,y,z,w],v)=>{
  const t=[2*(y*v[2]-z*v[1]),2*(z*v[0]-x*v[2]),2*(x*v[1]-y*v[0])];
  return [v[0]+w*t[0]+y*t[2]-z*t[1],v[1]+w*t[1]+z*t[0]-x*t[2],v[2]+w*t[2]+x*t[1]-y*t[0]];
};
const times=([a,b,c,d],[x,y,z,w])=>[d*x+a*w+b*z-c*y,d*y-a*z+b*w+c*x,d*z+a*y-b*x+c*w,d*w-a*x-b*y-c*z];

// The ten expressions of performance-face.mjs as offsets for every mesh of this character.
export function humanExpressions(spec){
  const {p,read,row}=shapePoints(spec),{arrays:a,face,joints:names,points}=base,n=points-names.length;
  const pivots=face.bones.map(b=>read(row(b)));
  const parts={Body:level(spec.detail??'game').ids,Teeth:[...part(p,'teeth').ids,...part(p,'tongue').ids],Lashes:part(p,'lashes').ids};
  const out={Body:[],Teeth:[],Lashes:[]};
  for(const pose of face.poses){
    const frames=[];
    face.bones.forEach((_,i)=>{
      const up=frames[face.parents[i]]??{q:[0,0,0,1],t:[0,0,0]},h=pivots[i],q=pose[i]?times(up.q,pose[i]):up.q,at=turn(up.q,h),back=turn(q,h);
      frames.push({q,t:at.map((v,c)=>v+up.t[c]-back[c])});
    });
    const d=new Float32Array(n*3);
    for(let i=0;i<n;i++) for(let k=0;k<4;k++){
      const w=a.faceWeights[4*i+k]/255;
      if(!w) continue;
      const v=read(i),{q,t}=frames[a.faceJoints[4*i+k]];
      turn(q,v).forEach((x,c)=>{d[3*i+c]+=w*(x+t[c]-v[c]);});
    }
    for(const name of Object.keys(parts)) out[name].push(pick(d,parts[name]));
    const {browPins:b,browWeights:w}=a,lash=out.Lashes.pop();
    out.Lashes.push(Float32Array.from([...lash,...Array.from({length:b.length},(_,i)=>[0,1,2].reduce((s,k)=>s+d[3*b[3*Math.floor(i/3)+k]+i%3]*w[3*Math.floor(i/3)+k],0))]));
  }
  return out;
}

// The artist's UV map, one pair per triangle corner, or null once the topology no longer matches.
export function humanCorners(indices){
  if(!base) return null;
  for(const detail of DETAILS){
    const l=level(detail);
    if(l.indices.length===indices.length&&l.indices.every((v,i)=>v===indices[i])) return base.arrays['uv:'+detail];
  }
  return null;
}
