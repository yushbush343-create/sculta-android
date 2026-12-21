import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFixture,SETTINGS} from '../scripts/character-lid-crease.mjs';
import {selfIntersections,localInversions} from '../scripts/joint-deformation.mjs';
import {deltas,labels} from '../app/src/main/assets/js/performance-face.mjs';

// Phase 3 eyelid corners. With every face control at +1 the eye nearly
// fills its grid patch and three lower-lid rim vertices used to land within
// 0.08 mm of each other, leaving 0.2-degree slivers beside the outer corner.
const angle=(p,ix,f)=>Math.min(...[0,1,2].map(k=>{
  const a=ix[3*f+k],b=ix[3*f+(k+1)%3],c=ix[3*f+(k+2)%3];
  const u=[0,1,2].map(j=>p[3*b+j]-p[3*a+j]),v=[0,1,2].map(j=>p[3*c+j]-p[3*a+j]);
  return Math.acos(Math.max(-1,Math.min(1,(u[0]*v[0]+u[1]*v[1]+u[2]*v[2])/Math.hypot(...u)/Math.hypot(...v))))*180/Math.PI;
}));
const area=(p,ix,f)=>{const [a,b,c]=[0,1,2].map(k=>ix[3*f+k]);
  const u=[0,1,2].map(j=>p[3*b+j]-p[3*a+j]),v=[0,1,2].map(j=>p[3*c+j]-p[3*a+j]);
  return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/2;};

test('eye rims keep spaced vertices and the corner skin keeps its shape when the eye closes',()=>{
  for(const bodyType of ['average','child','heavy'])for(const setting of SETTINGS){
    const fx=buildFixture(bodyType,setting),p=fx.positions,ix=fx.indices,fp=fx.character.facePoints;
    for(const side of [0,1]){
      const rim=fp.eyeRims[side],edges=rim.map((v,i)=>{const w=rim[(i+1)%rim.length];return Math.hypot(p[3*v]-p[3*w],p[3*v+1]-p[3*w+1],p[3*v+2]-p[3*w+2]);});
      const mean=edges.reduce((a,b)=>a+b)/edges.length;
      assert.ok(Math.min(...edges)>=.3*mean,`${bodyType} ${setting} eye ${side}: rim edge ${Math.min(...edges)*1000} mm, mean ${mean*1000}`);
      const blink=fx.blink[side],closed=Float32Array.from(p,(x,i)=>x+blink.array[i]);
      const outer=rim.reduce((a,v)=>(side===0?p[3*v]<p[3*a]:p[3*v]>p[3*a])?v:a,rim[0]);
      // Faces on the rim within 8 mm of the outer corner: rest shape judged
      // around the rest corner, closed area around the closed corner (rim
      // vertices slide along the seam as the lids close).
      const near=(q,f)=>{const m=[0,1,2].map(k=>(q[3*ix[3*f]+k]+q[3*ix[3*f+1]+k]+q[3*ix[3*f+2]+k])/3);
        return Math.hypot(m[0]-q[3*outer],m[1]-q[3*outer+1],m[2]-q[3*outer+2])<=.008;};
      for(let f=0;f<ix.length/3;f++){
        if(![0,1,2].some(k=>rim.includes(ix[3*f+k])))continue;
        if(near(p,f))assert.ok(angle(p,ix,f)>=5,`${bodyType} ${setting} eye ${side}: rest sliver ${angle(p,ix,f).toFixed(1)} deg`);
        if(near(closed,f))assert.ok(area(closed,ix,f)>=.15*area(p,ix,f),`${bodyType} ${setting} eye ${side}: corner face at ${(area(closed,ix,f)/area(p,ix,f)).toFixed(2)} of its area`);
      }
    }
  }
});

test('closed upper and lower rims meet along one seam with no depth gap',()=>{
  // Each rim vertex closes at its own X. When the lids' X positions differ,
  // each lid's edges cut the other's corners and leave a slit (0.03-0.58 mm
  // deep before this test) that shows the eye in oblique close-ups.
  for(const bodyType of ['average','child'])for(const setting of SETTINGS){
    const fx=buildFixture(bodyType,setting),p=fx.positions,fp=fx.character.facePoints;
    for(const side of [0,1]){
      const rim=fp.eyeRims[side],blink=fx.blink[side];
      const closed=i=>[0,1,2].map(k=>p[3*i+k]+blink.array[3*i+k]);
      const xs=rim.map(i=>p[3*i]),a=xs.indexOf(Math.min(...xs)),b=xs.indexOf(Math.max(...xs));
      const lid=(from,to)=>{const out=[];for(let k=from;;k=(k+1)%rim.length){out.push(closed(rim[k]));if(k===to)break;}return out.sort((u,v)=>u[0]-v[0]);};
      const one=lid(a,b),two=lid(b,a);
      const at=(P,x)=>{for(let k=1;k<P.length;k++)if(x<=P[k][0]){const t=(x-P[k-1][0])/((P[k][0]-P[k-1][0])||1);return [1,2].map(j=>P[k-1][j]+t*(P[k][j]-P[k-1][j]));}return [P.at(-1)[1],P.at(-1)[2]];};
      let gap=0;
      for(const q of [...one,...two]){const u=at(one,q[0]),v=at(two,q[0]);gap=Math.max(gap,Math.hypot(u[0]-v[0],u[1]-v[1]));}
      assert.ok(gap<1e-5,`${bodyType} ${setting} eye ${side}: closed lids ${(gap*1000).toFixed(3)} mm apart`);
    }
  }
});

test('combined blink, brow and mouth shapes turn no face over and only touch at the closed lids',()=>{
  const combos=[{'Blink L':1,'Blink R':1,'Lift brows':1},{'Blink L':1,'Blink R':1,Grin:1,AA:1},{'Blink L':1,Frown:1,MBP:1}];
  for(const bodyType of ['average','child'])for(const setting of [-1,0,1]){
    const fx=buildFixture(bodyType,setting),p=fx.positions,ix=Uint32Array.from(fx.indices),D=deltas(fx.geometry,fx.character.facePoints);
    const moved=new Uint8Array(p.length/3);
    for(const d of D)for(let i=0;i<d.count;i++)if(Math.abs(d.getX(i))+Math.abs(d.getY(i))+Math.abs(d.getZ(i))>1e-7)moved[i]=1;
    const faces=[];for(let f=0;f<ix.length/3;f++)if(moved[ix[3*f]]||moved[ix[3*f+1]]||moved[ix[3*f+2]])faces.push(f);
    for(const w of combos){
      const q=Float32Array.from(p);
      for(const [label,weight] of Object.entries(w)){const d=D[labels.indexOf(label)];for(let i=0;i<q.length;i++)q[i]+=weight*d.array[i];}
      assert.equal(localInversions(p,q,ix,faces),0,`${bodyType} ${setting} ${Object.keys(w)}`);
      // Closed lids meet along one line; anything deeper is interpenetration.
      assert.ok(selfIntersections(q,ix,{within:new Set(faces)}).depth<5e-5,`${bodyType} ${setting} ${Object.keys(w)}`);
    }
  }
});
