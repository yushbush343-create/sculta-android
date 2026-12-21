import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {blocky,blockyStyles} from '../app/src/main/assets/js/blocky.mjs';
import {inspectR15,stud} from '../app/src/main/assets/js/r15.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

const styles=Object.keys(blockyStyles);
const geos=root=>root.children.filter(m=>m.isSkinnedMesh);
const at=(a,i)=>new T.Vector3().fromBufferAttribute(a,i);
// Every box is 24 consecutive vertices, four per face.
function boxes(mesh){
  const p=mesh.geometry.attributes.position,out=[];
  for(let i=0;i<p.count;i+=24) out.push(new T.Box3().setFromPoints(Array.from({length:24},(_,k)=>at(p,i+k))));
  return out;
}
function facesOf(mesh){
  const p=mesh.geometry.attributes.position,n=mesh.geometry.attributes.normal,out=[];
  for(let i=0;i<p.count;i+=4){
    const normal=at(n,i),axis=normal.toArray().findIndex(v=>Math.abs(v)>.5);
    out.push({mesh:mesh.name,axis,sign:Math.sign(normal.getComponent(axis)),plane:p.getComponent(i,axis),
      box:new T.Box3().setFromPoints([0,1,2,3].map(k=>at(p,i+k)))});
  }
  return out;
}

test('four distinct blocky styles pass the R15 checks across the scale range',()=>{
  assert.deepEqual(styles,['Classic','Slim','Brute','Toon']);
  for(const style of styles) for(const scale of [85,100,125]){
    const {root,animation}=blocky({style,scale}),r=inspectR15(root);
    assert.deepEqual(r.errors,[],style+' '+scale);
    assert.equal(r.parts,15);
    assert.equal(r.attachments,19);
    assert.equal(animation.rigs[0].bones.length,17);
  }
  const silhouettes=styles.map(style=>{
    const {root}=blocky({style,scale:100});
    const size=n=>root.getObjectByName(n).geometry.boundingBox.getSize(new T.Vector3()).divideScalar(stud);
    const head=size('Head_Geo'),torso=size('UpperTorso_Geo');
    return [head.x/torso.x,torso.x,inspectR15(root).height];
  });
  for(let i=0;i<4;i++) for(let j=0;j<i;j++)
    assert.ok(Math.max(...silhouettes[i].map((v,k)=>Math.abs(v-silhouettes[j][k])))>.25,styles[i]+' matches '+styles[j]);
});

test('parts are closed, rigid, flat-shaded and face outward',()=>{
  for(const style of styles) for(const m of geos(blocky({style,scale:100}).root)){
    const {position:p,normal:n,skinIndex:j}=m.geometry.attributes,ix=m.geometry.index.array;
    const bone=m.skeleton.bones.findIndex(b=>b.name+'_Geo'===m.name);
    for(let i=0;i<p.count;i++) assert.equal(j.getX(i),bone);
    let volume=0;
    for(let i=0;i<ix.length;i+=3){
      const [a,b,c]=[0,1,2].map(k=>at(p,ix[i+k]));
      const face=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      for(let k=0;k<3;k++) assert.ok(face.dot(at(n,ix[i+k]))>.9999,m.name);
      volume+=a.dot(b.clone().cross(c))/6;
    }
    const expected=boxes(m).reduce((s,b)=>{const v=b.getSize(new T.Vector3());return s+v.x*v.y*v.z;},0);
    assert.ok(Math.abs(volume/expected-1)<1e-4,m.name);
  }
});

test('Studio preflight reports no geometry, UV or root faults',()=>{
  for(const style of styles){
    const {root}=blocky({style,scale:100});
    const r=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
    assert.deepEqual(r.errors,[]);
    assert.deepEqual(r.warnings.filter(w=>/open boundary|non-manifold|UV|Root|normals|R15 · (?!15)/.test(w)),[],style);
  }
});

