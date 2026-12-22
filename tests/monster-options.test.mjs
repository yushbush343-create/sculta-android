import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {monster,monsterKinds,monsterOptions,monsterPresets} from '../app/src/main/assets/js/monster.mjs';
import {atlas,withUV,bakeColors,bakeDetail} from '../app/src/main/assets/js/atlas.mjs';
import {overlaps} from '../app/src/main/assets/js/uv.mjs';
import {preflight} from '../app/src/main/assets/js/preflight.mjs';

const cache=new Map();
async function make(kind,extra={}){
  const spec={kind,size:100,bulk:100,detail:'game',...extra},key=JSON.stringify(spec);
  if(!cache.has(key)) cache.set(key,await monster(spec));
  return cache.get(key);
}
const skins=root=>root.children.filter(m=>m.isSkinnedMesh);
const at=(a,i)=>new T.Vector3().fromBufferAttribute(a,i);
const points=m=>Array.from({length:m.geometry.attributes.position.count},(_,i)=>at(m.geometry.attributes.position,i));
const box=m=>new T.Box3().setFromPoints(points(m));
const bone=(root,name)=>root.getObjectByName('Body').skeleton.bones.find(b=>b.name===name);
const place=(root,name)=>bone(root,name).getWorldPosition(new T.Vector3());
const tris=root=>skins(root).reduce((s,m)=>s+m.geometry.index.count/3,0);
// Closed, consistently wound and manifold; returns the number of pieces.
function closed(mesh,label=mesh.name){
  const g=mesh.geometry,ix=g.index.array,edges=new Set(),up=points(mesh).map((_,i)=>i),find=i=>{while(up[i]!==i)i=up[i]=up[up[i]];return i;};
  for(let i=0;i<ix.length;i+=3) for(let k=0;k<3;k++){
    const a=ix[i+k],b=ix[i+(k+1)%3],key=a+'>'+b;
    assert.ok(!edges.has(key),label+' repeated edge');edges.add(key);up[find(a)]=find(b);
  }
  for(const e of edges) assert.ok(edges.has(e.split('>').reverse().join('>')),label+' open edge');
  return new Set(ix.map?[...ix].map(find):[]).size;
}
function weights(mesh){
  const w=mesh.geometry.attributes.skinWeight,j=mesh.geometry.attributes.skinIndex;
  for(let i=0;i<w.count;i++){
    const row=[0,1,2,3].map(k=>w.getComponent(i,k));
    assert.ok(Math.abs(row.reduce((a,b)=>a+b)-1)<1e-5,mesh.name);
    row.forEach((v,k)=>v>0&&assert.notEqual(j.getComponent(i,k),0,mesh.name+' weights Root'));
  }
}
function clean(root,allowed=/^$/){
  const r=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
  assert.deepEqual(r.errors,[]);
  assert.deepEqual(r.warnings.filter(w=>/open boundary|non-manifold|Root|normals|joint/.test(w)&&!allowed.test(w)),[]);
}

test('phase 6: eight legs, tentacles and wings are rigged and closed',async()=>{
  const spider=(await make('Spider')).root;
  for(const n of ['Foot','Hand','MidHand','LowHand']) for(const s of ['Left','Right']) assert.ok(place(spider,s+n).y<.2,s+n);
  assert.equal(closed(spider.getObjectByName('Body')),1);clean(spider);
  for(const kind of ['Demon','Crawler']){
    const {root}=await make(kind,{tentacles:5,wings:'bat'}),wings=root.getObjectByName('Wings');
    assert.equal(closed(root.getObjectByName('Body')),1);closed(wings);weights(wings);clean(root);
    for(let i=1;i<=5;i++) assert.ok(bone(root,'Tentacle'+i+'C'));
    const size=box(wings).getSize(new T.Vector3());
    assert.ok(size.x>2,kind+' span '+size.x);
    // Folding the left wing must leave the right one alone.
    const before=points(wings);bone(root,'LeftWing').rotation.y=.6;root.updateMatrixWorld(true);wings.skeleton.update();
    const moved=before.map((p,i)=>wings.applyBoneTransform(i,p.clone()).distanceTo(p));
    bone(root,'LeftWing').rotation.y=0;root.updateMatrixWorld(true);
    assert.ok(Math.max(...moved)>.3);
    assert.ok(moved.every((d,i)=>before[i].x>0||d<1e-6));
  }
});

