import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {baseMesh} from '../app/src/main/assets/js/bases.mjs';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {outfit,fit,advance,detach,reset,defaults,resolveCollision,SOLVER,followsRig,skinOutfits} from '../app/src/main/assets/js/wardrobe.mjs';
import {Ray,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';
test('ellipsoid collision projects out and leaves exterior alone',()=>{
 const center=new Vector3(),radius=new Vector3(1,2,1);
 const p=new Vector3(0,1,0);
 resolveCollision(p,center,radius);
 assert.equal(p.y,2);
 p.y=4;
 resolveCollision(p,center,radius);
 assert.equal(p.y,4);
});
for(const kind of ['human','stylized','creature']) test(kind+' fitting survives repeated playback',()=>{
 const mesh=baseMesh({kind,width:125,legs:75,head:125});
 const state=fit(mesh,{...defaults,hair:kind==='stylized'?'curves':'cards',wind:80});
 assert.equal(outfit(mesh),state);
 assert.equal(state.parts.length,2);
 const arrays=state.parts.map(p=>p.mesh.geometry.attributes.position.array);
 const original=arrays.map(a=>a.slice());
 for(let i=0;i<240;i++){
   mesh.position.x=.2*Math.sin(i*.14);
   advance(mesh,state,1/60,true);
 }
 state.parts.forEach((part,i)=>{
   assert.equal(arrays[i],part.mesh.geometry.attributes.position.array);
   assert.ok(arrays[i].every(x=>Number.isFinite(x)&&Math.abs(x)<8));
   assert.notDeepEqual(arrays[i],original[i]);
   assert.ok(part.pins.every(j=>part.points[j].distanceTo(part.rest[j])<1e-6));
   assert.ok(part.mesh.geometry.index.count>0);
 });
 reset(mesh,state);
 assert.deepEqual(arrays,original);
 assert.throws(()=>fit(mesh,{...defaults,length:Infinity}));
 assert.equal(outfit(mesh),state);
 detach(mesh);
 assert.equal(outfit(mesh),undefined);
});

test('film simulation restores the exact live drape',async()=>{
 const {saveDrape}=await import('../app/src/main/assets/js/wardrobe.mjs');
 const mesh=baseMesh({kind:'human'}),state=fit(mesh,defaults);
 advance(mesh,state,.05,true);
 const position=state.parts[1].mesh.geometry.attributes.position.array;
 const before=position.slice(),time=state.time;
 const restore=saveDrape(mesh,state);
 advance(mesh,state,.05,true);
 assert.notDeepEqual(position,before);
 restore();
 assert.equal(state.time,time);
 assert.deepEqual(position,before);
});

test('cape collides with its current skinned body, including a bone outside its attachment frame',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const geometry=new T.BoxGeometry(2,3,1);
 const n=geometry.attributes.position.count;
 // The entire actual body follows an independently movable bone; the cape follows the chest.
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
 geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
 const mesh=new T.SkinnedMesh(geometry);
 const chest=new T.Bone(),body=new T.Bone();
 chest.name='chest';mesh.add(chest,body);
 mesh.updateMatrixWorld(true);
 mesh.bind(new T.Skeleton([chest,body]));
 const state=fit(mesh,{...defaults,hair:'none',wind:0});
 const cape=state.parts[0],i=8+17*2;
 advance(mesh,state,1/60,true);
 assert.equal(state.collisionMode,'skinned');
 assert.ok(cape.points[i].z<-.5,'cape must clear the actual back, not just the torso proxy');
 body.position.z=-.2;
 advance(mesh,state,1/60,true);
 assert.ok(cape.points[i].z<-.7,'contact must follow the deformed body on the next frame');
 assert.ok(cape.pins.every(j=>cape.points[j].equals(cape.rest[j])));
});

