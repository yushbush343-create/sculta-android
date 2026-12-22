// What every piece of clothing measures: size, ease over the body, thickness, seams and closed cloth. Usage: node scripts/measure-garments.mjs [body type]
import {readWear} from '../tests/human-base.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {loadWear,shapePoints,buildHuman} from '../app/src/main/assets/js/human.mjs';
import {dressHuman} from '../app/src/main/assets/js/human-wear.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';

const cloth=CATALOGUE.filter(i=>['top','bottom','dress','shoes','hat'].includes(i.kind));await loadWear(CATALOGUE.map(i=>i.id),readWear);
// A tape around a slice: the convex outline of the points where triangles cross a level, on one side of x if asked.
export function tape(p,ix,y,keep=()=>true){
  const pts=[];
  for(let i=0;i<ix.length;i+=3) for(let k=0;k<3;k++){const a=3*ix[i+k],b=3*ix[i+(k+1)%3];if((p[a+1]-y)*(p[b+1]-y)>=0) continue;const t=(y-p[a+1])/(p[b+1]-p[a+1]),q=[p[a]+t*(p[b]-p[a]),p[a+2]+t*(p[b+2]-p[a+2])];if(keep(q)) pts.push(q);}
  if(pts.length<3) return 0;pts.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const half=l=>{const h=[];for(const q of l){while(h.length>1&&(h.at(-1)[0]-h.at(-2)[0])*(q[1]-h.at(-2)[1])-(h.at(-1)[1]-h.at(-2)[1])*(q[0]-h.at(-2)[0])<=0) h.pop();h.push(q);}return h.slice(0,-1);},hull=[...half(pts),...half([...pts].reverse())];
  return hull.reduce((s,q,i)=>s+Math.hypot(q[0]-hull[(i+1)%hull.length][0],q[1]-hull[(i+1)%hull.length][1]),0);
}
const cm=x=>x?(100*x).toFixed(0):'–';
if(import.meta.url==='file://'+process.argv[1]){
  console.log('| Piece | Triangles | Length cm (soles for shoes) | Chest / waist / hips or thigh cm | Ease cm | Thickness mm | Seam pairs, widest gap when bent | Open edges |\n|---|---|---|---|---|---|---|---|');
  for(const item of cloth){
    const spec={bodyType:process.argv[2]??'average',heightMeters:item.gender==='female'?1.65:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',wear:[{id:item.id}],build:{figure:item.gender==='female'?.8:-.8}},shape=shapePoints(spec),{body,joints:J}=buildHuman(spec,shape),{parts:[part]}=dressHuman(spec,shape,body),p=part.positions,n=p.length/3,ix=part.indices;
    // The outer side is what a tape touches.
    const outer=[];for(let i=0;i<ix.length;i+=3) if(ix[i]<part.outer&&ix[i+1]<part.outer&&ix[i+2]<part.outer) outer.push(ix[i],ix[i+1],ix[i+2]);
    const ys=[...Array(n).keys()].map(i=>p[3*i+1]),low=Math.min(...ys),high=Math.max(...ys),trunk=q=>Math.abs(q[0])<Math.abs(J['shoulder.L'][0])*1.12,leg=q=>q[0]>0,b=body.positions,bi=body.indices;
    const levels=item.kind==='shoes'||item.kind==='hat'?[]:[['chest',J.chest[1]+.03,trunk],['waist',J.spine[1]+.02,trunk],item.kind==='bottom'||item.id==='overalls'?['thigh',Math.max(J['hip.L'][1]-.12,low+.05),leg]:['hips',J['hip.L'][1]-.02,trunk]];
    const girth=levels.map(([,y,keep])=>y>low+.01&&y<high-.01?tape(p,outer,y,keep):0),ease=levels.map(([,y,keep],k)=>girth[k]?girth[k]-tape(b,bi,y,keep):0);
    ease.forEach((e,k)=>{if(e<-.02) girth[k]=ease[k]=0;}); // an open back has no girth
    const zs=[...Array(n).keys()].filter(i=>p[3*i]>0).map(i=>p[3*i+2]),long=item.kind==='shoes'?Math.max(...zs)-Math.min(...zs):high-low;
    // From the lining to the nearest outer point, straight through.
    const tri=new T.Triangle(),v=new T.Vector3(),q=new T.Vector3(),gaps=[];for(let i=part.outer;i<n;i+=Math.ceil((n-part.outer)/60)){v.fromArray(p,3*i);let best=1;for(let k=0;k<outer.length;k+=3){tri.a.fromArray(p,3*outer[k]);if(tri.a.distanceToSquared(v)>.01) continue;tri.b.fromArray(p,3*outer[k+1]);tri.c.fromArray(p,3*outer[k+2]);best=Math.min(best,tri.closestPointToPoint(v,q).distanceTo(v));}gaps.push(best);}gaps.sort((a,b)=>a-b);
    // Points that a seam in the map splits in two. Bent at every joint they must still lie together.
    const twins=new Map();for(let i=0;i<n;i++){const k=[0,1,2].map(c=>Math.round(p[3*i+c]*1e6)).join();if(!twins.has(k)) twins.set(k,[]);twins.get(k).push(i);}
    const pairs=[...twins.values()].filter(l=>l.length>1);let apart=0;for(const l of pairs) for(const i of l.slice(1)){const a=part.influences[l[0]],c=part.influences[i],w=new Map();a.boneIndices.forEach((b,k)=>w.set(b,(w.get(b)??0)+a.weights[k]));c.boneIndices.forEach((b,k)=>w.set(b,(w.get(b)??0)-c.weights[k]));
      // A joint moves a point by at most its distance to the joint, times the difference in weight, for a turn of 90 degrees.
      apart=Math.max(apart,[...w.values()].reduce((s,x)=>s+Math.abs(x),0)*.35);}
    const edges=new Map(),id=new Map();let next=0;for(const l of twins.values()){for(const i of l) id.set(i,next);next++;}for(let i=0;i<ix.length;i+=3) for(let k=0;k<3;k++){const a=id.get(ix[i+k]),c=id.get(ix[i+(k+1)%3]);if(a!==c) edges.set(a+'>'+c,(edges.get(a+'>'+c)??0)+1);}
    let open=0;for(const [e,m] of edges) open+=Math.max(0,m-(edges.get(e.split('>').reverse().join('>'))??0));
    console.log(`| ${item.name??item.id} | ${ix.length/3} | ${cm(long)} | ${girth.map(cm).join(' / ')||'–'} | ${ease.map(cm).join(' / ')||'–'} | ${(1000*gaps[gaps.length>>1]).toFixed(1)} | ${pairs.length}, ${(1000*apart).toFixed(1)} mm | ${open} |`);
  }
}