test('phase 7: asymmetry is seeded, visible, rooted and still a clean surface',async()=>{
  for(const kind of Object.keys(monsterKinds)){
    const a=(await make(kind,{asymmetry:100,seed:7})).root,b=(await make(kind,{asymmetry:100,seed:8})).root;
    const skew=root=>Math.max(...['UpperArm','Forearm','Hand'].map(n=>{const l=place(root,'Left'+n),r=place(root,'Right'+n);return Math.hypot(l.x+r.x,l.y-r.y,l.z-r.z);}));
    assert.ok(skew(a)>.05,kind+' '+skew(a));
    assert.ok(place(a,'LeftHand').distanceTo(place(b,'LeftHand'))>.01);
    assert.equal(skew((await make(kind)).root)<1e-6,true);
    assert.equal(closed(a.getObjectByName('Body')),1);weights(a.getObjectByName('Body'));clean(a);
    assert.ok(Math.abs(box(a.getObjectByName('Body')).min.y-box((await make(kind)).root.getObjectByName('Body')).min.y)<.05,kind+' leaves the ground');
  }
});

test('phase 8: horns, tails, claws and extra arms are selectable',async()=>{
  const plain=(await make('Demon',{horns:'none',tail:'none',pairs:0})).root,base=(await make('Demon')).root;
  assert.ok(!bone(plain,'Tail1')&&!bone(plain,'LeftMidHand')&&bone(base,'Tail1')&&bone(base,'LeftLowHand'));
  const height=async horns=>box((await make('Demon',{horns})).root.getObjectByName('Bone')).max.y;
  const heights=await Promise.all(['none','curved','straight','crown'].map(height));
  assert.ok(heights[2]>heights[0]+.1&&new Set(heights.map(h=>h.toFixed(3))).size>=3,heights.join());
  for(const kind of Object.keys(monsterKinds)) for(const tail of ['whip','club']){
    const {root}=await make(kind,{tail});
    assert.ok(place(root,'Tail3').z<place(root,'Hips').z-.4);assert.equal(closed(root.getObjectByName('Body')),1);
  }
  const two=(await make('Faceless',{pairs:2,horns:'crown'})).root;
  assert.ok(bone(two,'RightMidHand')&&bone(two,'RightLowHand'));assert.equal(closed(two.getObjectByName('Body')),1);
  const reach=async claws=>box((await make('Hound',{claws})).root.getObjectByName('Bone')).max.z;
  assert.ok(await reach(250)>=await reach(100));
  await assert.rejects(monster({kind:'Crawler',size:100,bulk:100,detail:'game',pairs:1}),/upright/);
});

test('phase 9: eye count, pupils and tongue',async()=>{
  for(const [eyes,balls] of [[0,0],[2,2],[4,4],[6,6]]){
    const {root,pieces}=await make('Hound',{eyes});
    assert.equal(pieces.Eyes.length,balls);assert.equal(!!root.getObjectByName('Eyes'),balls>0);
    assert.equal(closed(root.getObjectByName('Body')),1);
  }
  const count=async pupils=>(await make('Demon',{pupils})).root.getObjectByName('Bone').geometry.attributes.position.count;
  assert.ok(await count('slit')>await count('none')&&await count('round')>await count('none'));
  const {root}=await make('Demon'),tongue=root.getObjectByName('Mouth');
  assert.ok(tongue);closed(tongue);
  const j=tongue.geometry.attributes.skinIndex,jaw=tongue.skeleton.bones.findIndex(b=>b.name==='Jaw');
  assert.ok(Array.from({length:j.count},(_,i)=>j.getX(i)).every(v=>v===jaw),'tongue follows the jaw');
});

