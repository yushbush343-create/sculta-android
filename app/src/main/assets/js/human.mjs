// Humans from an artist-made base: MakeHuman's CC0 mesh, shape targets, wardrobe and face poses with MPFB2's CC0 game
// weights, baked by scripts/bake-human.py. Shapes are blended, limbs resized along their bones, then scaled to height.
import {BODY_TYPES,proportionControls} from './anatomy.mjs';
import {HUMANOID} from './autorig.mjs';
import {hexToLinearRgb} from './character-materials.mjs';

export const BUILDS=Object.freeze({
  average:{muscle:.1,weight:0},slim:{muscle:-.15,weight:-.6},athletic:{muscle:.75,weight:-.1},
  heavy:{muscle:.05,weight:.85},petite:{muscle:-.1,weight:-.3},child:{muscle:0,weight:0}
});
// Sliders from -1 to 1, grouped as the editor shows them.
export const FACE_GROUPS=Object.freeze({
  Eyes:['eyeSize','eyeOpen','eyeSpacing','eyeTilt','eyelidFold','innerEyeFold','eyeBags'],Brows:['browHeight','browAngle'],
  Nose:['noseWidth','noseLength','noseBridge','noseTip','nostrils'],Mouth:['lipFullness','mouthWidth','mouthHeight','mouthCorners','philtrum'],
  Cheeks:['cheekFullness','cheekbones'],Jaw:['jawWidth','jawAngle','chinLength','chinForward','chinCleft','doubleChin'],
  Skull:['skullWidth','skullDepth','faceLength','faceShape','foreheadHeight','foreheadSlope','temples'],Ears:['earSize','earAngle','earPoint']
});
export const FEATURES=Object.freeze(['eyeSize','eyeSpacing','browHeight','noseWidth','noseLength','lipFullness','mouthWidth','cheekFullness','jawWidth','chinLength',
  ...Object.values(FACE_GROUPS).flat()].filter((v,i,all)=>all.indexOf(v)===i));
export const BODY_SHAPES=Object.freeze(['belly','bust','backWidth','seat','armMuscle','armFat','legMuscle','legFat','neckSize']);
export const UNEVEN=Object.freeze(['brow','cheek','ear','earTurn','eyeRaise','eyeSize','eyeLid','eyeDepth','jaw','jawTurn','chin','mouth','mouthTurn','nose','noseTurn','temple','crown','trunk']);
export const ANCESTRY=Object.freeze(['african','asian','european']);
export const BASE_LAYER='#3b4048';
export const DETAILS=Object.freeze(['game','high','light','far']);
export const RIGS=Object.freeze(['light','full']);
const TYPES={float32:Float32Array,int16:Int16Array,uint16:Uint16Array,uint8:Uint8Array,int8:Int8Array};
const wears=new Map();
let base,loading;

