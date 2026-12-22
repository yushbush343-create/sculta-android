// Generated people against ANSUR II, the US Army's public-domain survey of 4,082 men and 1,986 women (2012).
// Girths are the survey's straight-line trends against body mass index: centimetres at 22, and the rise per unit.
// The other numbers are its 0.5th and 99.5th percentiles as shares of stature. No survey record is stored here.
import {file} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {FACE_GROUPS,UNEVEN,parseHuman,shapePoints} from '../app/src/main/assets/js/human.mjs';
import {PEOPLE,randomPerson} from '../app/src/main/assets/js/people.mjs';

const GIRTHS={male:{wrist:[16.9,.123],ankle:[21.6,.231],calf:[35.9,.585],knee:[37.2,.654],thigh:[55.2,1.285],waist:[79.9,2.477],hips:[92.4,1.669],arm:[31.8,.7],forearm:[28.7,.408],neck:[36.9,.508]},
  female:{wrist:[15.1,.108],ankle:[20.8,.208],calf:[35.2,.592],knee:[37.3,.785],thigh:[56.8,1.369],waist:[77.5,2.431],hips:[95.6,1.838],arm:[27.9,.754],forearm:[25,.392],neck:[31.6,.392]}};
const RANGE={male:{headBreadth:[.0773,.1009],headLength:[.1018,.1266],cheekbones:[.0703,.0929],eyes:[.0311,.0425],face:[.0602,.0805],earToTop:[.0641,.0855],span:[.9698,1.1113],hand:[.1,.1223],foot:[.1407,.1681],forearm:[.1381,.1704]},
  female:{headBreadth:[.0802,.1039],headLength:[.1035,.1308],cheekbones:[.0721,.0949],eyes:[.0319,.0443],face:[.0602,.0801],earToTop:[.0665,.0898],span:[.9521,1.099],hand:[.0995,.1245],foot:[.1377,.1648],forearm:[.1313,.1672]}};

const {arrays:a,drawn:[skin],points,joints}=parseHuman(file),index=a['index:high'],vertex=a['vertex:high'],used=[...new Set(vertex)].filter(i=>i<skin);
const mix=(a,b,t)=>a+(b-a)*t,sexOf=s=>(s.build?.figure??-1)>0?'female':'male';

