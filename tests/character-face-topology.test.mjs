import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHead } from '../app/src/main/assets/js/character-head.mjs';
import { checkFaceLoops, FEATURES } from '../app/src/main/assets/js/facial.mjs';
import { animateCharacter, createCharacter, openCharacter, rigCharacter, saveCharacter } from '../app/src/main/assets/js/character-workflow.mjs';

const edge=(a,b)=>a<b?a+':'+b:b+':'+a;
const ids=(n,start=0)=>Array.from({length:n},(_,i)=>start+i);

test('neutral head is tapered, capped, and manifold by edge incidence', ()=>{
  const {positions,indices}=buildHead({chinY:1,headH:.25,headR:.105});
  const hits=new Map();
  for(let i=0;i<indices.length;i+=3){
    const t=indices.slice(i,i+3);
    for(let j=0;j<3;j++){
      const k=edge(t[j],t[(j+1)%3]);
      hits.set(k,(hits.get(k)??0)+1);
    }
  }
  assert.ok(positions.length/3>600);
  assert.ok([...hits.values()].every(n=>n===2));
  const maxX=y=>Math.max(...positions.filter((_,i)=>i%3===0&&Math.abs(positions[i+1]-y)<1e-7));
  assert.ok(maxX(1)<maxX(1.1375)*.75);
  assert.ok(maxX(1.25)<maxX(1.1375)*.8);
});

test('eye and lip rims use their own connected mesh edges across face sliders', ()=>{
  for(const sign of [-1,0,1]){
    const c=createCharacter({connectedLips:false,face:Object.fromEntries(Object.keys(FEATURES).map(name=>[name,sign]))});
    const eye=c.meshes.find(m=>m.name==='Sclera'),lip=c.meshes.find(m=>m.name==='Lips');
    const left=ids(24),right=ids(24,49),inner=ids(24,24);
    assert.deepEqual(checkFaceLoops(eye.positions,{left,right},8,eye.indices),[]);
    assert.deepEqual(checkFaceLoops(lip.positions,{outer:left,inner},8,lip.indices),[]);
    const shuffled=[...left];
    [shuffled[1],shuffled[2]]=[shuffled[2],shuffled[1]];
    assert.deepEqual(checkFaceLoops(lip.positions,{rim:shuffled}),[]);
    assert.match(checkFaceLoops(lip.positions,{rim:shuffled},8,lip.indices)[0],/connected mesh edges/);
    assert.match(checkFaceLoops(lip.positions,{rim:left},8,new Uint32Array())[0],/connected mesh edges/);
  }
});

test('the newly generated neutral head and all shape landmarks round-trip without regeneration', ()=>{
  const source=animateCharacter(rigCharacter(createCharacter({face:{noseLength:.9,eyeSize:.3}})));
  const file=saveCharacter(source),restored=openCharacter(file);
  assert.deepEqual(restored.meshes.map(m=>m.positions),source.meshes.map(m=>m.positions));
  assert.deepEqual(restored.meshes.map(m=>m.indices),source.meshes.map(m=>m.indices));
  assert.deepEqual(restored.facePoints,source.facePoints);
});

test('neutral teeth stay inside the actual inner lip aperture at extreme widths and fullness', () => {
  for (const mouthWidth of [-1,0,1]) for (const lipFullness of [-1,0,1]) {
    const c=createCharacter({connectedLips:false,face:{mouthWidth,lipFullness}});
    const lip=c.meshes.find(m=>m.name==='Lips').positions;
    const row=c.meshes.find(m=>m.name==='Teeth').positions;
    const middle=(i,j)=>(lip[i]+lip[j])/2;
    const cx=middle(24*3,36*3), cy=middle(30*3+1,42*3+1);
    const rx=lip[24*3]-cx, ry=lip[30*3+1]-cy;
    for(let i=0;i<row.length;i+=3) {
      const d=((row[i]-cx)/rx)**2+((row[i+1]-cy)/ry)**2;
      assert.ok(d<=1+1e-5,`neutral teeth extend beyond inner lips: ${d}`);
    }
  }
});
