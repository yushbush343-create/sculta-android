import {readWear} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadWear,shapePoints,buildHuman} from '../app/src/main/assets/js/human.mjs';
import {dressHuman} from '../app/src/main/assets/js/human-wear.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';

await loadWear(CATALOGUE.map(i=>i.id),readWear);

test('every shoe stands on the floor at heel and ball, on every body',()=>{
  const builds=[...Object.keys(BODY_TYPES).map(bodyType=>({bodyType})),...[-.9,.9].map(figure=>({build:{figure}}))],bad=[];
  for(const {id} of CATALOGUE.filter(i=>i.kind==='shoes')) for(const build of builds){
    const spec={bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',...build,wear:[{id}]},shape=shapePoints(spec);
    const p=dressHuman(spec,shape,buildHuman(spec,shape).body).parts[0].positions;
    for(const side of [1,-1]){
      const own=[];for(let i=0;i<p.length;i+=3) if(p[i]*side>0) own.push([p[i+1],p[i+2]]);
      const back=Math.min(...own.map(v=>v[1])),length=Math.max(...own.map(v=>v[1]))-back;
      const low=(from,to)=>Math.round(1000*Math.min(...own.filter(v=>v[1]>=back+from*length&&v[1]<=back+to*length).map(v=>v[0])));
      const under=low(0,1),heel=low(0,.25),ball=low(.55,.85);
      if(under<-1||heel>3||ball>3) bad.push(`${id} ${JSON.stringify(build)} side ${side}: lowest ${under}, heel ${heel}, ball ${ball} mm`);
    }
  }
  assert.equal(bad.length,0,`${bad.length} shoes off the floor:\n${bad.join('\n')}`);
});
