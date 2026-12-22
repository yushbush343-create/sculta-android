import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {garment} from '../app/src/main/assets/js/garments.mjs';
import {monster} from '../app/src/main/assets/js/monster.mjs';
import {animateCharacter,createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {driveVolume} from '../app/src/main/assets/js/limb.mjs';
import {clips} from '../app/src/main/assets/js/morph.mjs';
import {atlas,withUV} from '../app/src/main/assets/js/atlas.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

const bodies=[];
for(const bodyType of Object.keys(BODY_TYPES)) bodies.push([bodyType,buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType,hair:{strands:2}})))).root]);
for(const kind of ['Crawler','Hound','Demon']) bodies.push([kind,(await monster({kind,size:100,bulk:100,detail:'game'})).root]);
const at=(a,i)=>new T.Vector3().fromBufferAttribute(a,i);
const all=m=>Array.from({length:m.geometry.attributes.position.count},(_,i)=>at(m.geometry.attributes.position,i));
const area=m=>{const p=all(m),ix=m.geometry.index.array;let s=0;for(let i=0;i<ix.length;i+=3)s+=p[ix[i+1]].clone().sub(p[ix[i]]).cross(p[ix[i+2]].clone().sub(p[ix[i]])).length()/2;return s;};
const spec=extra=>({type:'shirt',damage:0,color:'#556677',seed:1,...extra});

function solid(mesh,label){
  const ix=mesh.geometry.index.array,edges=new Set(),p=all(mesh);let volume=0;
  for(let i=0;i<ix.length;i+=3){
    const [a,b,c]=[0,1,2].map(k=>p[ix[i+k]]);
    assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).length()>1e-12,label+' degenerate');
    volume+=a.dot(b.clone().cross(c))/6;
    for(let k=0;k<3;k++){const e=ix[i+k]+'>'+ix[i+(k+1)%3];assert.ok(!edges.has(e),label+' repeated edge');edges.add(e);}
  }
  for(const e of edges) assert.ok(edges.has(e.split('>').reverse().join('>')),label+' open edge');
  assert.ok(volume>0,label+' inside out');
}
// Share of outer cloth points that sit under the nearest skin of the limb they are worn on.
function poke(cloth,body,pose=false){
  const read=m=>all(m).map((v,i)=>pose?m.getVertexPosition(i,v):v),skin=read(body),c=read(cloth),ix=body.geometry.index.array;
  const main=(m,i)=>{const {skinIndex:j,skinWeight:w}=m.geometry.attributes;let k=0;for(let q=1;q<4;q++)if(w.getComponent(i,q)>w.getComponent(i,k))k=q;return j.getComponent(i,k);};
  const faces=[];
  for(let i=0;i<ix.length;i+=3){
    const t=new T.Triangle(skin[ix[i]],skin[ix[i+1]],skin[ix[i+2]]);
    faces.push({t,center:t.getMidpoint(new T.Vector3()),reach:0,bones:[0,1,2].map(k=>main(body,ix[i+k]))});
    faces.at(-1).reach=Math.max(...[t.a,t.b,t.c].map(v=>v.distanceTo(faces.at(-1).center)));
  }
  let bad=0,seen=0;const q=new T.Vector3(),n=new T.Vector3();
  for(let i=0;i<c.length/2;i+=9){
    let best=Infinity,depth=0;const own=main(cloth,i);
    for(const f of faces){
      if(!f.bones.includes(own)||c[i].distanceTo(f.center)-f.reach>best) continue;
      f.t.closestPointToPoint(c[i],q);
      const d=q.distanceTo(c[i]);
      if(d<best){best=d;depth=c[i].clone().sub(q).dot(f.t.getNormal(n));}
    }
    seen++;if(depth<-.002)bad++;
  }
  return bad/seen;
}

