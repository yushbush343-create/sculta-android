// Grown hair. Follicles come in a fixed seeded order, guides follow the growth direction, hang and rest on the body and
// clothes, brush strokes are replayed from the recipe, and every guide becomes one card with a clump of painted hairs.
// Lengths are metres. Strokes are stored in head heights from the middle of the skull.
import {pinnedRows,boneNames} from './human.mjs';
import {hexToLinearRgb,skinMaterial,toDisplayHex} from './character-materials.mjs';

export const GROOM=Object.freeze({density:.7,length:.12,style:'natural',sides:1,curl:0,wave:.2,clump:.35,lift:.35,width:1,taper:.6,beard:0,moustache:0,sideburns:0,beardLength:.02,beardCurl:0,arms:0,legs:0,strokes:[]});
export const STYLES=Object.freeze(['natural','side','middle','back','up']);
export const TOOLS=Object.freeze(['comb','brush','smooth','clump','cut','lengthen','curl','part','direction','density','mask','guide']);
export const STROKE_LIMIT=200;
// Hairs painted in each column of hair-strands.webp: straight, straight, straight, straight, curly, curly, few, few.
const HAIRS=[46,46,46,46,46,46,3,3],COLUMNS=HAIRS.length;
// most: follicles at full density. knots: points per guide. budget: triangles by detail level.
const REGIONS={
  scalp:{mesh:'Hair',most:2400,knots:12},
  beard:{mesh:'Beard',most:1100,knots:6},moustache:{mesh:'Beard',most:150,knots:5},sideburns:{mesh:'Beard',most:130,knots:5},
  arms:{mesh:'Body_hair',most:1100,knots:3},legs:{mesh:'Body_hair',most:1700,knots:3}
};
const BUDGET={high:{Hair:19500,Beard:9000,Body_hair:6000},game:{Hair:12000,Beard:5400,Body_hair:3000},light:{Hair:3600,Beard:1300,Body_hair:700},far:{Hair:1200,Beard:400,Body_hair:0}};