export function parseHuman(bytes,version=2){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<12||new TextDecoder().decode(bytes.subarray(0,4))!=='SHUM') throw Error('The human base file is damaged.');
  const start=8+view.getUint32(4,true),head=JSON.parse(new TextDecoder().decode(bytes.subarray(8,start)));
  if(head.version!==version) throw Error('Unsupported human base file.');
  const arrays=Object.fromEntries(Object.entries(head.arrays).map(([name,{type,offset,length}])=>{
    const A=TYPES[type],from=start+offset;
    return [name,new A(bytes.slice(from,from+length*A.BYTES_PER_ELEMENT).buffer)];
  }));
  return {...head,arrays};
}
const fetched=async path=>{
  const response=await fetch(new URL('../human/'+path,import.meta.url));
  if(!response.ok) throw Error(`The human file ${path} could not be loaded.`);
  return new Uint8Array(await response.arrayBuffer());
};
export async function loadHuman(bytes){
  if(base) return base;
  if(bytes) return base=parseHuman(bytes);
  loading??=(async()=>base=parseHuman(await fetched('base.bin')))().finally(()=>{loading=null;});
  return loading;
}
// Clothes, hair, brows, lashes and teeth are separate files, read when a character needs them.
export async function loadWear(ids,read=id=>fetched(`wear/${id}.bin`)){
  for(const id of ids) if(!wears.has(id)) wears.set(id,parseHuman(await read(id),1));
}
export function wearFile(id){
  const file=wears.get(id);
  if(!file) throw Error(`Load ${id} first.`);
  return file;
}
// Files a character of this description is made from.
export const wearNeeds=spec=>[...new Set([...(spec.surface?['mouth',spec.brow?.id??'brow-1',spec.lash?.id??'lash-1']:[]),spec.hair?.id,...(spec.wear??[]).map(w=>w.id)].filter(id=>id&&id!=='strands'))];
export async function prepareHuman(spec={}){await loadHuman();await loadWear(wearNeeds(spec));}
export const humanRig=()=>ready().rig;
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
  for(const [key,v] of Object.entries(b)) if(!['figure','muscle','weight','age'].includes(key)&&!BODY_SHAPES.includes(key)) throw new RangeError(`Unknown body shape: ${key}.`);
  b.age=amount(b.age??0,'Age',0);
  return b;
}
export function checkRig(spec){
  const rig=spec.rig??'light';
  if(!RIGS.includes(rig)) throw new RangeError('Choose the light or the full skeleton.');
  return rig;
}
const jointRow=name=>base.points-base.joints.length+base.joints.indexOf(name);
// Distance from the middle of each pupil to the nearest lid skin in front of it, the smaller of the two eyes.
function lidGap(p){
  base.lids??=base.eyeFront.flatMap(e=>{
    const q=base.arrays.points,out=[];
    for(let i=0;i<base.drawn[0];i++){
      const up=q[3*i+1]-q[3*e+1];
      if(Math.abs(q[3*i]-q[3*e])<.06&&Math.abs(up)<.2&&q[3*i+2]>q[3*e+2]+.003) out.push([i,e,Math.sign(up)]);
    }
    return out;
  });
  let gap=Infinity;
  for(const [edge,eye,way] of base.lids) gap=Math.min(gap,way*(p[3*edge+1]-p[3*eye+1]));
  return gap;
}
// Stacked sliders can pull skin past itself. There every point returns to its rest place among its neighbours, at the size the
// skin around it has now, until it lies flat again.
function unfold(p,detail){
  const q=base.arrays.points,index=base.arrays['index:'+detail],vertex=base.arrays['vertex:'+detail],n=[0,0,0];
  const gap=(at,v,w)=>Math.hypot(at[3*v]-at[3*w],at[3*v+1]-at[3*w+1],at[3*v+2]-at[3*w+2]);
  const facing=(at,i)=>{
    const a=3*vertex[index[i]],b=3*vertex[index[i+1]],c=3*vertex[index[i+2]],ux=at[b]-at[a],uy=at[b+1]-at[a+1],uz=at[b+2]-at[a+2],vx=at[c]-at[a],vy=at[c+1]-at[a+1],vz=at[c+2]-at[a+2];
    n[0]=uy*vz-uz*vy;n[1]=uz*vx-ux*vz;n[2]=ux*vy-uy*vx;return n;
  };
  if(!base.flat?.[detail]){
    // Lids and ears fold by nature, so they are left alone.
    const eyes=['eye.L','eye.R'].map(n=>3*jointRow(n)),natural=v=>eyes.some(e=>Math.hypot(q[3*v]-q[e],q[3*v+1]-q[e+1],q[3*v+2]-q[e+2])<.4||Math.abs(q[3*v])>.68&&Math.abs(q[3*v+1]-q[e+1]+.15)<.55),flat=new Float32Array(index.length),around=new Map();
    for(let i=0;i<index.length;i+=3){
      const t=[0,1,2].map(k=>vertex[index[i+k]]);if(t.some(natural)) continue;
      // A sliver points anywhere, so it cannot tell a fold.
      const long=Math.max(gap(q,t[0],t[1]),gap(q,t[1],t[2]),gap(q,t[2],t[0]));facing(q,i);
      if(Math.hypot(...n)>.06*long*long) flat.set(n,i);
      for(let k=0;k<3;k++){if(!around.has(t[k])) around.set(t[k],new Set());around.get(t[k]).add(t[(k+1)%3]).add(t[(k+2)%3]);}
    }
    for(const v of [...around.keys()]) if([...around.get(v)].some(natural)) around.delete(v);
    (base.flat??={})[detail]={flat,around};
  }
  const {flat,around}=base.flat[detail];
  const over=i=>{facing(p,i);return n[0]*flat[i]+n[1]*flat[i+1]+n[2]*flat[i+2]<0;};
  let faces=null,best=Infinity,stuck=0;
  for(let pass=0;pass<40;pass++){
    const loose=new Set(),check=i=>{if(over(i)) for(let k=0;k<3;k++) loose.add(vertex[index[i+k]]);};
    if(faces) faces.forEach(check);else for(let i=0;i<index.length;i+=3) check(i);
    if(loose.size<best){best=loose.size;stuck=0;}else stuck++;
    if(!loose.size||stuck>12) return;
    for(let ring=0;ring<2;ring++) for(const v of [...loose]) for(const w of around.get(v)??[]) loose.add(w);
    if(!faces||pass%8===0){
      // Only the skin around a fold is looked at again.
      const patch=new Set(loose);for(let ring=0;ring<3;ring++) for(const v of [...patch]) for(const w of around.get(v)??[]) patch.add(w);
      faces=[];for(let i=0;i<index.length;i+=3) if(patch.has(vertex[index[i]])) faces.push(i);
    }
    const moved=[];
    for(const v of loose){
      const near=around.get(v);if(!near) continue;
      let now=0,then=0;for(const w of near) for(const x of around.get(w)??[]){now+=gap(p,w,x);then+=gap(q,w,x);}
      if(!then) continue;
      const size=now/then;moved.push([v,[0,1,2].map(c=>{let sum=0;for(const w of near) sum+=p[3*w+c]-size*q[3*w+c];return sum/near.size+size*q[3*v+c];})]);
    }
    for(const [v,place] of moved) p.set(place,3*v);
  }
}
// Weights for the size sliders. The chin belongs to the head and the waist to the trunk, or a neighbour's slider pulls them along.
function sizeWeights(bones){
  if(base.sizeWeights) return base.sizeWeights;
  const {arrays:{points:q,lightJoints:j,lightWeights}}=base,w=Uint8Array.from(lightWeights),level=id=>q[3*jointRow('game:'+id)+1],low=level('hip.L'),waist=mix(level('hips'),level('chest'),.42);
  const [head,neck,legL,legR,hips,spine]=['head','neck','hip.L','hip.R','hips','spine'].map(id=>bones.indexOf(id));
  for(let i=0;i<base.points;i++){
    const slot=b=>{for(let k=4*i;k<4*i+4;k++) if(w[k]&&j[k]===b) return k;return -1;},h=slot(head),n=slot(neck),up=ease((q[3*i+1]-low)/(waist-low));
    if(h>=0&&n>=0){const sum=w[h]+w[n];w[h]=Math.round(sum*ease((w[h]/sum-.1)/.8));w[n]=sum-w[h];}
    if(up) for(const id of [legL,legR]){const leg=slot(id),trunk=Math.max(slot(hips),slot(spine));if(leg<0||trunk<0) continue;const share=Math.round(w[leg]*up);w[leg]-=share;w[trunk]+=share;}
  }
  return base.sizeWeights=w;
}
// Every point of the character (skin, garment pins, joints) in metres, feet on the floor, arms on the X axis.
export function shapePoints(spec){
  if(!DETAILS.includes(spec.detail??'game')) throw new RangeError('Choose game, high, light or far detail.');
  const {arrays:a,scales,joints:names,points:count,rig}=ready(),p=Float32Array.from(a.points);
  const add=(name,w)=>{
    if(!w) return;
    const d=a['shape:'+name],rows=a['rows:'+name],k=w*scales[name];
    if(rows) for(let i=0;i<rows.length;i++){const r=3*rows[i];p[r]+=k*d[3*i];p[r+1]+=k*d[3*i+1];p[r+2]+=k*d[3*i+2];}
    else for(let i=0;i<d.length;i++) p[i]+=k*d[i];
  };
  const signed=(name,v)=>{if(v) add(name+(v<0?'-':'+'),Math.abs(v));},build=buildOf(spec);
  if(spec.bodyType==='child') add('child',1);
  else{
    const {figure,muscle,weight,age}=build,f=(figure+1)/2;
    add('feminine',f);
    for(const [g,share] of [['m',1-f],['f',f]]){
      for(const [key,v] of [['muscle',muscle],['weight',weight]]) add(`${g}:${key}${v<0?'-':'+'}`,share*Math.abs(v));
      add(g+':age',share*age);
    }
  }
  for(const key of BODY_SHAPES) signed(key,amount(build[key]??0,key));
  const roots=spec.ancestry??{},total=ANCESTRY.reduce((sum,k)=>sum+amount(roots[k]??0,k,0),0);
  if(total) for(const k of ANCESTRY) add('ancestry:'+k,(roots[k]??0)/Math.max(1,total));
  const open=lidGap(p),shut=[];let gap=open;
  for(const [name,v] of Object.entries(spec.face??{})){
    if(!FEATURES.includes(name)) throw new RangeError(`Unknown face feature: ${name}.`);
    signed(name,amount(v,name));
    const now=lidGap(p);if(now<gap&&FEATURES.indexOf(name)>9) shut.push([name,v,gap-now]);gap=now;
  }
  // Stacked sliders must not shut the eyes at rest, so the ones that close them give way.
  const short=.4*open-gap;
  if(short>0&&shut.length){const back=Math.min(1,short/shut.reduce((s,[,,d])=>s+d,0));for(const [name,v] of shut) add(name+(v<0?'-':'+'),-Math.abs(v)*back);}
  for(const [name,v] of Object.entries(spec.uneven??{})){
    if(!UNEVEN.includes(name)) throw new RangeError(`Unknown uneven feature: ${name}.`);
    signed('uneven:'+name,amount(v,name));
  }
  const read=i=>[p[3*i],p[3*i+1],p[3*i+2]],bones=HUMANOID.map(([id])=>id);
  const J=Object.fromEntries(bones.map(id=>[id,read(jointRow('game:'+id))]));

  // Sliders are read against the body type's own preset, so a preset keeps its sculpted shape.
  const controls=proportionControls(spec.bodyType,spec.proportions),preset=BODY_TYPES[spec.bodyType];
  const r=Object.fromEntries(Object.keys(preset).map(k=>[k,controls[k]/preset[k]]));
  if(Object.entries(r).some(([k,v])=>k!=='height'&&v!==1)){
    const K=structuredClone(J),waistY=mix(J.hips[1],J.chest[1],.42);
    // The waist keeps its full width over a short band, so a whole row of points reaches it.
    const girth=y=>y<waistY?mix(r.hips,r.waist,ease((y-J['hip.L'][1])/(waistY-J['hip.L'][1])/.8)):mix(r.waist,r.shoulders,ease((y-waistY)/(J['shoulder.L'][1]-.1-waistY)*1.15-.15));
    for(const s of ['.L','.R']){
      K['shoulder'+s][0]*=r.shoulders;K['hip'+s][0]*=r.hips;
      for(const [chain,k] of [[['shoulder','elbow','hand'],r.arms],[['hip','knee','foot'],r.legs]])
        for(let i=1;i<3;i++) K[chain[i]+s]=K[chain[i-1]+s].map((v,c)=>v+(J[chain[i]+s][c]-J[chain[i-1]+s][c])*k);
    }
    K.head=K.neck.map((v,c)=>v+(J.head[c]-J.neck[c])*r.neck);
    const along={shoulder:['elbow',r.arms],elbow:['hand',r.arms],hip:['knee',r.legs],knee:['foot',r.legs]},uniform={hand:r.hands,foot:r.feet,head:r.head};
    let ox=0,oy=0,oz=0;
    // Each bone adds its share of a point's new place.
    const moves=bones.map(id=>{
      const [part,side='']=id.split('.'),from=J[id],to=K[id];
      if(along[part]){
        const [next,k]=along[part],end=J[next+(side&&'.'+side)],d=end.map((v,c)=>v-from[c]),l=d.reduce((s,v)=>s+v*v,0),g=(k-1)/l;
        return (x,y,z,w)=>{x-=from[0];y-=from[1];z-=from[2];const t=g*(d[0]*x+d[1]*y+d[2]*z);ox+=w*(x+to[0]+d[0]*t);oy+=w*(y+to[1]+d[1]*t);oz+=w*(z+to[2]+d[2]*t);};
      }
      if(uniform[part]){const k=uniform[part];return (x,y,z,w)=>{ox+=w*(to[0]+(x-from[0])*k);oy+=w*(to[1]+(y-from[1])*k);oz+=w*(to[2]+(z-from[2])*k);};}
      if(part==='neck') return (x,y,z,w)=>{ox+=w*x*mix(r.shoulders,1,ease((y-J['shoulder.L'][1])/.9));oy+=w*(y+(y-from[1])*(r.neck-1));oz+=w*z;};
      return (x,y,z,w)=>{const g=girth(y);ox+=w*x*g;oy+=w*y;oz+=w*(from[2]+(z-from[2])*(1+(g-1)*.7));};
    });
    const owner=Object.fromEntries(rig.bones.map(([id,,by])=>['rig:'+id,bones.indexOf(by)])),first=count-names.length,ji=a.lightJoints,jw=sizeWeights(bones);
    for(let i=0;i<count;i++){
      const name=i<first?null:names[i-first];
      if(name?.startsWith('game:')){p.set(K[name.slice(5)],3*i);continue;}
      const x=p[3*i],y=p[3*i+1],z=p[3*i+2];ox=oy=oz=0;
      if(name) moves[owner[name]??bones.indexOf('head')](x,y,z,1);
      else for(let k=4*i;k<4*i+4;k++) if(jw[k]) moves[ji[k]](x,y,z,jw[k]/255);
      p[3*i]=ox;p[3*i+1]=oy;p[3*i+2]=oz;
    }
  }
  for(const level of new Set(['high',spec.detail??'game'])) unfold(p,level);
  let low=Infinity,high=-Infinity;
  const drawn=a['vertex:'+(spec.detail??'game')];
  for(let i=0;i<drawn.length;i++){const y=p[3*drawn[i]+1];if(y<low) low=y;if(y>high) high=y;}
  const H=spec.heightMeters*controls.height/100,scale=H/(high-low);
  for(let i=0;i<count;i++){p[3*i]*=scale;p[3*i+1]=(p[3*i+1]-low)*scale;p[3*i+2]*=scale;}
  return {p,read,row:jointRow,H,unit:scale,joints:Object.fromEntries(bones.map(id=>[id,read(jointRow('game:'+id))]))};
}

