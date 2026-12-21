// Joint bend measurements that do not depend on triangle counts alone.
// Used by tests/joint-deformation.test.mjs and for the Phase 3 baseline:
//   node scripts/joint-deformation.mjs [bodyType ...]
// Self-intersection uses three-mesh-bvh (MIT, dev dependency only).
import {createCharacter,rigCharacter,animateCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {prepareSkinnedPoseInspection} from '../app/src/main/assets/js/skinned-pose-diagnostic.mjs';
import {addAutoVolumes,driveVolume,jointZone,AUTO_VOLUME_CHAINS} from '../app/src/main/assets/js/limb.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import * as N from 'three';
import {MeshBVH} from 'three-mesh-bvh';

// Anatomical flexion per joint in the bone's local frame: forearm toward the
// front, shin toward the back. 'z' is the axis the stock wave and local-z
// posing use, which is not anatomical for these joints.
export const FLEX={'elbow.L':[0,-1,0],'elbow.R':[0,1,0],'knee.L':[1,0,0],'knee.R':[1,0,0]};
export const LOCAL_Z=[0,0,1];

export function jointFixture(bodyType,{correctives='radial'}={}){
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,facialDetails:false,hair:{strands:2}}))));
  const mesh=root.getObjectByName('Body');
  const state={bones:new Map(mesh.skeleton.bones.map(b=>[b.userData.scultaBoneId,b])),rig:{bones:mesh.userData.scultaOriginalRig}};
  const inspect=prepareSkinnedPoseInspection(mesh);
  if(correctives==='auto'||correctives==='radial')addAutoVolumes(mesh,state);
  const g=mesh.geometry,p=g.attributes.position,rest=new Float64Array(p.count*3);
  for(let i=0;i<p.count*3;i++)rest[i]=p.array[i];
  return {bodyType,mesh,state,inspect,rest,indices:Uint32Array.from(g.index.array)};
}

const chainOf=joint=>AUTO_VOLUME_CHAINS.find(c=>c[1]===joint);

// Pose one joint (relative to its rest rotation) and return posed positions in
// mesh space with the correctives driven as the editor drives them.
export function poseJoint(fx,joint,axis,degrees){
  const bone=fx.state.bones.get(joint),home=bone.quaternion.clone();
  const inner=flexorSide(fx,joint,axis);
  bone.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(...axis).normalize(),degrees*Math.PI/180));
  driveVolume(fx.mesh,fx.state);
  const positions=fx.inspect(true).positions;
  const palette=bonePalette(fx.mesh);
  bone.quaternion.copy(home);
  driveVolume(fx.mesh,fx.state);
  return {positions,palette,inner};
}

// Rest-pose direction, across the limb, toward which this bend folds the
// child segment (the flexor side for anatomical flexion).
export function flexorSide(fx,joint,axis){
  const bones=fx.mesh.skeleton.bones,chain=chainOf(joint),k=bones.findIndex(b=>b.userData.scultaBoneId===joint);
  const head=id=>{const e=fx.mesh.skeleton.boneInverses[bones.findIndex(b=>b.userData.scultaBoneId===id)].clone().invert().elements;return new T.Vector3(e[12],e[13],e[14]);};
  const f0=head(chain[2]).sub(head(joint)).normalize();
  const a=new T.Vector3(...axis).normalize().applyQuaternion(bones[k].getWorldQuaternion(new T.Quaternion()));
  return new T.Vector3().crossVectors(a,f0).normalize();
}

function bonePalette(mesh){
  mesh.updateMatrixWorld(true);
  const bind=mesh.bindMatrix,inv=mesh.bindMatrixInverse,m=new T.Matrix4();
  return mesh.skeleton.bones.map((b,i)=>{
    b.updateWorldMatrix(true,false);
    return m.multiplyMatrices(inv,b.matrixWorld).multiply(mesh.skeleton.boneInverses[i]).multiply(bind).elements.slice();
  });
}