test('real animated characters use mesh collision without reallocating cape geometry',async()=>{
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs');
 const {AnimationMixer}=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {root,clips}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter({bodyType:'athletic'}))));
 const mesh=root.getObjectByName('Body'),state=fit(mesh,{...defaults,hair:'none'});
 const cape=state.parts[0],buffer=cape.mesh.geometry.attributes.position.array;
 const mixer=new AnimationMixer(root);
 mixer.clipAction(clips[0]).play();
 root.position.set(.2,-.3,.5);root.rotation.y=.6;
 for(let i=0;i<90;i++){
   mixer.update(1/60);
   advance(mesh,state,1/60,true);
   assert.equal(state.collisionMode,'skinned');
 }
 assert.equal(cape.mesh.geometry.attributes.position.array,buffer);
 assert.ok(buffer.every(Number.isFinite));
 assert.ok(cape.pins.every(j=>cape.points[j].equals(cape.rest[j])));
});

test('unsupported skins keep the bounded proxy preview',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const g=new T.BoxGeometry(2,3,1);
 const n=g.attributes.position.count;
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
 g.setIndex(Array.from({length:12001*3},(_,i)=>i%3));
 const mesh=new T.SkinnedMesh(g),bone=new T.Bone();
 mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const state=fit(mesh,{...defaults,hair:'none'});
 assert.equal(state.bodyCollider,null);
 advance(mesh,state,1/60,true);
 assert.equal(state.collisionMode,'proxy');
 assert.ok(state.parts[0].points.every(v=>Number.isFinite(v.lengthSq())));
});

test('wardrobe wind advances every fixed step regardless of display frame grouping',()=>{
 function simulate(hz){
   const mesh=baseMesh({kind:'human'});
   const state=fit(mesh,{...defaults,hair:'none',wind:100});
   for(let i=0;i<hz*2;i++) advance(mesh,state,1/hz,true);
   assert.ok(Math.abs(state.time-2)<1e-9);
   return state.parts[0].mesh.geometry.attributes.position.array;
 }
 const frames60=simulate(60),frames30=simulate(30);
 const maxDelta=frames30.reduce((max,v,i)=>Math.max(max,Math.abs(v-frames60[i])),0);
 assert.ok(maxDelta<1e-7,`identical elapsed time produced a ${maxDelta} geometry difference`);
});

test('project encoding leaves live wardrobe substeps and attachment history intact',async()=>{
 const {ScultaViewport}=await import('../app/src/main/assets/js/viewport.mjs');
 const mesh=baseMesh({kind:'human'}),state=fit(mesh,{...defaults,hair:'none'});
 const cape=state.parts[0],last=cape.last.clone();
 // Start a fast render frame that hasn't accumulated a complete physics tick.
 mesh.position.x=.2;
 advance(mesh,state,1/120,true);
 assert.equal(state.accumulator,1/120);
 const original=cape.mesh.geometry.attributes.position.array.slice();
 const view=Object.assign(Object.create(ScultaViewport.prototype),{
   modelRoot:mesh,projectOutfits:new WeakMap(),importedClips:[],
   projectExporter:{parse(root,done){
     assert.equal(outfit(root),undefined,'project should store settings, not live cloth geometry');
     assert.deepEqual(view.projectOutfits.get(root).settings,state.settings);
     done(new ArrayBuffer(1));
   }}
 });
 await view.encodeGlb({project:true});
 assert.equal(outfit(mesh),state);
 assert.equal(state.accumulator,1/120);
 assert.ok(cape.last.equals(last));
 assert.deepEqual(cape.mesh.geometry.attributes.position.array,original);
});

test('a temporarily collapsed skinned surface uses the proxy and recovers',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const geometry=new T.BoxGeometry(2,3,1),n=geometry.attributes.position.count;
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
 geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
 const mesh=new T.SkinnedMesh(geometry),bone=new T.Bone();
 mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const state=fit(mesh,{...defaults,hair:'none'});
 bone.scale.set(0,0,0);
 advance(mesh,state,1/60,true);
 assert.equal(state.collisionMode,'proxy');
 assert.ok(state.parts[0].points.every(p=>Number.isFinite(p.lengthSq())));
 bone.scale.set(1,1,1);
 advance(mesh,state,1/60,true);
 assert.equal(state.collisionMode,'skinned');
});