test('phase 10: proportions change the asked part and keep the feet down',async()=>{
  for(const kind of Object.keys(monsterKinds)){
    const base=(await make(kind)).root,b0=box(base.getObjectByName('Body'));
    for(const extra of [{legs:70},{legs:140},{arms:70},{arms:140},{head:70},{head:150}]){
      if(extra.legs&&monsterKinds[kind].robe){await assert.rejects(make(kind,extra),/no legs/);continue;}
      const {root}=await make(kind,extra),body=root.getObjectByName('Body');
      assert.equal(closed(body),1,kind+JSON.stringify(extra));
      assert.ok(Math.abs(box(body).min.y-b0.min.y)<.03,kind+JSON.stringify(extra)+' ground '+box(body).min.y);
      if(extra.legs&&monsterKinds[kind].leg) assert.equal(place(root,'Hips').y>place(base,'Hips').y,extra.legs>100);
      if(extra.arms&&monsterKinds[kind].upright){
        const length=r=>place(r,'LeftUpperArm').distanceTo(place(r,'LeftForearm'));
        assert.ok(Math.abs(length(root)/length(base)-extra.arms/100)<1e-3);
      }
    }
  }
});

test('phase 11: baked detail makes a unit normal map and tints the color',async()=>{
  const body=(await make('Crawler')).root.getObjectByName('Body'),uv=atlas([body]).uvs[0],size=512;
  for(const style of ['wrinkles','scars','scales']){
    const color=bakeColors([{mesh:body,uv}],size),plain=color.slice();
    const normal=bakeDetail([{mesh:body,uv}],size,{style,strength:100,seed:3},color);
    let tilt=0,count=0,changed=0;
    for(let i=0;i<normal.length;i+=4){
      const n=[0,1,2].map(k=>normal[i+k]/127.5-1),l=Math.hypot(...n);
      assert.ok(Math.abs(l-1)<.02&&n[2]>0,style);
      tilt+=1-n[2];count++;if(color[i]!==plain[i])changed++;
    }
    assert.ok(tilt/count>.004,style+' is flat '+tilt/count);
    // Scars are a few lines on clear skin; the other styles cover it.
    assert.ok(changed/count>(style==='scars'?.008:.05),style+' leaves color alone '+changed/count);
  }
  const flat=bakeDetail([{mesh:body,uv}],size,{style:'wrinkles',strength:0,seed:3});
  assert.ok(flat.every((v,i)=>[128,128,255,255][i%4]===v||Math.abs(v-[128,128,255,255][i%4])<=1));
  assert.throws(()=>bakeDetail([{mesh:body,uv}],size,{style:'fur',strength:50,seed:1}));
  // Skin that already has relief keeps it: slopes add up.
  const pack=(a,e)=>{const l=Math.hypot(a,e,1);return [127.5+127.5*a/l,127.5+127.5*e/l,127.5+127.5/l,255];};
  const relief=new Uint8ClampedArray(size*size*4);
  for(let i=0;i<relief.length;i+=4) relief.set(pack(.3*Math.sin(i),.2),i);
  const slopes=(m,i)=>{const n=[0,1,2].map(k=>m[i+k]/127.5-1);return [n[0]/n[2],n[1]/n[2]];};
  const kept=bakeDetail([{mesh:body,uv}],size,{style:'wrinkles',strength:0,seed:3},undefined,relief);
  // Texels whose center lies in a triangle; the margin around islands repeats their edge.
  const inside=[];
  for(let t=0;t<uv.length;t+=6){
    const [x,y,u,w,p,q]=Array.from(uv.subarray(t,t+6),c=>c*size),X=Math.floor((x+u+p)/3)+.5,Y=Math.floor((y+w+q)/3)+.5,area=(u-x)*(q-y)-(w-y)*(p-x);
    const b=((X-x)*(q-y)-(Y-y)*(p-x))/area,c=((u-x)*(Y-y)-(w-y)*(X-x))/area;
    if(b>.05&&c>.05&&b+c<.95) inside.push(4*((Y-.5)*size+X-.5));
  }
  assert.ok(inside.length>5000);
  assert.ok(inside.every(i=>[0,1,2].every(k=>Math.abs(kept[i+k]-relief[i+k])<=1)),'zero strength leaves the relief alone');
  const alone=bakeDetail([{mesh:body,uv}],size,{style:'wrinkles',strength:60,seed:3}),both=bakeDetail([{mesh:body,uv}],size,{style:'wrinkles',strength:60,seed:3},undefined,relief);
  for(const i of inside) if(Math.hypot(...slopes(alone,i))<1.5) for(const k of [0,1])
    assert.ok(Math.abs(slopes(both,i)[k]-slopes(alone,i)[k]-slopes(relief,i)[k])<.06,'slopes add up at '+i);
});