// Vertices used by one level of detail: split at texture seams, or welded for vertex colours.
function level(detail,split){
  const a=ready().arrays,vertex=a['vertex:'+detail],index=a['index:'+detail];
  const shade=a['shade:'+detail];
  if(split) return {ids:[...vertex],shade,indices:Uint32Array.from(index),uvs:Float32Array.from(a['uv:'+detail],v=>v/65535)};
  const ids=[...new Set(vertex)].sort((x,y)=>x-y),at=new Map(ids.map((v,i)=>[v,i])),welded=new Int8Array(ids.length*3);
  vertex.forEach((v,i)=>{for(let c=0;c<3;c++) welded[3*at.get(v)+c]=shade[3*i+c];});
  return {ids,shade:welded,indices:Uint32Array.from(index,v=>at.get(vertex[v]))};
}
const pick=(p,ids)=>{const out=new Float32Array(ids.length*3);ids.forEach((v,i)=>{out[3*i]=p[3*v];out[3*i+1]=p[3*v+1];out[3*i+2]=p[3*v+2];});return out;};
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

// Normals that stay smooth across texture seams: corners in one place share one normal.
export function smoothNormals(positions,indices,same){
  const count=positions.length/3,key=new Map(),id=new Uint32Array(count);
  for(let i=0;i<count;i++){
    const k=same?same[i]:`${Math.round(positions[3*i]*2e5)},${Math.round(positions[3*i+1]*2e5)},${Math.round(positions[3*i+2]*2e5)}`;
    if(!key.has(k)) key.set(k,key.size);
    id[i]=key.get(k);
  }
  const sum=new Float64Array(key.size*3),p=positions;
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2],ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
    const n=[uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx];
    for(let k=0;k<3;k++){const q=3*id[indices[i+k]];sum[q]+=n[0];sum[q+1]+=n[1];sum[q+2]+=n[2];}
  }
  const out=new Float32Array(count*3);
  for(let i=0;i<count;i++){const q=3*id[i],l=Math.hypot(sum[q],sum[q+1],sum[q+2])||1;out[3*i]=sum[q]/l;out[3*i+1]=sum[q+1]/l;out[3*i+2]=sum[q+2]/l;}
  return out;
}

