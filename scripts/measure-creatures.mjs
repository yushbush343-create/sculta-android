// How far creature clips push one part of the skin into another. For a sample of skin points, a spot just outside the skin is
// tested with the winding number of the whole posed skin: 0 is open air, 1 or more is inside another part.
// Usage: node scripts/measure-creatures.mjs [detail]
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster,monsterKinds,monsterPresets} from '../app/src/main/assets/js/monster.mjs';
import {clipPose} from '../app/src/main/assets/js/springs.mjs';

export function posed(mesh){
  mesh.updateMatrixWorld(true);mesh.skeleton.update();
  const p=mesh.geometry.attributes.position,out=new Float64Array(3*p.count),v=new T.Vector3();
  for(let i=0;i<p.count;i++){mesh.applyBoneTransform(i,v.fromBufferAttribute(p,i));v.applyMatrix4(mesh.matrixWorld).toArray(out,3*i);}
  return out;
}
// Share of sampled points that lie more than `deep` metres inside another part, and the bones they belong to.
export function buried(mesh,p,{samples=700,deep=.004}={}){
  const ix=mesh.geometry.index.array,count=p.length/3,n=new Float64Array(p.length),step=Math.max(1,Math.floor(count/samples)),names=new Map();
  for(let i=0;i<ix.length;i+=3){
    const [a,b,c]=[3*ix[i],3*ix[i+1],3*ix[i+2]],ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2],vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
    for(const k of [a,b,c]){n[k]+=x;n[k+1]+=y;n[k+2]+=z;}
  }
  let hit=0,all=0;
  for(let i=0;i<count;i+=step){
    const l=Math.hypot(n[3*i],n[3*i+1],n[3*i+2])||1,X=p[3*i]+deep*n[3*i]/l,Y=p[3*i+1]+deep*n[3*i+1]/l,Z=p[3*i+2]+deep*n[3*i+2]/l;let w=0;all++;
    for(let t=0;t<ix.length;t+=3){
      const a=3*ix[t],b=3*ix[t+1],c=3*ix[t+2],ax=p[a]-X,ay=p[a+1]-Y,az=p[a+2]-Z,bx=p[b]-X,by=p[b+1]-Y,bz=p[b+2]-Z,cx=p[c]-X,cy=p[c+1]-Y,cz=p[c+2]-Z;
      const la=Math.sqrt(ax*ax+ay*ay+az*az),lb=Math.sqrt(bx*bx+by*by+bz*bz),lc=Math.sqrt(cx*cx+cy*cy+cz*cz);
      w+=Math.atan2(ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx),la*lb*lc+(ax*bx+ay*by+az*bz)*lc+(bx*cx+by*cy+bz*cz)*la+(cx*ax+cy*ay+cz*az)*lb);
    }
    if(w/(2*Math.PI)>.5){hit++;const {skinIndex:s,skinWeight:v}=mesh.geometry.attributes;let k=0;for(let q=1;q<4;q++) if(v.getComponent(i,q)>v.getComponent(i,k)) k=q;const name=mesh.skeleton.bones[s.getComponent(i,k)].name;names.set(name,(names.get(name)??0)+1);}
  }
  return {share:hit/all,where:[...names].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,v])=>k+' '+v).join(', ')};
}

if(import.meta.url==='file://'+process.argv[1]){
  const detail=process.argv[2]??'mobile',only=process.argv[3],list=[...Object.keys(monsterKinds).map(kind=>[kind,{kind}]),...Object.entries(monsterPresets)].filter(([n])=>!only||n===only);
  for(const [name,spec] of list){
    const {root,clips}=await monster({size:100,bulk:100,detail,...spec}),body=root.getObjectByName('Body');body.skeleton.pose();
    const rest=buried(body,posed(body)),out=[`${name}: at rest ${(100*rest.share).toFixed(2)}%`];
    for(const clip of clips){
      const pose=clipPose(root,clip);let worst={share:-1};
      for(let k=0;k<10;k++){pose(clip.duration*k/10);root.updateMatrixWorld(true);const b=buried(body,posed(body));if(b.share>worst.share) worst={...b,at:k/10};}
      out.push(`${clip.name} ${(100*worst.share).toFixed(2)}% at ${worst.at} (${worst.where})`);
    }
    console.log(out.join(' · '));
  }
}