test('shirts and trousers are closed solids on the shared rig for every body',()=>{
  for(const [name,root] of bodies){
    const body=root.getObjectByName('Body'),made=['shirt','trousers'].map(type=>garment(body,spec({type})));
    for(const m of made){
      solid(m,name+' '+m.name);
      assert.equal(m.skeleton,body.skeleton);
      const {skinIndex:j,skinWeight:w}=m.geometry.attributes;
      for(let i=0;i<w.count;i++){
        const row=[0,1,2,3].map(k=>w.getComponent(i,k));
        assert.ok(Math.abs(row.reduce((a,b)=>a+b)-1)<1e-5);
        row.forEach((v,k)=>v&&assert.ok(body.skeleton.bones[j.getComponent(i,k)].name!=='Root'));
      }
      assert.ok(poke(m,body)<.01,`${name} ${m.name} clips ${poke(m,body)}`);
      assert.ok(m.geometry.index.count/3<=13000,name+' '+m.geometry.index.count/3);
    }
    root.add(...made);
    const r=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
    assert.deepEqual(r.errors,[]);
    assert.deepEqual(r.warnings.filter(w=>/Shirt|Trousers/.test(w)&&!/UV/.test(w)),[]);
    root.remove(...made);
  }
});

test('a human shirt covers the chest and stops before the hands, trousers stop above the feet',()=>{
  const [,root]=bodies[0],body=root.getObjectByName('Body'),bone=n=>body.skeleton.bones.find(b=>b.name===n).getWorldPosition(new T.Vector3());
  root.updateMatrixWorld(true);
  const box=type=>new T.Box3().setFromPoints(all(garment(body,spec({type})))),shirt=box('shirt'),trousers=box('trousers');
  assert.ok(shirt.max.x<bone('hand.L').x&&shirt.max.x>bone('shoulder.L').x+.05);
  assert.ok(shirt.max.y<bone('head').y&&shirt.min.y<bone('spine').y);
  assert.ok(trousers.min.y>bone('foot.L').y-.02&&trousers.min.y<bone('knee.L').y-.1);
  assert.ok(trousers.max.y>shirt.min.y,'no bare gap at the waist');
});

test('clothes follow a bent elbow and knee without the skin breaking through',()=>{
  for(const [name,root] of bodies.slice(0,6)){
    const body=root.getObjectByName('Body');
    for(const [id,type,axis,angle] of [['elbow.L','shirt','y',-1.2],['shoulder.L','shirt','z',-1],['knee.L','trousers','x',1.2],['hip.L','trousers','x',-1]]){
      const bone=body.skeleton.bones.find(b=>b.name===id),cloth=garment(body,spec({type}));
      root.add(cloth);bone.rotation[axis]+=angle;root.updateMatrixWorld(true);body.skeleton.update();
      const bad=poke(cloth,body,true);
      bone.rotation[axis]-=angle;root.updateMatrixWorld(true);body.skeleton.update();root.remove(cloth);
      assert.ok(bad<.03,`${name} ${id} ${bad}`);
    }
  }
});

test('clothes carry the bend shapes of the skin below, live and in exported clips',()=>{
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({hair:{strands:2}}))),{correctives:true}),body=root.getObjectByName('Body');
  const rig={bones:body.userData.scultaOriginalRig},bones=new Map(body.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
  for(const [id,type,axis,angle] of [['elbow.L','shirt','y',-1.75],['knee.L','trousers','x',1.75]]){
    const bone=bones.get(id),cloth=garment(body,spec({type})),state={rig,bones,tracks:new Map()};
    root.add(cloth);bone.rotation[axis]+=angle;
    driveVolume(body,state);root.updateMatrixWorld(true);body.skeleton.update();
    for(const [name,slot] of Object.entries(cloth.morphTargetDictionary)) assert.equal(cloth.morphTargetInfluences[slot],body.morphTargetInfluences[body.morphTargetDictionary[name]]);
    assert.ok(cloth.morphTargetInfluences.some(Boolean),id);
    const bad=poke(cloth,body,true);
    assert.ok(bad<.03,`${id} ${bad}`);
    assert.deepEqual(garment(body,spec({type})).morphTargetInfluences,cloth.morphTargetInfluences,'put on while bent');
    const rest=rig.bones.find(b=>b.id===id).restTransform,key=(time,quaternion)=>({time,transform:{...rest,quaternion},easing:'linear'});
    state.tracks.set(id,{objectId:id,keyframes:[key(0,rest.quaternion),key(1,bone.quaternion.toArray())]});
    const made=clips({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map([[body,state]]),importedClips:[]});
    assert.ok(made[0].tracks.some(t=>t.name.startsWith(cloth.uuid+'.morphTargetInfluences')),id+' has no exported bend');
    bone.rotation[axis]-=angle;root.remove(cloth);
  }
});

