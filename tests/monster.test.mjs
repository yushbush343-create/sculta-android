import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster,monsterKinds} from '../app/src/main/assets/js/monster.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

const kinds=Object.keys(monsterKinds),cache=new Map();
async function make(spec){
  const key=JSON.stringify(spec);
  if(!cache.has(key)) cache.set(key,await monster(spec));
  return cache.get(key);
}
const ghosts=['Faceless','Spectre'];
const game=kind=>({kind,size:100,bulk:100,detail:'game'});
const skins=root=>root.children.filter(m=>m.isSkinnedMesh);
const at=(a,i)=>new T.Vector3().fromBufferAttribute(a,i);
function skinned(mesh){
  mesh.updateMatrixWorld(true);mesh.skeleton.update();
  return Array.from({length:mesh.geometry.attributes.position.count},(_,i)=>mesh.applyBoneTransform(i,at(mesh.geometry.attributes.position,i)));
}

test('each monster body is one closed, outward, manifold skin at every build',async()=>{
  assert.deepEqual(kinds,['Crawler','Hound','Demon','Faceless','Spectre','Spider']);
  for(const kind of kinds) for(const spec of [game(kind),{...game(kind),bulk:75},{...game(kind),bulk:130},{...game(kind),detail:'high'}]){
    const g=(await make(spec)).root.getObjectByName('Body').geometry,ix=g.index.array,p=g.attributes.position,edges=new Map(),up=[...Array(p.count).keys()];
    const find=x=>{while(up[x]!==x)x=up[x]=up[up[x]];return x;};
    let volume=0;
    for(let i=0;i<ix.length;i+=3){
      const t=[ix[i],ix[i+1],ix[i+2]],[a,b,c]=t.map(k=>at(p,k));
      assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).length()>1e-10,'degenerate');
      volume+=a.dot(b.clone().cross(c))/6;
      for(let k=0;k<3;k++){
        const e=t[k]+'>'+t[(k+1)%3];
        assert.ok(!edges.has(e),kind+' repeated edge');edges.set(e,1);
        up[find(t[k])]=find(t[(k+1)%3]);
      }
    }
    for(const e of edges.keys()) assert.ok(edges.has(e.split('>').reverse().join('>')),JSON.stringify(spec)+' open edge');
    assert.equal(new Set(up.map((_,i)=>find(i))).size,1,JSON.stringify(spec)+' loose pieces');
    assert.ok(volume>.02);
  }
});

test('Studio preflight is clean and budgets hold',async()=>{
  for(const kind of kinds) for(const [detail,limit] of [['game',10000],['high',20000]]){
    const {root}=await make({...game(kind),detail});
    const r=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
    assert.deepEqual(r.errors,[]);
    assert.deepEqual(r.warnings.filter(w=>/open boundary|non-manifold|Root|normals|joint/.test(w)),[]);
    const tris=skins(root).reduce((s,m)=>s+m.geometry.index.count/3,0);
    assert.ok(tris<=limit,`${kind} ${detail} ${tris}`);
  }
});

test('one named skeleton with an unweighted Root at the ground and normalized weights',async()=>{
  for(const kind of kinds){
    const {root,animation}=await make(game(kind)),[body,...rest]=skins(root),bones=body.skeleton.bones;
    assert.ok(rest.length>=1&&rest.every(m=>m.skeleton===body.skeleton));
    assert.equal(bones[0].name,'Root');
    assert.equal(bones[0].getWorldPosition(new T.Vector3()).length(),0);
    assert.equal(animation.rigs[0].bones.length,bones.length);
    for(const name of ['Hips','Chest','Head','LeftForearm','LeftHand',...ghosts.includes(kind)?['HemFront','HemLeft']:['Jaw','RightShin','RightFoot'],...kind==='Demon'?['LeftMidHand','RightLowForearm']:[]]) assert.ok(bones.some(b=>b.name===name),name);
    const used=new Set();
    for(const m of [body,...rest]){
      const {skinIndex:j,skinWeight:w}=m.geometry.attributes;
      for(let i=0;i<w.count;i++){
        let sum=0;
        for(let k=0;k<4;k++){const v=w.getComponent(i,k);sum+=v;if(v>0){assert.notEqual(j.getComponent(i,k),0);used.add(j.getComponent(i,k));}}
        assert.ok(Math.abs(sum-1)<1e-5);
      }
    }
    assert.equal(used.size,bones.length-1);
  }
});

test('it stands on the ground, is symmetric in silhouette and scales exactly',async()=>{
  for(const kind of kinds){
    const box=async spec=>new T.Box3().setFromPoints(skins((await make(spec)).root).flatMap(m=>Array.from({length:m.geometry.attributes.position.count},(_,i)=>at(m.geometry.attributes.position,i))));
    const a=await box(game(kind)),b=await box({...game(kind),size:150});
    assert.ok(ghosts.includes(kind)?a.min.y>.03&&a.min.y<.2:Math.abs(a.min.y)<.02,kind+' '+a.min.y);
    assert.ok(Math.abs(a.min.x+a.max.x)<.01);
    assert.ok(Math.abs(b.max.y/a.max.y-1.5)<1e-4);
  }
});