// Bone names in the order the stored weights use.
export const boneNames=rig=>rig==='full'?base.names??=[...base.rig.bones.map(([id])=>id),...base.rig.followers.map(f=>f.id)]:base.rig.light;
const weightArrays=rig=>rig==='full'?[base.arrays.joints,base.arrays.weights]:[base.arrays.lightJoints,base.arrays.lightWeights];
export function skinRows(rows,rig){
  const [j,w]=weightArrays(rig);
  return Array.from(rows,v=>({boneIndices:[...j.subarray(4*v,4*v+4)],weights:Array.from(w.subarray(4*v,4*v+4),x=>x/255)}));
}
// The blended weights of three pins, reduced to four bones.
export function pinnedRows(pins,share,rig){
  const [j,w]=weightArrays(rig),out=[];
  for(let i=0;i<pins.length;i+=3){
    const sum=new Map();
    for(let k=0;k<3;k++) for(let q=0;q<4;q++){const v=w[4*pins[i+k]+q]*share[i+k];if(v) sum.set(j[4*pins[i+k]+q],(sum.get(j[4*pins[i+k]+q])??0)+v);}
    const best=[...sum].filter(([,v])=>v>0).sort((x,y)=>y[1]-x[1]).slice(0,4),total=best.reduce((s,[,v])=>s+v,0);
    while(best.length<4) best.push([0,0]);
    out.push({boneIndices:best.map(([b])=>b),weights:best.map(([,v])=>v/total)});
  }
  return out;
}

// Garments, hair and teeth ride on the skin: three pinned points and an offset that grows with the skin around them.
export function pinnedPoints(file,{p,unit}){
  const {pins,weights:w,offsets:o,span}=file.arrays,n=pins.length/3,out=new Float32Array(3*n),size=file.scale;
  for(let i=0;i<n;i++){
    const a=3*pins[3*i],b=3*pins[3*i+1],c=3*pins[3*i+2],wa=w[3*i]/4096,wb=w[3*i+1]/4096,wc=w[3*i+2]/4096;let k=unit;
    if(span[i]){
      const around=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])+Math.hypot(p[b]-p[c],p[b+1]-p[c+1],p[b+2]-p[c+2])+Math.hypot(p[c]-p[a],p[c+1]-p[a+1],p[c+2]-p[a+2]);
      k=Math.min(1.6*unit,Math.max(.6*unit,around/(span[i]*file.span)));
      // A small triangle says little about cloth that hangs far from it, like the front of a skirt's hem under the crotch.
      const far=Math.hypot(o[3*i],o[3*i+1],o[3*i+2])*size;
      if(far>span[i]*file.span) k=unit+(k-unit)*span[i]*file.span/far;
    }
    for(let q=0;q<3;q++) out[3*i+q]=wa*p[a+q]+wb*p[b+q]+wc*p[c+q]+o[3*i+q]*size*k;
  }
  return out;
}
// The fitted mouth's upper incisors end above the line where the lips meet, so an open mouth showed no upper teeth. Lower the
// upper jaw by 3 mm (on an average head) so their edges sit under the upper lip.
export function mouthPoints(file,shape){
  const out=pinnedPoints(file,shape),{lower}=file.arrays;
  for(let i=0;i<lower.length;i++) out[3*i+1]-=.03*shape.unit*(1-lower[i]/255);
  return out;
}
export const pinnedDelta=(file,d)=>{
  const {pins,weights:w}=file.arrays;
  return Float32Array.from({length:pins.length},(_,i)=>{const n=3*Math.floor(i/3),c=i%3;return (d[3*pins[n]+c]*w[n]+d[3*pins[n+1]+c]*w[n+1]+d[3*pins[n+2]+c]*w[n+2])/4096;});
};