test('wardrobe collider follows topology edits to an existing index buffer',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {makeWardrobeCollider}=await import('../app/src/main/assets/js/wardrobe-collider.mjs');
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([0,0,0, 1,0,0, 0,1,0, 4,0,0, 5,0,0, 4,1,0],3));
 g.setIndex([0,1,2]);
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(24),4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(6).fill([1,0,0,0]).flat(),4));
 const mesh=new T.SkinnedMesh(g),bone=new T.Bone();
 mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const surface=makeWardrobeCollider(mesh);
 assert.ok(surface.refresh());
 assert.ok(surface.project(new T.Vector3(.2,.2,-.05),.01,.1));
 for(let i=0;i<3;i++) g.index.setX(i,3+i);
 g.index.needsUpdate=true;
 assert.ok(surface.refresh());
 assert.equal(surface.project(new T.Vector3(.2,.2,-.05),.01,.1),false);
 assert.ok(surface.project(new T.Vector3(4.2,.2,-.05),.01,.1));
 const edited=g.index;
 g.setIndex([0,1,99]);
 assert.equal(surface.refresh(),false);
 g.setIndex(edited);
 assert.ok(surface.refresh());
 assert.ok(surface.project(new T.Vector3(4.2,.2,-.05),.01,.1));
});

test('named fabric presets affect the live cape and legacy saves retain their original behavior',()=>{
 const mesh=baseMesh({kind:'human'}),legacy=fit(mesh,{...defaults,hair:'none'});
 assert.equal(legacy.settings.fabric,'legacy');
 const run=fabric=>{
   const state=fit(mesh,{...defaults,hair:'none',fabric});
   for(let i=0;i<60;i++) advance(mesh,state,1/60,true);
   return state.parts[0].mesh.geometry.attributes.position.array.slice();
 };
 assert.notDeepEqual(run('silk'),run('leather'));
 assert.throws(()=>fit(mesh,{...defaults,fabric:'unknown'}),/fabric/i);
});

test('cape self-contact separates folded particles without moving pinned roots',async()=>{
 const {makeClothSelfContact}=await import('../app/src/main/assets/js/clothing.mjs');
 const p=new Float32Array([0,0,0, 0,0,0, .5,0,0]);
 const separate=makeClothSelfContact([],3,[0]);
 assert.equal(separate(p,.02),1);
 assert.ok(p[4]>=.0199);
 assert.deepEqual([...p.slice(0,3)],[0,0,0]);
});

test('cloth that crosses a thin limb in one step stays on its entry side',async()=>{
 const T=await import('../app/src/main/assets/vendor/three/build/three.module.js');
 const {makeWardrobeCollider}=await import('../app/src/main/assets/js/wardrobe-collider.mjs');
 const geometry=new T.BoxGeometry(.2,.5,.025),n=geometry.attributes.position.count;
 geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
 geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
 const mesh=new T.SkinnedMesh(geometry),bone=new T.Bone();
 mesh.add(bone);mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton([bone]));
 const collider=makeWardrobeCollider(mesh);
 assert.ok(collider.refresh());
 const p=new T.Vector3(.02,0,.03);
 assert.ok(collider.project(p,.005,.2,new T.Vector3(.02,0,-.03)));
 assert.ok(p.z<-.017);
 const missed=new T.Vector3(.14,0,.03);
 assert.equal(collider.project(missed,.005,.2,new T.Vector3(.14,0,-.03)),false);
});

