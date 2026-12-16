import test from 'node:test';
import assert from 'node:assert/strict';
import {trace,recipe,preset,inspect,repair,generate} from '../app/src/main/assets/js/profile-lathe.mjs';

test('transparent and opaque silhouettes keep the bottom and neck widths',()=>{
 for(const bg of [0,255]){
  const pixels=new Uint8ClampedArray(100*120*4).fill(bg);
  for(let y=10;y<110;y++){
   const r=y<45?12:30;
   for(let x=50-r;x<50+r;x++) pixels.set([0,0,0,255],4*(y*100+x));
  }
  const profile=trace(pixels,100,120);
  assert.equal(profile[0],.3);
  assert.equal(profile.at(-1),.12);
 }
 assert.throws(()=>trace(new Uint8Array(40000),100,100));
});
test('unsafe wall thickness is blocked, repaired and rechecked without changing input',()=>{
 const spec=preset('Urn');
 spec.profile[20]=.005;
 assert.ok(inspect(spec).issues.length);
 assert.throws(()=>generate(spec));
 const fixed=repair(spec);
 assert.equal(spec.profile[20],.005);
 assert.ok(Math.abs(fixed.profile[20]-(spec.profile[19]+spec.profile[21])/2)<.0001);
 assert.deepEqual(inspect(fixed).issues,[]);
 assert.throws(()=>recipe({...spec,height:Infinity}));
 assert.throws(()=>recipe({...spec,version:2}));
});
for(const name of ['Urn','Bottle','Bowl']) test(name+' rebuild is deterministic and closed',()=>{
 const spec={...preset(name),flutes:12};
 const g=generate(spec).geometry;
 const copy=generate(JSON.parse(JSON.stringify(spec))).geometry;
 assert.deepEqual(g.attributes.position.array,copy.attributes.position.array);
 const edges=new Map(),idx=g.index.array;
 for(let i=0;i<idx.length;i++){
   const a=idx[i],b=idx[i%3===2?i-2:i+1],key=[Math.min(a,b),Math.max(a,b)].join(',');
   edges.set(key,(edges.get(key)||0)+1);
 }
 assert.ok([...edges.values()].every(n=>n===2));
 assert.ok(g.attributes.normal.array.every(Number.isFinite));
});
