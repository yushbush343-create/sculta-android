import test from 'node:test';
import assert from 'node:assert/strict';
import {animateCharacter,createCharacter,openCharacter,rigCharacter,saveCharacter} from '../app/src/main/assets/js/character-workflow.mjs';
import {buildCharacterExport} from '../app/src/main/assets/js/character-workflow-export.mjs';
import {deltas} from '../app/src/main/assets/js/performance-face.mjs';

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
    for(const edge of loop) for(const i of edge) hits.set(i,(hits.get(i)??0)+1);
    assert.ok([...hits.values()].every(n=>n===2));
    const restored=openCharacter(saveCharacter(c));
    assert.deepEqual(rim(restored),loop);
    const {root}=buildCharacterExport(restored);
    const body=root.getObjectByName('Body'),shape=deltas(body.geometry,c.facePoints)[5];
    assert.ok([...hits.keys()].some(i=>shape.getY(i)<-.001),'AA moves the actual indexed mouth border');
  }
});