// Static, pose-independent data for one joint: the region around it, rest
// areas and angles, and which faces were far apart in the rest pose.
export function jointRegion(fx,joint){
  const chain=chainOf(joint).map(id=>fx.state.bones.get(id));
  const zone=jointZone(fx.mesh,chain),{rest,indices}=fx;
  const reach=zone.radius*1.25,c=zone.center;
  const faces=[];
  for(let f=0;f<indices.length/3;f++){
    let inside=true;
    for(let k=0;k<3;k++){const v=indices[3*f+k];
      if(Math.hypot(rest[3*v]-c.x,rest[3*v+1]-c.y,rest[3*v+2]-c.z)>reach){inside=false;break;}}
    if(inside)faces.push(f);
  }
  let edge=0;
  for(const f of faces)for(let k=0;k<3;k++)edge+=dist(rest,indices[3*f+k],indices[3*f+(k+1)%3]);
  edge/=faces.length*3;
  const vertices=[...new Set(faces.flatMap(f=>[0,1,2].map(k=>indices[3*f+k])))];
  // the whole limb: skin mostly owned by the parent bone or the child subtree
  const bones=fx.mesh.skeleton.bones,own=new Set([bones.indexOf(chain[0])]);
  (function walk(b){own.add(bones.indexOf(b));b.children.forEach(walk);})(chain[1]);
  const g=fx.mesh.geometry,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
  const limb=v=>{let w=0;for(let j=0;j<4;j++)if(own.has(si.getComponent(v,j)))w+=sw.getComponent(v,j);return w>.5;};
  // limb skin within 85% of the shorter bone of the joint (where its
  // correctives act); a foot or hand reaching beyond counts as another part
  const near=.85*zone.radius/.48;
  const close=v=>Math.hypot(rest[3*v]-c.x,rest[3*v+1]-c.y,rest[3*v+2]-c.z)<near;
  const limbFaces=new Set();
  for(let f=0;f<indices.length/3;f++)if([0,1,2].every(k=>limb(indices[3*f+k])&&close(indices[3*f+k])))limbFaces.add(f);
  return {joint,zone,faces,vertices,edge,limbFaces,restArea:faces.map(f=>area(rest,indices,f)),restMinAngle:faces.map(f=>minAngle(rest,indices,f))};
}

const dist=(p,a,b)=>Math.hypot(p[3*a]-p[3*b],p[3*a+1]-p[3*b+1],p[3*a+2]-p[3*b+2]);
function cross(p,ix,f){
  const [a,b,c]=[ix[3*f],ix[3*f+1],ix[3*f+2]];
  const ux=p[3*b]-p[3*a],uy=p[3*b+1]-p[3*a+1],uz=p[3*b+2]-p[3*a+2];
  const vx=p[3*c]-p[3*a],vy=p[3*c+1]-p[3*a+1],vz=p[3*c+2]-p[3*a+2];
  return [uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx];
}
const area=(p,ix,f)=>Math.hypot(...cross(p,ix,f))/2;
function minAngle(p,ix,f){
  let best=Math.PI;
  for(let k=0;k<3;k++){
    const a=ix[3*f+k],b=ix[3*f+(k+1)%3],c=ix[3*f+(k+2)%3];
    const u=[0,1,2].map(j=>p[3*b+j]-p[3*a+j]),v=[0,1,2].map(j=>p[3*c+j]-p[3*a+j]);
    const d=u[0]*v[0]+u[1]*v[1]+u[2]*v[2],n=Math.hypot(...u)*Math.hypot(...v);
    if(n>0)best=Math.min(best,Math.acos(Math.max(-1,Math.min(1,d/n))));
  }
  return best*180/Math.PI;
}
const centroid=(p,ix,f)=>[0,1,2].map(j=>(p[3*ix[3*f]+j]+p[3*ix[3*f+1]+j]+p[3*ix[3*f+2]+j])/3);

