import test from 'node:test';
import assert from 'node:assert/strict';
import {animateCharacter,createCharacter,rigCharacter,saveCharacter,openCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {fitOriginalFaceDetails} from '../app/src/main/assets/js/original-face-motion.mjs';
import {deltas,labels} from '../app/src/main/assets/js/performance-face.mjs';
import {faceDepth} from '../app/src/main/assets/js/character-face-geometry.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

const cases=[...Object.keys(BODY_TYPES).map(bodyType=>({bodyType})),
  ...[-1,1].flatMap(mouthWidth=>[-1,1].map(lipFullness=>({bodyType:'average',face:{mouthWidth,lipFullness}})))];
const AA=labels.indexOf('AA'),MBP=labels.indexOf('MBP'),OH=labels.indexOf('OH'),Grin=labels.indexOf('Grin');

// Connected pieces as lists of vertex ids.
function pieces({positions,indices}){
  const up=Array.from({length:positions.length/3},(_,i)=>i),find=i=>{while(up[i]!==i)i=up[i]=up[up[i]];return i;};
  for(let i=0;i<indices.length;i+=3){up[find(indices[i+1])]=find(indices[i]);up[find(indices[i+2])]=find(indices[i]);}
  const out=new Map();
  up.forEach((_,i)=>out.set(find(i),[...out.get(find(i))??[],i]));
  return [...out.values()];
}

test('the mouth has two tooth rows, gums and a tongue as closed pieces',()=>{
  for(const spec of cases){
    const c=createCharacter(spec),teeth=c.meshes.find(m=>m.name==='Teeth');
    const all=pieces(teeth),[mx,my]=c.facePoints.mouth,teethOnly=all.filter(p=>teeth.colors[3*p[0]+1]>.8);
    const mean=(p,k)=>p.reduce((s,i)=>s+teeth.positions[3*i+k],0)/p.length;
    assert.ok(teethOnly.filter(p=>mean(p,1)>my).length>=8&&teethOnly.filter(p=>mean(p,1)<my).length>=8);
    assert.equal(all.length-teethOnly.length,3,'two gums and a tongue');
    const edges=new Set();
    for(let i=0;i<teeth.indices.length;i+=3) for(let k=0;k<3;k++) edges.add(teeth.indices[i+k]+'>'+teeth.indices[i+(k+1)%3]);
    for(const e of edges) assert.ok(edges.has(e.split('>').reverse().join('>')));
    for(const piece of all){
      const own=new Set(piece),p=teeth.positions;let volume=0;
      for(let i=0;i<teeth.indices.length;i+=3) if(own.has(teeth.indices[i])){
        const [a,b,d]=[0,1,2].map(k=>[0,1,2].map(q=>p[3*teeth.indices[i+k]+q]-p[3*piece[0]+q]));
        volume+=a[0]*(b[1]*d[2]-b[2]*d[1])-a[1]*(b[0]*d[2]-b[2]*d[0])+a[2]*(b[0]*d[1]-b[1]*d[0]);
      }
      assert.ok(volume>0,'inside-out piece');
    }
    assert.ok(teethOnly.every(p=>Math.abs(mean(p,0)-mx)<.05));
    assert.ok(teeth.colors.every(v=>v>=0&&v<=1));
  }
});

function pose(spec){
  const c=animateCharacter(rigCharacter(createCharacter(spec))),{root}=buildCharacterExport(c),body=root.getObjectByName('Body');
  const targets=deltas(body.geometry,c.facePoints);
  fitOriginalFaceDetails(body,c.facePoints,targets);
  const at=(part,slot)=>{
    const g=part.geometry,p=g.attributes.position,d=slot===undefined?null:part===body?targets[slot]:g.morphAttributes.position[slot];
    return Float32Array.from({length:p.count*3},(_,i)=>p.array[i]+(d?.array[i]??0));
  };
  return {c,root,body,at,index:part=>Uint32Array.from(part.geometry.index.array)};
}

test('teeth, gums and tongue never poke through the face at rest or in speech shapes',()=>{
  for(const spec of cases){
    const {c,root,body,at,index}=pose(spec),teeth=root.getObjectByName('Teeth'),ix=index(body);
    for(const slot of [undefined,AA,OH,MBP,Grin]){
      const skin=at(body,slot),inner=at(teeth,slot);
      let worst=-1;
      for(let i=0;i<inner.length;i+=3){
        const z=faceDepth(skin,ix,inner[i],inner[i+1]);
        // Through the open lips the ray meets only the back of the head.
        if(z>c.facePoints.mouth[2]-.03) worst=Math.max(worst,inner[i+2]-z);
      }
      assert.ok(worst<0,`${JSON.stringify(spec)} ${labels[slot]??'rest'} pokes out ${(worst*1000).toFixed(2)} mm`);
    }
  }
});

test('opening the jaw drops the lower teeth and tongue only, and shows no hole',()=>{
  for(const spec of cases){
    const {c,root,body,at,index}=pose(spec),teeth=root.getObjectByName('Teeth'),rest=at(teeth),open=at(teeth,AA),my=c.facePoints.mouth[1];
    let up=0,down=0;
    for(let i=0;i<rest.length;i+=3){
      const moved=Math.hypot(...[0,1,2].map(k=>open[i+k]-rest[i+k]));
      if(rest[i+1]>my) up=Math.max(up,moved);
      else down=Math.max(down,rest[i+1]-open[i+1]);
    }
    assert.equal(up,0);assert.ok(down>.003,'jaw drop '+down);
    // Look straight in through the open lips: something of the mouth must be behind every point.
    const skin=at(body,AA),ix=index(body),mouth=root.getObjectByName('Mouth'),bowl=at(mouth,AA),bx=index(mouth),mx=c.facePoints.mouth[0];
    let holes=0,seen=0;
    for(let x=-.02;x<=.02;x+=.002) for(let y=-.03;y<=.012;y+=.002){
      if(Number.isFinite(faceDepth(skin,ix,mx+x,my+y))&&faceDepth(skin,ix,mx+x,my+y)>c.facePoints.mouth[2]-.03) continue;
      seen++;
      if(!Number.isFinite(faceDepth(bowl,bx,mx+x,my+y))) holes++;
    }
    assert.ok(seen>10,'mouth opens');assert.equal(holes,0,JSON.stringify(spec));
  }
});

test('the new mouth survives save and reopen',()=>{
  const source=animateCharacter(rigCharacter(createCharacter())),copy=openCharacter(saveCharacter(source));
  for(const name of ['Mouth','Teeth']){
    const [a,b]=[source,copy].map(c=>c.meshes.find(m=>m.name===name));
    assert.deepEqual(b.positions,a.positions);assert.deepEqual(b.colors,a.colors);
  }
});