// Eyeballs with a raised cornea over the iris. One small round map covers both eyes, centred on the pupil.
export const EYE_REACH=1.75,IRIS=.45;
function eyeball(center,radius,segments=20){
  const positions=[],normals=[],uvs=[],indices=[],rings=[.12,.25,.36,.45,.56,.8,1.15,EYE_REACH];
  const at=t=>radius*(t<.5?.975+.045*(1-(t/.5)**2):.975);
  const put=(t,turn)=>{
    const r=at(t),s=Math.sin(t),d=[s*Math.cos(turn),s*Math.sin(turn),Math.cos(t)],g=t<.5?.18*t:0,n=[d[0]*(1+g),d[1]*(1+g),d[2]],l=Math.hypot(...n);
    positions.push(...center.map((v,c)=>v+d[c]*r));normals.push(...n.map(v=>v/l));uvs.push(.5+.5*t/EYE_REACH*Math.cos(turn),.5-.5*t/EYE_REACH*Math.sin(turn));
  };
  put(0,0);
  for(const t of rings) for(let k=0;k<segments;k++) put(t,2*Math.PI*k/segments);
  for(let k=0;k<segments;k++){
    const n=(k+1)%segments;indices.push(0,1+k,1+n);
    for(let r=0;r+1<rings.length;r++){const a=1+r*segments+k,b=1+r*segments+n;indices.push(a,a+segments,b,b,a+segments,b+segments);}
  }
  return {positions,normals,uvs,indices};
}
function paintedEyeball(center,radius,iris){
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
  const w={joints:base.arrays.lightJoints,weights:base.arrays.lightWeights},headBone=4;let chin=null,tip=null;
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
  const {p,joints,read,row,H}=shapePoints(spec),m=landmarks(p,joints,read,H,base.drawn[0]);
  return {...m,eye:[0,read(row('eye.L'))[1],0]};
}

// Joint positions of the full skeleton and of the bones that follow it.
export function fullJoints({read,row},moved=null){
  const {bones,followers}=base.rig,out={};
  for(const [id,,owner] of bones) out[id]=read(row('rig:'+id)).map((v,c)=>v+(moved?.[owner]?.[c]??0));
  for(const f of followers) out[f.id]=typeof f.at==='string'?out[f.at].slice():out[f.at[0]].map((v,c)=>mix(v,out[f.at[1]][c],f.at[2]));
  return out;
}