// A generated person hides the skin below the clothes, which used to leave the cape with a few scraps of skin to land on.
test('a cape hangs and moves on a dressed person without tearing, sinking in or catching',async()=>{
 const {readWear}=await import('./human-base.mjs'),{loadWear,wearNeeds}=await import('../app/src/main/assets/js/human.mjs');
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs'),{clipPose,surfaceOf}=await import('../app/src/main/assets/js/springs.mjs');
 for(const [bodyType,wear] of [['average',['tee','jeans']],['heavy',['jacket','jeans']]]){
  const spec={name:'P',base:'human',bodyType,detail:'light',surface:512,rig:'light',heightMeters:1.75,hair:{seed:1,id:'hair-crop'},wear:wear.map(id=>({id}))};await loadWear(wearNeeds(spec),async id=>readWear(id));
  const {root,clips:[walk]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(spec)),{preset:'walk'})),body=root.getObjectByName('Body'),move=clipPose(root,walk);
  assert.ok(body.userData.scultaCovered.length>0);root.updateMatrixWorld(true);
  const state=fit(body,{...defaults,hair:'none',fabric:'cotton',wind:25}),[p]=state.parts,surface=surfaceOf([body,...root.children.filter(m=>m.userData.scultaWear&&m.userData.scultaWear.kind!=='hair')]),v=new Vector3();
  const stretch=()=>p.links.filter(l=>l.weight===1).map(l=>p.points[l.i].distanceTo(p.points[l.j])/l.length-1).sort((a,b)=>a-b),under=()=>{root.updateMatrixWorld(true);const gap=surface.at();return p.points.filter(q=>gap(...v.copy(q).applyMatrix4(p.mesh.matrixWorld).toArray())<-.004).length/p.points.length;};
  assert.ok(under()<.02,`starts ${(100*under()).toFixed(1)}% inside`);
  for(let i=0;i<120;i++) advance(body,state,1/60,true);
  let s=stretch();assert.ok(s.at(-1)<.12,`hangs stretched by ${(100*s.at(-1)).toFixed(0)}%`);
  reset(body,state);let high=0,most=0,deep=0;
  for(let i=0;i<260;i++){move((i/60)%walk.duration);root.updateMatrixWorld(true);advance(body,state,1/60,true);if(i<60) continue;s=stretch();high=Math.max(high,s[Math.floor(.95*s.length)]);most=Math.max(most,s.at(-1));if(i%9===0) deep=Math.max(deep,under());}
  assert.equal(state.collisionMode,'skinned');assert.ok(high<.1&&most<.6&&deep<.03,`${bodyType}: 95% under ${(100*high).toFixed(1)}%, most ${(100*most).toFixed(0)}%, ${(100*deep).toFixed(1)}% inside`);
 }
});

test('a fabric keeps its length whatever the frame rate, which the old solver could not',async()=>{
 const mesh=baseMesh({kind:'human'}),hem=solver=>{const state=fit(mesh,{...defaults,hair:'none',fabric:'cotton',wind:0});state.solver=solver;const [p]=state.parts;for(let i=0;i<3*solver.rate;i++) advance(mesh,state,1/solver.rate,true);return Math.min(...p.points.map(v=>v.y));};
 const spread=l=>Math.max(...l)-Math.min(...l);
 const now=spread([30,60,120].map(rate=>hem({kind:'xpbd',rate,substeps:240/rate,passes:1}))),before=spread([30,60,120].map(rate=>hem({kind:'pbd',rate,substeps:1,passes:4})));
 assert.ok(now<.1*before,`hem moves by ${now} m, before ${before} m`);
 assert.equal(SOLVER.kind,'xpbd');
});