// Length of a tape around the part of the body a plane cuts nearest to `want`.
function tape(p,axis,value,want){
  const cuts=[],key=q=>q.map(x=>Math.round(x*1e6)).join();
  for(let i=0;i<index.length;i+=3){
    const cut=[];
    for(let k=0;k<3;k++){const [u,v]=[3*vertex[index[i+k]],3*vertex[index[i+(k+1)%3]]].sort((x,y)=>x-y),h=p[u+axis]-value,g=p[v+axis]-value;if(h<0!==g<0) cut.push([0,1,2].map(c=>mix(p[u+c],p[v+c],h/(h-g))));}
    if(cut.length===2) cuts.push(cut);
  }
  const at=new Map();cuts.forEach((s,i)=>s.forEach(q=>{const k=key(q);at.set(k,[...(at.get(k)??[]),i]);}));
  const [u,v]=[0,1,2].filter(c=>c!==axis),seen=new Set(),loops=[];
  for(let i=0;i<cuts.length;i++){if(seen.has(i)) continue;const todo=[i],loop=[];seen.add(i);while(todo.length) for(const q of cuts[todo.pop()]){loop.push([q[u],q[v]]);for(const n of at.get(key(q))) if(!seen.has(n)){seen.add(n);todo.push(n);}}loops.push(loop);}
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const around=loop=>{const q=[...loop].sort((x,y)=>x[0]-y[0]||x[1]-y[1]),half=l=>{const h=[];for(const x of l){while(h.length>1&&cross(h.at(-2),h.at(-1),x)<=0) h.pop();h.push(x);}h.pop();return h;},h=[...half(q),...half(q.reverse())];return h.reduce((s,x,i)=>s+Math.hypot(x[0]-h[(i+1)%h.length][0],x[1]-h[(i+1)%h.length][1]),0);};
  const away=loop=>Math.hypot(loop.reduce((s,q)=>s+q[0],0)/loop.length-want[u],loop.reduce((s,q)=>s+q[1],0)/loop.length-want[v]);
  return loops.map(l=>[away(l),around(l)]).filter(([,l])=>l>.08).sort((x,y)=>x[0]-y[0])[0][1];
}
function girths(spec){
  const {p,joints:J,H}=shapePoints({base:'human',bodyType:'average',detail:'high',...spec}),on=(from,to,t)=>J[from].map((v,c)=>mix(v,J[to][c],t));
  const arm=(from,to,t)=>{const q=on(from,to,t);return tape(p,0,q[0],q)*100;},leg=(from,to,t)=>{const q=on(from,to,t);return tape(p,1,q[1],q)*100;},trunk=y=>tape(p,1,y,[0,y,0])*100;
  let volume=0;for(let i=0;i<index.length;i+=3){const [x,y,z]=[0,1,2].map(k=>3*vertex[index[i+k]]);volume+=(p[x]*(p[y+1]*p[z+2]-p[y+2]*p[z+1])-p[x+1]*(p[y]*p[z+2]-p[y+2]*p[z])+p[x+2]*(p[y]*p[z+1]-p[y+1]*p[z]))/6;}
  return {bmi:volume*985/H/H,wrist:arm('elbow.L','hand.L',.95),forearm:Math.max(...[.14,.2,.27].map(t=>arm('elbow.L','hand.L',t))),arm:arm('shoulder.L','elbow.L',.6),ankle:Math.min(...[.76,.8,.84,.88,.92].map(t=>leg('knee.L','foot.L',t))),
    calf:Math.max(leg('knee.L','foot.L',.24),leg('knee.L','foot.L',.3)),knee:leg('hip.L','knee.L',.9),thigh:leg('hip.L','knee.L',.22),waist:trunk(mix(J.hips[1],J.chest[1],.62)),hips:Math.max(...[-.02,-.0075,.005,.0175,.03].map(t=>trunk(J['hip.L'][1]+t*H))),neck:Math.min(...[-.1,0,.1,.2,.3].map(t=>leg('neck','head',t)))};
}
test('girths of thin to very heavy people follow the survey, wrists and ankles included',()=>{
  const worst={};
  for(const [sex,figure,heightMeters] of [['male',-1,1.755],['female',1,1.629]]) for(const weight of [-.5,0,.5,1]){
    const g=girths({heightMeters,build:{figure,muscle:.1,weight}});
    for(const [k,[at,rise]] of Object.entries(GIRTHS[sex])){
      const off=g[k]/(at+rise*(g.bmi-22))-1;if(Math.abs(off)>Math.abs(worst[k]??0)) worst[k]=off;
      // The survey measured forearms bent with a fist, which adds a few percent.
      const [low,high]=k==='wrist'||k==='ankle'?[.03,.03]:k==='forearm'?[.15,.05]:k==='neck'?[.04,.13]:[.08,.09];
      assert.ok(off>-low&&off<high,`${sex}, weight ${weight}, BMI ${g.bmi.toFixed(1)}: ${k} ${g[k].toFixed(1)} cm is ${(off*100).toFixed(0)}% off`);
    }
  }
  console.log('# farthest from the survey: '+Object.entries(worst).map(([k,v])=>`${k} ${(v*100).toFixed(0)}%`).join(', '));
});

test('fat and muscle never leave a step along a limb or the trunk',()=>{
  let worst=0;
  for(const figure of [-1,1]) for(const b of [{},{weight:1},{weight:-1},{muscle:1},{armFat:1,legFat:1},{armMuscle:1,legMuscle:1},{weight:1,belly:1,armFat:1,legFat:1,seat:1},{muscle:1,armMuscle:1,legMuscle:1,backWidth:1}]){
    const {p,joints:J,H}=shapePoints({base:'human',bodyType:'average',detail:'high',heightMeters:1.75,build:{figure,muscle:.1,weight:0,...b}}),on=(from,to,t)=>J[from].map((v,c)=>mix(v,J[to][c],t));
    for(const [part,axis,from,to,n] of [['upper arm',0,on('shoulder.L','elbow.L',.35),on('shoulder.L','elbow.L',.95),13],['forearm',0,on('elbow.L','hand.L',.05),on('elbow.L','hand.L',.96),17],['thigh',1,on('hip.L','knee.L',.25),on('hip.L','knee.L',.95),13],['shin',1,on('knee.L','foot.L',.05),on('knee.L','foot.L',.92),17],['trunk',1,[0,J.hips[1]+.03*H,0],[0,J.chest[1]-.01*H,0],15]]){
      const g=Array.from({length:n},(_,i)=>{const q=from.map((v,c)=>mix(v,to[c],i/(n-1)));return tape(p,axis,q[axis],q);});
      // How far a girth lies from the line between its neighbours, two to three centimetres away.
      for(let i=1;i<n-1;i++){const off=Math.abs(g[i-1]-2*g[i]+g[i+1])/g[i];worst=Math.max(worst,off);assert.ok(off<.11,`${part} steps by ${(off*100).toFixed(0)}% with ${JSON.stringify({figure,...b})}`);}
    }
  }
  console.log('# largest step '+(worst*100).toFixed(1)+'%');
});