function bvhFor(positions,indices){
  const g=new N.BufferGeometry();
  g.setAttribute('position',new N.BufferAttribute(Float32Array.from(positions),3));
  // indirect: keep triangle order, so reported ids match `indices`.
  g.setIndex(new N.BufferAttribute(indices.slice(),1));
  return {g,bvh:new MeshBVH(g,{indirect:true})};
}

// Pairs of triangles without a shared vertex that cross, and how far a vertex
// went past the triangle it crossed (projected inside that triangle).
export function selfIntersections(positions,indices,{within=null}={}){
  const {bvh}=bvhFor(positions,indices),faces=new Set();
  let pairs=0,depth=0,local=0;
  const plane=new N.Plane(),q=new N.Vector3(),bary=new N.Vector3();
  bvh.bvhcast(bvh,new N.Matrix4(),{intersectsTriangles(t1,t2,i1,i2){
    if(i1>=i2)return false;
    for(let k=0;k<3;k++)for(let j=0;j<3;j++)if(indices[3*i1+k]===indices[3*i2+j])return false;
    if(!t1.intersectsTriangle(t2))return false;
    pairs++;faces.add(i1);faces.add(i2);
    if(within&&within.has(i1)&&within.has(i2))local++;
    for(const [s,o] of [[t1,t2],[t2,t1]]){
      o.getPlane(plane);
      for(const v of [s.a,s.b,s.c]){
        const d=plane.distanceToPoint(v);
        if(d>=0)continue;
        plane.projectPoint(v,q);
        N.Triangle.getBarycoord(q,o.a,o.b,o.c,bary);
        if(bary.x>=-1e-6&&bary.y>=-1e-6&&bary.z>=-1e-6)depth=Math.max(depth,-d);
      }
    }
    return false;
  }});
  return {pairs,faces,depth,local};
}

// Faces in a fold or contact zone: in the pose, another face that was at
// least `far` away in the rest pose lies within `near` of this face.
function contactFaces(region,rest,positions,indices){
  const {bvh}=bvhFor(positions,indices),near=region.edge,far=2*region.edge,out=new Set();
  const c=new N.Vector3(),tmp=new N.Vector3();
  for(const f of region.faces){
    c.fromArray(centroid(positions,indices,f));
    const r=centroid(rest,indices,f);
    let hit=false;
    bvh.shapecast({
      intersectsBounds:box=>!hit&&box.distanceToPoint(c)<near,
      intersectsTriangle:(tri,g)=>{
        if(g===f)return false;
        tri.getMidpoint(tmp);
        if(tmp.distanceTo(c)>=near)return false;
        const s=centroid(rest,indices,g);
        if(Math.hypot(s[0]-r[0],s[1]-r[1],s[2]-r[2])>far){hit=true;return true;}
        return false;
      }
    });
    if(hit)out.add(f);
  }
  return out;
}

