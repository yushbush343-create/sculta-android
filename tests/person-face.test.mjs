import {readWear} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../app/src/main/assets/vendor/three/build/three.module.js';
import {humanExpressions,loadWear,PERFORMANCE,wearNeeds} from '../app/src/main/assets/js/human.mjs';
import {animateCharacter,createCharacter,rigCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {fitOriginalFaceDetails} from '../app/src/main/assets/js/original-face-motion.mjs';
import {fittedSlots,labels} from '../app/src/main/assets/js/performance-face.mjs';
import {faces,validate} from '../app/src/main/assets/js/morph.mjs';
import {WIDE,GAZE,faceToBones,gazeTurn,gazeLids,wideMixes} from '../app/src/main/assets/js/person-face.mjs';

const person=extra=>({name:'Person',base:'human',bodyType:'average',detail:'game',surface:512,rig:'full',heightMeters:1.75,hair:{seed:1,id:'hair-side'},...extra});
export async function fitted(extra){
  const spec=person(extra);await loadWear(wearNeeds(spec),readWear);
  const {root}=buildCharacterExport(animateCharacter(rigCharacter(createCharacter(spec)),{preset:'wave'})),body=root.getObjectByName('Body');
  body.userData.scultaRecipe={version:1,spec};
  const mixes=[...PERFORMANCE,...wideMixes],shapes=humanExpressions(spec,mixes),names=[...labels,...WIDE.map(([n])=>n)];
  body.geometry.morphTargetsRelative=true;body.geometry.morphAttributes.position=shapes.Body.map((a,i)=>Object.assign(new T.Float32BufferAttribute(a,3),{name:names[i]}));body.updateMorphTargets();
  fitOriginalFaceDetails(body,{},[],shapes,names);
  const performance={start:0,points:body.userData.scultaLandmarks,more:{start:labels.length,count:WIDE.length}};
  faces.set(body,{active:0,recipes:names.map(()=>['performance',1,.5,1,[0,0,0]]),clips:[{name:'Expression',step:false,keyframes:[]}],performance});
  root.updateMatrixWorld(true);
  return {root,body,spec,names,performance};
}
const at=(mesh,i)=>mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld);
const places=(root,names)=>{root.updateMatrixWorld(true);const out={};for(const n of names){const m=root.getObjectByName(n);m.skeleton.update();const used=[...new Set(m.geometry.index.array)];out[n]=used.map(i=>at(m,i));}return out;};

test('the wider set is stored next to the ten base shapes and survives validation',async()=>{
  const {body,names,performance}=await fitted({}),data=faces.get(body);
  assert.ok(WIDE.length>=20&&new Set(names).size===names.length);
  assert.deepEqual(fittedSlots(performance),names.map((_,i)=>i));assert.deepEqual(fittedSlots({start:3}),labels.map((_,i)=>i+3));
  assert.equal(validate(structuredClone(data),names.length).performance.more.count,WIDE.length);
  assert.throws(()=>validate({...structuredClone(data),performance:{...performance,more:{start:labels.length,count:WIDE.length+1}}},names.length));
  assert.throws(()=>validate({...structuredClone(data),performance:{...performance,more:{start:4,count:WIDE.length}}},names.length),undefined,'overlaps the base shapes');
});