const mix=(a,b,t)=>a+(b-a)*t,clamp=(v,a=0,b=1)=>Math.min(b,Math.max(a,v)),ease=t=>{t=clamp(t);return t*t*(3-2*t);};
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];};
const flat=(v,n)=>{const d=dot(v,n);return [v[0]-n[0]*d,v[1]-n[1]*d,v[2]-n[2]*d];};
const spin=(v,axis,angle)=>{const c=Math.cos(angle),s=Math.sin(angle),x=cross(axis,v),d=dot(axis,v)*(1-c);return [0,1,2].map(k=>v[k]*c+x[k]*s+axis[k]*d);};
function rng(seed){let s=seed>>>0;return ()=>{s=(s+0x6d2b79f5)>>>0;let t=Math.imul(s^(s>>>15),s|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}

// ---- recipe -----------------------------------------------------------------------------------------------------

export function checkStrokes(strokes=[]){
  if(!Array.isArray(strokes)||strokes.length>STROKE_LIMIT) throw new RangeError(`Use at most ${STROKE_LIMIT} brush strokes.`);
  for(const s of strokes) if(!TOOLS.includes(s?.tool)||!(s.size>=.02&&s.size<=1.5)||!(s.power>=-1&&s.power<=1)||!Array.isArray(s.path)||!s.path.length||s.path.length%3||s.path.length>120||!s.path.every(v=>Number.isFinite(v)&&Math.abs(v)<=12)) throw new RangeError('A brush stroke in this recipe is damaged.');
  return strokes;
}
export function groomOf(spec){
  const g={...GROOM,...spec.groom};
  for(const [key,low,high] of [['length',.004,.8],['beardLength',.003,.35],['width',.3,2],...['density','sides','curl','wave','clump','lift','taper','beard','moustache','sideburns','beardCurl','arms','legs'].map(k=>[k,0,1])])
    if(!(g[key]>=low&&g[key]<=high)) throw new RangeError(`Hair setting ${key} must be from ${low} to ${high}.`);
  if(!STYLES.includes(g.style)) throw new RangeError('Choose a supported hair style.');
  checkStrokes(g.strokes);
  return g;
}
export const growsHair=spec=>spec.hair?.id==='strands'||['beard','moustache','sideburns','arms','legs'].some(k=>spec.groom?.[k]>0);

// ---- what hair rests on -----------------------------------------------------------------------------------------

// Skin and cloth points, thinned to one per 12 mm. gap() returns the height over them and leaves the way out in `up`.
function ground(sets){
  const FINE=.012,WIDE=.036,cells=new Map(),key=(x,y,z,s)=>((Math.floor(x/s)+512)*1024+Math.floor(y/s)+512)*1024+Math.floor(z/s)+512;
  for(const {points:p,normals:n,skip} of sets) for(let i=0;i<p.length/3;i++){
    if(skip?.(i)||!(n[3*i]||n[3*i+1]||n[3*i+2])) continue;
    const k=key(p[3*i],p[3*i+1],p[3*i+2],FINE);let c=cells.get(k);if(!c) cells.set(k,c=[0,0,0,0,0,0,0]);
    for(let q=0;q<3;q++){c[q]+=p[3*i+q];c[3+q]+=n[3*i+q];}c[6]++;
  }
  const near=new Map();
  for(const c of cells.values()){
    const l=Math.hypot(c[3],c[4],c[5]);
    if(l<.5*c[6]) continue; // both sides of an ear cancel out, so hair passes over it
    const x=c[0]/c[6],y=c[1]/c[6],z=c[2]/c[6],k=key(x,y,z,WIDE);if(!near.has(k)) near.set(k,[]);near.get(k).push(x,y,z,c[3]/l,c[4]/l,c[5]/l);
  }
  const up=[0,1,0];
  const gap=(x,y,z)=>{
    let sum=0,d=0,nx=0,ny=0,nz=0;
    for(let i=-1;i<2;i++) for(let j=-1;j<2;j++) for(let k=-1;k<2;k++){
      const list=near.get(key(x+i*WIDE,y+j*WIDE,z+k*WIDE,WIDE));if(!list) continue;
      for(let q=0;q<list.length;q+=6){
        const a=x-list[q],b=y-list[q+1],c=z-list[q+2],r=a*a+b*b+c*c+2e-5,w=1/(r*r);
        sum+=w;d+=w*(a*list[q+3]+b*list[q+4]+c*list[q+5]);nx+=w*list[q+3];ny+=w*list[q+4];nz+=w*list[q+5];
      }
    }
    if(!sum) return Infinity;
    const l=Math.hypot(nx,ny,nz)||1;up[0]=nx/l;up[1]=ny/l;up[2]=nz/l;return d/sum;
  };
  return {gap,up};
}

// ---- follicles --------------------------------------------------------------------------------------------------

// Seeded roots on the rest shape. Each new one takes the emptiest of a few random spots, so any first part of the list is even.
const follicles=new Map();
function rootsOf(ground,region,seed){
  const id=region+':'+seed,{most}=REGIONS[region];
  if(follicles.has(id)) return follicles.get(id);
  const {rest:p,tri,regions}=ground,weight=regions[region],faces=[],sum=[];let total=0;
  for(let i=0;i<tri.length;i+=3){
    const [a,b,c]=[tri[i],tri[i+1],tri[i+2]],w=(weight[a]+weight[b]+weight[c])/3;
    if(Math.min(weight[a],weight[b],weight[c])<.02&&(region!=='scalp'||w<.2)) continue; // no root on a lip
    const u=[0,1,2].map(k=>p[3*b+k]-p[3*a+k]),v=[0,1,2].map(k=>p[3*c+k]-p[3*a+k]);
    total+=Math.hypot(...cross(u,v))/2*w;faces.push(i);sum.push(total);
  }
  const rand=rng(Math.imul(seed+1,2654435761)^most*7919),spots=new Float64Array(3*most),out=[];
  for(let n=0;n<most;n++){
    let best,far=-1;
    for(let k=0;k<6;k++){
      const r=rand()*total;let lo=0,hi=sum.length-1;while(lo<hi){const m=lo+hi>>1;if(sum[m]<r) lo=m+1;else hi=m;}
      let u=rand(),v=rand();if(u+v>1){u=1-u;v=1-v;}
      const pins=[tri[faces[lo]],tri[faces[lo]+1],tri[faces[lo]+2]],share=[1-u-v,u,v],x=[0,1,2].map(q=>pins.reduce((s,i,j)=>s+p[3*i+q]*share[j],0));let d=Infinity;
      for(let i=0;i<3*n;i+=3){const e=(spots[i]-x[0])**2+(spots[i+1]-x[1])**2+(spots[i+2]-x[2])**2;if(e<d){d=e;if(d<=far) break;}}
      if(d>far){far=d;best={pins,share,x};}
    }
    spots.set(best.x,3*n);out.push({pins:best.pins,share:best.share,luck:Array.from({length:6},rand)});
  }
  const area=total/100; // rest units are decimetres
  if(follicles.size>24) follicles.clear();
  follicles.set(id,{roots:out,area});return follicles.get(id);
}

// Lowest hair at each turn around the head, in degrees: forehead, temple, sideburn, over the ear, behind it, nape. The
// scalp zone in the base file is cut along the same line.
const LINE=[[0,35],[28,35],[46,29],[58,16],[66,4],[71,-6],[78,-14],[84,-14],[88,-5],[105,-3],[118,-8],[126,-24],[134,-40],[150,-44],[180,-43]];
const above=d=>{const turn=Math.abs(Math.atan2(d[0],d[2]))*57.29578,i=Math.max(1,LINE.findIndex(p=>p[0]>=turn)),[a,b]=[LINE[i-1],LINE[i]];return Math.asin(clamp(d[1],-1,1))-mix(a[1],b[1],(turn-a[0])/(b[0]-a[0]))/57.29578;};

// ---- growth -----------------------------------------------------------------------------------------------------

const WHORL=unit([-.14,.82,-.56]);
// Direction hair is combed at a point of the head, d from the middle of the skull.
const COMB={
  natural:d=>{const k=dot(d,WHORL),away=[d[0]*k-WHORL[0],d[1]*k-WHORL[1],d[2]*k-WHORL[2]],turn=cross(d,away);return [0,1,2].map(c=>away[c]+.55*turn[c]);},
  side:d=>{const s=d[0]-.30;return [s/(Math.abs(s)+.015),-ease(-d[2]*1.4),-.2-.35*ease(.5-d[2])];},
  middle:d=>[d[0]/(Math.abs(d[0])+.015),-ease(-d[2]*1.4),-.2-.25*ease(.5-d[2])],
  back:d=>[d[0]*.35,-1.3*ease(-d[2]*1.4),-1],
  up:()=>[0,0,0]
};
// Lay of the hair elsewhere, from the side of the body it is on.
const LAY={
  moustache:(x,z,m)=>[clamp((x-m[0])/.006,-1,1)*.95,-.5,-.1],beard:x=>[clamp(x/.05,-1,1)*.12,-1,.3],sideburns:()=>[0,-1,.12],
  arms:x=>[Math.sign(x)*.9,-.2,-.55],legs:x=>[Math.sign(x)*-.12,-1,.12]
};

function growOne(hair,s){
  const {groom:g,center,headH,land,skin,seed}=hair,{gap,up}=land,{pins,share,luck}=s,scalp=s.region==='scalp',KNOTS=REGIONS[s.region].knots;
  let [x,y,z]=[0,1,2].map(c=>pins.reduce((sum,v,k)=>sum+skin.points[3*v+c]*share[k],0));
  const n0=unit([0,1,2].map(c=>pins.reduce((sum,v,k)=>sum+skin.normals[3*v+c]*share[k],0)));s.normal=n0;
  const d0=unit([x-center[0],y-center[1],z-center[2]]),up0=scalp&&g.style==='up';
  // How high over the hairline the root sits: upper hair lies on lower hair, and short sides grow longer upward.
  s.rank=scalp?clamp(above(d0)/1.3):luck[2];
  let long=scalp?g.length*mix(g.sides,1,ease((d0[1]-.12)/.5)):{beard:g.beardLength*mix(.45,1,ease((1-Math.abs(x)/(.32*headH))*1.3)),moustache:Math.min(.028,.004+g.beardLength*.6),sideburns:Math.min(.03,g.beardLength*.6)}[s.region]??.016;
  long*=.88+.24*luck[0];if(REGIONS[s.region].mesh==='Beard') long=Math.max(long,.008); // shorter than the gaps between roots would show as spots
  const steps=Math.max(KNOTS-1,Math.ceil(long/.014)),ds=long/steps,path=[x,y,z],lift=scalp?g.lift:.3;
  const rise=scalp?(up0?1:clamp(.12+.5*lift+.12*ease((.05-long)/.035),0,.9)):{moustache:.3,beard:.42,sideburns:.3}[s.region]??.26,comb=COMB[g.style];
  let n=n0,flow=flat(scalp?comb(d0):LAY[s.region](x,z,skin.mouth),n0);
  const turn=(luck[1]-.5)*.5,start=spin(unit(flow),n0,turn);let dir=unit([0,1,2].map(c=>n0[c]*rise+start[c]*(1-rise)));
  const over=.0015+(scalp?Math.min(headH*(.012+.075*lift*(.3+.7*s.rank))+.004*luck[3],long*(.06+.25*lift)):.0025*luck[3]);
  for(let i=1;i<=steps;i++){
    const t=i*ds,d=unit([x-center[0],y-center[1],z-center[2]]),reach=Math.min(over,t*(.2+.8*lift)+.001),h=gap(x,y,z);
    flow=scalp?comb(d):LAY[s.region](x,z,skin.mouth);
    // Combing holds on the scalp and just past the root. Beyond the hairline only weight is left.
    const held=scalp?Math.max(ease(above(d)/.25+1),Math.exp(-t/.03)):Math.exp(-t/.035),styled=up0?0:held*(scalp?.4+.6*Math.exp(-t/.12):1),fall=up0?.12+t*1.2:scalp?.3+1.6*(1-held)+t*1.6:.1+t*14;
    let want=[flow[0]*styled+(up0?n0[0]:0),flow[1]*styled+(up0?n0[1]:0)-fall,flow[2]*styled+(up0?n0[2]:0)];
    if(h<.05&&!up0){ // lie on what is below, and come back to it when standing off
      n=[...up];const into=dot(want,n),free=h>over?1:0;want=flat(want,n);for(let c=0;c<3;c++) want[c]+=n[c]*free*(mix(into,Math.min(0,into),held)-clamp((h-over)/.02)*.8*held);
    }
    want=unit(want);const bend=1-Math.exp(-ds/(up0?.09:scalp?clamp(long*.2,.012,.035):.012));
    dir=unit([0,1,2].map(c=>dir[c]+(want[c]-dir[c])*bend));
    let a=x+dir[0]*ds,b=y+dir[1]*ds,c=z+dir[2]*ds;const now=gap(a,b,c);
    if(now<reach){a+=up[0]*(reach-now);b+=up[1]*(reach-now);c+=up[2]*(reach-now);}
    const move=unit([a-x,b-y,c-z]);dir=unit([0,1,2].map(q=>dir[q]*.4+move[q]*.6));
    x+=move[0]*ds;y+=move[1]*ds;z+=move[2]*ds;path.push(x,y,z);
    // Hair that falls into the face is cut at the brows.
    if(scalp&&g.style==='natural'&&y<skin.brow+.004*luck[4]*headH/.2&&z>skin.front-.012&&Math.abs(x)<.36*headH&&i>1) break;
  }
  const have=path.length/3-1;
  // Take the jitter of single skin points out of the curve.
  for(let pass=0;pass<3;pass++) for(let k=2;k<have;k++) for(let c=0;c<3;c++) path[3*k+c]=path[3*k+c]*.5+(path[3*k-3+c]+path[3*k+3+c])*.25;
  s.points=new Float64Array(3*KNOTS);
  for(let k=0;k<KNOTS;k++){const f=k/(KNOTS-1)*have,lo=Math.min(have-1,Math.floor(f));for(let c=0;c<3;c++) s.points[3*k+c]=mix(path[3*lo+c],path[3*lo+3+c],f-lo);}
  s.step=have*ds/(KNOTS-1);settle(hair,s);
}

// Give every joint of a guide its length back, from the root out, and keep it out of the body.
function settle(hair,s){
  const {gap,up}=hair.land,p=s.points;
  for(let k=3;k<p.length;k+=3){
    let x=p[k]-p[k-3],y=p[k+1]-p[k-2],z=p[k+2]-p[k-1];
    for(let pass=0;pass<3;pass++){
      const l=Math.hypot(x,y,z);if(l<1e-9){[x,y,z]=s.normal;x*=s.step;y*=s.step;z*=s.step;}else{x*=s.step/l;y*=s.step/l;z*=s.step/l;}
      const low=Math.min(.003,.3*k/3*s.step),h=gap(p[k-3]+x,p[k-2]+y,p[k-1]+z);if(h>=low||pass===2) break;
      x+=up[0]*(low-h)*1.15;y+=up[1]*(low-h)*1.15;z+=up[2]*(low-h)*1.15;
    }
    p[k]=p[k-3]+x;p[k+1]=p[k-2]+y;p[k+2]=p[k-1]+z;
  }
}

// skin: hairGround() of this person. cloth: outer clothes as {points,normals}. covered: skin points under clothes.
export function growHair(spec,skin,{center,headH,cloth=[],covered=new Set(),radial}={}){
  const g=groomOf(spec),seed=spec.hair?.seed??1,detail=spec.detail??'game',strands=[],land=ground([{points:skin.points.subarray(0,3*skin.skin),normals:skin.normals,skip:i=>skin.inner(i)||covered.has(i)},...cloth]);
  const hair={groom:g,seed,detail,center,headH,land,skin,ground:skin,strands,gap:land.gap,spread:{}};
  for(const region of Object.keys(REGIONS)){
    const {mesh,most,knots}=REGIONS[region],amount=region==='scalp'?(spec.hair?.id==='strands'?g.density:0):g[region];
    if(!amount) continue;
    // Fewer, wider cards at lower detail; the guides behind them stay the same.
    const regions=Object.keys(REGIONS).filter(r=>REGIONS[r].mesh===mesh),room=BUDGET[detail][mesh]*most/regions.reduce((s,r)=>s+REGIONS[r].most,0),rows=cardRows(region,g,detail),cap=Math.min(most,Math.floor(room/(2*(rows-1))));
    const {roots,area}=rootsOf(skin,region,seed),count=Math.round(cap*amount),lead=region==='scalp'?120:region==='beard'?40:0,grown=[];
    const scale=(headH/.225)**2;hair.spread[region]=Math.sqrt(area*scale/Math.max(1,cap));
    for(let i=0;i<Math.max(count,lead);i++){
      const {pins,share,luck}=roots[i],s={region,index:i,pins,share,luck,curl:region==='scalp'?g.curl:region==='beard'?g.beardCurl:0,amount:1,hidden:false};
      if(!scalpless(region)&&pins.some(v=>covered.has(v))) s.hidden=true;
      growOne(hair,s);grown.push(s);
    }
    // Tips gather around evenly spread leaders, which are the first guides of the list.
    if(lead&&g.clump) for(const s of grown.slice(lead)){
      let best=grown[0],d=Infinity;for(let k=0;k<lead;k++){const q=grown[k].points,e=(q[0]-s.points[0])**2+(q[1]-s.points[1])**2+(q[2]-s.points[2])**2;if(e<d){d=e;best=grown[k];}}
      for(let k=1;k<knots;k++){const w=.8*g.clump*(k/(knots-1))**1.4;for(let c=0;c<3;c++) s.points[3*k+c]=mix(s.points[3*k+c],best.points[3*k+c],w);}
      settle(hair,s);
    }
    strands.push(...grown.slice(0,count));
  }
  for(const s of g.strokes) applyStroke(hair,s);
  return hair;
}
const scalpless=region=>REGIONS[region].mesh!=='Body_hair';

// ---- brushes ----------------------------------------------------------------------------------------------------

// Changes the guides under one stroke. The same stroke on the same guides always gives the same result.
export function applyStroke(hair,stroke){
  checkStrokes([stroke]);
  const {strands,center,headH}=hair,{tool,power}=stroke,r=stroke.size*headH,path=[],touched=new Set();
  for(let i=0;i<stroke.path.length;i+=3) path.push([0,1,2].map(c=>center[c]+stroke.path[i+c]*headH));
  if(path.length===1) path.push(path[0]);
  const near=(p,k,c)=>{const e=((p[k]-c[0])**2+(p[k+1]-c[1])**2+(p[k+2]-c[2])**2)/(r*r);return e<1?(1-e)**2:0;};
  const lay=(s,way,w)=>{ // turn a whole guide around its root until it heads the given way
    const p=s.points,n=s.normal,e=p.length-3,now=unit(flat([p[e]-p[0],p[e+1]-p[1],p[e+2]-p[2]],n)),to=unit(flat(way,n));
    const angle=Math.atan2(dot(cross(now,to),n),dot(now,to))*w;if(!angle) return;
    for(let k=3;k<p.length;k+=3){const v=spin([p[k]-p[0],p[k+1]-p[1],p[k+2]-p[2]],n,angle);for(let c=0;c<3;c++) p[k+c]=p[c]+v[c];}
    touched.add(s);
  };
  const visible=strands.filter(s=>!s.hidden);
  if(tool==='part'){
    for(const s of visible){
      const p=s.points;let best=Infinity,at,along;
      for(let i=1;i<path.length;i++){
        const a=path[i-1],b=path[i],v=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],l=dot(v,v),t=l?clamp(((p[0]-a[0])*v[0]+(p[1]-a[1])*v[1]+(p[2]-a[2])*v[2])/l):0,q=[0,1,2].map(c=>a[c]+v[c]*t),d=Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
        if(d<best){best=d;at=q;along=v;}
      }
      if(best>=r) continue;
      const side=cross(s.normal,along);if(dot(side,[p[0]-at[0],p[1]-at[1],p[2]-at[2]])<0) for(let c=0;c<3;c++) side[c]=-side[c];
      lay(s,side,Math.abs(power)*Math.min(1,1.6*near(p,0,at)));
    }
  }else if(tool==='guide'){
    let best,d=Infinity,at=0;const a=path[0],b=path.at(-1);
    for(const s of visible) for(let k=3;k<s.points.length;k+=3){const p=s.points,e=(p[k]-a[0])**2+(p[k+1]-a[1])**2+(p[k+2]-a[2])**2;if(e<d){d=e;best=s;at=k;}}
    if(best&&d<r*r){for(let k=3;k<best.points.length;k+=3){const w=Math.max(0,1-Math.abs(k-at)/9)*power;for(let c=0;c<3;c++) best.points[k+c]+=(b[c]-a[c])*w;}touched.add(best);}
  }else{
    // Clumps gather around the guide closest to where the stroke began.
    let leader,far=Infinity;if(tool==='clump') for(const s of visible) for(let k=3;k<s.points.length;k+=3){const p=s.points,e=(p[k]-path[0][0])**2+(p[k+1]-path[0][1])**2+(p[k+2]-path[0][2])**2;if(e<far){far=e;leader=s;}}
    const held=leader?.points.slice();
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],move=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],way=unit(move),still=!(move[0]||move[1]||move[2]),part=still?1:Math.min(1,Math.hypot(...move)/r); // one pass does one amount, however finely it was sampled
      let mean;
      if(tool==='smooth'){
        mean=Array.from({length:12},()=>[0,0,0]);
        for(const s of visible) for(let k=3;k<s.points.length;k+=3){const w=near(s.points,k,b);if(w) for(let c=0;c<3;c++) mean[k/3][c]+=w*(s.points[k+c]-s.points[k-3+c])/s.step;}
      }
      for(const s of tool==='mask'?strands:visible){
        const p=s.points,last=p.length;
        if(tool==='mask'){if(near(p,0,b)) s.hidden=power>0;continue;}
        if(tool==='direction'){const w=near(p,0,b)*Math.abs(power);if(w&&!still) lay(s,way,Math.min(1,1.5*w));continue;}
        let most=0,first=0;for(let k=3;k<last;k+=3){const w=near(p,k,tool==='comb'?a:b);if(w>most) most=w;if(w&&!first) first=k;}
        if(!most) continue;
        if(tool==='density'){s.amount=clamp(s.amount+.6*power*most*part,.2,2);continue;}
        if(tool==='curl'){s.curl=clamp(s.curl+.6*power*most*part);continue;}
        touched.add(s);
        if(tool==='comb') for(let k=3;k<last;k+=3){const w=near(p,k,a)*power;for(let c=0;c<3;c++) p[k+c]+=move[c]*w;}
        else if(tool==='lengthen') s.step=clamp(s.step*(1+.35*power*most*part),.0015,.8/(last/3-1));
        else if(tool==='clump'){if(s===leader||s.region!==leader.region) continue;for(let k=3;k<last;k+=3){const w=Math.min(.95,1.6*near(p,k,b)*Math.abs(power)*k/(last-3));for(let c=0;c<3;c++) p[k+c]=mix(p[k+c],held[k+c],w);}}
        else if(tool==='cut'){
          // Everything past the first point inside the brush goes. A short stub always stays.
          const old=p.slice(),rest=Math.max(.006/s.step,first/3-1+.5),n=last/3-1;if(rest>=n) continue;
          for(let k=1;k<=n;k++){const f=k/n*rest,lo=Math.floor(f);for(let c=0;c<3;c++) p[3*k+c]=mix(old[3*lo+c],old[3*lo+3+c],f-lo);}
          s.step*=rest/n;
        }else{ // brush, smooth
          const old=p.slice();let turn=[0,0,0];
          for(let k=3;k<last;k+=3){
            const w=near(old,k,b)*Math.abs(power);let v=[0,1,2].map(c=>(old[k+c]-old[k-3+c])/s.step);
            if(w){
              let to=way;if(tool==='smooth'){const m=unit(mean[k/3]),q=Math.min(last-3,k+3);to=unit([0,1,2].map(c=>m[c]*1.4+v[c]*.5+(old[q+c]-old[q-3+c])/s.step*.5));}
              if(tool==='smooth'||!still) v=unit([0,1,2].map(c=>mix(v[c],to[c],w*(tool==='smooth'?.7:.8))));
            }
            for(let c=0;c<3;c++) p[k+c]=p[k-3+c]+v[c]*s.step;
          }
        }
      }
      for(const s of touched) settle(hair,s);
    }
  }
  if(tool==='part'||tool==='guide') for(const s of touched) settle(hair,s);
  return hair;
}