// Nearest rotation to a 3x3 matrix (Higham's Newton iteration).
function polar(m){
  let a=m.slice();
  for(let it=0;it<20;it++){
    const [a0,a1,a2,a3,a4,a5,a6,a7,a8]=a,det=a0*(a4*a8-a5*a7)-a1*(a3*a8-a5*a6)+a2*(a3*a7-a4*a6);
    if(Math.abs(det)<1e-30)break;
    const inv=[(a4*a8-a5*a7)/det,(a2*a7-a1*a8)/det,(a1*a5-a2*a4)/det,(a5*a6-a3*a8)/det,(a0*a8-a2*a6)/det,(a2*a3-a0*a5)/det,(a3*a7-a4*a6)/det,(a1*a6-a0*a7)/det,(a0*a4-a1*a3)/det];
    a=a.map((x,i)=>(x+inv[3*(i%3)+Math.floor(i/3)])/2);
  }
  return a;
}
// A face is inverted when it turned over against the surface around it: its
// normal opposes the sum of its corner normals (area-weighted from all faces
// at each corner), or it folded flat onto an edge neighbour (the angle
// between the two faces' planes inside the surface is under 15 degrees).
// Rotation alone, however large, does not count.
export function localInversions(rest,positions,indices,faces,{list=null}={}){
  const nv=positions.length/3,vn=new Float64Array(nv*3),edge=new Map(),nf=[];
  for(let f=0;f<indices.length/3;f++){
    const n=cross(positions,indices,f);nf.push(n);
    for(let k=0;k<3;k++){const v=indices[3*f+k];for(let j=0;j<3;j++)vn[3*v+j]+=n[j];
      const a=indices[3*f+k],b=indices[3*f+(k+1)%3],key=a<b?a*nv+b:b*nv+a;(edge.get(key)??edge.set(key,[]).get(key)).push(f);}
  }
  const bad=new Set();
  for(const f of faces){
    const n=nf[f];let d=0;
    for(let k=0;k<3;k++){const v=indices[3*f+k];d+=n[0]*vn[3*v]+n[1]*vn[3*v+1]+n[2]*vn[3*v+2];}
    if(d<=0)bad.add(f);
    for(let k=0;k<3;k++){
      const a=indices[3*f+k],b=indices[3*f+(k+1)%3],c=indices[3*f+(k+2)%3],key=a<b?a*nv+b:b*nv+a;
      for(const g of edge.get(key)){if(g===f)continue;
        const d2=[0,1,2].map(j=>indices[3*g+j]).find(v=>v!==a&&v!==b);
        // angle at edge (a,b) between the rays to c and to d, measured across the edge
        const e=[0,1,2].map(j=>positions[3*b+j]-positions[3*a+j]),el=Math.hypot(...e);if(!el)continue;
        const perp=v=>{const w=[0,1,2].map(j=>positions[3*v+j]-positions[3*a+j]),t=(w[0]*e[0]+w[1]*e[1]+w[2]*e[2])/el/el;return w.map((x,j)=>x-t*e[j]);};
        const u=perp(c),w=perp(d2),lu=Math.hypot(...u),lw=Math.hypot(...w);if(!lu||!lw)continue;
        const cos=(u[0]*w[0]+u[1]*w[1]+u[2]*w[2])/lu/lw;
        if(cos>Math.cos(15*Math.PI/180)){bad.add(f);}
      }
    }
  }
  for(const f of bad)list?.push(f);
  return bad.size;
}

function blendedLinear(mesh,palette,v){
  const g=mesh.geometry,si=g.attributes.skinIndex,sw=g.attributes.skinWeight,a=new Array(9).fill(0);
  for(let j=0;j<4;j++){
    const w=sw.getComponent(v,j);if(!w)continue;
    const e=palette[si.getComponent(v,j)];
    // column-major 4x4 -> row-major 3x3
    for(let r=0;r<3;r++)for(let c=0;c<3;c++)a[3*r+c]+=w*e[4*c+r];
  }
  return a;
}

function coneVolume(p,ix,faces,c){
  let v=0;
  for(const f of faces){
    const [a,b,d]=[ix[3*f],ix[3*f+1],ix[3*f+2]].map(i=>[p[3*i]-c[0],p[3*i+1]-c[1],p[3*i+2]-c[2]]);
    v+=(a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]))/6;
  }
  return v;
}