export function buildHuman(spec,shape=shapePoints(spec)){
  const {p,joints,read,row,H,unit}=shape,{arrays:a,drawn,eyeFront}=base,mapped=Boolean(spec.surface),rig=checkRig(spec);
  const {ids,indices,uvs,shade}=level(spec.detail??'game',mapped),positions=pick(p,ids),normals=smoothNormals(positions,indices,ids),marks=landmarks(p,joints,read,H,drawn[0]);
  const tint=name=>hexToLinearRgb(spec[name]??'#ffffff'),lip=tint('lipTint'),palm=tint('palmTint'),sole=tint('soleTint'),cloth=hexToLinearRgb(spec.baseLayer??BASE_LAYER);
  const tone=hexToLinearRgb(spec.skinColor),full=spec.skinMaterial??tone;
  const colors=mapped?null:paint(ids.length,i=>{
    const [shade,l,hand,foot,flush,layer]=[0,1,2,3,4,5].map(k=>a.masks[6*ids[i]+k]/255);
    return [0,1,2].map(c=>{
      // The mouth and eye sockets are fully enclosed, so they fall to near black.
      const skinColor=(1-.8*ease((shade-.8)/.15))*(1-Math.min(.55,shade)*[.42,.58,.62][c])*(1-flush*[.02,.20,.17][c])*mix(1,[.80,.52,.50][c]*lip[c],l)*
        mix(1,Math.min(1,[1,.93,.90][c]*palm[c]),hand)*mix(1,[1,.93,.90][c]*sole[c],foot);
      return Math.min(1,mix(skinColor*tone[c],cloth[c]*(1-shade*.5),layer)/full[c]);
    });
  });
  // Shade a reduced body like the full one.
  for(let i=0;i<normals.length;i+=3){const n=[0,1,2].map(c=>normals[i+c]+shade[i+c]/127),l=Math.hypot(...n)||1;n.forEach((v,c)=>{normals[i+c]=v/l;});}
  const held=rows=>rig==='full'?{influences:skinRows(rows,rig)}:{},on=(count,bone)=>rig==='full'?{influences:Array.from({length:count},(_,i)=>({boneIndices:[boneNames(rig).indexOf(bone(i)),0,0,0],weights:[1,0,0,0]}))}:{};
  const centers=['eye.L','eye.R'].map(n=>read(row(n))),radii=centers.map((c,i)=>Math.hypot(...read(eyeFront[i]).map((v,k)=>v-c[k]))*.985);
  const eyes=mapped?centers.map((c,i)=>eyeball(c,radii[i])):centers.map((c,i)=>paintedEyeball(c,radii[i],hexToLinearRgb(spec.irisColor)));
  const eyePart=mapped?{positions:Float32Array.from(eyes.flatMap(e=>e.positions)),normals:Float32Array.from(eyes.flatMap(e=>e.normals)),uvs:Float32Array.from(eyes.flatMap(e=>e.uvs)),
    indices:Uint32Array.from(eyes.flatMap((e,i)=>e.indices.map(v=>v+i*eyes[0].positions.length/3)))}:join(...eyes),perEye=eyePart.positions.length/6;
  const fileUv=file=>Float32Array.from(file.arrays.uv,v=>v/65535);
  let teeth,lashes;
  if(mapped){
    const mouth=wearFile('mouth'),fine=faceFiles(spec);
    teeth={positions:mouthPoints(mouth,shape),indices:Uint32Array.from(mouth.arrays.index),uvs:fileUv(mouth)};
    if(rig==='full'){const [jaw,head]=['jaw','head'].map(n=>boneNames(rig).indexOf(n));teeth.influences=Array.from(mouth.arrays.lower,v=>({boneIndices:[jaw,head,0,0],weights:[v/255,1-v/255,0,0]}));}
    lashes=joinMapped(fine.map(f=>({positions:pinnedPoints(f,shape),uvs:fileUv(f),indices:f.arrays.index})));
    Object.assign(lashes,on(lashes.positions.length/3,()=>'head'));
  }else{
    const t=part(p,'teeth'),tongue=part(p,'tongue'),l=part(p,'lashes'),brow={positions:browPoints(p,unit),indices:a.browIndex},hair=hexToLinearRgb(spec.hair?.color??'#3a2c22').map(v=>v*.6);
    teeth={...join({...t,colors:paint(t.ids.length,[.80,.77,.70])},{...tongue,colors:paint(tongue.ids.length,[.46,.12,.12])}),...held([...t.ids,...tongue.ids])};
    lashes={...join({...l,colors:paint(l.ids.length,[.012,.010,.009])},{...brow,colors:paint(brow.positions.length/3,hair)}),...on(l.ids.length+brow.positions.length/3,()=>'head')};
  }
  const chinY=marks.chin[1],headH=H-chinY,skull=[0,chinY+headH*.63,(joints.head[2]+read(row('eye.L'))[2])/2-.055*headH];
  const mouth=['oris05','oris01'].map(n=>read(row(n))),center=mouth[0].map((v,c)=>c?(v+mouth[1][c])/2:0);
  return {
    marks,joints,influences:skinRows(ids,rig),...(rig==='full'?{bones:fullJoints(shape)}:{}),
    head:{chinY,headH,center:skull,radial:skullSampler(positions,indices,skull,headH)},
    // Screen left is the character's right.
    facePoints:{left:read(eyeFront[1]),right:read(eyeFront[0]),mouth:center,fitScale:headH*.44},
    body:{positions,indices,rows:ids,normals,...(mapped?{uvs}:{colors})},
    eyes:{...eyePart,...on(perEye*2,i=>i<perEye?'eye.L':'eye.R')},teeth,lashes
  };
}
const faceFiles=spec=>[spec.brow?.id??'brow-1',spec.lash?.id??'lash-1'].map(wearFile);
// Brows use the left half of their shared map and lashes the right half.
function joinMapped(parts){
  let n=0;const indices=[],positions=[],uvs=[];
  parts.forEach((m,k)=>{for(const i of m.indices) indices.push(i+n);n+=m.positions.length/3;positions.push(...m.positions);m.uvs.forEach((v,i)=>uvs.push(i%2?v:(v+k)/2));});
  return {positions:Float32Array.from(positions),uvs:Float32Array.from(uvs),indices:Uint32Array.from(indices)};
}

// The skin as hair sees it: full detail at every level, how strongly hair grows at each point of each region, and the rest
// shape that seeds the follicles, so a face can change without moving a single root.
export const HAIR_REGIONS=Object.freeze(['scalp','moustache','sideburns','beard','arms','legs']);
export function hairGround({p,read,row,H}){
  const {arrays:a,skin}=ready(),q=a.points;
  if(!base.hair){
    const vertex=a['vertex:high'],tri=Uint16Array.from(a['index:high'],i=>vertex[i]),own=Uint16Array.from({length:skin},(_,i)=>i),n=smoothNormals(q.subarray(0,3*skin),tri,own),regions=Object.fromEntries(HAIR_REGIONS.map(k=>[k,new Float32Array(skin)]));
    const rest=name=>q.subarray(3*jointRow(name),3*jointRow(name)+3),lip=rest('oris05')[1],elbow=rest('rig:elbow.L')[0],hand=rest('rig:hand.L')[0],knee=rest('rig:knee.L')[1],foot=rest('rig:foot.L')[1];
    for(let i=0;i<skin;i++){
      const [x,y,z]=[Math.abs(q[3*i]),q[3*i+1],q[3*i+2]],inside=a.masks[6*i]>200||a.masks[6*i+1]>40,face=inside?0:a.zones[2*i+1]/255,over=ease((y-lip+.10)/.08)*ease((.50-x)/.1),side=ease((y-lip-.02)/.1)*ease((x-.6)/.06);
      regions.scalp[i]=a.zones[2*i]/255;regions.moustache[i]=face*over;regions.sideburns[i]=face*side*(1-over);regions.beard[i]=face*(1-over)*(1-side)*(y<lip-.45?ease((z-.85)/.2):1); // the throat stays clean
      if(x>elbow+.2&&x<hand-.1) regions.arms[i]=ease((n[3*i+1]+.55)/.7)*ease((x-elbow-.2)/.5);
      if(y<knee-.25&&y>foot+.6&&x<2.6) regions.legs[i]=ease((knee-.25-y)/.6)*ease((y-foot-.6)/.5);
    }
    base.hair={tri,own,regions};
  }
  const {tri,own,regions}=base.hair,eye=read(row('eye.L')),mouth=read(row('oris05'));
  return {points:p,normals:smoothNormals(p.subarray(0,3*skin),tri,own),rest:q,tri,regions,skin,inner:i=>a.masks[6*i]>200,brow:eye[1]+.012*H,front:eye[2],mouth};
}

