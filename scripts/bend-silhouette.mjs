// Deep-bend silhouette and overbend measurements (Gap 3, Phase 3).
//   node scripts/bend-silhouette.mjs [--dump DIR] [--deg LIST] [--over] [bodyType ...]
// Prints one JSON line per pose (child and average when no preset is given):
// the profile silhouette of the bend (see `silhouette`) plus the defect
// counts of joint-deformation.mjs. Inner-crease geometry is not measured
// here: the bony point leaves the flexor half unchanged (tested).
// --over sweeps 150-180 degrees in 1-degree steps and reports the first
// angle with limb self-intersection, turned, collapsed, sliver or
// extensor-compressed faces, with counts every 5 degrees.
// --dump writes posed positions (and the rest indices once) for
// render-bends.mjs; --deg replaces the default angles 0,90,105,120,135,150.
import fs from 'node:fs';
import path from 'node:path';
import {jointFixture,jointRegion,poseJoint,measureJointPose,FLEX,LOCAL_Z} from './joint-deformation.mjs';
import {AUTO_VOLUME_CHAINS} from '../app/src/main/assets/js/limb.mjs';

const sub=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const l=Math.hypot(...a);return a.map(x=>x/l);};
const at=(p,v)=>[p[3*v],p[3*v+1],p[3*v+2]];

// Joint centre, upper and lower bone directions in the pose (mesh space).
export function bendFrame(fx,joint,palette){
  const bones=fx.mesh.skeleton.bones,chain=AUTO_VOLUME_CHAINS.find(c=>c[1]===joint);
  const idx=id=>bones.findIndex(b=>b.userData.scultaBoneId===id);
  const head=id=>{const e=fx.mesh.skeleton.boneInverses[idx(id)].clone().invert().elements;return [e[12],e[13],e[14]];};
  const apply=(m,p)=>[m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];
  const c=head(joint),u=unit(sub(head(chain[0]),c)),f=unit(sub(apply(palette[idx(joint)],head(chain[2])),c));
  return {c,u,f,n:unit(cross(u,f))};
}

// Profile silhouette at the outer apex, from the support function h(phi) of
// the limb skin projected on the bend plane: h is how far the skin reaches
// from the joint centre in the in-plane direction phi from the outer
// bisector. The silhouette's radius of curvature there is h + h''. A hose
// keeps a wide round outside (radius near or above the joint radius); a bony
// point makes it small. Reported in joint radii (ring).
export function silhouette(fx,region,joint,posed){
  const {c,u,f,n}=bendFrame(fx,joint,posed.palette),p=posed.positions;
  const out=unit(u.map((x,i)=>-(x+f[i]))),side=cross(n,out);
  // joint radius: mean rest distance from the bone of the skin ring at the joint
  const ringV=region.vertices.map(v=>sub(at(fx.rest,v),c)).filter(q=>Math.abs(dot(q,u))<.1*region.zone.radius);
  const ring=ringV.reduce((s,q)=>s+Math.hypot(...sub(q,u.map(x=>x*dot(q,u)))),0)/ringV.length;
  const vs=[...new Set([...region.limbFaces].flatMap(t=>[0,1,2].map(k=>fx.indices[3*t+k])))].map(v=>sub(at(p,v),c));
  const h=deg=>{const a=deg*Math.PI/180,d=out.map((x,i)=>Math.cos(a)*x+Math.sin(a)*side[i]);return Math.max(...vs.map(q=>dot(q,d)));};
  const step=15,d2=(h(step)+h(-step)-2*h(0))/(step*Math.PI/180)**2;
  // Turning of the profile at single vertices: over directions within 90
  // degrees of the outer bisector, the range of directions for which one
  // vertex stays outermost is the silhouette's turn at that vertex. A sharp
  // kink is a large turn at one vertex.
  const top=deg=>{const a=deg*Math.PI/180,d=out.map((x,i)=>Math.cos(a)*x+Math.sin(a)*side[i]);let b=0,k=-1;vs.forEach((q,j)=>{const v=dot(q,d);if(k<0||v>b){b=v;k=j;}});return k;};
  let run=1,maxTurn=0,apexTurn=0,prev=top(-90),start=-90;
  for(let deg=-89;deg<=91;deg++){const k=deg<=90?top(deg):-1;if(k!==prev){const t=deg-start;maxTurn=Math.max(maxTurn,t);if(start<=0&&deg>0)apexTurn=t;start=deg;prev=k;}}
  return {outerRadius:+((h(0)+d2)/ring).toFixed(3),outerReach:+(h(0)/ring).toFixed(3),apexTurnDeg:apexTurn,maxVertexTurnDeg:maxTurn,ringMm:+(ring*1000).toFixed(1)};
}

const directions=joint=>[['flex',FLEX[joint]],['z',LOCAL_Z]];
if(import.meta.url===`file://${process.argv[1]}`){
  const args=process.argv.slice(2),dumpAt=args.indexOf('--dump'),dump=dumpAt>=0?args.splice(dumpAt,2)[1]:null;
  const degAt=args.indexOf('--deg'),degs=degAt>=0?args.splice(degAt,2)[1].split(',').map(Number):[0,90,105,120,135,150];
  const over=args.includes('--over'),types=args.filter(a=>!a.startsWith('--'));
  if(dump)fs.mkdirSync(dump,{recursive:true});
  for(const bodyType of types.length?types:['child','average']){
    const fx=jointFixture(bodyType,{correctives:'auto'});
    if(dump)fs.writeFileSync(path.join(dump,`${bodyType}-indices.json`),JSON.stringify(Array.from(fx.indices)));
    for(const joint of ['elbow.L','elbow.R','knee.L','knee.R']){
      const region=jointRegion(fx,joint);
      for(const [bend,axis] of directions(joint)){
        for(const deg of over?[]:degs){
          const posed=poseJoint(fx,joint,axis,deg),m=measureJointPose(fx,region,posed),s=deg>=30?silhouette(fx,region,joint,posed):{};
          const {c,u,f,n}=bendFrame(fx,joint,posed.palette);
          if(dump)fs.writeFileSync(path.join(dump,`${bodyType}-${joint}-${bend}-${deg}.json`),JSON.stringify({c,u,f,n,ring:s.ringMm/1000,positions:Array.from(posed.positions,x=>+x.toFixed(5))}));
                    console.log(JSON.stringify({bodyType,joint,bend,deg,...s,compressed:m.compressedFaces,minArea:m.minAreaRatio,intersections:m.intersections,inverted:m.inverted,collapsed:m.collapsed,volumePct:m.volumePct}));
        }
        if(over){
          const first={};let worst=null;
          for(let deg=150;deg<=180;deg++){
            const m=measureJointPose(fx,region,poseJoint(fx,joint,axis,deg));
            for(const k of ['intersections','inverted','collapsed','slivers','extensorCompressedFaces'])if(m[k]&&first[k]===undefined)first[k]=deg;
            if(deg%5===0)worst={...worst,[deg]:`${m.intersections}x ${m.inverted}t ${m.collapsed}c ${m.compressedFaces}<35%`};
          }
          console.log(JSON.stringify({bodyType,joint,bend,firstDefectDeg:first,at:worst}));
        }
      }
    }
  }
}