test('a face on bones matches the shape keys, with four bones per vertex, and comes off again',async()=>{
  for(const extra of [{},{bodyType:'heavy',build:{figure:1},face:{jawWidth:.8,eyeSize:.6}},{bodyType:'child'},{surface:undefined}]){
    const {root,body,names}=await fitted(extra),label=JSON.stringify(extra),parts=['Body','Teeth','Lashes'],bones=body.skeleton.bones.length;
    const at0=Object.fromEntries(names.map(n=>[n,0])),keys=[[0,{}],[.5,{'Blink L':1,Grin:.8,'Inner brows up':.7}],[1,{AA:1,'Brows down':.6,'Cheeks puffed':.5}],[1.5,{Scream:1}]];
    const values=mix=>names.map(n=>({...at0,...mix})[n]),track=mesh=>new T.NumberKeyframeTrack(mesh.uuid+'.morphTargetInfluences',keys.map(([t])=>t),keys.flatMap(([,m])=>values(m)));
    const clip=new T.AnimationClip('Expression',1.5,parts.map(n=>track(root.getObjectByName(n)))),play=(c,t)=>{const m=new T.AnimationMixer(root);m.clipAction(c).play();m.setTime(t);};
    const want=new Map();for(const t of [0,.25,.5,.75,1,1.25,1.5-1e-6]){play(clip,t);want.set(t,places(root,parts));}
    parts.forEach(n=>root.getObjectByName(n).morphTargetInfluences.fill(0));
    const geometry=body.geometry,made=faceToBones(root,[clip]);
    assert.notEqual(body.geometry,geometry);assert.ok(body.skeleton.bones.length>bones+20&&body.skeleton.bones.length<bones+50,label+' '+(body.skeleton.bones.length-bones)+' face bones');
    for(const n of parts){
      const g=root.getObjectByName(n).geometry,w=g.attributes.skinWeight;assert.equal(Object.keys(g.morphAttributes).length,0);
      for(let i=0;i<w.count;i++) assert.ok(Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1)<1e-5);
    }
    assert.ok(made.clips[0].tracks.every(t=>!t.name.includes('morphTarget')));
    for(const [t,expected] of want){
      play(made.clips[0],t);const now=places(root,parts);
      for(const n of parts){
        const d=now[n].map((v,i)=>v.distanceTo(expected[n][i])),face=d.filter((_,i)=>expected[n][i].y>root.getObjectByName('head').getWorldPosition(new T.Vector3()).y-.03);
        const mean=face.reduce((a,b)=>a+b,0)/face.length;
        // Where five bones meet at a lip corner one has to go; between keys, bones travel an arc and shape keys a line.
        assert.ok(mean<.0004&&Math.max(...d)<.006&&d.filter(x=>x>.001).length<d.length*(t*2%1?.12:.04),`${label} ${n} at ${t}: mean ${(mean*1000).toFixed(2)} mm, most ${(Math.max(...d)*1000).toFixed(2)} mm`);
      }
    }
    made.restore();
    assert.equal(body.geometry,geometry);assert.equal(body.skeleton.bones.length,bones);assert.ok(!root.getObjectByName('Face_oris05'));let left=0;root.traverse(o=>{if(o.isBone) left++;});assert.equal(left,bones);
  }
});

test('gaze stops at its limits and the lids go with it',async()=>{
  const angle=q=>2*Math.acos(Math.min(1,Math.abs(q.w)))*180/Math.PI;
  assert.ok(angle(gazeTurn(0,0))<1e-6);
  for(const [x,y,most] of [[1,0,GAZE.side],[-1,0,GAZE.side],[0,1,GAZE.up],[0,-1,GAZE.down],[9,0,GAZE.side]]) assert.ok(Math.abs(angle(gazeTurn(x,y))-most)<1e-4,`${x} ${y}`);
  // Looking to the character's left turns both eyes towards +X, looking up raises them.
  assert.ok(new T.Vector3(0,0,1).applyQuaternion(gazeTurn(1,0)).x>.3&&new T.Vector3(0,0,1).applyQuaternion(gazeTurn(0,1)).y>.2);
  assert.deepEqual(gazeLids(0,0),{});assert.ok(gazeLids(0,-1)['Lids down']===1&&!gazeLids(0,-1)['Lids up']&&gazeLids(.5,.5)['Lids up']===.5);
});

test('teeth stay behind closed lips and never come through them while speaking',async()=>{
  for(const extra of [{},{build:{figure:.8,age:.05},ancestry:{african:1},face:{lipFullness:.8}},{bodyType:'child'},{build:{figure:-1,age:1},face:{lipFullness:-1,mouthWidth:.8}}]){
    const {root,body,names}=await fitted(extra),[mx,my,mz]=body.userData.scultaLandmarks.mouth,unit=body.userData.scultaLandmarks.fitScale/.1;
    const posed=(mesh,mix)=>{
      const p=mesh.geometry.attributes.position,ix=mesh.geometry.index.array,at=i=>{const v=new T.Vector3().fromBufferAttribute(p,i);for(const [n,w] of Object.entries(mix)) v.addScaledVector(new T.Vector3().fromBufferAttribute(mesh.geometry.morphAttributes.position[names.indexOf(n)],i),w);return v;},faces=[];
      for(let i=0;i<ix.length;i+=3){const f=[at(ix[i]),at(ix[i+1]),at(ix[i+2])];if(f.some(v=>Math.abs(v.x-mx)<.05*unit&&Math.abs(v.y-my)<.06*unit&&v.z>mz-.07*unit)) faces.push(f);}
      return faces;
    };
    for(const mix of [{},{MBP:1},{Frown:1},{Grin:1},{AA:1},{EE:1},{OH:1},{Snarl:1},{Scream:1},{'Lower lip down':1},{Grin:1,AA:1,'Smile jaw correction':1}]){
      const skin=posed(body,mix),teeth=posed(root.getObjectByName('Teeth'),mix),ray=new T.Ray(new T.Vector3(),new T.Vector3(0,0,-1)),hit=new T.Vector3();let shown=0,through=0;
      const depths=(faces,front)=>{const out=[];for(const [a,b,c] of faces) if(ray.intersectTriangle(a,b,c,front,hit)) out.push(hit.z);return out;};
      for(let i=0;i<34;i++) for(let j=0;j<40;j++){
        ray.origin.set(mx+(i/33-.5)*.07*unit,my+(j/39-.55)*.08*unit,mz+.1);
        const tooth=Math.max(-9,...depths(teeth,false));if(tooth<-8) continue;
        const lips=depths(skin,true);if(Math.max(-9,...lips)>tooth) continue;
        shown++;if(lips.some(z=>tooth-z<.008*unit)) through++;
      }
      const label=JSON.stringify(extra)+JSON.stringify(mix);
      assert.ok(through<=2,`${label}: ${through} spots of ${shown} come through`);
      if(!Object.keys(mix).length||mix.MBP) assert.ok(shown<=6,`${label}: ${shown} spots of teeth show`);
    }
  }
});

