// Muscles that swell and stretch. Each is a bone that slides outward under the skin as its two attachments come closer:
// a belly keeps its volume, so it thickens by the root of how much it shortens (see `swell` in followers.mjs).
import {lengthChange} from './followers.mjs';

// The person's left side in the T-pose: arm along +X, leg along -Y, face to +Z. Lengths count in the muscle's own segment.
//   on: bone that carries the belly       of: joint that works it        segment: joints whose distance is the unit
//   from, to: attachments, seen from the joint   wrap: [axis, radius] for muscles that run over a joint instead
//   spot: [joint, offset] a point inside the belly   out: way to the skin   run: way the belly lies
//   long, wide: reach of the belly   belly, thick: its length and radius
export const MUSCLES=Object.freeze({
  biceps:{on:'shoulder',of:'elbow',segment:['shoulder','elbow'],from:[-1,0,.05],to:[.16,0,.03],spot:['shoulder',[.6,0,0]],out:[0,0,1],run:[1,0,0],long:.38,wide:.3,belly:.58,thick:.12},
  triceps:{on:'shoulder',of:'elbow',segment:['shoulder','elbow'],wrap:[0,-1,0,.0727],spot:['shoulder',[.5,0,0]],out:[0,0,-1],run:[1,0,0],long:.42,wide:.2,belly:.75,thick:.08},
  forearm:{on:'elbow',of:'elbow',segment:['shoulder','elbow'],from:[-.28,0,.02],to:[.9,0,.02],spot:['elbow',[.28,0,0]],out:[0,.35,.94],run:[1,0,0],long:.3,wide:.17,belly:.7,thick:.045},
  deltoid:{on:'shoulderRoll',of:'shoulder',segment:['shoulder','elbow'],from:[-.02,.16,0],to:[.45,.07,0],spot:['shoulder',[.2,0,0]],out:[0,1,0],run:[1,0,0],long:.36,wide:.25,belly:.5,thick:.06},
  pec:{on:'chest',of:'shoulder',segment:['shoulder','elbow'],from:[-.62,-.3,.36],to:[.2,0,.08],spot:['shoulder',[-.42,-.28,0]],out:[0,0,1],run:[.94,.34,0],long:.42,wide:.36,belly:.75,thick:.075},
  lat:{on:'chest',of:'shoulder',segment:['shoulder','elbow'],from:[-.55,-1.1,-.42],to:[.1,-.05,0],spot:['shoulder',[-.3,-.75,0]],out:[.55,0,-.84],run:[.4,.88,.26],long:.6,wide:.38,belly:1.2,thick:.05},
  trapezius:{on:'clavicleLift',of:'shoulder',segment:['shoulder','elbow'],wrap:[0,0,1,-.1],spot:['shoulder',[-.32,0,-.1]],out:[0,.98,-.2],run:[1,0,0],long:.34,wide:.26,belly:.7,thick:.055},
  quads:{on:'hip',of:'knee',segment:['hip','knee'],wrap:[1,0,0,.097],spot:['hip',[0,-.48,0]],out:[.12,0,.993],run:[0,1,0],long:.44,wide:.2,belly:.85,thick:.085},
  hamstrings:{on:'hip',of:'knee',segment:['hip','knee'],from:[0,1,-.12],to:[0,-.075,-.05],spot:['hip',[0,-.55,0]],out:[0,0,-1],run:[0,1,0],long:.38,wide:.18,belly:.7,thick:.07},
  calf:{on:'knee',of:'foot',segment:['knee','foot'],from:[0,1,-.05],to:[0,-.04,-.105],spot:['knee',[0,-.27,0]],out:[0,0,-1],run:[0,1,0],long:.28,wide:.13,belly:.5,thick:.085},
  glute:{on:'hipHalf',of:'hip',segment:['hip','knee'],wrap:[1,0,0,-.118],spot:['hip',[-.06,-.02,0]],out:[0,0,-1],run:[.45,-.89,0],long:.28,wide:.22,belly:.45,thick:.07},
  abs:{on:'spine',of:'chest',segment:['hips','neck'],wrap:[1,0,0,-.16],spot:['spine',[.001,.06,0]],out:[0,0,1],run:[0,1,0],long:.3,wide:.14,belly:.5,thick:.02,middle:true},
  erector:{on:'spine2',of:'chest',segment:['hips','neck'],wrap:[1,0,0,.055],spot:['spine2',[.065,0,0]],out:[0,0,-1],run:[0,1,0],long:.32,wide:.07,belly:.5,thick:.025},
  neck:{on:'neck',of:'head',segment:['hips','neck'],wrap:[0,-1,0,-.07],spot:['neck',[.02,0,.01]],out:[.7,0,.7],run:[.3,.9,-.3],long:.09,wide:.045,belly:.2,thick:.014}
});
const ARM=['shoulder','elbow'],LEG=['hip','knee'];
// Women's arms gain about a third of what men's gain when flexed, and fat hides the motion.
export function muscleBulk({figure,muscle,weight,armMuscle=0,legMuscle=0},strength){
  return m=>strength*Math.max(.2,(1+.35*muscle+.3*(ARM.includes(m.of)?armMuscle:LEG.includes(m.of)?legMuscle:0))*(1-.3*(figure+1)/2)*(1-.35*Math.max(0,weight)));
}
// Change of length for a turn of the joint, as a share of the segment.
export const stretch=(muscle,q)=>lengthChange(muscle,q);

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],unit=v=>{const l=Math.hypot(...v);return v.map(x=>x/l);},cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const TRUNK=['hips','spine','spine2','chest','neck','head'];

