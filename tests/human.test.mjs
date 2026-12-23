import './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {file} from './human-base.mjs';
import {FEATURES,parseHuman,humanExpressions,humanMarks,humanCorners} from '../app/src/main/assets/js/human.mjs';
import {createCharacter,rigCharacter,animateCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';

const make=(spec={})=>createCharacter({...spec}),types=Object.keys(BODY_TYPES);
const span=(p,k)=>{let lo=Infinity,hi=-Infinity;for(let i=k;i<p.length;i+=3){lo=Math.min(lo,p[i]);hi=Math.max(hi,p[i]);}return [lo,hi];};
function closed(indices){
  const edges=new Map();
  for(let i=0;i<indices.length;i+=3) for(let k=0;k<3;k++){const a=indices[i+k],b=indices[i+(k+1)%3];edges.set(a+':'+b,(edges.get(a+':'+b)??0)+1);}
  return [...edges].every(([e,n])=>n===1&&edges.get(e.split(':').reverse().join(':'))===1);
}

test('every body type is one closed skin at the requested height, within Roblox limits',()=>{
  for(const bodyType of types) for(const detail of ['game','high']){
    const c=make({bodyType,detail,heightMeters:1.8}),{positions:p,indices}=c.meshes[0],[lo,hi]=span(p,1);
    assert.ok(closed(indices),`${bodyType} ${detail} is open`);
    assert.ok(Math.abs(lo)<1e-6&&Math.abs(hi-1.8*BODY_TYPES[bodyType].height/100)<1e-5,`${bodyType} ${lo} ${hi}`);
    assert.ok(indices.length/3<(detail==='game'?10500:20000));
    assert.ok(p.length/3*106<=1e6,'leaves room for bend and face shapes');
    assert.ok(c.meshes.every(m=>[...m.positions].every(Number.isFinite)&&m.indices.length/3<20000));
  }
});

test('build sliders change the figure and sliders at the preset leave it alone',()=>{
  const waist=c=>{const p=c.meshes[0].positions,y=c.joints?.spine?.[1]??c.fitted.joints.spine[1];let w=0;for(let i=0;i<p.length;i+=3) if(Math.abs(p[i+1]-y)<.03) w=Math.max(w,Math.abs(p[i]));return w;};
  assert.ok(waist(make({build:{weight:1}}))>waist(make())*1.12);
  assert.ok(waist(make({build:{weight:-1}}))<waist(make()));
  const plain=make({bodyType:'heavy'}).meshes[0].positions;
  assert.deepEqual(make({bodyType:'heavy',proportions:{...BODY_TYPES.heavy,height:98}}).meshes[0].positions,plain);
  assert.notDeepEqual(make({build:{figure:1}}).meshes[0].positions,make().meshes[0].positions);
  assert.throws(()=>make({build:{muscle:2}}),RangeError);
  assert.throws(()=>make({face:{ears:1}}),RangeError);
});

test('limb sliders lengthen the bones they name by exactly that ratio',()=>{
  const ratio=(c,a,b)=>Math.hypot(...c.fitted.joints[a].map((v,k)=>v-c.fitted.joints[b][k]));
  const plain=make(),still=c=>ratio(c,'spine','chest');
  for(const [key,a,b] of [['legs','hip.L','knee.L'],['legs','knee.R','foot.R'],['arms','shoulder.L','elbow.L'],['neck','neck','head']]){
    const c=make({proportions:{[key]:112}});
    assert.ok(Math.abs(ratio(c,a,b)/still(c)/(ratio(plain,a,b)/still(plain))-1.12)<1e-5,key);
  }
  const wide=make({proportions:{shoulders:115}});
  assert.ok(wide.fitted.joints['shoulder.L'][0]>plain.fitted.joints['shoulder.L'][0]*1.14);
  const m=humanMarks({bodyType:'average',proportions:{},heightMeters:1.75});
  assert.ok(m.height/(m.crown[1]-m.chin[1])>6.8&&m.height/(m.crown[1]-m.chin[1])<8.4);
});

test('the skin is mirrored, the arms lie on the X axis and weights are normalized',()=>{
  for(const bodyType of types){
    const c=rigCharacter(make({bodyType})),j=c.joints,p=c.meshes[0].positions;
    for(const id of ['shoulder','elbow','hand','hip','knee','foot']) assert.ok(j[id+'.L'].every((v,k)=>Math.abs(v-(k?1:-1)*j[id+'.R'][k])<2e-4),id);
    assert.ok(Math.abs(j['hand.L'][1]-j['shoulder.L'][1])<.004&&Math.abs(j['hand.L'][2]-j['shoulder.L'][2])<.004,bodyType);
    const [lo,hi]=span(p,0);assert.ok(Math.abs(lo+hi)<1e-3);
    assert.equal(c.influences.length,p.length/3);
    for(const {boneIndices,weights} of c.influences) assert.ok(Math.abs(weights.reduce((a,b)=>a+b)-1)<1e-6&&boneIndices.every(b=>b<17));
  }
});

test('blinks meet over the eyeball and AA opens the mouth on every body type and extreme face',()=>{
  const faces=[{},Object.fromEntries(FEATURES.map(k=>[k,1])),Object.fromEntries(FEATURES.map(k=>[k,-1]))];
  for(const bodyType of types) for(const face of faces){
    const c=make({bodyType,face}),shapes=humanExpressions(c.spec),p=c.meshes[0].positions,ix=c.meshes[0].indices,H=c.marks.height;
    for(const name of ['Body','Teeth','Lashes']){
      assert.ok(shapes.Body.every(d=>d.some(Boolean)));
      if(name==='Teeth') assert.ok(Math.max(...c.meshes[3].positions.filter((_,i)=>i%3===2))<c.facePoints.mouth[2]+.001*H,`${bodyType} teeth stick out`);
      const mesh=c.meshes.find(m=>m.name===name);
      assert.ok(shapes[name].length===10&&shapes[name].every(d=>d.length===mesh.positions.length&&d.every(Number.isFinite)),name);
    }
    for(const [slot,eye] of [[0,c.facePoints.left],[1,c.facePoints.right]]){
      // Look straight at the pupil: with the lid closed, skin must be in front of the eye.
      const hit=w=>{
        let front=-Infinity;const q=(i,k)=>p[3*i+k]+w*shapes.Body[slot][3*i+k];
        for(let i=0;i<ix.length;i+=3){
          const [a,b,d]=[ix[i],ix[i+1],ix[i+2]],bx=q(b,0)-q(a,0),by=q(b,1)-q(a,1),cx=q(d,0)-q(a,0),cy=q(d,1)-q(a,1),det=bx*cy-by*cx;
          if(Math.abs(det)<1e-14) continue;
          const x=eye[0]-q(a,0),y=eye[1]-q(a,1),u=(x*cy-y*cx)/det,v=(bx*y-by*x)/det;
          if(u>=0&&v>=0&&u+v<=1) front=Math.max(front,q(a,2)+u*(q(b,2)-q(a,2))+v*(q(d,2)-q(a,2)));
        }
        return front;
      };
      assert.ok(hit(0)<eye[2],`${bodyType} eye ${slot} is covered at rest`);
      assert.ok(hit(1)>eye[2]-.0006*H,`${bodyType} eye ${slot} stays open: ${(hit(1)-eye[2])*1000} mm`);
    }
    assert.ok(Math.min(...shapes.Body[5].filter((_,i)=>i%3===1))<-.004*H,'jaw drops');
  }
});

test('expressions never tear the skin',()=>{
  const {arrays:a}=parseHuman(file);
  for(let i=0;i<a.faceWeights.length;i+=4) assert.ok(a.faceWeights[i]+a.faceWeights[i+1]+a.faceWeights[i+2]+a.faceWeights[i+3]<=257,'a face bone counts twice');
  for(const bodyType of ['average','child']){
    const c=make({bodyType}),{positions:p,indices:ix}=c.meshes[0],H=c.marks.height;
    for(const [slot,d] of humanExpressions(c.spec).Body.entries()) for(let i=0;i<ix.length;i++){
      const u=ix[i],v=ix[i%3===2?i-2:i+1],gap=Math.hypot(...[0,1,2].map(k=>d[3*u+k]-d[3*v+k])),edge=Math.hypot(...[0,1,2].map(k=>p[3*u+k]-p[3*v+k]));
      assert.ok(gap<edge*1.5+.006*H,`${bodyType} shape ${slot} stretches an edge by ${(gap*1000).toFixed(1)} mm`);
    }
  }
});

test('the artist UV map covers every corner with next to no overlap',()=>{
  for(const detail of ['game','high']){
    const {indices}=make({detail}).meshes[0],uv=humanCorners(indices);
    assert.equal(uv.length,indices.length*2);
    assert.ok(uv.every(v=>v>=0&&v<=1));
    // Reducing the mesh folds a few pixel-sized triangles; keep them under a thousandth of the used area.
    let folded=0,area=0;
    for(let i=0;i<uv.length;i+=6){const [x,y,u,v,s,t]=uv.slice(i,i+6),a=(u-x)*(t-y)-(s-x)*(v-y);area+=Math.abs(a);if(a<0) folded-=a;}
    assert.ok(folded<area*.001,`${detail} ${folded/area}`);
  }
  assert.equal(humanCorners(Uint32Array.of(0,1,2)),null);
});

test('hair, project files and animated export work on the new base',()=>{
  for(const style of ['sweep','back','fringe']) for(const length of [.02,.12,.65]){
    const c=make({hair:{style,length,curl:.6,strands:400}}),hair=c.meshes[1];
    assert.ok(hair.positions.every(Number.isFinite)&&hair.indices.length/3<6000);
    assert.ok(hair.indices.every(i=>i<hair.positions.length/3));
  }
  const edited=make({hair:{edits:[{guide:3,point:4,delta:[0,.05,0]}]}});
  assert.notDeepEqual(edited.groom.guides[3],make().groom.guides[3]);
  assert.throws(()=>make({hair:{edits:[{guide:900,point:1,delta:[0,0,0]}]}}),/guide/);
  const c=animateCharacter(rigCharacter(make({bodyType:'petite'}))),again=openCharacter(saveCharacter(c));
  assert.deepEqual(again.meshes[0].positions,c.meshes[0].positions);
  assert.deepEqual(again.influences,c.influences);
  const {root,clips}=buildCharacterExport(c),body=root.getObjectByName('Body');
  assert.equal(body.skeleton.bones.length,18);
  assert.equal(body.geometry.morphAttributes.position,undefined,'elbows and knees bend on the painted weights alone');
  assert.ok(clips[0].tracks.length>1);
});

test('the painted base layer has the requested color on every skin tone',()=>{
  for(const skinTone of ['porcelain','ebony']){
    const {colors,material}=make({skinTone,baseLayer:'#8899aa'}).meshes[0],want=[0x88,0x99,0xaa].map(v=>((v/255+.055)/1.055)**2.4);
    let best=Infinity;
    for(let i=0;i<colors.length;i+=3) best=Math.min(best,Math.hypot(...want.map((v,k)=>v-colors[i+k]*material.color[k])));
    assert.ok(best<.02,skinTone+best);
    assert.ok(colors.every(v=>v>=0&&v<=1));
  }
});

test('a damaged base file is refused',()=>{
  assert.throws(()=>parseHuman(file.slice(0,8)),/damaged/);
  assert.throws(()=>parseHuman(new Uint8Array(64)),/damaged/);
});

// Highest skin on slices from beside the neck to the upper arm: a shoulder slopes down or runs level, it never climbs outward.
function shoulderRise(spec){
  const c=make({heightMeters:1.75,...spec}),{positions:p,indices:ix}=c.meshes[0],joint=c.marks['shoulder.L'][0];
  let low=Infinity,rise=0;
  for(let k=.5;k<=1.601;k+=.1){
    const x=k*joint;let top=-Infinity;
    for(let i=0;i<ix.length;i+=3) for(let e=0;e<3;e++){
      const a=3*ix[i+e],b=3*ix[i+(e+1)%3];
      if((p[a]-x)*(p[b]-x)<=0&&p[a]!==p[b]) top=Math.max(top,p[a+1]+(x-p[a])/(p[b]-p[a])*(p[b+1]-p[a+1]));
    }
    low=Math.min(low,top);rise=Math.max(rise,top-low);
  }
  return rise*1000;
}
test('the T-pose shoulder has no pad standing above the slope from the neck',()=>{
  const level=(spec,limit)=>{const mm=shoulderRise(spec);assert.ok(mm<limit,`${JSON.stringify(spec)}: rises ${mm.toFixed(1)} mm`);};
  for(const bodyType of types) for(const figure of [-1,1]) if(bodyType!=='athletic') level({bodyType,build:{figure}},6);
  for(const build of [{weight:1},{weight:-1},{age:1}]) level({build},6);
  // A muscular deltoid does stand out, but not as a shelf: these rose 22 and 27 mm.
  level({bodyType:'athletic'},4);level({build:{muscle:1}},5);level({build:{armMuscle:1}},5);
  level({build:{muscle:1,weight:-1}},7);level({build:{muscle:1,armMuscle:1,backWidth:1}},12);
});