// ---- cards ------------------------------------------------------------------------------------------------------

// Catmull-Rom through the joints, so few joints still make a round bend.
const curve=(p,i,t,c,last)=>{const a=p[3*Math.max(0,i-1)+c],b=p[3*i+c],d=p[3*i+3+c],e=p[3*Math.min(last,i+2)+c];return b+.5*t*(d-a+t*(2*a-5*b+4*d-e+t*(3*(b-d)+e-a)));};

function cardRows(region,g,detail){
  const most={high:14,game:9,light:5,far:3}[detail],{knots}=REGIONS[region];
  if(REGIONS[region].mesh==='Body_hair') return Math.min(knots,Math.max(2,Math.round(most*.3)));
  if(region!=='scalp') return clamp(Math.round(g.beardLength*(region==='beard'?1:.6)/.014)+2,Math.min(3,most),Math.min(knots,Math.round(most*.67)));
  const bends=Math.max(g.curl,g.wave*.6)>.3?2:0;
  return clamp(Math.round(g.length/.032)+3+bends,Math.min(4,most),most);
}

// One ribbon per shown guide, by mesh: Hair, Beard and Body_hair.
export function hairCards(hair){
  const {strands,groom:g,detail,land:{gap,up},center,headH}=hair,out={};
  for(const s of strands){
    const {mesh,knots}=REGIONS[s.region];
    if(s.hidden||s.luck[5]>=s.amount&&s.amount<1) continue;
    const rows=cardRows(s.region,g,detail),m=out[mesh]??={positions:[],normals:[],uvs:[],indices:[],pins:[],share:[],roots:[],cards:0,hairs:0},p=s.points,body=mesh==='Body_hair',scalp=s.region==='scalp';
    const long=s.step*(knots-1),few=body,column=few?6+(s.index&1):s.curl>.35&&long>.03?4+(s.index&1):s.index&3;
    const thick=1+.5*Math.max(0,s.amount-1),wide=(scalp?clamp(hair.spread.scalp*2.1,.006,.05):body?.0032:clamp(hair.spread[s.region]*1.9,.003,.03))*(scalp?g.width:1)*thick*(.8+.4*s.luck[3])*(body?1:clamp(long/.09,.55,1));
    const wave=scalp?g.wave:.15,beat=6.283/Math.max(.05,4.2*long/(rows-1)),swing=s.index%7*.35+s.points[0]*30,roll=(s.luck[4]-.5)*.7,first=m.positions.length/3,flip=s.luck[2]>.5;let side=null,n=s.normal;
    const back=scalp?Math.min(.006,.5*hair.spread.scalp):0,away=unit(flat([p[3]-p[0],p[4]-p[1],p[5]-p[2]],s.normal));
    for(let i=0;i<rows;i++){
      const t=i/(rows-1),f=t*(knots-1),lo=Math.min(knots-2,Math.floor(f)),at=[0,1,2].map(c=>curve(p,lo,f-lo,c,knots-1));
      const prev=Math.max(0,lo-(f===lo?1:0)),along=unit([0,1,2].map(c=>p[3*lo+3+c]-p[3*prev+c])),h=gap(...at);
      // Lit by the way the skin below faces, so many flat cards shade like one head of hair.
      const from=h<.04?up:unit([at[0]-center[0],Math.max(0,at[1]-center[1]),at[2]-center[2]]);n=unit([0,1,2].map(c=>n[c]*.45+from[c]*.55));
      let q=cross(flat(n,along),along),l=Math.hypot(...q);q=l>1e-6?q.map(v=>v/l):side??[1,0,0];if(side&&dot(q,side)<0) q=q.map(v=>-v);side=q;
      const face=unit(flat(n,along)),grow=ease(t*2.2),a=s.curl*Math.min(.013,.09*long)*grow,b=wave*Math.min(.010,.07*long)*grow,arc=t*long*beat+swing;
      for(let c=0;c<3;c++) at[c]+=q[c]*(Math.sin(arc)*a+Math.sin(arc*.55+1)*b)+face[c]*(Math.cos(arc)*a*.8);
      if(i){const low=gap(...at);if(low<.0015) for(let c=0;c<3;c++) at[c]+=up[c]*(.0015-low);}else for(let c=0;c<3;c++) at[c]-=s.normal[c]*.0012+away[c]*back;
      const w=wide*.5*mix(.7,1,ease(t*3))*(1-g.taper*.7*t*t),tilt=[0,1,2].map(c=>q[c]*Math.cos(roll)+face[c]*Math.sin(roll));
      for(const e of [-1,1]){
        m.positions.push(...at.map((v,c)=>v+tilt[c]*w*e));m.normals.push(...unit([0,1,2].map(c=>n[c]+q[c]*.4*e)));
        m.uvs.push((column+(flip===e>0?.97:.03))/COLUMNS,mix(.004,.996,t));m.pins.push(...s.pins);m.share.push(...s.share);
      }
      if(i){const k=first+2*i;m.indices.push(k-2,k,k-1,k-1,k,k+1);}
    }
    m.cards++;m.hairs+=HAIRS[column];m.roots.push(rows,...s.pins,...s.share.slice(0,2).map(v=>Math.round(v*1e4)/1e4));
  }
  const cards=Object.fromEntries(Object.entries(out).map(([name,m])=>[name,{...m,positions:Float32Array.from(m.positions),normals:Float32Array.from(m.normals),uvs:Float32Array.from(m.uvs),indices:Uint32Array.from(m.indices)}]));
  if(cards.Hair) hair.press?.(cards.Hair); // a hat
  return cards;
}

// The cards as parts of a character. A card is rigid: all its corners carry the weights of its root.
export function hairParts(hair,spec){
  const rig=spec.rig??'light',tint=spec.hair?.color??'#6f583e',skin=hexToLinearRgb(skinMaterial({tone:spec.skinTone??'medium'}).color),fine=toDisplayHex(hexToLinearRgb(tint).map((v,c)=>mix(v,skin[c],.3))), // body hair is thin enough to let skin through
    head={boneIndices:[boneNames(rig).indexOf('head'),0,0,0],weights:[1,0,0,0]};
  return Object.entries(hairCards(hair)).map(([name,{pins,share,roots,...m}])=>({...m,name,pins:Uint16Array.from(pins),...(name==='Beard'?{roots}:{}),
    influences:name==='Hair'?Array.from({length:m.positions.length/3},()=>head):pinnedRows(pins,share,rig),
    material:{name,color:[1,1,1],roughness:.6,metallic:0,cutout:.35},texture:{id:'hair-strands',tint:name==='Body_hair'?fine:tint,normal:false}}));
}