test('shirt and trousers fit the sculpted human base, at rest and bent',async()=>{
  const {readFileSync}=await import('node:fs'),{loadHuman}=await import('../app/src/main/assets/js/human.mjs');
  await loadHuman(new Uint8Array(readFileSync(new URL('../app/src/main/assets/human/base.bin',import.meta.url))));
  for(const [bodyType,figure] of [['average',-1],['heavy',1],['child',0]]){
    const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({base:'human',bodyType,build:{figure}}))),{correctives:true}),body=root.getObjectByName('Body');
    const rig={bones:body.userData.scultaOriginalRig},bones=new Map(body.skeleton.bones.map(b=>[b.userData.scultaBoneId,b]));
    for(const [id,type,axis,angle] of [['elbow.L','shirt','y',-1.5],['knee.L','trousers','x',1.5]]){
      const cloth=garment(body,spec({type}));root.add(cloth);root.updateMatrixWorld(true);
      assert.ok(poke(cloth,body)<.01,`${bodyType} ${type} at rest`);
      bones.get(id).rotation[axis]+=angle;driveVolume(body,{rig,bones,tracks:new Map()});root.updateMatrixWorld(true);body.skeleton.update();
      const bad=poke(cloth,body,true);assert.ok(bad<.04,`${bodyType} ${type} bent ${bad}`);
      bones.get(id).rotation[axis]-=angle;root.remove(cloth);
    }
  }
});

test('sleeves and legs survive the bone names the editor gives a loaded rig',()=>{
  const [,root]=bodies[0],body=root.getObjectByName('Body'),bones=body.skeleton.bones,names=bones.map(b=>b.name);
  const count=()=>['shirt','trousers'].map(type=>garment(body,spec({type})).geometry.index.count),before=count();
  bones.forEach(b=>{b.name=T.PropertyBinding.sanitizeNodeName(b.name);});
  assert.ok(bones.some(b=>b.name==='shoulderL'));
  const after=count();
  bones.forEach((b,i)=>{b.name=names[i];});
  assert.deepEqual(after,before);
});

test('damage tears away cloth step by step and stays a clean solid',()=>{
  for(const [name,root] of bodies) for(const type of ['shirt','trousers']){
    const body=root.getObjectByName('Body'),areas=[0,35,70,100].map(damage=>{const m=garment(body,spec({type,damage,seed:4}));solid(m,`${name} ${type} ${damage}`);return area(m);});
    for(let i=1;i<4;i++) assert.ok(areas[i]<areas[i-1]*.99,`${name} ${type} ${areas.map(a=>a.toFixed(2))}`);
    assert.ok(areas[3]>areas[0]*.15&&areas[3]<areas[0]*.8,`${name} ${type} ${areas.map(a=>a.toFixed(2))}`);
  }
});

test('repeatable per seed, works after a UV unwrap and rejects bad input',()=>{
  const body=bodies[6][1].getObjectByName('Body'),a=garment(body,spec({damage:60,seed:2})),b=garment(body,spec({damage:60,seed:2})),c=garment(body,spec({damage:60,seed:3}));
  assert.deepEqual(a.geometry.attributes.position.array,b.geometry.attributes.position.array);
  assert.notEqual(a.geometry.index.count,c.geometry.index.count);
  const before=body.geometry;
  body.geometry=withUV(before,atlas([body]).uvs[0]);
  solid(garment(body,spec({damage:60})),'unwrapped');
  body.geometry=before;
  for(const bad of [{type:'hat'},{damage:101},{damage:.5},{seed:0},{color:'red'}]) assert.throws(()=>garment(body,spec(bad)));
  assert.throws(()=>garment(new T.Mesh(new T.BoxGeometry()),spec({})),/rigged/);
  assert.throws(()=>garment(bodies[6][1].getObjectByName('Bone'),spec({})),/body/);
});