test('32 separate teeth, and the tongue never cuts one while speaking',async()=>{
  for(const extra of [{},{bodyType:'child'},{build:{figure:-1,age:1},face:{lipFullness:-1,mouthWidth:.8}}]){
    const {root,names}=await fitted(extra),g=root.getObjectByName('Teeth').geometry,{position:p,uv}=g.attributes,ix=g.index.array,tongue=[],teeth=[];
    // The tongue uses the right half of the mouth picture.
    for(let i=0;i<ix.length;i+=3) (uv.getX(ix[i])>.5?tongue:teeth).push([ix[i],ix[i+1],ix[i+2]]);
    const key=i=>[p.getX(i),p.getY(i),p.getZ(i)].map(v=>v.toFixed(6)).join(),up=new Map(),find=k=>{while(up.get(k)!==k) k=up.get(k);return k;};
    for(const f of teeth){const k=f.map(key);for(const v of k) if(!up.has(v)) up.set(v,v);up.set(find(k[0]),find(k[1]));up.set(find(k[1]),find(k[2]));}
    const pieces=Map.groupBy(teeth,f=>find(key(f[0]))),[gums,...crowns]=[...pieces.values()].sort((a,b)=>b.length-a.length);
    assert.equal(crowns.length,32);assert.ok(gums.length>500);
    // The two speech stand-ins for L and F/V are checked as the mixes the lip sync makes of them.
    for(const mix of [{},{AA:1},{EE:1},{OH:1},{Scream:1},{'Jaw left':1},{'Jaw forward':1},{'Tongue up':1,AA:.45,EE:.3},{'Lip to teeth':1}]){
      const name=Object.keys(mix).join('+'),at=i=>{const v=new T.Vector3().fromBufferAttribute(p,i);for(const [n,w] of Object.entries(mix)) v.addScaledVector(new T.Vector3().fromBufferAttribute(g.morphAttributes.position[names.indexOf(n)],i),w);return v;};
      const faces=crowns.flat().map(f=>f.map(at)),boxes=faces.map(f=>new T.Box3().setFromPoints(f)),ray=new T.Ray(),hit=new T.Vector3();
      for(const f of tongue){const v=f.map(at);for(let a=0;a<3;a++){
        const q=v[(a+1)%3],box=new T.Box3().setFromPoints([v[a],q]),length=v[a].distanceTo(q);ray.origin.copy(v[a]);ray.direction.copy(q).sub(v[a]).normalize();
        assert.ok(!faces.some((t,n)=>box.intersectsBox(boxes[n])&&ray.intersectTriangle(...t,false,hit)&&hit.distanceTo(v[a])<length),`${JSON.stringify(extra)} ${name||'rest'}: the tongue cuts a tooth`);
      }}
    }
  }
});

test('the tongue rises inside a textured mouth and nothing else in it moves',async()=>{
  for(const extra of [{},{surface:undefined}]){
    const {spec}=await fitted(extra);
    const moved=mix=>{const [d]=humanExpressions(spec,[mix]).Teeth;let n=0,up=0;for(let i=0;i<d.length;i+=3) if(Math.hypot(d[i],d[i+1],d[i+2])>.001){n++;up+=d[i+1];}return {n,up,all:d.length/3};};
    const tongue=moved(wideMixes[WIDE.findIndex(([n])=>n==='Tongue up')]),jaw=moved({JawDrop:.8});
    assert.ok(tongue.n>20&&tongue.n<tongue.all&&tongue.up>0,`${tongue.n} of ${tongue.all} vertices, rise ${tongue.up}`);
    assert.ok(jaw.n>tongue.n);
  }
});

