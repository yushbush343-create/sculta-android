import assert from 'node:assert/strict';
import test from 'node:test';
import {buildHead,sampleHead} from '../app/src/main/assets/js/character-head.mjs';

test('the scalp ends in a centered, rounded crown without ring-spanning diagonals', () => {
  for(const headH of [.16,.22,.30]){
    const head={chinY:1.4,headH,headR:headH*.42};
    const {positions,indices,segments}=buildHead(head);
    const vertices=Array.from({length:positions.length/3},(_,i)=>positions.slice(i*3,i*3+3));
    const apex=vertices.findIndex(([x,y])=> x===0 && y===head.chinY+headH);
    assert.ok(apex>=0,'the real apex should be centered at requested height');
    assert.equal(vertices.filter(([,y])=>y===head.chinY+headH).length,1,'no flat crown disk');
    const incident=[];
    for(let i=0;i<indices.length;i+=3){
      const tri=indices.slice(i,i+3);
      if(tri.includes(apex))incident.push(tri);
      if(tri.every(v=>vertices[v][1]>head.chinY+headH*.9)){
        for(let j=0;j<3;j++){
          const a=vertices[tri[j]],b=vertices[tri[(j+1)%3]];
          assert.ok(Math.hypot(...a.map((x,k)=>x-b[k]))<headH*.18,'no long crown diagonals');
        }
      }
    }
    assert.equal(incident.length,segments);
    assert.deepEqual(sampleHead(head,1,0),vertices[apex],'groom and anatomy use the same scalp profile');
    assert.deepEqual(sampleHead(head,1,Math.PI/2),vertices[apex]);
  }
});
