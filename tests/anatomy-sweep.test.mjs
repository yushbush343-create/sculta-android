import {file} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {CONTROLS,DEFAULTS,toSpec} from '../app/src/main/assets/js/person-controls.mjs';
import {humanMarks,parseHuman,shapePoints} from '../app/src/main/assets/js/human.mjs';

const {drawn:[skin],arrays}=parseHuman(file),types=Object.keys(BODY_TYPES),index=arrays['index:game'],vertex=arrays['vertex:game'];
const SIZES=CONTROLS.filter(c=>c.section==='proportions'),dist=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const person=more=>({base:'human',detail:'game',heightMeters:1.75,...more});
// Half width of the trunk where a level plane cuts the skin.
function cut(p,y,reach){
  let wide=0;
  for(let i=0;i<index.length;i++){const a=3*vertex[index[i]],b=3*vertex[index[i%3===2?i-2:i+1]],h=p[a+1]-y,g=p[b+1]-y;if(h<0===g<0) continue;const x=Math.abs(p[a]+h/(h-g)*(p[b]-p[a]));if(x<reach) wide=Math.max(wide,x);}
  return wide;
}
function sizes(spec){
  const {p,joints:J,H}=shapePoints(spec),m=humanMarks(spec);let lo=Infinity,hi=-Infinity,tip=0,toe=-Infinity,heel=Infinity;
  for(const v of vertex){const y=p[3*v+1];lo=Math.min(lo,y);hi=Math.max(hi,y);}
  for(let i=0;i<skin;i++){const [x,y,z]=[p[3*i],p[3*i+1],p[3*i+2]];tip=Math.max(tip,x);if(y<J['foot.L'][1]*.9){toe=Math.max(toe,z);heel=Math.min(heel,z);}}
  return {trunk:dist(J.spine,J.chest),height:(hi-lo)/H,shoulders:J['shoulder.L'][0],hips:J['hip.L'][0],waist:cut(p,J.hips[1]+(J.chest[1]-J.hips[1])*.42,.3*H),
    legs:dist(J['hip.L'],J['knee.L'])+dist(J['knee.L'],J['foot.L']),arms:dist(J['shoulder.L'],J['elbow.L'])+dist(J['elbow.L'],J['hand.L']),
    hands:tip-J['hand.L'][0],feet:toe-heel,neck:dist(J.neck,J.head),head:m.crown[1]-m.chin[1]};
}

test('every size slider reaches what it asks for, alone and with all others at their ends',()=>{
  const worst={};
  for(const bodyType of types){
    const at=proportions=>sizes(person({bodyType,proportions})),plain=at({}),ask=[];
    for(const c of SIZES) for(const v of [c.min,c.max]) ask.push({[c.id]:v});
    for(let n=0;n<16;n++) ask.push(Object.fromEntries(SIZES.map((c,i)=>[c.id,(n*2654435761>>>(3*i))&1?c.max:c.min])));
    for(const proportions of ask){
      const got=at(proportions);assert.ok(Math.abs(got.height-1)<1e-5);
      for(const [k,v] of Object.entries(proportions)){const off=Math.abs(got[k]/got.trunk/(plain[k]/plain.trunk)/(v/BODY_TYPES[bodyType][k])-1);if(!(off<=(worst[k]?.[0]??-1))) worst[k]=[off,bodyType,JSON.stringify(proportions)];}
    }
  }
  console.log('# size off by at most '+Object.entries(worst).map(([k,[v]])=>`${k} ${(v*100).toFixed(2)}%`).join(', '));
  for(const [k,[off,...who]] of Object.entries(worst)) assert.ok(off<.01,`${k} misses by ${(off*100).toFixed(2)}% on ${who.join(' ')}`);
});

const random=s=>()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
const RANGES=CONTROLS.filter(c=>c.type==='range'&&(['proportions','shapes','uneven'].includes(c.section)||c.section.startsWith('face:')||['figure','muscle','weight','age'].includes(c.id)));
// A person with most sliders pushed to one end or the other.
export function extreme(seed){
  const r=random(seed),body=types[seed%types.length],v={...DEFAULTS,body,...Object.fromEntries(Object.entries(BODY_TYPES[body]).filter(([k])=>k!=='height'))};
  for(const c of RANGES) if(r()<.7) v[c.id]=r()<.5?c.min:c.max;
  return {...toSpec(v),heightMeters:1.75};
}
const facing=p=>{const out=new Float64Array(index.length);for(let i=0;i<index.length;i+=3){const [q,r,s]=[0,1,2].map(k=>3*vertex[index[i+k]]),u=[0,1,2].map(k=>p[r+k]-p[q+k]),v=[0,1,2].map(k=>p[s+k]-p[q+k]);out[i]=u[1]*v[2]-u[2]*v[1];out[i+1]=u[2]*v[0]-u[0]*v[2];out[i+2]=u[0]*v[1]-u[1]*v[0];}return out;};
test('stacked extremes keep the skin from folding over, and the same recipe gives the same body',()=>{
  const q=arrays.points,flat=facing(q),eyes=['eye.L','eye.R'],all=[];
  // A needle left by mesh reduction points anywhere, so it says nothing about folds.
  for(let i=0;i<index.length;i+=3){const t=[0,1,2].map(k=>{const v=3*vertex[index[i+k]];return [q[v],q[v+1],q[v+2]];}),long=Math.max(dist(t[0],t[1]),dist(t[1],t[2]),dist(t[2],t[0]));if(Math.hypot(...flat.subarray(i,i+3))<.06*long*long) flat.fill(0,i,i+3);}
  for(let seed=1;seed<=60;seed++){
    const spec=extreme(seed),{p,read,row,unit}=shapePoints(spec),n=facing(p),centers=eyes.map(e=>read(row(e)));let folded=0,area=0;
    for(let i=0;i<n.length;i+=3){
      const a=Math.hypot(n[i],n[i+1],n[i+2]),v=read(vertex[index[i]]);area+=a;
      // Lids fold by nature.
      if(n[i]*flat[i]+n[i+1]*flat[i+1]+n[i+2]*flat[i+2]<0&&!centers.some(c=>dist(c,v)<.4*unit)) folded+=a;
    }
    all.push(folded/area);
    if(seed%20===0) assert.deepEqual(shapePoints(extreme(seed)).p,p);
  }
  const mean=all.reduce((a,b)=>a+b)/all.length,worst=Math.max(...all);
  console.log(`# folded skin ${(mean*100).toFixed(3)}% on average, ${(worst*100).toFixed(2)}% at worst`);
  assert.ok(mean<5e-4&&worst<7e-3);
});
