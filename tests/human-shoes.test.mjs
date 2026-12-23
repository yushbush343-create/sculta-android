import {readWear} from './human-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadWear,shapePoints,buildHuman} from '../app/src/main/assets/js/human.mjs';
import {dressHuman} from '../app/src/main/assets/js/human-wear.mjs';
import {CATALOGUE} from '../app/src/main/assets/js/human-catalogue.mjs';
import {BODY_TYPES} from '../app/src/main/assets/js/anatomy.mjs';
import {Ray,Vector3} from '../app/src/main/assets/vendor/three/build/three.module.js';

await loadWear(CATALOGUE.map(i=>i.id),readWear);

test('every shoe stands on the floor at heel, ball and toe, on every body',()=>{
  const builds=[...Object.keys(BODY_TYPES).map(bodyType=>({bodyType})),...[-.9,.9].map(figure=>({build:{figure}}))],bad=[];
  for(const {id} of CATALOGUE.filter(i=>i.kind==='shoes')) for(const build of builds){
    const spec={bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',...build,wear:[{id}]},shape=shapePoints(spec);
    const p=dressHuman(spec,shape,buildHuman(spec,shape).body).parts[0].positions;
    for(const side of [1,-1]){
      const own=[];for(let i=0;i<p.length;i+=3) if(p[i]*side>0) own.push([p[i+1],p[i+2]]);
      const back=Math.min(...own.map(v=>v[1])),length=Math.max(...own.map(v=>v[1]))-back;
      const low=(from,to)=>Math.round(1000*Math.min(...own.filter(v=>v[1]>=back+from*length&&v[1]<=back+to*length).map(v=>v[0])));
      const under=low(0,1),heel=low(0,.25),ball=low(.55,.85),toe=low(.9,1);
      if(under<-1||heel>3||ball>3||toe>2) bad.push(`${id} ${JSON.stringify(build)} side ${side}: lowest ${under}, heel ${heel}, ball ${ball}, toe ${toe} mm`);
    }
  }
  assert.equal(bad.length,0,`${bad.length} shoes off the floor:\n${bad.join('\n')}`);
});

test('the sock inside a shoe never comes through the leather, on every body',()=>{
  const builds=[...Object.keys(BODY_TYPES).map(bodyType=>({bodyType})),...[-.9,.9].map(figure=>({build:{figure}}))],bad=[];
  const ray=new Ray(),hit=new Vector3();
  for(const {id} of CATALOGUE.filter(i=>i.kind==='shoes'&&i.id!=='trainers-worn')) for(const build of builds){
    const spec={bodyType:'average',heightMeters:1.75,face:{},surface:512,rig:'full',skinColor:'#c18a62',...build,wear:[{id}]},shape=shapePoints(spec);
    const {positions:p,indices:ix,outerIndices}=dressHuman(spec,shape,buildHuman(spec,shape).body).parts[0];
    // Each shoe and each sock is a piece of its own; the socks are the small ones.
    const key=i=>p.subarray(3*i,3*i+3).map(v=>Math.round(v*1e4)).join(),up=new Map(),find=k=>{while(up.has(k)) k=up.get(k);return k;},size=new Map();
    for(let t=0;t<ix.length;t+=3) for(let k=1;k<3;k++){const a=find(key(ix[t])),b=find(key(ix[t+k]));if(a!==b) up.set(a,b);}
    for(let t=0;t<ix.length;t+=3){const r=find(key(ix[t]));size.set(r,(size.get(r)??0)+1);}
    const sock=[],leather=[];
    for(let t=0;t<outerIndices.length;t+=3){
      const [a,b,c]=[0,1,2].map(k=>new Vector3().fromArray(p,3*ix[t+k])),n=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      (size.get(find(key(ix[t])))<900?sock:leather).push({a,b,c,n});
    }
    const meets=(list,far)=>list.some(f=>ray.intersectTriangle(f.a,f.b,f.c,false,hit)&&hit.distanceTo(ray.origin)<far);
    let out=0;
    for(const {a,b,c,n} of sock){
      // Leather close behind, facing the same way, and none in front: this bit of sock is outside the shoe.
      ray.origin.copy(a).add(b).add(c).divideScalar(3);ray.direction.copy(n).negate();
      if(!meets(leather.filter(f=>f.n.dot(n)>.3),.01)) continue;
      ray.direction.copy(n);if(!meets(leather,.02)) out++;
    }
    if(out) bad.push(`${id} ${JSON.stringify(build)}: ${out} of ${sock.length} sock faces outside`);
  }
  assert.equal(bad.length,0,bad.join('\n'));
});