test('no overlapping coplanar faces that would flicker at rest',()=>{
  for(const style of styles){
    const faces=geos(blocky({style,scale:100}).root).flatMap(facesOf),eps=.004*stud;
    for(let i=0;i<faces.length;i++) for(let k=0;k<i;k++){
      const a=faces[i],b=faces[k];
      if(a.axis!==b.axis||a.sign!==b.sign||Math.abs(a.plane-b.plane)>eps) continue;
      const other=[0,1,2].filter(x=>x!==a.axis);
      const overlap=other.every(x=>Math.min(a.box.max.getComponent(x),b.box.max.getComponent(x))-
        Math.max(a.box.min.getComponent(x),b.box.min.getComponent(x))>eps);
      assert.ok(!overlap,`${style}: ${a.mesh} and ${b.mesh} share a plane`);
    }
  }
});

test('elbows, knees and hips stay filled through a 90 degree bend',()=>{
  // A disc around the hinge, 90% of the limb half-depth, must stay inside solid geometry.
  for(const style of styles) for(const [name,parent] of [['LeftLowerArm','LeftUpperArm'],['RightLowerLeg','RightUpperLeg'],['LeftUpperLeg','LowerTorso']]){
    const {root}=blocky({style,scale:100});
    root.updateMatrixWorld(true);
    const bone=root.getObjectByName(name),pivot=bone.getWorldPosition(new T.Vector3());
    const solid=n=>boxes(root.getObjectByName(n+'_Geo'));
    const depth=root.getObjectByName(name+'_Geo').geometry.boundingBox.getSize(new T.Vector3()).z;
    for(let bend=0;bend<=90;bend+=15) for(let a=0;a<360;a+=15){
      const offset=new T.Vector3(0,Math.sin(a*Math.PI/180),Math.cos(a*Math.PI/180)).multiplyScalar(depth*.45);
      const local=offset.clone().applyAxisAngle(new T.Vector3(1,0,0),-bend*Math.PI/180);
      assert.ok(solid(name).some(b=>b.containsPoint(pivot.clone().add(local)))||
        solid(parent).some(b=>b.containsPoint(pivot.clone().add(offset))),`${style} ${name} ${bend}° gap at ${a}°`);
    }
  }
});

test('faces own separate UV rectangles at one texel density per part',()=>{
  for(const style of styles) for(const m of geos(blocky({style,scale:100}).root)){
    const uv=m.geometry.attributes.uv,p=m.geometry.attributes.position,rects=[];
    let density;
    for(let i=0;i<uv.count;i+=4){
      const r=new T.Box2().setFromPoints([0,1,2,3].map(k=>new T.Vector2().fromBufferAttribute(uv,i+k)));
      assert.ok(r.min.x>=0&&r.min.y>=0&&r.max.x<=1&&r.max.y<=1,m.name);
      for(const other of rects) assert.ok(r.min.x>=other.max.x||r.max.x<=other.min.x||r.min.y>=other.max.y||r.max.y<=other.min.y,m.name);
      rects.push(r);
      for(const [a,b] of [[0,1],[1,2]]){
        const d=new T.Vector2().fromBufferAttribute(uv,i+a).distanceTo(new T.Vector2().fromBufferAttribute(uv,i+b))/at(p,i+a).distanceTo(at(p,i+b));
        density??=d;
        assert.ok(Math.abs(d/density-1)<1e-3,m.name);
      }
    }
  }
});

test('colours are editable, recorded and validated',()=>{
  const {root}=blocky({style:'Classic',scale:100,shirt:'#ff0000'});
  assert.deepEqual(root.userData.scultaBlocky,{style:'Classic',scale:100,...blockyStyles.Classic.colors,shirt:'#ff0000'});
  const c=root.getObjectByName('UpperTorso_Geo').geometry.attributes.color;
  assert.ok(Array.from({length:c.count},(_,i)=>at(c,i)).some(v=>v.x===1&&v.y===0&&v.z===0));
  for(const bad of [{style:'Nope',scale:100},{style:'toString',scale:100},{style:'Classic',scale:84},{style:'Classic',scale:100.5},
    {style:'Classic',scale:100,skin:'red'}]) assert.throws(()=>blocky(bad));
});