// Landmarks are found once on the neutral head and followed by point number.
const q=i=>[a.points[3*i],a.points[3*i+1],a.points[3*i+2]],eye=q(points-joints.length+joints.indexOf('eye.L'));
const find=(keep,score)=>used.filter(i=>keep(...q(i))).sort((i,j)=>score(...q(j))-score(...q(i)))[0],mid=x=>Math.abs(x)<.03;
const MARK={menton:find((x,y,z)=>mid(x)&&z>eye[2]-.3&&y<eye[1]-.95&&y>eye[1]-1.4,(x,y)=>-y),sellion:find((x,y,z)=>mid(x)&&Math.abs(y-eye[1]-.05)<.18&&z>eye[2]-.1,(x,y,z)=>-z),
  zygion:find((x,y,z)=>y<eye[1]-.1&&y>eye[1]-.45&&z>eye[2]-.62&&z<eye[2]-.2,x=>x),tragion:find(()=>true,(x,y,z)=>-Math.hypot(x-.76,y-eye[1]+.18,z-eye[2]+.78))};
function sizes(spec){
  const {p,H,joints:J,read,row}=shapePoints({base:'human',bodyType:'average',detail:'high',heightMeters:1.75,...spec}),L=read(row('eye.L')),R=read(row('eye.R')),m=Object.fromEntries(Object.entries(MARK).map(([k,i])=>[k,read(i)]));
  let side=0,back=Infinity,front=-Infinity,tip=0,toe=-Infinity,heel=Infinity;
  for(const i of used){
    const [x,y,z]=read(i);tip=Math.max(tip,x);
    if(y>L[1]+.0144*H) side=Math.max(side,Math.abs(x));
    if(y>L[1]-.02*H&&Math.abs(x)<.01*H) back=Math.min(back,z);
    if(y>L[1]+.004*H&&Math.abs(x)<.01*H) front=Math.max(front,z);
    if(x>0&&y<J['foot.L'][1]){toe=Math.max(toe,z);heel=Math.min(heel,z);}
  }
  return Object.fromEntries(Object.entries({headBreadth:2*side,headLength:front-back,cheekbones:2*m.zygion[0],eyes:L[0]-R[0],face:Math.hypot(...m.menton.map((v,c)=>v-m.sellion[c])),earToTop:H-m.tragion[1],
    span:2*tip,hand:tip-J['hand.L'][0],foot:toe-heel,forearm:J['hand.L'][0]-J['elbow.L'][0]}).map(([k,v])=>[k,v/H]));
}
test('the default man and woman are near the middle of the survey, presets and random people inside it',()=>{
  const place=(s,k,v)=>{const [low,high]=RANGE[sexOf(s)][k];return (v-low)/(high-low);};
  for(const figure of [-1,1]){const s={build:{figure}};for(const [k,v] of Object.entries(sizes(s))) assert.ok(place(s,k,v)>.25&&place(s,k,v)<.75,`${sexOf(s)} ${k} at ${place(s,k,v).toFixed(2)} of the range`);}
  let out=0,all=0;const who=[...Object.entries(PEOPLE),...Array.from({length:80},(_,i)=>['random '+(i+1),randomPerson(i+1)])];
  for(const [name,s] of who) for(const [k,v] of Object.entries(sizes(s))){
    const t=place(s,k,v);all++;if(t<0||t>1) out++;
    assert.ok(t>-.35&&t<1.35,`${name}: ${k} is far outside the survey, ${t.toFixed(2)}`);
  }
  console.log(`# ${out} of ${all} sizes fall outside the middle 99% of real people`);
  assert.ok(out/all<.03);
});