test('every tooth, claw and horn is rooted under the skin and eyes sit in their sockets',async()=>{
  for(const kind of kinds){
    const {root,pieces:all}=await make({...game(kind),detail:'high'}),{position:p,normal:n}=root.getObjectByName('Body').geometry.attributes;
    const nearest=v=>{let best=Infinity,id=0;for(let i=0;i<p.count;i++){const d=(p.getX(i)-v.x)**2+(p.getY(i)-v.y)**2+(p.getZ(i)-v.z)**2;if(d<best){best=d;id=i;}}return id;};
    assert.equal(!!root.getObjectByName('Eyes'),kind!=='Faceless');
    for(const name of ['Bone','Eyes']){
      if(!all[name].length) continue;
      const g=root.getObjectByName(name).geometry,pieces=all[name];
      assert.ok(pieces.length>=(name==='Bone'?ghosts.includes(kind)?8:28:2),kind+' lost pieces');
      for(const [start,end] of pieces){
        // A spike starts at its buried cap; an eye must merely touch the socket.
        const buried=Array.from({length:name==='Bone'?1:end-start},(_,i)=>at(g.attributes.position,start+i))
          .some(v=>{const i=nearest(v);return v.clone().sub(at(p,i)).dot(at(n,i))<0;});
        assert.ok(buried,`${kind} ${name} piece at ${start} floats`);
      }
    }
  }
});

test('working joint ranges do not collapse, tear or invert the skin',async()=>{
  const poses=[['LeftUpperArm',.5,0],['LeftUpperArm',-.5,0],['RightForearm',.6,0],['RightForearm',-.6,0],['LeftThigh',.5,0],['LeftThigh',-.5,0],
    ['RightShin',.6,0],['RightShin',-.6,0],['Head',.4,0],['Head',0,.5],['Jaw',.3,0],['Spine',.25,.2],['Chest',-.25,.2]];
  for(const kind of kinds) for(const [name,x,y] of [...poses,['HemFront',.3,0],['HemLeft',.2,.2],['LeftMidUpperArm',.4,0],['RightLowForearm',.5,0]]){
    const {root}=await make(game(kind)),body=root.getObjectByName('Body'),bone=body.skeleton.bones.find(b=>b.name===name);
    if(!bone) continue;
    const rest=Array.from({length:body.geometry.attributes.position.count},(_,i)=>at(body.geometry.attributes.position,i));
    bone.rotation.set(x,y,0);
    const posed=skinned(body);
    bone.rotation.set(0,0,0);
    const ix=body.geometry.index.array;
    let flipped=0,stretched=0;
    for(let i=0;i<ix.length;i+=3){
      const t=[ix[i],ix[i+1],ix[i+2]],{skinIndex:j,skinWeight:w}=body.geometry.attributes;
      const n=v=>v[t[1]].clone().sub(v[t[0]]).cross(v[t[2]].clone().sub(v[t[0]]));
      // Carry the rest normal by the triangle's strongest bone before comparing.
      const b=body.skeleton.bones[j.getX(t[0])],q=b.getWorldQuaternion(new T.Quaternion());
      bone.rotation.set(x,y,0);root.updateMatrixWorld(true);b.getWorldQuaternion(q);bone.rotation.set(0,0,0);
      if(n(rest).applyQuaternion(q).dot(n(posed))<0) flipped++;
      for(let k=0;k<3;k++) if(posed[t[k]].distanceTo(posed[t[(k+1)%3]])>2.5*rest[t[k]].distanceTo(rest[t[(k+1)%3]])+.01) stretched++;
    }
    assert.ok(flipped<=ix.length/3*.002,`${kind} ${name} ${x},${y}: ${flipped} flipped`);
    assert.ok(stretched<=ix.length/3*.002,`${kind} ${name} ${x},${y}: ${stretched} stretched`);
  }
});

test('only the Spectre is translucent, and it still hides its own far side',async()=>{
  for(const kind of kinds){
    const {material}=(await make(game(kind))).root.getObjectByName('Body');
    assert.equal(material.transparent,kind==='Spectre');
    assert.equal(material.opacity<1,kind==='Spectre');
    assert.equal(material.depthWrite,true);
  }
});

test('repeatable, recorded and validated',async()=>{
  const spec={...game('Crawler'),skin:'#8899aa'},a=await monster(spec),b=await monster(spec);
  assert.deepEqual(a.root.getObjectByName('Body').geometry.attributes.position.array,b.root.getObjectByName('Body').geometry.attributes.position.array);
  assert.deepEqual(a.root.userData.scultaMonster,spec);
  for(const bad of [{kind:'constructor'},{size:49},{size:201},{bulk:74},{bulk:100.5},{detail:'ultra'},{skin:'grey'}])
    await assert.rejects(monster({...game('Hound'),...bad}));
});