export function measureJointPose(fx,region,{positions,palette,inner}){
  const {rest,indices,mesh}=fx,out={intersections:0,depthMm:0,inverted:0,collapsed:0,slivers:0,
    compressedFaces:0,compressedCm2:0,contactCompressedCm2:0,defectCompressedFaces:0,defectCompressedCm2:0,
    extensorCompressedFaces:0,extensorCompressedCm2:0,minAreaRatio:1,volumePct:0};
  const axisDir=region.zone.axis,c=region.zone.center;
  // Pairs inside the limb around this joint; pairs with other parts (a hand
  // reaching the head in a non-anatomical bend) are counted separately.
  const hits=selfIntersections(positions,indices,{within:region.limbFaces});
  out.intersections=hits.local;out.otherIntersections=hits.pairs-hits.local;out.depthMm=hits.depth*1000;
  const contact=contactFaces(region,rest,positions,indices);
  out.inverted=localInversions(rest,positions,indices,region.faces);
  region.faces.forEach((f,k)=>{
    const ratio=area(positions,indices,f)/region.restArea[k];
    out.minAreaRatio=Math.min(out.minAreaRatio,ratio);
    if(ratio<.05)out.collapsed++;
    if(minAngle(positions,indices,f)<5&&region.restMinAngle[k]>=15)out.slivers++;
    if(ratio<.35){
      const cm2=region.restArea[k]*1e4;
      out.compressedFaces++;out.compressedCm2+=cm2;
      if(contact.has(f))out.contactCompressedCm2+=cm2;
      else {out.defectCompressedFaces++;out.defectCompressedCm2+=cm2;}
      // Skin must shorten on the flexor side of a bend; compression on the
      // extensor half (the outer elbow or knee) is lost volume, a defect.
      if(inner){
        const r=centroid(rest,indices,f).map((x,j)=>x-c.getComponent(j)),t=r[0]*axisDir.x+r[1]*axisDir.y+r[2]*axisDir.z;
        const radial=[r[0]-t*axisDir.x,r[1]-t*axisDir.y,r[2]-t*axisDir.z];
        if(radial[0]*inner.x+radial[1]*inner.y+radial[2]*inner.z<=0){out.extensorCompressedFaces++;out.extensorCompressedCm2+=cm2;}
      }
    }
  });
  // Volume change of the whole skin (only this limb moves, and the facial
  // openings stay put, so the difference does not depend on the origin),
  // relative to the rest volume of the skin around this joint.
  const all=Array.from({length:indices.length/3},(_,f)=>f),o=[0,0,0];
  const dv=coneVolume(positions,indices,all,o)-coneVolume(rest,indices,all,o);
  out.volumePct=100*dv/Math.abs(coneVolume(rest,indices,region.faces,region.zone.center.toArray()));
  for(const k of ['compressedCm2','contactCompressedCm2','defectCompressedCm2','extensorCompressedCm2','depthMm','volumePct','minAreaRatio'])out[k]=+out[k].toFixed(3);
  out.contactFaces=contact.size;
  return out;
}

// Largest second difference of vertex positions over a sweep (a pop shows as
// a spike), in millimetres, and largest vertex-normal turn between steps.
export function sweepSmoothness(fx,region,joint,axis,degrees){
  const frames=degrees.map(d=>poseJoint(fx,joint,axis,d).positions);
  let jerk=0;
  for(let k=1;k<frames.length-1;k++)for(const v of region.vertices)
    jerk=Math.max(jerk,Math.hypot(...[0,1,2].map(j=>frames[k+1][3*v+j]-2*frames[k][3*v+j]+frames[k-1][3*v+j])));
  return jerk*1000;
}

if(import.meta.url===`file://${process.argv[1]}`){
  const types=process.argv.slice(2).length?process.argv.slice(2):Object.keys(BODY_TYPES);
  for(const correctives of ['none','auto'])for(const bodyType of types){
    const fx=jointFixture(bodyType,{correctives});
    for(const joint of ['elbow.L','knee.L']){
      const region=jointRegion(fx,joint);
      for(const [bend,axis] of [['flex',FLEX[joint]],['z',LOCAL_Z]])for(const deg of [90,120,135,150]){
        const m=measureJointPose(fx,region,poseJoint(fx,joint,axis,deg));
        console.log(JSON.stringify({correctives,bodyType,joint,bend,deg,...m}));
      }
      const steps=Array.from({length:31},(_,i)=>i*5);
      console.log(JSON.stringify({correctives,bodyType,joint,bend:'flex',sweepJerkMm:+sweepSmoothness(fx,region,joint,FLEX[joint],steps).toFixed(3)}));
    }
  }
}
