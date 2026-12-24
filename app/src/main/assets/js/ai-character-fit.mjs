// Bounded geometry-driven fitting for grounded, +Z-forward, Y-up quadrupeds
// and spiders. Other anatomies remain explicit reviewed box-template fallback.
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
function bounds(mesh){
 const p=mesh.positions,lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 need(p&&p.length%3===0&&p.length>=9&&p.length<=450000,'Invalid creature mesh position budget.');
 const pts=[];for(let i=0;i<p.length;i+=3){const v=[p[i],p[i+1],p[i+2]];need(v.every(Number.isFinite),'Non-finite creature geometry.');for(let d=0;d<3;d++){lo[d]=Math.min(lo[d],v[d]);hi[d]=Math.max(hi[d],v[d]);}pts.push(v);}
 return {pts,lo,hi,span:hi.map((x,i)=>x-lo[i]),cx:(lo[0]+hi[0])/2};
}
const mean=pts=>[0,1,2].map(k=>pts.reduce((s,p)=>s+p[k],0)/pts.length);
const median=xs=>{const a=xs.slice().sort((a,b)=>a-b);return a[Math.floor(a.length/2)];};
const center=pts=>[0,1,2].map(k=>median(pts.map(v=>v[k])));
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
// Contacts sorted in front-to-back order. Quantile seeds + one-dimensional
// clustering are deterministic and allow unequal front/back leg spacing.
function contacts(pts,count,span){
 if(pts.length<count*3)return null;
 const sorted=pts.slice().sort((a,b)=>b[2]-a[2]);
 let seeds=Array.from({length:count},(_,i)=>sorted[Math.min(sorted.length-1,Math.floor(sorted.length*(i+.5)/count))][2]);
 let groups;
 for(let pass=0;pass<20;pass++){
  groups=Array.from({length:count},()=>[]);
  for(const p of pts){let best=0;for(let j=1;j<count;j++)if(Math.abs(p[2]-seeds[j])<Math.abs(p[2]-seeds[best]))best=j;groups[best].push(p);}
  if(groups.some(g=>g.length<3))return null;
  const next=groups.map(g=>mean(g)[2]);
  if(next.every((z,i)=>Math.abs(z-seeds[i])<span*1e-6))break;
  seeds=next;
 }
 groups=groups.map(g=>({g,c:center(g)})).sort((a,b)=>b.c[2]-a.c[2]);
 const centers=groups.map(x=>x.c);groups=groups.map(x=>x.g);
 if(centers.slice(1).some((v,i)=>centers[i][2]-v[2]<span*.035))return null;
 // Reject a continuous slab gratuitously partitioned by k-means. Distinct
 // support lobes need an observable gap or very compact contact cluster.
 for(let i=1;i<groups.length;i++){
  const a=groups[i-1].map(p=>p[2]),b=groups[i].map(p=>p[2]),gap=centers[i-1][2]-centers[i][2];
  const extent=values=>values.reduce(([lo,hi],v)=>[Math.min(lo,v),Math.max(hi,v)],[Infinity,-Infinity]);
  const [alo,ahi]=extent(a),[blo,bhi]=extent(b);
  if(alo-bhi<gap*.25&&Math.max(ahi-alo,bhi-blo)>gap*.65)return null;
 }
 return {centers,groups};
}
function localCenter(pts,target,radius,gate){
 const near=pts.filter(p=>gate(p)&&dist(p,target)<radius);
 return near.length>=5?center(near):target.slice();
}
export function verifyLandmarkFit(mesh,base,manual={}){
 const {lo,hi,span}=bounds(mesh),pad=Math.max(...span)*.03,out=structuredClone(base);
 need(manual&&typeof manual==='object'&&!Array.isArray(manual),'Invalid manual landmarks.');
 for(const [id,p] of Object.entries(manual)){
  need(Object.hasOwn(base,id),'Unknown creature landmark '+id);
  need(Array.isArray(p)&&p.length===3&&p.every((v,i)=>Number.isFinite(v)&&v>=lo[i]-pad&&v<=hi[i]+pad),'Landmark '+id+' is outside creature bounds.');
  out[id]=p.slice();
 }
 return out;
}
export function fitCreatureLandmarks(mesh,template,base){
 const {pts,lo,hi,span,cx}=bounds(mesh),[sx,sy,sz]=span,count=template==='quadruped'?2:template==='spider'?4:0;
 const fallback=reason=>({accepted:false,joints:structuredClone(base),metrics:{contacts:0},reason});
 if(!count)return fallback('Unsupported geometry-fit class. Review the template or supply manual landmarks.');
 if(Math.min(...span)<Math.max(...span)*.06)return fallback('Insufficient three-dimensional extent.');
 const joints=structuredClone(base),metrics={contacts:0,footSurfaceMean:0,footSurfaceMax:0};
 for(const side of ['L','R']){
  const sign=side==='L'?1:-1,sidePts=pts.filter(p=>(p[0]-cx)*sign>sx*.035);
  const floor=sidePts.filter(p=>p[1]<lo[1]+sy*.17);
  const grouped=contacts(floor,count,sz);
  if(!grouped)return fallback('Could not separate the expected '+count+' grounded contacts on '+side+'.');
  for(let i=0;i<count;i++){
   const foot=grouped.centers[i],key=template==='quadruped'?(i===0?'f':'b')+side.toLowerCase():'leg'+(i+1)+'.'+side;
   const hip=key+(template==='quadruped'?'_hip':'_coxa'),knee=key+(template==='quadruped'?'_knee':'_femur'),id=key+'_foot';
   const z=foot[2],lowest=Math.min(...grouped.groups[i].map(p=>p[1])),lower=lowest+sy*.045;
   // Contact is centered in XZ, slightly above the support surface as an ankle.
   const fp=[foot[0],lower,z];
   joints[id]=fp;metrics.contacts++;
   if(template==='quadruped'){
    const kY=lo[1]+sy*.36,hY=lo[1]+sy*.70;
    const lowerBand=sidePts.filter(p=>Math.abs(p[1]-kY)<sy*.10&&Math.abs(p[2]-z)<sz*.16);
    const upperBand=sidePts.filter(p=>Math.abs(p[1]-hY)<sy*.09&&Math.abs(p[2]-z)<sz*.14&&Math.abs(p[0]-foot[0])<sx*.24);
    joints[knee]=lowerBand.length>=5?center(lowerBand):[foot[0],kY,z];
    joints[hip]=upperBand.length>=5?center(upperBand):[foot[0],hY,z];
   }else{
    const dx=foot[0]-cx;
    // The high bent part is radial: sample the upper/outside sector assigned to
    // this contact, rather than keeping the generic evenly spaced Z fraction.
    const kTarget=[cx+dx*.62,lo[1]+sy*.80,z*.72+(lo[2]+hi[2])*.14];
    const zGate=Math.max(sz*.10,.075*sy),kPoints=sidePts.filter(p=>p[1]>lo[1]+sy*.56&&Math.abs(p[0]-kTarget[0])<sx*.19&&Math.abs(p[2]-z*.72-(lo[2]+hi[2])*.14)<zGate);
    joints[knee]=kPoints.length>=5?center(kPoints):kTarget;
    const hTarget=[cx+dx*.18,lo[1]+sy*.54,z*.35+(lo[2]+hi[2])*.325];
    joints[hip]=localCenter(sidePts,hTarget,Math.max(sy*.19,sx*.065),p=>Math.abs(p[2]-hTarget[2])<zGate);
   }
   const near=floor.reduce((best,p)=>Math.min(best,dist(p,fp)),Infinity);
   metrics.footSurfaceMean+=near;metrics.footSurfaceMax=Math.max(metrics.footSurfaceMax,near);
  }
 }
 metrics.footSurfaceMean/=metrics.contacts;
 if(metrics.footSurfaceMax>Math.max(sy*.14,sx*.065))return fallback('Contact fit is too far from observed surface.');
 return {accepted:true,joints,metrics,reason:'Grounded contact clusters measured; hip/knee proposals remain approximate and require review.'};
}
