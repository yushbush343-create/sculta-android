import test from 'node:test';
import assert from 'node:assert/strict';
import {animateCharacter,buildBody,createCharacter,openCharacter,rigCharacter,saveCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {deltas} from '../app/src/main/assets/js/performance-face.mjs';
import {closureGap} from '../scripts/character-lid-crease.mjs';

function rim(c){
  const {indices,positions:p}=c.meshes[0], counts=new Map();
  for(let i=0;i<indices.length;i+=3) for(let j=0;j<3;j++){
    const a=indices[i+j],b=indices[i+(j+1)%3], key=a<b?a+':'+b:b+':'+a;
    counts.set(key,(counts.get(key)??0)+1);
  }
  const [x,y,z]=c.facePoints.mouth,h=c.marks.crown[1]-c.marks.chin[1];
  const near=i=>Math.abs(p[i*3]-x)<h*.1&&Math.abs(p[i*3+1]-y)<h*.03&&p[i*3+2]>z-h*.10;
  return [...counts].filter(([k,n])=>n===1&&k.split(':').map(Number).every(near)).map(([k])=>k.split(':').map(Number));
}

test('the generated mouth aperture shares an indexed head surface and survives save/reopen',()=>{
  for(const size of [-1,0,1]){
    const c=animateCharacter(rigCharacter(createCharacter({face:{mouthWidth:size,lipFullness:size}})));
    const loop=rim(c),hits=new Map();
    assert.equal(loop.length,26);
    assert.ok(c.spec.connectedLips);
    assert.ok(!c.meshes.some(m=>m.name==='Lips'));
    for(const i of loop.flat()) assert.ok(c.meshes[0].colors[i*3+1]<.5);
    for(const edge of loop) for(const i of edge) hits.set(i,(hits.get(i)??0)+1);
    assert.ok([...hits.values()].every(n=>n===2));
    const restored=openCharacter(saveCharacter(c));
    assert.deepEqual(rim(restored),loop);
    assert.deepEqual(restored.meshes[0].colors,c.meshes[0].colors);
    const {root}=buildCharacterExport(restored);
    const body=root.getObjectByName('Body'),shape=deltas(body.geometry,c.facePoints)[5];
    assert.equal(body.material.vertexColors,true);
    assert.ok([...hits.keys()].some(i=>shape.getY(i)<-.001),'AA moves the actual indexed mouth border');
  }
});

test('connected eyelid rims share the skin triangles and independently close in Y and Z',()=>{
  const c=animateCharacter(rigCharacter(createCharacter()));
  const saved=openCharacter(saveCharacter(c));
  const {root}=buildCharacterExport(saved),body=root.getObjectByName('Body'),p=body.geometry.attributes.position;
  const out=deltas(body.geometry,saved.facePoints);
  const counts=new Map(),index=body.geometry.index;
  for(let i=0;i<index.count;i+=3)for(let j=0;j<3;j++){
    const a=index.getX(i+j),b=index.getX(i+(j+1)%3),key=[a,b].sort((a,b)=>a-b).join(':');
    counts.set(key,(counts.get(key)??0)+1);
  }
  assert.equal(saved.facePoints.eyeRims.length,2);
  for(const [side,loop] of saved.facePoints.eyeRims.entries()){
    for(const [j,i] of loop.entries()){
      const key=[i,loop[(j+1)%loop.length]].sort((a,b)=>a-b).join(':');
      assert.equal(counts.get(key),1);
      assert.equal(out[1-side].getY(i),0);
      assert.equal(out[1-side].getZ(i),0);
      const y=p.getY(i)+out[side].getY(i);
      const first=loop[0];
      assert.ok(Math.abs(y-p.getY(first)-out[side].getY(first))<1e-7);
    }
    // Depth follows one closing curve rather than a single plane, so the
    // closed upper and lower rims must still meet with no opening.
    const marks=saved.facePoints,line=marks[side?'right':'left'][1]-.008*marks.fitScale;
    assert.ok(closureGap(p.array,loop,out[side],line)<1e-4,'closed rims meet on one curve');
  }
  assert.equal(createCharacter({connectedLips:false}).facePoints.eyeRims,undefined,'explicit legacy eyelid');
});

test('eye size retains both indexed apertures and outward transition triangles',()=>{
  for(const eyeSize of [-1,-.5,0,.5,1]){
    const c=createCharacter({face:{eyeSize}});
    const {indices,positions:p}=c.meshes[0];
    assert.equal(c.facePoints.eyeRims?.length,2,'eye size '+eyeSize);
    for(const rim of c.facePoints.eyeRims){
      const ids=new Set(rim);
      assert.equal(ids.size,22);
      let count=0;
      for(let i=0;i<indices.length;i+=3){
        const [a,b,d]=indices.subarray(i,i+3);
        if(!ids.has(a)&&!ids.has(b)&&!ids.has(d))continue;
        const x=v=>p[3*v]-p[3*a],y=v=>p[3*v+1]-p[3*a+1];
        assert.ok(x(b)*y(d)-x(d)*y(b)>1e-10);
        count++;
      }
      assert.equal(count,44);
    }
  }
});

test('skin transition edges beside eye and lip borders stay local',()=>{
  for(const face of [{},{eyeSize:1,eyeSpacing:-1,noseWidth:-1,noseLength:1,cheekFullness:1}]){
    const c=createCharacter({face}),{positions:p,indices}=c.meshes[0];
    const head=c.marks.crown[1]-c.marks.chin[1];
    const borders=[...c.facePoints.eyeRims,rim(c).flat()];
    for(const loop of borders){
      const ids=new Set(loop);
      let longest=0;
      for(let j=0;j<indices.length;j+=3)for(let k=0;k<3;k++){
        const a=indices[j+k],b=indices[j+(k+1)%3];
        if(ids.has(a)===ids.has(b))continue;
        longest=Math.max(longest,Math.hypot(...[0,1].map(i=>p[3*a+i]-p[3*b+i]))/head);
      }
      assert.ok(longest>0&&longest<.13,'transition span / head height '+longest);
    }
  }
});

const compoundMasks=[0,1023,1,63,256,512,341,682,913,123,778,231];
function compoundFace(mask){
  const keys=['eyeSize','eyeSpacing','browHeight','noseWidth','noseLength','lipFullness','mouthWidth','cheekFullness','jawWidth','chinLength'];
  return Object.fromEntries(keys.map((key,i)=>[key,mask>>i&1?1:-1]));
}

test('eyelid support triangles stay forward during closure',()=>{
  const sizes=[-1,0,1].flatMap(eyeSize=>[-1,0,1].map(eyeSpacing=>({eyeSize,eyeSpacing})));
  const extreme={eyeSize:1,eyeSpacing:-1,noseLength:1,noseWidth:-1,cheekFullness:1};
  for(const face of [...sizes,extreme,...compoundMasks.map(compoundFace)]){
    const c=animateCharacter(rigCharacter(createCharacter({face})));
    const g=buildCharacterExport(c).root.getObjectByName('Body').geometry;
    const p=g.attributes.position,targets=deltas(g,c.facePoints);
    for(const [side,loop] of c.facePoints.eyeRims.entries()){
      const ids=new Set(loop);
      const triangles=[];
      for(let row=0;row<3;row++){
        const next=new Set();
        for(let i=0;i<g.index.count;i+=3){
          const tri=[0,1,2].map(j=>g.index.getX(i+j));
          if(!tri.some(v=>ids.has(v)))continue;
          triangles.push(tri);
          tri.forEach(v=>next.add(v));
        }
        next.forEach(v=>ids.add(v));
      }
      for(const t of [0,.25,.5,.75,1]){
        const x=i=>p.getX(i),y=i=>p.getY(i)+t*targets[side].getY(i);
        const flips=triangles.filter(([a,b,d])=>(x(b)-x(a))*(y(d)-y(a))-(x(d)-x(a))*(y(b)-y(a))<=0);
        assert.equal(flips.length,0,'inverted projected lid faces at '+t);
      }
    }
  }
});

test('compound controls keep the same indexed openings as neutral skin',()=>{
  const neutral=createCharacter();
  for(const mask of compoundMasks){
    const face=compoundFace(mask);
    const c=createCharacter({face});
    assert.equal(c.spec.connectedLips,true,'mouth '+mask);
    if(mask===0)assert.ok(c.facePoints.gridInfluence>0&&c.facePoints.gridInfluence<1);
    assert.deepEqual(c.spec.face,face);
    assert.deepEqual(c.facePoints.eyeRims,neutral.facePoints.eyeRims,'eyes '+mask);
    assert.equal(c.meshes[0].indices.length,neutral.meshes[0].indices.length);
    assert.ok(!c.meshes.some(m=>m.name==='Lips'));
  }
});

test('limiting vertical eyelid or chin movement keeps the requested jaw width',()=>{
  for(const face of [{jawWidth:.6,browHeight:1},{jawWidth:.6,chinLength:1}]){
    const fitted=createCharacter({face}),raw=createCharacter({face,facialDetails:false});
    const p=fitted.meshes[0].positions,q=raw.meshes[0].positions;
    assert.ok(fitted.facePoints.gridInfluence<1);
    // The first two head rings precede both grid cutouts.
    const {firstVertex,segments}=buildBody(raw.marks).head;
    for(let i=firstVertex;i<firstVertex+2*segments;i++)assert.equal(p[3*i],q[3*i]);
    assert.equal(fitted.facePoints.gridAxis,'vertical');
  }
});