// Distance to the first skin a ray leaves through.
function skinFrom(p,ix,o,d){
  let best=Infinity;const at=i=>[p[3*i]-o[0],p[3*i+1]-o[1],p[3*i+2]-o[2]];
  for(let i=0;i<ix.length;i+=3){
    const a=at(ix[i]),b=at(ix[i+1]),c=at(ix[i+2]),n=cross(b.map((v,k)=>v-a[k]),c.map((v,k)=>v-a[k])),facing=dot(n,d),t=dot(n,a)/facing;
    if(!(facing>0)||!(t>0)||t>=best) continue;
    const q=d.map(v=>v*t),side=(u,v)=>dot(cross(v.map((x,k)=>x-u[k]),q.map((x,k)=>x-u[k])),n)>=0;
    if(side(a,b)&&side(b,c)&&side(c,a)) best=t;
  }
  return Number.isFinite(best)?best:0;
}

// The muscles of one body as followers, with the patch of skin each one moves. `joints` holds every bone, followers too.
// `bulk` tells how much muscle this build carries under how much fat.
export function bodyMuscles(joints,body,names,bulk){
  const p=body.positions,out=[];
  for(const [id,m] of Object.entries(MUSCLES)) for(const [side,k] of m.middle?[['',1]]:[['.L',1],['.R',-1]]){
    const named=n=>TRUNK.includes(n)?n:n+side,flip=([x,y,z])=>[k*x+0,y,z],spin=([x,y,z])=>[x,k*y+0,k*z+0];
    const [a,b]=m.segment.map(n=>joints[named(n)]),size=Math.hypot(...a.map((v,c)=>v-b[c])),scaled=v=>flip(v).map(x=>x*size);
    const dir=unit(flip(m.out)),along=flip(m.run),run=unit(along.map((v,c)=>v-dot(along,dir)*dir[c])),inside=joints[named(m.spot[0])].map((v,c)=>v+scaled(m.spot[1])[c]);
    const reach=skinFrom(p,body.indices,inside,dir);
    if(!reach) continue;
    const patch={center:inside.map((v,c)=>v+dir[c]*reach),dir,run,across:cross(dir,run),long:m.long*size,wide:m.wide*size,deep:reach};
    const bone=names.length+out.length,on=names.indexOf(named(m.on)),place=patch.center;
    out.push({patch,bone,on,place,def:{id:id+side,parent:named(m.on),of:named(m.of),kind:'flex',dir,belly:m.belly*size,girth:2*m.thick*size*bulk(m),
      ...(m.wrap?{wrap:[...spin(m.wrap),m.wrap[3]*size]}:{from:scaled(m.from),to:scaled(m.to)})}});
  }
  // The strongest hold decides how far the bone must slide to raise the skin by the full amount.
  const peak=new Map();for(const row of paintMuscles(body,out)) row.boneIndices.forEach((b,i)=>{if(b>=names.length) peak.set(b,Math.max(peak.get(b)??0,row.weights[i]));});
  for(const m of out) m.def.girth/=Math.max(.2,peak.get(m.bone)??0);
  return out;
}
// Hands part of each bone's hold on the skin to the muscles that lie under it.
export function paintMuscles({positions:p,influences},muscles){
  return influences.map((row,i)=>{
    const hold=new Map();row.boneIndices.forEach((b,n)=>{if(row.weights[n]) hold.set(b,(hold.get(b)??0)+row.weights[n]);});
    let touched=false;
    for(const {patch:{center,dir,run,across,long,wide,deep},bone,on} of muscles){
      const q=[p[3*i]-center[0],p[3*i+1]-center[1],p[3*i+2]-center[2]],d=(dot(q,run)/long)**2+(dot(q,across)/wide)**2+(Math.min(0,dot(q,dir))/deep)**2;
      if(d>=1||!hold.get(on)) continue;
      const share=.97*(1-d)**2*hold.get(on);if(share<.004) continue;
      hold.set(on,hold.get(on)-share);hold.set(bone,share);touched=true;
    }
    if(!touched) return row;
    const back=new Map(muscles.map(m=>[m.bone,m.on]));
    while([...hold.values()].filter(Boolean).length>4){
      const [least,w]=[...hold].filter(([,v])=>v).sort((x,y)=>x[1]-y[1])[0],to=back.get(least);hold.delete(least);
      if(to!==undefined&&hold.has(to)) hold.set(to,hold.get(to)+w);
    }
    const kept=[...hold].filter(([,v])=>v).sort((x,y)=>y[1]-x[1]),total=kept.reduce((s,[,v])=>s+v,0);while(kept.length<4) kept.push([0,0]);
    return {boneIndices:kept.map(([b])=>b),weights:kept.map(([,v])=>v/total)};
  });
}