test('every face slider moves its own part both ways, mirrored, and nothing below the neck',()=>{
  const at=face=>shapePoints({base:'human',bodyType:'average',detail:'high',heightMeters:1.75,face:{eyeOpen:.3,...face}}).p,plain=at({}),chest=1.25;
  // Each point of the head and its mirror image, where that is beyond doubt: closed lips and lids lie on each other.
  const head=used.filter(i=>plain[3*i+1]>1.35),pairs=[];
  for(const i of head){
    let near=-1,first=Infinity,second=Infinity;
    for(const j of head){const d=Math.abs(plain[3*i]+plain[3*j])+Math.abs(plain[3*i+1]-plain[3*j+1])+Math.abs(plain[3*i+2]-plain[3*j+2]);if(d<first){second=first;first=d;near=j;}else if(d<second) second=d;}
    if(first<2e-4&&second>2e-3) pairs.push([i,near]);
  }
  assert.ok(pairs.length>head.length*.5,`${pairs.length} of ${head.length}`);
  // Sizes are kept by rescaling the body, so moves are read against the chest.
  const moves=p=>{let far=0;const d=new Float32Array(plain.length),k=(plain[3*lowest+1]-plain[3*anchor+1])/(p[3*lowest+1]-p[3*anchor+1]);for(const i of used){for(let c=0;c<3;c++) d[3*i+c]=(p[3*i+c]-(c===1?p[3*anchor+1]:0))*k-(plain[3*i+c]-(c===1?plain[3*anchor+1]:0));far=Math.max(far,Math.hypot(d[3*i],d[3*i+1],d[3*i+2]));}return {d,far};};
  const lowest=used.reduce((b,i)=>plain[3*i+1]<plain[3*b+1]?i:b),anchor=used.filter(i=>Math.abs(plain[3*i])<.01&&plain[3*i+2]>0).reduce((b,i)=>Math.abs(plain[3*i+1]-chest)<Math.abs(plain[3*b+1]-chest)?i:b);
  for(const name of Object.values(FACE_GROUPS).flat()){
    // The generator opens the eyes by .3, which leaves the lids room both ways.
    const [less,more]=[-1,1].map(v=>moves(at({[name]:v})));
    assert.ok(less.far>.0005&&more.far>.0005,`${name} moves only ${(less.far*1000).toFixed(2)} and ${(more.far*1000).toFixed(2)} mm`);
    let along=0,a2=0,b2=0,below=0,skew=0;
    for(const i of used){for(let c=0;c<3;c++){const u=less.d[3*i+c],v=more.d[3*i+c];along+=u*v;a2+=u*u;b2+=v*v;}if(plain[3*i+1]<1.35) below=Math.max(below,Math.hypot(more.d[3*i],more.d[3*i+1],more.d[3*i+2]));}
    for(const [i,j] of pairs) skew=Math.max(skew,Math.abs(more.d[3*i]+more.d[3*j]),Math.abs(more.d[3*i+1]-more.d[3*j+1]),Math.abs(more.d[3*i+2]-more.d[3*j+2]));
    assert.ok(along/Math.sqrt(a2*b2)<.35,`${name}: both ends pull the same way, ${(along/Math.sqrt(a2*b2)).toFixed(2)}`);
    assert.ok(below<.0005,`${name} moves the body by ${(below*1000).toFixed(2)} mm`);assert.ok(skew<.0012,`${name} is lopsided by ${(skew*1000).toFixed(2)} mm`);
  }
  for(const name of UNEVEN) for(const v of [-1,1]){
    const p=shapePoints({base:'human',bodyType:'average',detail:'high',heightMeters:1.75,uneven:{[name]:v}}).p;let skew=0;
    for(const [i,j] of pairs) skew=Math.max(skew,Math.abs(p[3*i]+p[3*j]),Math.abs(p[3*i+1]-p[3*j+1]),Math.abs(p[3*i+2]-p[3*j+2]));
    assert.ok(skew>.0008,`uneven ${name} ${v} differs by only ${(skew*1000).toFixed(2)} mm`);
  }
});