const turn=([x,y,z,w],v)=>{
  const t=[2*(y*v[2]-z*v[1]),2*(z*v[0]-x*v[2]),2*(x*v[1]-y*v[0])];
  return [v[0]+w*t[0]+y*t[2]-z*t[1],v[1]+w*t[1]+z*t[0]-x*t[2],v[2]+w*t[2]+x*t[1]-y*t[0]];
};
const times=([a,b,c,d],[x,y,z,w])=>[d*x+a*w+b*z-c*y,d*y-a*z+b*w+c*x,d*z+a*y-b*x+c*w,d*w-a*x-b*y-c*z];
const partly=([x,y,z,w],t)=>{const l=Math.hypot(x,y,z),a=Math.atan2(l,w)*t;return l<1e-9?[0,0,0,1]:[x/l*Math.sin(a),y/l*Math.sin(a),z/l*Math.sin(a),Math.cos(a)];};

// Action units of the source face rig, mixed into expressions. "L" is screen left, the character's right.
const both=(n,v)=>({['Left'+n]:v,['Right'+n]:v}),lips=(n,v)=>({['MouthLeft'+n]:v,['MouthRight'+n]:v});
export const PERFORMANCE=[
  {RightUpperLidClosed:1,RightLowerLidUp:.35},{LeftUpperLidClosed:1,LeftLowerLidUp:.35},{...both('InnerBrowUp',.45),...both('OuterBrowUp',.8)},
  {UpperLipStretched:.9,...both('CheekUp',.6),NasolabialDeepener:.4,...both('LowerLidUp',.35)},{...lips('PullDown',.9),lowerLipUp:.5,...both('BrowDown',.55),...both('InnerBrowUp',.2)},{JawDrop:.8,UpperLipUp:.5},
  {...lips('PullSide',.7),JawDrop:.12,lowerLipDown:.35,UpperLipUp:.3},{LipsKiss:.9,JawDrop:.3,UpperLipUp:.5},{lowerLipUp:.3,lowerLipBackward:.5,UpperLipBackward:.5},{...lips('PullDown',.25)}
];
// "EyeDown/lids" leaves the eyeball itself alone.
export function facePose(mix){
  const {bones,units}=base.face,out=bones.map(()=>[0,0,0,1]);
  for(const [name,v] of Object.entries(mix)){
    const [unit,only]=name.split('/');
    for(const [b,q] of Object.entries(units[unit]??{})) if(!only||!bones[b].startsWith('eye.')) out[b]=times(partly(q,v),out[b]);
  }
  return out;
}
// Where each face bone carries a point, for one pose.
export function faceFrames(pose,pivots){
  const frames=[];
  base.face.bones.forEach((_,i)=>{
    const up=frames[base.face.parents[i]]??{q:[0,0,0,1],t:[0,0,0]},h=pivots[i],q=times(up.q,pose[i]),at=turn(up.q,h),back=turn(q,h);
    frames.push({q,t:at.map((v,c)=>v+up.t[c]-back[c])});
  });
  return frames;
}
const moveBy=({q,t},v)=>turn(q,v).map((x,c)=>x+t[c]);

// Beard cards as [rows, three skin points, two shares] each. Every corner of a card carries the weights of its root.
function cardPins(roots){
  const pins=[],weights=[];
  for(let i=0;i<roots.length;i+=6) for(let k=0;k<2*roots[i];k++){pins.push(roots[i+1],roots[i+2],roots[i+3]);weights.push(roots[i+4],roots[i+5],1-roots[i+4]-roots[i+5]);}
  return {pins,weights};
}

// The textured mouth is one file for teeth, gums and tongue. Its pins say which vertices the tongue bones carry: rows of [face bone, share].
function tongueRows(file){
  const {arrays:a,face}=base,{pins,weights}=file.arrays;
  return Array.from({length:pins.length/3},(_,v)=>{
    const sum=new Map();
    for(let k=0;k<3;k++) for(let q=4*pins[3*v+k];q<4*pins[3*v+k]+4;q++){
      const b=a.faceJoints[q],w=a.faceWeights[q]/255*weights[3*v+k]/4096;
      if(w&&face.bones[b].startsWith('tongue')) sum.set(b,(sum.get(b)??0)+w);
    }
    return [...sum];
  });
}