// The cape's points are some 6 cm apart, so a hand could swing through between them.
test('the swinging arms and legs of a walk stay in front of a silk cape',async()=>{
 const {readWear}=await import('./human-base.mjs'),{loadWear,wearNeeds}=await import('../app/src/main/assets/js/human.mjs');
 const {createCharacter,rigCharacter,animateCharacter}=await import('../app/src/main/assets/js/character-workflow.mjs');
 const {buildCharacterExport}=await import('../app/src/main/assets/js/character-workflow-export.mjs'),{clipPose}=await import('../app/src/main/assets/js/springs.mjs'),{PEOPLE}=await import('../app/src/main/assets/js/people.mjs');
 for(const who of ['Investigator','Night nurse']){
  await loadWear(wearNeeds(PEOPLE[who]),async id=>readWear(id));
  const {root,clips:[walk]}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(PEOPLE[who])),{preset:'walk'})),body=root.getObjectByName('Body'),move=clipPose(root,walk);
  const show=t=>{move(t%walk.duration);root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());};
  show(0);const state=fit(body,{...defaults,hair:'none',fabric:'silk'}),[p]=state.parts,index=p.mesh.geometry.index,position=p.mesh.geometry.attributes.position;
  for(let k=0;k<120;k++){show(k/60);advance(body,state,1/60,true);}
  const parts=root.children.filter(m=>m===body||m.userData.scultaWear&&m.userData.scultaWear.kind!=='hair'),ray=new Ray(new Vector3(),new Vector3(0,0,1)),hit=new Vector3();
  let worst=0,deepest=0;
  for(let k=120;k<250;k++){
   show(k/60);advance(body,state,1/60,true);if(k%4) continue;root.updateMatrixWorld(true);
   const faces=[];for(let f=0;f<index.count;f+=3) faces.push([0,1,2].map(q=>new Vector3().fromBufferAttribute(position,index.getX(f+q)).applyMatrix4(p.mesh.matrixWorld)));
   let through=0;
   // A point is through the cape when the cape is in front of it: a ray to the front hits it.
   for(const m of parts) for(let i=0;i<m.geometry.attributes.position.count;i+=2){
    m.applyBoneTransform(i,ray.origin.fromBufferAttribute(m.geometry.attributes.position,i));ray.origin.applyMatrix4(m.matrixWorld);
    for(const [a,b,c] of faces){
     const o=ray.origin;if(o.x<Math.min(a.x,b.x,c.x)||o.x>Math.max(a.x,b.x,c.x)||o.y<Math.min(a.y,b.y,c.y)||o.y>Math.max(a.y,b.y,c.y)) continue;
     if(ray.intersectTriangle(a,b,c,false,hit)&&hit.z-o.z>.004){through++;deepest=Math.max(deepest,hit.z-o.z);break;}
    }
   }
   worst=Math.max(worst,through);
  }
  console.log(`# ${who} walking, most points through a silk cape ${worst}, deepest ${(1000*deepest).toFixed(0)} mm`);
  assert.ok(worst<4&&deepest<.008,`${who}: ${worst} points, ${(1000*deepest).toFixed(0)} mm`);
 }
});

test('Outfit parts follow and export with rigs that name the head and chest their own way',()=>{
 for(const [head,chest,hips] of [['Head','Chest','Hips'],['Head','UpperTorso','LowerTorso'],['mixamorigHead','mixamorigSpine2','mixamorigHips']]){
  const source=baseMesh({kind:'human'}),n=source.geometry.attributes.position.count,geometry=source.geometry.clone();
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Array(n).fill([1,0,0,0]).flat(),4));
  const mesh=new T.SkinnedMesh(geometry,source.material),bones=[[hips,1.75],[chest,2.9],[head,3.4]].map(([name,y])=>{const b=new T.Bone();b.name=name;b.position.y=y;return b;});
  mesh.userData.scultaBase=source.userData.scultaBase;bones.forEach(b=>mesh.add(b));mesh.updateMatrixWorld(true);mesh.bind(new T.Skeleton(bones));
  const root=new T.Group();root.add(mesh);
  const state=fit(mesh,{...defaults,fabric:'cotton'});
  assert.ok(state.parts.every(p=>followsRig(p.mesh)),head);
  const restore=skinOutfits(root);
  for(const [name,low,high] of [['Hair cards',chest,head],['Cape',hips,chest]]){
   const part=mesh.getObjectByName(name),{skinIndex:j,skinWeight:w}=part.geometry.attributes;
   assert.ok(part.isSkinnedMesh,name);
   const used=new Set();for(let i=0;i<j.count;i++) for(let k=0;k<4;k++) if(w.getComponent(i,k)>0) used.add(bones[j.getComponent(i,k)].name);
   assert.deepEqual([...used].sort(),[low,high].sort(),name);
  }
  restore();
 }
});