test('the tongue, lip and one-sided shapes follow onto bones',async()=>{
  for(const extra of [{},{surface:undefined}]){
    const {root,names}=await fitted(extra),parts=['Body','Teeth'],mix={'Tongue up':1,AA:.45,'Lip to teeth':.5,'Brow up left':1,'Cheek up right':1};
    const track=m=>new T.NumberKeyframeTrack(m.uuid+'.morphTargetInfluences',[0,1],[...names.map(()=>0),...names.map(n=>mix[n]??0)]),clip=new T.AnimationClip('Said',1,parts.map(n=>track(root.getObjectByName(n))));
    const play=(c,t)=>{const m=new T.AnimationMixer(root);m.clipAction(c).play();m.setTime(t);};
    const want=new Map();for(const t of [0,.5,1-1e-6]){play(clip,t);want.set(t,places(root,parts));}
    parts.forEach(n=>root.getObjectByName(n).morphTargetInfluences.fill(0));
    const made=faceToBones(root,[clip]);
    for(const [t,expected] of want){play(made.clips[0],t);const now=places(root,parts);
      for(const n of parts){const worst=Math.max(...now[n].map((v,i)=>v.distanceTo(expected[n][i])));assert.ok(worst<.006,`${n} at ${t}: ${(worst*1000).toFixed(2)} mm`);}}
    made.restore();
  }
});

test('one-sided brows and cheeks move their own side',async()=>{
  const {body,names}=await fitted({}),p=body.geometry.attributes.position;
  for(const [name,side] of [['Brow up left',1],['Brow up right',-1],['Brow down left',1],['Brow down right',-1],['Cheek up left',1],['Cheek up right',-1]]){
    const d=body.geometry.morphAttributes.position[names.indexOf(name)];let own=0,other=0;
    for(let i=0;i<p.count;i++){const n=Math.hypot(d.getX(i),d.getY(i),d.getZ(i));if(p.getX(i)*side>0) own+=n;else other+=n;}
    assert.ok(own>.01&&other<own*.2,`${name}: ${own} own side, ${other} other`);
  }
});

// Upper crowns are the pieces of the teeth mesh that stay still when the jaw drops.
test('an open mouth shows the upper teeth as well as the lower',async()=>{
  for(const extra of [{},{build:{figure:.8,age:.05},ancestry:{african:1},face:{lipFullness:.8}},{bodyType:'child'},{build:{figure:-1,age:1},face:{lipFullness:-1,mouthWidth:.8}}]){
    const {root,body,names}=await fitted(extra),[mx,my,mz]=body.userData.scultaLandmarks.mouth,unit=body.userData.scultaLandmarks.fitScale/.1;
    const teeth=root.getObjectByName('Teeth'),g=teeth.geometry,uv=g.attributes.uv,jaw=g.morphAttributes.position[names.indexOf('AA')];
    for(const mix of [{AA:1},{OH:1},{AA:.5,EE:.3}]){
      const posed=(mesh,i)=>{const v=new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i);for(const [n,w] of Object.entries(mix)) v.addScaledVector(new T.Vector3().fromBufferAttribute(mesh.geometry.morphAttributes.position[names.indexOf(n)],i),w);return v;};
      const near=mesh=>{const ix=mesh.geometry.index.array,out=[];for(let i=0;i<ix.length;i+=3){const ids=[ix[i],ix[i+1],ix[i+2]],f=ids.map(k=>posed(mesh,k));if(f.some(v=>Math.abs(v.x-mx)<.05*unit&&Math.abs(v.y-my)<.06*unit&&v.z>mz-.07*unit)){f.upper=mesh===teeth&&ids.every(k=>uv.getX(k)<=.5&&Math.hypot(jaw.getX(k),jaw.getY(k),jaw.getZ(k))<1e-6);out.push(f);}}return out;};
      const skin=near(body),mouth=near(teeth),ray=new T.Ray(new T.Vector3(),new T.Vector3(0,0,-1)),hit=new T.Vector3();let upper=0;
      for(let i=0;i<34;i++) for(let j=0;j<40;j++){
        ray.origin.set(mx+(i/33-.5)*.07*unit,my+(j/39-.55)*.08*unit,mz+.1);
        let z=-9,top=false;for(const f of mouth) if(ray.intersectTriangle(...f,false,hit)&&hit.z>z){z=hit.z;top=f.upper;}
        if(top&&!skin.some(f=>ray.intersectTriangle(...f,true,hit)&&hit.z>z)) upper++;
      }
      // Gum is part of the still pieces too: it must stay the smaller part of what shows.
      assert.ok(upper>=8,`${JSON.stringify(extra)}${JSON.stringify(mix)}: ${upper} spots of upper teeth show`);
    }
  }
});