// Expressions as offsets for every mesh of this character that has a face. beard: {roots, positions} of a grown one.
export function humanExpressions(spec,mixes=PERFORMANCE,beard=null){
  const shape=shapePoints(spec),{p,read,row}=shape,{arrays:a,face,points,joints:names}=base,n=points-names.length,mapped=Boolean(spec.surface);
  const pivots=face.bones.map(b=>read(row(b))),{ids}=level(spec.detail??'game',mapped),strips=mapped?null:{Teeth:[...part(p,'teeth').ids,...part(p,'tongue').ids],Lashes:part(p,'lashes').ids};
  const mouthFile=mapped?wearFile('mouth'):null,mouth=mapped?mouthPoints(mouthFile,shape):null,fine=mapped?faceFiles(spec):null,held=beard&&cardPins(beard.roots),jaw=face.bones.indexOf('jaw'),tongue=mapped?tongueRows(mouthFile):null;
  const out={Body:[],Teeth:[],Lashes:[],...(beard?{Beard:[]}:{})};
  for(const mix of mixes){
    const frames=faceFrames(facePose(mix),pivots),d=new Float32Array(n*3);
    // Only the tongue units move the textured tongue; other mixes leave it riding on the jaw as before.
    const still=mapped&&Object.keys(mix).some(u=>u.startsWith('Tongue'))?faceFrames(facePose(Object.fromEntries(Object.entries(mix).filter(([u])=>!u.startsWith('Tongue')))),pivots):null;
    for(let i=0;i<n;i++) for(let k=4*i;k<4*i+4;k++){
      const w=a.faceWeights[k]/255;
      if(!w) continue;
      const v=read(i),m=moveBy(frames[a.faceJoints[k]],v);
      for(let c=0;c<3;c++) d[3*i+c]+=w*(m[c]-v[c]);
    }
    out.Body.push(pick(d,ids));
    if(mapped){
      const teeth=new Float32Array(mouth.length);
      mouthFile.arrays.lower.forEach((low,i)=>{
        if(!low) return;
        const v=[mouth[3*i],mouth[3*i+1],mouth[3*i+2]],m=moveBy(frames[jaw],v),own=[...m];
        if(still) for(const [b,w] of tongue[i]){const was=moveBy(still[b],v);moveBy(frames[b],v).forEach((x,c)=>{own[c]+=w*(x-was[c]);});}
        own.forEach((x,c)=>{teeth[3*i+c]=(x-v[c])*low/255;});
      });
      out.Teeth.push(teeth);out.Lashes.push(Float32Array.from(fine.flatMap(f=>[...pinnedDelta(f,d)])));
    }else{
      const {browPins:b,browWeights:w}=a;
      out.Teeth.push(pick(d,strips.Teeth));
      out.Lashes.push(Float32Array.from([...pick(d,strips.Lashes),...Array.from({length:b.length},(_,i)=>[0,1,2].reduce((s,k)=>s+d[3*b[3*Math.floor(i/3)+k]+i%3]*w[3*Math.floor(i/3)+k],0))]));
    }
    if(beard){
      const {positions:q}=beard,move=new Float32Array(q.length);
      for(let i=0;i<q.length/3;i++) for(let k=0;k<3;k++) for(let j=4*held.pins[3*i+k];j<4*held.pins[3*i+k]+4;j++){
        const w=a.faceWeights[j]/255*held.weights[3*i+k];
        if(!w) continue;
        const v=[q[3*i],q[3*i+1],q[3*i+2]],m=moveBy(frames[a.faceJoints[j]],v);
        for(let c=0;c<3;c++) move[3*i+c]+=w*(m[c]-v[c]);
      }
      out.Beard.push(move);
    }
  }
  return out;
}

// The bones that carry these expressions and how every face mesh hangs on them: rows of [bone, share], the rest stays with the head.
export function faceRig(spec,mixes,roots=null){
  const shape=shapePoints(spec),{p,read,row}=shape,{arrays:a,face}=base,mapped=Boolean(spec.surface),moves=new Set();
  for(const mix of mixes) facePose(mix).forEach(([x,y,z],i)=>{if(Math.hypot(x,y,z)>1e-5) moves.add(i);});
  const used=[...moves].sort((x,y)=>x-y),up=b=>{while(b>=0&&!moves.has(b)) b=face.parents[b];return b<0?-1:used.indexOf(b);};
  const pinned=(pins,shares,whole)=>v=>{
    const sum=new Map();
    for(let k=0;k<3;k++) for(let q=4*pins[3*v+k];q<4*pins[3*v+k]+4;q++){const w=a.faceWeights[q]/255*shares[3*v+k]/whole,b=w?up(a.faceJoints[q]):-1;if(b>=0) sum.set(b,(sum.get(b)??0)+w);}
    return [...sum];
  };
  const skin=v=>{const sum=new Map();for(let k=4*v;k<4*v+4;k++){const w=a.faceWeights[k]/255,b=w?up(a.faceJoints[k]):-1;if(b>=0) sum.set(b,(sum.get(b)??0)+w);}return [...sum];};
  const all=(count,rowOf)=>Array.from({length:count},(_,v)=>rowOf(v)),rows={Body:level(spec.detail??'game',mapped).ids.map(skin)},jaw=used.indexOf(face.bones.indexOf('jaw'));
  if(mapped){
    const mouth=wearFile('mouth').arrays.lower;
    const tongue=tongueRows(wearFile('mouth'));
    rows.Teeth=all(mouth.length,v=>{
      if(jaw<0||!mouth[v]) return [];
      const sum=new Map(),low=mouth[v]/255;
      let rest=1;
      for(const [b,w] of tongue[v]){const to=up(b),share=Math.min(rest,w);rest-=share;sum.set(to,(sum.get(to)??0)+share*low);}
      sum.set(jaw,(sum.get(jaw)??0)+rest*low);
      return [...sum].filter(([,w])=>w>0);
    });
    rows.Lashes=faceFiles(spec).flatMap(f=>all(f.arrays.pins.length/3,pinned(f.arrays.pins,f.arrays.weights,4096)));
  }else{
    rows.Teeth=[...part(p,'teeth').ids,...part(p,'tongue').ids].map(skin);
    rows.Lashes=[...part(p,'lashes').ids.map(skin),...all(a.browPins.length/3,pinned(a.browPins,a.browWeights,1))];
  }
  if(roots){const {pins,weights}=cardPins(roots);rows.Beard=all(pins.length/3,pinned(pins,weights,1));}
  return {bones:used.map(i=>({id:face.bones[i],parent:up(face.parents[i]),at:read(row(face.bones[i]))})),rows,pose:mix=>{
    // As in the shape keys, the textured tongue answers to the tongue units only.
    const pose=facePose(mix),own=mapped?facePose(Object.fromEntries(Object.entries(mix).filter(([u])=>u.startsWith('Tongue')))):pose;
    return used.map(i=>face.bones[i].startsWith('tongue')?own[i]:pose[i]);
  }};
}

// The artist's UV map, one pair per triangle corner, or null once the topology no longer matches.
export function humanCorners(indices){
  if(!base) return null;
  for(const detail of DETAILS){
    const {arrays:a}=base,index=a['index:'+detail];
    if(index.length!==indices.length) continue;
    const l=level(detail,false);
    if(l.indices.every((v,i)=>v===indices[i])) return Float32Array.from({length:index.length*2},(_,i)=>{const v=a['uv:'+detail][2*index[i>>1]+(i&1)]/65535;return i&1?1-v:v;});
  }
  return null;
}