test('phase 13: hair cards stay in budget and start at the skin',async()=>{
  for(const [kind,hair] of [['Demon','long'],['Hound','mane'],['Faceless','long']]){
    const {root}=await make(kind,{hair}),mesh=root.getObjectByName('Hair');
    assert.ok(mesh.geometry.index.count/3<=1200);weights(mesh);clean(root,/^Hair/);
    assert.equal(mesh.material.side,T.DoubleSide);
  }
});

test('phase 14: presets are valid, distinct and the mobile build is small',async()=>{
  const names=Object.keys(monsterPresets);
  assert.ok(names.length>=8);
  assert.equal(new Set(names.map(n=>JSON.stringify(monsterPresets[n]))).size,names.length);
  for(const name of names){
    const {root}=await monster({size:100,bulk:100,...monsterPresets[name],detail:'mobile'});
    assert.equal(closed(root.getObjectByName('Body')),1,name);clean(root,/^Hair/);
    assert.ok(root.getObjectByName('Body').geometry.index.count/3<=3500);
    assert.ok(tris(root)<=12000,name+' '+tris(root));
    for(const m of skins(root)) assert.ok(m.geometry.index.count/3<=20000);
  }
});

test('phase 15: every preset becomes a complete textured asset',async()=>{
  for(const [name,preset] of Object.entries(monsterPresets)){
    const {root}=await monster({size:100,bulk:100,detail:'game',...preset}),meshes=skins(root),{uvs}=atlas(meshes);
    assert.equal(overlaps(uvs.flatMap(u=>[...u])),0,name);
    bakeColors(meshes.map((mesh,i)=>({mesh,uv:uvs[i]})),256);
    meshes.forEach((m,i)=>{m.geometry=withUV(m.geometry,uvs[i]);});
    const r=preflight({modelRoot:root,animationTracks:new Map(),riggedMeshes:new Map()},'roblox');
    assert.deepEqual(r.errors,[],name);
    assert.deepEqual(r.warnings.filter(w=>/UV|non-manifold|Root|normals|joint/.test(w)),[],name);
    assert.ok(meshes[0].skeleton.bones.length<=64,name+' bones');
  }
});

test('options are recorded only when set, repeatable and validated',async()=>{
  const spec={kind:'Demon',size:100,bulk:100,detail:'game',wings:'bat',asymmetry:40,seed:9};
  const a=(await monster(spec)).root,b=(await monster(spec)).root;
  assert.deepEqual(a.userData.scultaMonster,spec);
  for(const m of skins(a)) assert.deepEqual(m.geometry.attributes.position.array,b.getObjectByName(m.name).geometry.attributes.position.array);
  for(const [key,o] of Object.entries(monsterOptions)){
    const bad=o.values?'nope':o.max+1;
    await assert.rejects(monster({...spec,[key]:bad}),new RegExp(key));
  }
  await assert.rejects(monster({...spec,extra:1}),/extra/);
  await assert.rejects(monster({...spec,skin:'red'}),/#rrggbb/);
});
